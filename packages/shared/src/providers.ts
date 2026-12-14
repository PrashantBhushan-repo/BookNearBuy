import { z } from 'zod';

/**
 * Places that lend, sell or rent books (stage N1). Physical places have a location; distances
 * are measured from a point the family chooses (a PIN code, or their device's location rounded
 * to about 100 m). That point is used for one request and never stored.
 */
export const PROVIDER_KINDS = [
  'library',
  'bookstore',
  'stall',
  'online-new',
  'online-used',
  'rental',
] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

/** Kinds that are places you can walk into, and so appear in the "near you" directory. */
export const PHYSICAL_KINDS = ['library', 'bookstore', 'stall'] as const;

/** Decimal places kept from a device location: 3 is about 100 m, a street, not a house. */
export const LOCATION_DECIMALS = 3;
export const roundCoordinate = (value: number) =>
  Math.round(value * 10 ** LOCATION_DECIMALS) / 10 ** LOCATION_DECIMALS;

/** Where distances are measured from when a visitor has not chosen: Sitabuldi, Nagpur. */
export const DEFAULT_ORIGIN = { lat: 21.146, lng: 79.083, label: 'Sitabuldi, Nagpur' } as const;

export const pincodeSchema = z.string().regex(/^[1-9]\d{5}$/, 'must be a 6-digit PIN code');

export const providerSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  kind: z.enum(PROVIDER_KINDS),
  area: z.string().nullable(),
  city: z.string().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  /** From the chosen point, in metres; null for online sellers. */
  distanceMeters: z.number().nullable(),
  source: z.string(),
  /** When the source last changed this place, and when we last read it. */
  sourceUpdatedAt: z.iso.datetime().nullable(),
  lastVerifiedAt: z.iso.datetime(),
});
export type ProviderSummary = z.infer<typeof providerSummarySchema>;

export const providerDetailSchema = providerSummarySchema.extend({
  address: z.string().nullable(),
  state: z.string().nullable(),
  pincode: z.string().nullable(),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  openingHours: z.string().nullable(),
  /** Where to check or correct this place at its source, e.g. its OpenStreetMap page. */
  sourceUrl: z.string().nullable(),
});
export type ProviderDetail = z.infer<typeof providerDetailSchema>;

export const latitude = z.coerce.number().min(6).max(38); // India, with a margin
export const longitude = z.coerce.number().min(68).max(98);

export const nearbyQuerySchema = z.object({
  lat: latitude.transform(roundCoordinate),
  lng: longitude.transform(roundCoordinate),
  /** Search radius in metres. */
  radius: z.coerce.number().int().min(500).max(50_000).default(10_000),
  kind: z.enum(PHYSICAL_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type NearbyQuery = z.infer<typeof nearbyQuerySchema>;

export const nearbyResponseSchema = z.object({
  providers: z.array(providerSummarySchema),
  /** How many places of each kind are within the radius, before the limit. */
  counts: z.record(z.string(), z.number().int()),
});
export type NearbyResponse = z.infer<typeof nearbyResponseSchema>;

export const pincodeLocationSchema = z.object({
  pincode: z.string(),
  place: z.string(),
  district: z.string().nullable(),
  state: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
});
export type PincodeLocation = z.infer<typeof pincodeLocationSchema>;

/** One place as prepared from a source file (one JSON object per line). */
export const providerImportRowSchema = z.object({
  source: z.string().min(1).max(40),
  sourceRef: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  kind: z.enum(PROVIDER_KINDS),
  lat: latitude.nullable(),
  lng: longitude.nullable(),
  address: z.string().max(400).nullable().default(null),
  area: z.string().max(120).nullable().default(null),
  city: z.string().max(120).nullable().default(null),
  state: z.string().max(120).nullable().default(null),
  pincode: z.string().max(10).nullable().default(null),
  phone: z.string().max(80).nullable().default(null),
  website: z.string().max(400).nullable().default(null),
  openingHours: z.string().max(400).nullable().default(null),
  sourceUpdatedAt: z.iso.datetime({ offset: true }).nullable().default(null),
});
export type ProviderImportRow = z.infer<typeof providerImportRowSchema>;

/** One PIN code row: pincode, place, district, state, lat, lng (tab-separated). */
export const pincodeImportRowSchema = z.object({
  pincode: pincodeSchema,
  place: z.string().min(1).max(120),
  district: z.string().max(120).nullable(),
  state: z.string().max(120).nullable(),
  lat: latitude,
  lng: longitude,
});
export type PincodeImportRow = z.infer<typeof pincodeImportRowSchema>;

export const IMPORT_PLACES_JOB = 'import-places';
export const IMPORT_PINCODES_JOB = 'import-pincodes';

export const importPlacesJobSchema = z.object({
  runId: z.uuid(),
  objectKey: z.string().min(1),
  /** Places from this source that are not in the file are hidden (closed or deleted upstream). */
  source: z.string().min(1).max(40),
});
export type ImportPlacesJob = z.infer<typeof importPlacesJobSchema>;

export const importPincodesJobSchema = z.object({
  runId: z.uuid(),
  objectKey: z.string().min(1),
});
export type ImportPincodesJob = z.infer<typeof importPincodesJobSchema>;
