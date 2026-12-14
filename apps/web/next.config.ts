import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

// Next only reads .env files from its own folder, so the shared root file is loaded here.
// Passing node's --env-file flag does not work: Next copies it into NODE_OPTIONS and crashes.
const rootEnvFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const nextConfig: NextConfig = {
  // No "X-Powered-By: Next.js": it only tells attackers which version to try (N8).
  poweredByHeader: false,
  // The workspace root, so Next resolves the shared packages and does not guess.
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  // The design system ships TypeScript source; Next compiles it with the app.
  transpilePackages: ['@booknearbuy/ui'],
  // Covers are served from our own storage through the API, on this site's own address, so
  // the browser never loads an image from another site and the API stays private.
  // Security headers on every response (N8). The Content-Security-Policy is set per page in
  // proxy.ts, because it carries a fresh nonce.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Our addresses can hold a family's PIN code or point: other sites never see them.
          { key: 'Referrer-Policy', value: 'same-origin' },
          // Location only for our own pages (the location chip and the portal); nothing else.
          {
            key: 'Permissions-Policy',
            value:
              'geolocation=(self), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()',
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          ...(process.env.NODE_ENV === 'production'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
            : []),
        ],
      },
    ];
  },
  async rewrites() {
    const api = process.env.API_URL ?? 'http://127.0.0.1:3001';
    return [
      { source: '/covers/:editionId/:file', destination: `${api}/api/v1/covers/:editionId/:file` },
      // Account routes are called from the browser, so they go through this site's own address:
      // the session cookie then belongs to this site, never to the API's.
      { source: '/api/v1/auth/:path*', destination: `${api}/api/v1/auth/:path*` },
      { source: '/api/v1/children', destination: `${api}/api/v1/children` },
      { source: '/api/v1/children/:path*', destination: `${api}/api/v1/children/:path*` },
      { source: '/api/v1/account/:path*', destination: `${api}/api/v1/account/:path*` },
      { source: '/api/v1/activity', destination: `${api}/api/v1/activity` },
      // Clicks on shelves in an experiment (R7); only the experiment and variant are sent.
      { source: '/api/v1/experiments/clicks', destination: `${api}/api/v1/experiments/clicks` },
      // The location chip turns a PIN code into a point (no other data is passed).
      {
        source: '/api/v1/locations/pincode/:pincode',
        destination: `${api}/api/v1/locations/pincode/:pincode`,
      },
      // Only the review tool's own routes; the token-only admin routes stay private.
      {
        source: '/api/v1/admin/review/:path*',
        destination: `${api}/api/v1/admin/review/:path*`,
      },
      // The shop and library portal, and editors' decisions on who may run a place (N2).
      { source: '/api/v1/portal/:path*', destination: `${api}/api/v1/portal/:path*` },
      { source: '/api/v1/admin/claims/:path*', destination: `${api}/api/v1/admin/claims/:path*` },
      // Partner feeds read on a schedule (N5), for editors.
      { source: '/api/v1/admin/syncs/:path*', destination: `${api}/api/v1/admin/syncs/:path*` },
      // Sending a family to the place they picked (N7): the API counts the click and answers
      // with a redirect. The browser's Sec-Fetch headers pass through, so only real clicks count.
      { source: '/r/:offerId', destination: `${api}/api/v1/r/:offerId` },
      // Partners' signed messages (N4); the body passes through byte for byte.
      { source: '/api/v1/webhooks/:path*', destination: `${api}/api/v1/webhooks/:path*` },
    ];
  },
};

export default nextConfig;
