import {
  ClaimError,
  OFFER_PAGE_SIZE,
  accountClaims,
  createClaim,
  createImportRun,
  createStockImport,
  createWebhookEndpoint,
  deriveWebhookSecret,
  listWebhookDeliveries,
  rotateWebhookSecret,
  webhookEndpointForPlace,
  type ApiEnv,
  type WebhookEndpointRow,
  listStockImports,
  deleteOffer,
  editionIdByIsbn,
  getOffer,
  isProviderMember,
  outboundReport,
  listProviderOffers,
  managedPlaces,
  searchPlacesByName,
  updateOffer,
  upsertOffers,
  confirmOffers,
  type Database,
  type ObjectStorage,
} from '@booknearbuy/server';
import {
  CATALOG_QUEUE,
  ENRICH_ISBN_JOB,
  IMPORT_STOCK_JOB,
  STOCK_FILE_CONTENT_TYPES,
  STOCK_FILE_MAX_BYTES,
  stockUploadQuerySchema,
  claimRequestSchema,
  offerInputSchema,
  offerListQuerySchema,
  offerPatchSchema,
  OUTBOUND_REPORT_DAYS,
  type OutboundReport,
  placeSearchQuerySchema,
  toIsbn13,
  type Claim,
  type OfferListResponse,
  type PortalResponse,
  type SaveOfferResponse,
  type StockFileType,
  type StockImport,
  type WebhookSettings,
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
  PayloadTooLargeException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
  UseGuards,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { SameSiteGuard, SessionGuard, type RequestWithAccount } from '../auth/guards.js';
import { validate } from '../common/validate.js';
import { API_ENV, DATABASE, STORAGE } from '../infrastructure/infrastructure.module.js';

const accountIdOf = (request: RequestWithAccount): string => {
  if (!request.account) throw new NotFoundException();
  return request.account.id;
};

/** An xlsx file is a zip archive, so it starts with the zip signature "PK\x03\x04". */
const isZip = (bytes: Buffer) => bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]));

/** The uploaded body as bytes, with its type, or a message the shop can act on. */
function stockFileOf(
  contentType: string | undefined,
  body: unknown,
): { fileType: StockFileType; bytes: Buffer } {
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase();
  if (mime === STOCK_FILE_CONTENT_TYPES.csv && typeof body === 'string' && body.trim()) {
    return { fileType: 'csv', bytes: Buffer.from(body, 'utf8') };
  }
  if (mime === STOCK_FILE_CONTENT_TYPES.xlsx && Buffer.isBuffer(body) && isZip(body)) {
    return { fileType: 'xlsx', bytes: body };
  }
  throw new UnsupportedMediaTypeException(
    'Send a .csv or .xlsx file. Older Excel files (.xls) need to be saved again as .xlsx.',
  );
}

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
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(API_ENV) private readonly env: ApiEnv,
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
          url: input.url,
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

  /**
   * A stock file (N3), sent as the raw body: Content-Type text/csv, or the Excel .xlsx type.
   * The file is kept in storage and read by the worker; the answer (202) is the queued import,
   * which the portal polls through the list below.
   */
  @Post('places/:providerId/imports')
  @UseGuards(SameSiteGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async upload(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
    @Query() query: unknown,
    @Body() body: unknown,
  ): Promise<StockImport> {
    const providerId = await this.memberPlace(request, rawId);
    const { name, fullStock } = validate(stockUploadQuerySchema, query);
    const { fileType, bytes } = stockFileOf(request.headers['content-type'], body);
    if (bytes.length > STOCK_FILE_MAX_BYTES) {
      throw new PayloadTooLargeException(
        'The file is larger than 5 MB. Split it into smaller files.',
      );
    }
    const objectKey = `stock/${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${fileType}`;
    await this.storage.put(objectKey, bytes, STOCK_FILE_CONTENT_TYPES[fileType]);
    const upload = await createStockImport(this.database.db, {
      providerId,
      accountId: accountIdOf(request),
      fileName: name,
      fileType,
      objectKey,
      fullStock,
    });
    await this.catalogQueue.add(
      IMPORT_STOCK_JOB,
      { importId: upload.id },
      { jobId: `stock-${upload.id}` },
    );
    return upload;
  }

  /**
   * Families we sent to this place in the last 30 days (N7): directions asked, website visits,
   * and the books they asked about. Totals only, copied by the worker every few minutes.
   */
  @Get('places/:providerId/visits')
  async visits(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
  ): Promise<OutboundReport> {
    const providerId = await this.memberPlace(request, rawId);
    return outboundReport(this.database.db, providerId, OUTBOUND_REPORT_DAYS);
  }

  @Get('places/:providerId/imports')
  async imports(@Req() request: RequestWithAccount, @Param('providerId') rawId: string) {
    const providerId = await this.memberPlace(request, rawId);
    return { imports: await listStockImports(this.database.db, providerId) };
  }

  /** The place's webhook address and secret (N4), with its latest messages. */
  @Get('places/:providerId/webhook')
  async webhook(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
  ): Promise<WebhookSettings> {
    const providerId = await this.memberPlace(request, rawId);
    return this.webhookSettings(
      providerId,
      await webhookEndpointForPlace(this.database.db, providerId),
    );
  }

  @Post('places/:providerId/webhook')
  @UseGuards(SameSiteGuard)
  async connectWebhook(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
  ): Promise<WebhookSettings> {
    const providerId = await this.memberPlace(request, rawId);
    const endpoint = await createWebhookEndpoint(
      this.database.db,
      providerId,
      accountIdOf(request),
    );
    return this.webhookSettings(providerId, endpoint);
  }

  /** A new secret; messages signed with the old one are refused from now on. */
  @Post('places/:providerId/webhook/rotate')
  @UseGuards(SameSiteGuard)
  async rotateWebhook(
    @Req() request: RequestWithAccount,
    @Param('providerId') rawId: string,
  ): Promise<WebhookSettings> {
    const providerId = await this.memberPlace(request, rawId);
    const endpoint = await rotateWebhookSecret(this.database.db, providerId);
    if (!endpoint) throw new NotFoundException('This place has no webhook address yet');
    return this.webhookSettings(providerId, endpoint);
  }

  private async webhookSettings(
    providerId: string,
    endpoint: WebhookEndpointRow | null,
  ): Promise<WebhookSettings> {
    const deliveries = endpoint ? await listWebhookDeliveries(this.database.db, providerId) : [];
    if (!endpoint) return { endpoint: null, deliveries };
    return {
      endpoint: {
        id: endpoint.id,
        url: `${this.env.APP_URL}/api/v1/webhooks/offers/${endpoint.id}`,
        secret: deriveWebhookSecret(
          this.env.WEBHOOK_SIGNING_KEY,
          endpoint.id,
          endpoint.secretVersion,
        ),
        secretVersion: endpoint.secretVersion,
        createdAt: endpoint.createdAt,
        rotatedAt: endpoint.rotatedAt,
      },
      deliveries,
    };
  }

  /** "Everything is still right": confirms every offer of the place as of now. */
  @Post('places/:providerId/offers/confirm')
  @UseGuards(SameSiteGuard)
  async confirm(@Req() request: RequestWithAccount, @Param('providerId') rawId: string) {
    const providerId = await this.memberPlace(request, rawId);
    return { confirmed: await confirmOffers(this.database.db, providerId, new Date()) };
  }
}
