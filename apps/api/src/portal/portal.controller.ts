import {
  ClaimError,
  OFFER_PAGE_SIZE,
  accountClaims,
  createClaim,
  createImportRun,
  deleteOffer,
  editionIdByIsbn,
  getOffer,
  isProviderMember,
  listProviderOffers,
  managedPlaces,
  searchPlacesByName,
  updateOffer,
  upsertOffers,
  confirmOffers,
  type Database,
} from '@booknearbuy/server';
import {
  CATALOG_QUEUE,
  ENRICH_ISBN_JOB,
  claimRequestSchema,
  offerInputSchema,
  offerListQuerySchema,
  offerPatchSchema,
  placeSearchQuerySchema,
  toIsbn13,
  type Claim,
  type OfferListResponse,
  type PortalResponse,
  type SaveOfferResponse,
} from '@booknearbuy/shared';
import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { SameSiteGuard, SessionGuard, type RequestWithAccount } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';

const accountIdOf = (request: RequestWithAccount): string => {
  if (!request.account) throw new NotFoundException();
  return request.account.id;
};

/** Claim errors as HTTP answers. */
function claimFailure(error: unknown): never {
  if (error instanceof ClaimError) {
    if (error.code === 'not-found') throw new NotFoundException(error.message);
    if (error.code === 'conflict') throw new ConflictException(error.message);
    throw new BadRequestException(error.message);
  }
  throw error;
}

/**
 * The shop and library portal (N2). A signed-in account sees only the places it manages;
 * any other place answers 404, exactly like one that does not exist. Every write goes through
 * `upsertOffers` / `updateOffer`, the single write path that CSV and feeds will share.
 */
@Controller('portal')
@UseGuards(SessionGuard)
export class PortalController {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
  ) {}

  private async memberPlace(request: RequestWithAccount, rawId: string): Promise<string> {
    const providerId = validate(z.uuid(), rawId);
    if (!(await isProviderMember(this.database.db, accountIdOf(request), providerId))) {
      throw new NotFoundException('You do not manage this place');
    }
    return providerId;
  }

  @Get()
  async overview(@Req() request: RequestWithAccount): Promise<PortalResponse> {
    const accountId = accountIdOf(request);
    const [places, claims] = await Promise.all([
      managedPlaces(this.database.db, accountId),
      accountClaims(this.database.db, accountId),
    ]);
    return { places, claims };
  }

  /** Places by name, to find yours before claiming it. */
  @Get('places')
  async findPlaces(@Query() query: unknown) {
    const { q, pincode } = validate(placeSearchQuerySchema, query);
    return { places: await searchPlacesByName(this.database.db, q, pincode) };
  }

  @Post('claims')
  @UseGuards(SameSiteGuard)
  async claim(@Req() request: RequestWithAccount, @Body() body: unknown): Promise<Claim> {
    const claim = validate(claimRequestSchema, body);
    return createClaim(this.database.db, accountIdOf(request), claim).catch(claimFailure);
  }

  @Get('places/:providerId/offers')
  async offers(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
    @Query() query: unknown,
  ): Promise<OfferListResponse> {
    const providerId = await this.memberPlace(request, rawId);
    const { q, page } = validate(offerListQuerySchema, query);
    const { offers, total } = await listProviderOffers(this.database.db, providerId, { q, page });
    return { offers, total, page, pageSize: OFFER_PAGE_SIZE };
  }

  /**
   * Adds or replaces the place's offer for an edition, given by ISBN. A book we do not have yet
   * is looked up on Open Library in the background (202); the shop tries again in a minute.
   */
  @Post('places/:providerId/offers')
  @UseGuards(SameSiteGuard)
  async save(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SaveOfferResponse> {
    const providerId = await this.memberPlace(request, rawId);
    const input = validate(offerInputSchema, body);
    const isbn13 = toIsbn13(input.isbn);
    if (!isbn13) throw new BadRequestException('This is not a valid ISBN. Check the digits.');

    const editionId = await editionIdByIsbn(this.database.db, isbn13);
    if (!editionId) {
      await this.lookUp(isbn13);
      reply.status(HttpStatus.ACCEPTED);
      return { status: 'looking-up', isbn13 };
    }

    const [saved] = await upsertOffers(
      this.database.db,
      providerId,
      [
        {
          editionId,
          type: input.type,
          pricePaise: input.pricePaise,
          depositPaise: input.depositPaise,
          rentalDays: input.rentalDays,
          condition: input.condition,
          copies: input.copies,
          inStock: input.inStock,
          note: input.note,
        },
      ],
      'portal',
      new Date(),
    );
    // N6 adds a compare cache per edition; clearing it for `editionId` belongs here.
    const offer = saved ? await getOffer(this.database.db, saved.id) : null;
    if (!saved || !offer) throw new InternalServerErrorException('The offer was not saved');
    reply.status(saved.created ? HttpStatus.CREATED : HttpStatus.OK);
    return { status: 'saved', created: saved.created, offer };
  }

  /**
   * One lookup per ISBN. If it already ran and the book is still missing, Open Library does not
   * know it or it is not a children's book for ages 6 to 14, so asking again will not help.
   */
  private async lookUp(isbn13: string): Promise<void> {
    const jobId = `portal-isbn-${isbn13}`;
    const existing = await this.catalogQueue.getJob(jobId);
    const state = existing ? await existing.getState() : null;
    if (state === 'completed' || state === 'failed') {
      throw new UnprocessableEntityException(
        `We could not add ISBN ${isbn13}: it is not in Open Library, or it is not a book for ` +
          'children aged 6 to 14. Write to us if you think it should be.',
      );
    }
    if (existing) return;
    const run = await createImportRun(this.database.db, {
      kind: 'isbn',
      label: `Shop portal: ISBN ${isbn13}`,
      jobsTotal: 1,
    });
    await this.catalogQueue.add(ENRICH_ISBN_JOB, { runId: run.id, isbn13 }, { jobId });
  }

  @Patch('places/:providerId/offers/:offerId')
  @UseGuards(SameSiteGuard)
  async change(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
    @Param('offerId') rawOfferId: string,
    @Body() body: unknown,
  ) {
    const providerId = await this.memberPlace(request, rawId);
    const offerId = validate(z.uuid(), rawOfferId);
    const patch = validate(offerPatchSchema, body);
    const changed = await updateOffer(this.database.db, providerId, offerId, patch, new Date());
    if (!changed) throw new NotFoundException('No such offer at this place');
    return { offer: await getOffer(this.database.db, offerId) };
  }

  @Delete('places/:providerId/offers/:offerId')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
    @Param('offerId') rawOfferId: string,
  ): Promise<void> {
    const providerId = await this.memberPlace(request, rawId);
    const offerId = validate(z.uuid(), rawOfferId);
    if (!(await deleteOffer(this.database.db, providerId, offerId))) {
      throw new NotFoundException('No such offer at this place');
    }
  }

  /** "Everything is still right": confirms every offer of the place as of now. */
  @Post('places/:providerId/offers/confirm')
  @UseGuards(SameSiteGuard)
  async confirm(@Req() request: RequestWithAccount, @Param('providerId') rawId: string) {
    const providerId = await this.memberPlace(request, rawId);
    return { confirmed: await confirmOffers(this.database.db, providerId, new Date()) };
  }
}
