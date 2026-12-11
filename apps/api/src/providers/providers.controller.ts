import {
  nearbyProviders,
  pincodeLocation,
  providerBySlug,
  type Database,
} from '@booknearbuy/server';
import {
  nearbyQuerySchema,
  pincodeSchema,
  roundCoordinate,
  type NearbyResponse,
  type PincodeLocation,
  type ProviderDetail,
} from '@booknearbuy/shared';
import { Controller, Get, Inject, NotFoundException, Param, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { validate } from '../common/validate.js';
import { DATABASE } from '../infrastructure/infrastructure.module.js';

const slugSchema = z.string().regex(/^[a-z0-9-]{1,120}$/);
const fromSchema = z
  .object({
    lat: nearbyQuerySchema.shape.lat.optional(),
    lng: nearbyQuerySchema.shape.lng.optional(),
  })
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), 'give both lat and lng');

/**
 * Libraries, bookshops and book stalls near a point (N1). The point comes with each request,
 * rounded to about 100 m, and is used for that request only: never stored or logged.
 */
@Controller('providers')
export class ProvidersController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** GET /providers/near?lat=21.146&lng=79.083&radius=10000&kind=library */
  @Get('near')
  async near(
    @Query() query: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<NearbyResponse> {
    reply.header('Cache-Control', 'private, no-store');
    return nearbyProviders(this.database.db, validate(nearbyQuerySchema, query));
  }

  /** GET /providers/:slug, with the distance when lat and lng are given. */
  @Get(':slug')
  async one(
    @Param('slug') slug: string,
    @Query() query: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ProviderDetail> {
    const from = validate(fromSchema, query);
    const place = await providerBySlug(
      this.database.db,
      validate(slugSchema, slug),
      from.lat !== undefined && from.lng !== undefined
        ? { lat: from.lat, lng: from.lng }
        : undefined,
    );
    if (!place) throw new NotFoundException('No such place');
    reply.header('Cache-Control', 'private, no-store');
    return place;
  }
}

@Controller('locations')
export class LocationsController {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  /** A PIN code's estimated centre: GET /locations/pincode/440012 */
  @Get('pincode/:pincode')
  async pincode(@Param('pincode') pincode: string): Promise<PincodeLocation> {
    const found = await pincodeLocation(this.database.db, validate(pincodeSchema, pincode));
    if (!found) throw new NotFoundException('We do not know this PIN code');
    return { ...found, lat: roundCoordinate(found.lat), lng: roundCoordinate(found.lng) };
  }
}
