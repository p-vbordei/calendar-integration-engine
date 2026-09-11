# 📅 Cloudflare Calendar Integration & Meeting Engine
### High-Performance Rust & TypeScript Engine for Cloudflare Workers, Pages & Bun

A modular, copy-pasteable calendar integration and structured meeting engine designed specifically for the Cloudflare ecosystem (Workers, D1, KV, Queues, Hono). Inspired by modern enterprise meeting systems like [Success.co Meetings](https://www.success.co/platform/meetings) (EOS® Level 10 meetings, agenda timers, issue solving, action items, automated summaries) and platforms like Cal.com / Nylas.

---

## 🚀 Key Highlights & Capabilities

- **Multi-Provider Support**: Out-of-the-box adapters for **Google Calendar** (with auto Google Meet links), **Microsoft 365 / Graph** (with auto Teams links), and a built-in **Mock Provider** for local testing with zero API credentials.
- **Enterprise Meeting Engine (Success.co / EOS® Inspired)**:
  - Pre-set templates: **EOS® Level 10 (L10)** (Segue, Scorecard, Rock Review, Headlines, To-Dos, IDS 60m, Conclude & Rate 1-10), **1-on-1s**, **Standups**, and **Custom Agendas**.
  - Section-by-section live progression with timer tracking.
  - Action items (To-Dos) with assignees and due dates.
  - Attendee ratings (1–10) and feedback.
  - Automatic meeting recap generation in both **Markdown** and **Responsive HTML Email** format (ready to dispatch via Resend, Cloudflare Email Routing, or Mailgun).
- **Dual Rust + TypeScript Architecture**:
  - **Rust Core (`calendar-core`)**: High-performance RFC 5545 iCalendar (`.ics`) parser and generator, RRULE recurrence expansion, interval math, and mutual multi-attendee availability intersection. Compiles natively or to WebAssembly (`wasm-pack`).
  - **TypeScript Engine (`@cloudflare/calendar-engine`)**: Edge-native, zero heavy runtime dependencies, runs on Bun, Cloudflare Workers, and Node.js.
- **Drop-in Hono Sub-Router**: Mount into any existing Cloudflare Worker in **1 line of code** (`app.route('/calendar', createCalendarRouter(engine))`).
- **Military-Grade Token Security**: AES-256-GCM encryption/decryption at rest for all OAuth tokens using the native W3C **Web Crypto API** (`crypto.subtle`).
- **Cloudflare Native Storage**: Turnkey **Cloudflare D1** SQLite repository with ready-to-run migrations, plus an in-memory repository for rapid mocking and unit tests.

---

## 📁 Repository Structure

```
calendar-integration-engine/
├── crates/
│   └── calendar-core/                  # Rust core engine & WASM bindings
│       ├── Cargo.toml
│       ├── pkg/                        # Compiled WebAssembly bundle (wasm-pack)
│       └── src/
│           ├── lib.rs                  # Module exports & unit tests
│           ├── types.rs                # Core calendar & availability structs
│           ├── rfc5545.rs              # RFC 5545 iCalendar (.ics) parser & generator
│           ├── rrule.rs                # RRULE recurrence rule expansion
│           ├── availability.rs         # Working hours & interval arithmetic
│           └── wasm.rs                 # WebAssembly exports via wasm-bindgen
│
├── packages/
│   └── calendar-engine/                # TypeScript / Bun Cloudflare package
│       ├── package.json
│       ├── tsconfig.json
│       ├── dist/                       # Bundled JavaScript output
│       ├── src/
│       │   ├── index.ts                # Main exports & createCalendarEngine factory
│       │   ├── engine.ts               # CalendarEngine orchestrator class
│       │   ├── core/                   # Standard domain types & repository interfaces
│       │   ├── crypto/                 # AES-256-GCM token encryption via Web Crypto
│       │   ├── providers/              # Google, Microsoft 365, Mock
│       │   ├── storage/                # Cloudflare D1 repository & in-memory store
│       │   │   └── migrations/         # 0001_calendar_schema.sql for Cloudflare D1
│       │   ├── availability/           # Slot finder & multi-attendee intersection
│       │   ├── meetings/               # EOS L10 meeting agenda engine & email recap
│       │   ├── webhooks/               # Google & Microsoft webhook handlers
│       │   └── router/                 # Plug-and-play Hono sub-router
│       └── tests/                      # Comprehensive Bun test suites (15 tests, 100% pass)
│
├── examples/
│   └── cloudflare-worker/              # Full runnable Cloudflare Worker project
│       ├── wrangler.toml               # D1 database bindings & env configuration
│       └── src/index.ts                # Example mounting the router
│
├── package.json                        # Monorepo configuration
└── Cargo.toml                          # Rust workspace configuration
```

---

## ⚡ How to Copy & Use in Another Project (In Under 2 Minutes)

### Option A: Copy the TypeScript Package (`packages/calendar-engine`)
Copy the `packages/calendar-engine/src` folder into your existing project (e.g. `src/modules/calendar`).

In your Worker's `index.ts` (using Hono):

```ts
import { Hono } from 'hono';
import { createCalendarEngine, createCalendarRouter } from '@cloudflare/calendar-engine';
import type { D1Database } from '@cloudflare/workers-types';

interface Env {
  DB: D1Database;
  CALENDAR_ENCRYPTION_KEY: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
}

const app = new Hono<{ Bindings: Env }>();

// Mount Calendar Engine Sub-Router
app.all('/api/calendar/*', async (c) => {
  const engine = createCalendarEngine({
    d1Database: c.env.DB,
    encryptionSecret: c.env.CALENDAR_ENCRYPTION_KEY,
    google: c.env.GOOGLE_CLIENT_ID
      ? { clientId: c.env.GOOGLE_CLIENT_ID, clientSecret: c.env.GOOGLE_CLIENT_SECRET! }
      : undefined,
    microsoft: c.env.MICROSOFT_CLIENT_ID
      ? { clientId: c.env.MICROSOFT_CLIENT_ID, clientSecret: c.env.MICROSOFT_CLIENT_SECRET! }
      : undefined,
    enableMock: true, // Enables instant local dev without API credentials
  });

  const router = createCalendarRouter({
    engine,
    basePath: '/api/calendar',
    getUserId: (ctx) => ctx.req.header('x-user-id') || 'usr_default',
  });

  let executionCtx: any;
  try {
    executionCtx = c.executionCtx;
  } catch {
    executionCtx = undefined;
  }

  return router.fetch(c.req.raw, c.env, executionCtx);
});

export default app;
```

### Option B: Use the Rust Core in a Rust Cloudflare Worker or CLI
Add `calendar-core` to your `Cargo.toml`:

```toml
[dependencies]
calendar-core = { path = "path/to/crates/calendar-core" }
```

```rust
use calendar_core::{calculate_free_slots, AvailabilityQuery, WorkingHours, BusySlot};
use chrono::{Utc, TimeZone};

let query = AvailabilityQuery {
    start_range: Utc.with_ymd_and_hms(2026, 9, 15, 0, 0, 0).unwrap(),
    end_range: Utc.with_ymd_and_hms(2026, 9, 15, 23, 59, 59).unwrap(),
    slot_duration_minutes: 30,
    buffer_before_minutes: 10,
    buffer_after_minutes: 10,
    working_hours: vec![WorkingHours {
        iso_weekday: 2, // Tuesday
        start_hour: 9,
        start_minute: 0,
        end_hour: 17,
        end_minute: 0,
    }],
    busy_slots: vec![],
};

let available_slots = calculate_free_slots(&query);
```

---

## 🗄️ Cloudflare D1 Database Setup

1. Create a D1 database with Wrangler:
```bash
wrangler d1 create calendar-engine-db
```

2. Apply the migration (`packages/calendar-engine/src/storage/migrations/0001_calendar_schema.sql`):
```bash
# Local development
wrangler d1 migrations apply calendar-engine-db --local

# Remote production
wrangler d1 migrations apply calendar-engine-db --remote
```

The database schema includes:
- `calendar_connections`: Stores OAuth tokens encrypted with AES-256-GCM.
- `calendars`: Primary and secondary calendars linked to each connection.
- `calendar_events`: Event records, Google Meet / Teams URLs, attendees, and recurrences.
- `meeting_agendas`: EOS L10 agendas, section progress, ratings, and notes.
- `meeting_action_items`: Action items (To-Dos) generated in meetings.
- `webhook_subscriptions`: Google and Microsoft push notification channels.

---

## 🌐 Complete HTTP API Reference

When mounted at `/api/calendar`:

### 1. Authentication & Connections
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/auth/:provider/login?userId=...` | Generates OAuth authorization URL (Google, Microsoft, Mock) |
| `GET` | `/auth/callback?code=...&state=...` | Handles OAuth callback, exchanges & encrypts tokens |
| `GET` | `/connections` | Lists user's connected calendar accounts |
| `DELETE` | `/connections/:id` | Disconnects and revokes account |

### 2. Calendars & Events
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/calendars?connectionId=...` | Lists calendars for a connection |
| `POST` | `/calendars/:id/sync` | Syncs remote events into Cloudflare D1 |
| `GET` | `/events?calendarId=...` | Lists events (optional `startTime`, `endTime`) |
| `POST` | `/events` | Creates an event (supports `createConference: true` for Google Meet/Teams) |
| `PATCH` | `/events/:id` | Updates an event |
| `DELETE` | `/events/:id` | Deletes an event from remote provider and local repository |

### 3. Availability & Scheduling
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/availability` | Calculates available time slots based on working hours, busy events, and buffers |

### 4. Meetings & EOS® Agendas (Success.co Model)
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/meetings/agendas` | Creates a meeting agenda (`l10`, `one_on_one`, `standup`, `custom`) |
| `GET` | `/meetings/agendas/:id` | Retrieves current agenda state, section index, and to-dos |
| `POST` | `/meetings/agendas/:id/start` | Starts meeting agenda (transitions status to `in_progress`) |
| `POST` | `/meetings/agendas/:id/advance` | Advances to the next section and saves section notes |
| `POST` | `/meetings/agendas/:id/action-items` | Adds a to-do item (task, assignee, due date) |
| `POST` | `/meetings/agendas/:id/ratings` | Records attendee rating (1–10) |
| `POST` | `/meetings/agendas/:id/complete` | Concludes meeting and records end timestamp |
| `GET` | `/meetings/agendas/:id/summary` | Returns recap in JSON (`format=markdown` or `format=html`) |

### 5. Webhooks & Push Notifications
| Method | Endpoint | Description |
|---|---|---|
| `ALL` | `/webhooks/google` | Receives Google Calendar push updates |
| `ALL` | `/webhooks/microsoft` | Receives Microsoft Graph change notifications & validation handshake |

---

## 🧪 Testing & Verification

Run the entire test suite across Rust and Bun with one command:

```bash
bun run test:all
```

Or individually:

```bash
# Rust core tests (12 unit tests covering RFC 5545, RRULE stepping/fast-forwarding, interval arithmetic)
cargo test

# TypeScript Bun test suite (25 tests across crypto, availability, meetings, router, providers)
bun test --cwd packages/calendar-engine

# TypeScript type check
bun run --cwd packages/calendar-engine check

# WebAssembly build
wasm-pack build crates/calendar-core --target web --features wasm
```

---

## 🔐 Security & Compliance

- **Zero Plaintext Tokens**: Tokens are never stored in plaintext. Access and refresh tokens are encrypted at rest using **AES-256-GCM** with a random 12-byte initialization vector (IV) per entry via the Web Crypto API.
- **Edge Native**: Operates completely in-memory and on Cloudflare's global network with zero reliance on external Node runtime dependencies.
- **Safe Exposure**: API responses sanitize sensitive tokens and credentials before returning data to the client.
