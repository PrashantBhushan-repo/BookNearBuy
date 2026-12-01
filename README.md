# BookNearBuy

Helps readers in India find a book and get it the nearest, cheapest way. It discovers, compares and
redirects; it does not sell books or take payments.

**Status:** early build. The foundation is in place; features come next.

## Run it locally
Needs Node 24, pnpm 12, uv and Docker Desktop.

```bash
cp .env.example .env && pnpm install
docker compose up -d --wait && pnpm db:migrate
pnpm dev
```

Then open http://localhost:3000.

## Documentation
- [Status and commands](docs/STATUS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Learnings and decisions](docs/LEARNINGS.md)
- [Project context](docs/CONTEXT.md)
