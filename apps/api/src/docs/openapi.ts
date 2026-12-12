import {
  bookDetailSchema,
  bookListQuerySchema,
  bookListResponseSchema,
  compareQuerySchema,
  outboundQuerySchema,
  compareResponseSchema,
  editionLookupResponseSchema,
  healthResponseSchema,
  homeFeedQuerySchema,
  homeFeedResponseSchema,
  nearbyQuerySchema,
  nearbyResponseSchema,
  pincodeLocationSchema,
  providerDetailSchema,
  webhookAcceptedSchema,
  webhookPayloadSchema,
  searchQuerySchema,
  searchResponseSchema,
  shelfClickSchema,
  relatedBooksResponseSchema,
  trendingQuerySchema,
} from '@booknearbuy/shared';
import { z } from 'zod';

/**
 * The public API, described in OpenAPI 3.1 and built from the same Zod schemas the API checks
 * requests and responses against, so the description cannot drift from the code.
 * Admin routes are left out on purpose: they are for operators, not for other apps.
 */
type JsonSchema = Record<string, unknown>;

const jsonSchema = (schema: z.ZodType, io: 'input' | 'output' = 'output'): JsonSchema =>
  z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as JsonSchema;

/** Each property of a query schema becomes one documented query parameter. */
function queryParameters(schema: z.ZodObject): JsonSchema[] {
  const { properties = {}, required = [] } = jsonSchema(schema, 'input') as {
    properties?: Record<string, JsonSchema>;
    required?: string[];
  };
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: 'query',
    required: required.includes(name),
    schema: property,
  }));
}

const pathParameter = (name: string, description: string) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
});

const json = (schema: z.ZodType, description: string) => ({
  description,
  content: { 'application/json': { schema: jsonSchema(schema) } },
});

const problem = (description: string) => ({ description });

export function buildOpenApiDocument(): JsonSchema {
  return {
    openapi: '3.1.0',
    info: {
      title: 'BookNearBuy API',
      version: '0.1.0',
      description:
        "Children's books (ages 6 to 14) and where to get them. Read-only and public. " +
        'Responses are validated against these schemas before they are sent.',
    },
    servers: [{ url: '/api/v1' }],
    paths: {
      '/health': {
        get: {
          summary: 'Whether the API, database and Redis are working',
          responses: {
            200: json(healthResponseSchema, 'All dependencies answer'),
            503: json(healthResponseSchema, 'Something is down; the body says what'),
          },
        },
      },
      '/search': {
        get: {
          summary: 'Search books by title, author, subject or ISBN',
          description:
            'Typo-tolerant. An empty q with filters browses. A q that is an ISBN returns that book.',
          parameters: queryParameters(searchQuerySchema),
          responses: {
            200: json(searchResponseSchema, 'Matching books, best first'),
            400: problem('A parameter is out of range; the body names it'),
          },
        },
      },
      '/books': {
        get: {
          summary: 'Books for a shelf, most-read first',
          parameters: queryParameters(bookListQuerySchema),
          responses: {
            200: json(bookListResponseSchema, 'Books'),
            400: problem('A parameter is out of range'),
          },
        },
      },
      '/trending': {
        get: {
          summary: 'Most opened books lately, from anonymous counts',
          parameters: queryParameters(trendingQuerySchema),
          responses: { 200: json(relatedBooksResponseSchema, 'Books, most opened first') },
        },
      },
      '/recommendations/home': {
        get: {
          summary:
            'Every home-page shelf in one request: a signed-in parent’s child, or an age for anyone',
          description:
            'Lists are precomputed in Redis by the ML service; one Redis pipeline and one database ' +
            'query build the page. The Server-Timing header gives both durations. With the session ' +
            'cookie, opens on the first child (or `child`); `age` browses an age instead.',
          parameters: queryParameters(homeFeedQuerySchema),
          responses: {
            200: json(homeFeedResponseSchema, 'Shelves, in order, each book once'),
            400: problem('A parameter is out of range'),
            404: problem('`child` is not one of the signed-in parent’s children'),
          },
        },
      },
      '/experiments/clicks': {
        post: {
          summary: 'Counts one click on a book from a shelf in an experiment (R7)',
          description:
            'The body is only the experiment and the variant the shelf showed: no book, visit, ' +
            'cookie or account. Nothing is counted when the browser sends Sec-GPC: 1. Accepted ' +
            'only from the website itself (Origin checked).',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: jsonSchema(shelfClickSchema, 'input') } },
          },
          responses: {
            204: { description: 'Counted, or deliberately not counted' },
            400: problem('Unknown experiment or variant'),
            403: problem('Sent from another website'),
          },
        },
      },
      '/metrics': {
        get: {
          summary: 'Service metrics in Prometheus text format (R7)',
          description:
            'Request timings by route template, feed store timings, the age of the ' +
            'recommendation lists and every queue’s depth. When METRICS_TOKEN is set, send it as ' +
            'a bearer token.',
          responses: {
            200: { description: 'Prometheus exposition format', content: { 'text/plain': {} } },
            401: problem('METRICS_TOKEN is set and the request did not carry it'),
          },
        },
      },
      '/books/{slug}/related': {
        get: {
          summary: 'Books often opened in the same visit, at overlapping reading ages',
          parameters: [pathParameter('slug', 'The book id from its URL')],
          responses: {
            200: json(relatedBooksResponseSchema, 'Related books'),
            404: problem('No such book'),
          },
        },
      },
      '/books/{slug}': {
        get: {
          summary: 'One book with its editions',
          parameters: [pathParameter('slug', 'The book id from its URL, e.g. matilda-ol45883w')],
          responses: {
            200: json(bookDetailSchema, 'The book'),
            404: problem('No such book'),
          },
        },
      },
      '/providers/near': {
        get: {
          summary: 'Libraries, bookshops and book stalls near a point, nearest first (N1)',
          description:
            'Distances are straight-line metres from the point, which is rounded to 3 decimal ' +
            'places (about 100 m) and used for this answer only: it is not stored or logged. ' +
            '`counts` gives each kind within the radius, before `limit`. Place data © ' +
            'OpenStreetMap contributors, ODbL.',
          parameters: queryParameters(nearbyQuerySchema),
          responses: {
            200: json(nearbyResponseSchema, 'Places within the radius, nearest first'),
            400: problem('The point is outside India, or a parameter is out of range'),
          },
        },
      },
      '/webhooks/offers/{endpointId}': {
        post: {
          summary: "A partner's signed stock and price changes for its place (N4)",
          description:
            'Sign "<x-bnb-timestamp>.<raw body>" with HMAC-SHA256 using the place\'s secret from ' +
            'the shop portal, and send it as `x-bnb-signature: v1=<hex>`. The timestamp (Unix ' +
            'seconds) must be within 5 minutes of our clock. Prices are in paise. Sending the same ' +
            '`eventId` again is safe; a message whose `occurredAt` is older than what we have for ' +
            'an offer leaves it alone. Saved in the background; results show in the portal. ' +
            'Guide: docs/WEBHOOKS.md.',
          parameters: [
            pathParameter('endpointId', 'From the shop portal'),
            { name: 'x-bnb-timestamp', in: 'header', required: true, schema: { type: 'string' } },
            { name: 'x-bnb-signature', in: 'header', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: jsonSchema(webhookPayloadSchema, 'input') } },
          },
          responses: {
            202: json(webhookAcceptedSchema, 'Accepted and queued'),
            200: json(webhookAcceptedSchema, 'Already received (same eventId)'),
            400: problem('Signed correctly, but the message is not valid'),
            401: problem('Missing, wrong or too old signature'),
            404: problem('No such webhook address'),
          },
        },
      },
      '/providers/{slug}': {
        get: {
          summary: 'One place: address, hours, phone, website and where to correct it',
          description: 'With `lat` and `lng` (both or neither), also the distance to it.',
          parameters: [
            pathParameter('slug', 'From the place list, e.g. crossword-sitabuldi-n2'),
            { name: 'lat', in: 'query', required: false, schema: { type: 'number' } },
            { name: 'lng', in: 'query', required: false, schema: { type: 'number' } },
          ],
          responses: {
            200: json(providerDetailSchema, 'The place'),
            400: problem('Only one of lat and lng, or a point outside India'),
            404: problem('No such place, or it has closed'),
          },
        },
      },
      '/locations/pincode/{pincode}': {
        get: {
          summary: 'The middle of a PIN code area, to measure distances from (GeoNames, CC BY 4.0)',
          parameters: [pathParameter('pincode', 'Six digits, for example 440012')],
          responses: {
            200: json(pincodeLocationSchema, 'The area and its approximate middle'),
            400: problem('Not a 6-digit PIN code'),
            404: problem('We do not know this PIN code'),
          },
        },
      },
      '/editions/{isbn}': {
        get: {
          summary: 'One edition by ISBN-10 or ISBN-13, with or without hyphens',
          parameters: [pathParameter('isbn', 'For example 978-0-14-136546-6')],
          responses: {
            200: json(editionLookupResponseSchema, 'The edition and its book'),
            400: problem('Not a valid ISBN'),
            404: problem('No edition with this ISBN'),
          },
        },
      },
      '/editions/{isbn}/offers': {
        get: {
          summary:
            'Every way to get this edition: places nearest first (by distance band), then cheapest; online sellers apart. The point is rounded to about 100 m and never stored',
          parameters: [
            pathParameter('isbn', 'For example 9780141365466'),
            ...queryParameters(compareQuerySchema),
          ],
          responses: {
            200: json(compareResponseSchema, 'Offers ranked for this point'),
            400: problem('Not a valid ISBN, half a point, or a point outside India'),
            404: problem('No edition with this ISBN'),
          },
        },
      },
      '/r/{offerId}': {
        get: {
          summary:
            'Sends a family to the place they picked: directions to a shop or library, or the book on the seller site. Counts a real click as an anonymous daily total; sends no referrer',
          parameters: [
            pathParameter('offerId', 'An offer id from /editions/{isbn}/offers'),
            ...queryParameters(outboundQuerySchema),
          ],
          responses: {
            302: {
              description:
                'Location: the destination, or /offer-gone on the website when the offer is no longer listed',
            },
          },
        },
      },
      '/covers/{editionId}/{file}': {
        get: {
          summary: 'A stored cover image (thumb, card or large WebP)',
          parameters: [
            pathParameter('editionId', 'Edition id'),
            pathParameter('file', 'thumb.webp, card.webp or large.webp'),
          ],
          responses: {
            200: { description: 'The image', content: { 'image/webp': {} } },
            404: problem('No stored cover in this size'),
          },
        },
      },
    },
  };
}
