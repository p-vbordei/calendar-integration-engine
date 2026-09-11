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

// Health root
app.get('/', (c) => {
  return c.json({
    message: 'Welcome to Cloudflare Calendar Integration Engine',
    endpoints: {
      health: '/api/calendar/health',
      authLogin: '/api/calendar/auth/:provider/login?userId=usr_123',
      connections: '/api/calendar/connections',
      calendars: '/api/calendar/calendars?connectionId=conn_123',
      events: '/api/calendar/events?calendarId=cal_123',
      availability: 'POST /api/calendar/availability',
      createMeetingAgenda: 'POST /api/calendar/meetings/agendas',
      advanceMeetingSection: 'POST /api/calendar/meetings/agendas/:id/advance',
      meetingSummary: 'GET /api/calendar/meetings/agendas/:id/summary?format=html',
    },
  });
});

// Mount Calendar Engine Sub-Router
const handleCalendarRequest = async (c: any) => {
  const engine = createCalendarEngine({
    d1Database: c.env.DB,
    encryptionSecret: c.env.CALENDAR_ENCRYPTION_KEY || 'default-fallback-secret-for-development',
    google: c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET
      ? {
          clientId: c.env.GOOGLE_CLIENT_ID,
          clientSecret: c.env.GOOGLE_CLIENT_SECRET,
        }
      : undefined,
    microsoft: c.env.MICROSOFT_CLIENT_ID && c.env.MICROSOFT_CLIENT_SECRET
      ? {
          clientId: c.env.MICROSOFT_CLIENT_ID,
          clientSecret: c.env.MICROSOFT_CLIENT_SECRET,
        }
      : undefined,
    enableMock: true, // Allows mock provider for local development without credentials
  });

  const router = createCalendarRouter({
    engine,
    basePath: '/api/calendar',
    getUserId: (ctx) => ctx.req.header('x-user-id') || ctx.req.query('userId') || 'guest_user',
  });

  // Delegate execution safely handling executionCtx (which throws in Hono if absent)
  let executionCtx: any;
  try {
    executionCtx = c.executionCtx;
  } catch {
    executionCtx = undefined;
  }

  return router.fetch(c.req.raw, c.env, executionCtx);
};

app.all('/api/calendar/*', handleCalendarRequest);
app.all('/api/calendar', handleCalendarRequest);

export default app;
