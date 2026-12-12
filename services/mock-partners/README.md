# Mock partner services

Fictional partners for testing ingestion. They talk to BookNearBuy only through its public
interfaces, the way a real partner would.

| Script | Stage | What it does |
|---|---|---|
| `bookstore-webhook.mjs` | N4 | A bookshop's billing system sending signed stock changes |
| `partners-server.mjs` | N5 | A library catalogue, an online seller and a rental service whose feeds the worker pulls |

## Bookstore webhook sender
1. Run the API, worker and website (`pnpm dev`), sign in, and on `/provider` press
   "Create a webhook address" under "Connect your shop's system".
2. Copy the address and secret, then:
   ```
   pnpm mock:bookstore --url <address> --secret <whsec_...>
   ```
3. It sends a price update (202), the same message again (200, duplicate), an older message
   that must not overwrite the newer prices (202, counted as older), and a wrong signature
   (401). The portal lists each delivery and what it did.

## Partner feeds (scheduled sync)
1. `pnpm mock:partners` (port 4010).
2. Sign in as an editor and open `/admin/syncs`. Add:
   - a library from the directory (its slug from `/places/<slug>`), format *library holdings*,
     `http://127.0.0.1:4010/library/holdings`;
   - a new online seller, format *offers feed*, `http://127.0.0.1:4010/seller/offers.json`;
   - a new rental service, format *offers feed*, `http://127.0.0.1:4010/rentals/offers.json`.
3. The worker runs each within a minute, then on its schedule. A second run in the same hour
   gets 304 Not Modified (offers confirmed, nothing rewritten); prices move each hour.

Private addresses such as 127.0.0.1 are accepted only outside production.
