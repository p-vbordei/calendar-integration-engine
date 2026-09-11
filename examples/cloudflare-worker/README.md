# Example Cloudflare Worker with Calendar Engine

This example demonstrates how to mount the `@cloudflare/calendar-engine` into any Cloudflare Worker.

## Getting Started

### 1. Apply D1 Local Migrations
```bash
wrangler d1 migrations apply calendar-engine-db --local
```

### 2. Run Local Development
```bash
wrangler dev
```

### 3. Deploy to Cloudflare
```bash
wrangler d1 create calendar-engine-db
# Copy the database_id into wrangler.toml
wrangler d1 migrations apply calendar-engine-db --remote
wrangler deploy
```
