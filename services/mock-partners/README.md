# Mock partner services

Fictional partners for testing ingestion. They talk to BookNearBuy only through its public
interfaces, the way a real partner would.

| Script | Stage | What it does |
|---|---|---|
| `bookstore-webhook.mjs` | N4 | A bookshop's billing system sending signed stock changes |

Library API and affiliate API come in N5.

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
