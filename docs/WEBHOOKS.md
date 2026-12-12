# Sending stock changes to BookNearBuy

For the people who run a bookshop's or library's billing or stock software. Your system sends
us a signed message whenever prices or stock change; families then see current prices and
availability on BookNearBuy. We never sell books or take payment: families come to you.

## 1. Get an address and a secret
The shop signs in at `/provider` and, under **Connect your shop's system**, presses
**Create a webhook address**. It shows:
- the **address**, `https://<site>/api/v1/webhooks/offers/<id>`
- the **signing secret**, `whsec_...`. Keep it private: anyone with it can change the shop's
  prices on BookNearBuy. **Make a new secret** replaces it; the old one stops working at once.

## 2. Send a message
```http
POST <address>
Content-Type: application/json
x-bnb-timestamp: 1765535400
x-bnb-signature: v1=5d41402abc4b2a76b9719d911017c592...

{
  "eventId": "stock-2026-12-12-0001",
  "event": "offers.updated",
  "occurredAt": "2026-12-12T10:30:00+05:30",
  "offers": [
    { "isbn": "9780141365466", "type": "new", "pricePaise": 29900, "copies": 4, "inStock": true },
    { "isbn": "9780544551534", "type": "used", "pricePaise": 12000, "condition": "good" },
    { "isbn": "9789350570050", "type": "rent", "pricePaise": 3000, "rentalDays": 14,
      "depositPaise": 10000 }
  ]
}
```

| Field | Meaning |
|---|---|
| `eventId` | Your own id for this message, up to 100 characters. Sending it again is safe: we ignore the repeat and answer `duplicate`. |
| `event` | `offers.updated` (the only event for now). |
| `occurredAt` | When your data was true, ISO 8601 with a time zone. If we already have newer news about an offer, an older message leaves it alone, so retries and late messages are safe. |
| `offers` | 1 to 500 offers. One offer = one way to get one book at your place. |
| `isbn` | ISBN-13 or ISBN-10, hyphens allowed. |
| `type` | `new`, `used`, `borrow` (library loan) or `rent`. |
| `pricePaise` | Whole paise: ₹299 is `29900`. `0` for a free library loan. |
| `copies`, `inStock` | Optional. Out of stock: send `"inStock": false` (do not just stop mentioning it). |
| `condition` | Needed for `used`: `like-new`, `good` or `fair`. |
| `rentalDays` | Needed for `rent`. `depositPaise` is optional. |
| `note` | Optional, up to 140 characters, shown to families. |
| `url` | Optional. This book on your own website (https://…). Families who tap your website go straight there; a link on another site is ignored and they go to your home page. |

## 3. Sign it
```text
timestamp = current Unix time in seconds, as text
signature = lowercase hex of HMAC-SHA256(key = secret, message = timestamp + "." + raw body)
header      x-bnb-signature: v1=<signature>
```
Sign the exact bytes you send. The timestamp must be within 5 minutes of our clock (keep your
server's time right), so a captured message cannot be replayed later. While you change secrets
you may send two signatures: `v1=<new>, v1=<old>`.

Node.js:
```js
import { createHmac } from 'node:crypto';
const body = JSON.stringify(message);
const timestamp = Math.floor(Date.now() / 1000);
const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
await fetch(address, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-bnb-timestamp': String(timestamp),
    'x-bnb-signature': `v1=${signature}`,
  },
  body,
});
```

## 4. Answers
| Status | Meaning | What to do |
|---|---|---|
| 202 | Accepted; we save it within seconds. | Nothing. |
| 200 | Already received (same `eventId`). | Nothing. |
| 400 | Signed correctly, but a field is wrong; `problems` says which. | Fix and send with a new `eventId`. |
| 401 | Signature missing, wrong or older than 5 minutes. | Check the secret, the clock and that you sign the exact body. |
| 404 | No such address. | Copy it again from the portal. |
| 5xx or no answer | Our side. | Retry with the same `eventId`, waiting longer each time. |

The portal lists your latest messages and what each did: added, updated, older than what we
had, being looked up (a book new to us: send that offer again in a few minutes) or not added.

A test sender lives in `services/mock-partners/bookstore-webhook.mjs`.
