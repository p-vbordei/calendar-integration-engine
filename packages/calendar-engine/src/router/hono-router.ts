import { Hono } from 'hono';
import type { CalendarEngine } from '../engine';
import type { AvailabilityQuery, CreateEventInput, MeetingType, ProviderType } from '../core/types';
import { decodeOAuthState } from '../crypto/token-crypto';
import { handleGoogleWebhook, handleMicrosoftWebhook } from '../webhooks/handlers';

export interface CalendarRouterOptions {
  engine: CalendarEngine;
  /**
   * Optional base path prefix for all calendar routes (e.g. '/api/calendar').
   * Defaults to empty string.
   */
  basePath?: string;
  /**
   * Optional helper to extract the current user ID from the Hono Context.
   * Defaults to query param `userId` or header `x-user-id` or `'default_user'`.
   */
  getUserId?: (c: any) => string;
}

export function createCalendarRouter(options: CalendarRouterOptions | CalendarEngine): Hono {
  const engine = 'engine' in options ? options.engine : options;
  let basePath = 'basePath' in options && options.basePath ? options.basePath : '';
  if (basePath.endsWith('/') && basePath.length > 1) {
    basePath = basePath.replace(/\/+$/, '');
  }
  const getUserId =
    'getUserId' in options && options.getUserId
      ? options.getUserId
      : (c: any) => c.req.query('userId') || c.req.header('x-user-id') || 'default_user';

  const router = basePath ? new Hono().basePath(basePath) : new Hono();

  // ---------------------------------------------------------------------------
  // Health & Status
  // ---------------------------------------------------------------------------
  const healthHandler = (c: any) => {
    return c.json({ status: 'ok', engine: 'Cloudflare Calendar Integration Engine v1.0' });
  };
  router.get('/health', healthHandler);
  router.get('/', healthHandler);

  // ---------------------------------------------------------------------------
  // OAuth Routes
  // ---------------------------------------------------------------------------
  router.get('/auth/:provider/login', async (c) => {
    const provider = c.req.param('provider') as ProviderType;
    const userId = getUserId(c);
    const defaultCallbackPath = basePath ? `${basePath.replace(/\/$/, '')}/auth/callback` : '/auth/callback';
    const redirectUri = c.req.query('redirectUri') || new URL(defaultCallbackPath, c.req.url).toString();

    try {
      const url = await engine.getAuthorizationUrl({
        provider,
        userId,
        redirectUri,
      });

      if (c.req.query('format') === 'json') {
        return c.json({ url });
      }
      return c.redirect(url);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.get('/auth/callback', async (c) => {
    const code = c.req.query('code');
    const state = c.req.query('state');

    if (!code || !state) {
      return c.json({ error: 'Missing code or state in OAuth callback' }, 400);
    }

    let stateRedirectUri: string | undefined;
    try {
      const parsed = decodeOAuthState(state);
      if (parsed.redirectUri) {
        stateRedirectUri = parsed.redirectUri;
      }
    } catch {
      // ignore
    }

    const redirectUri =
      c.req.query('redirectUri') ||
      stateRedirectUri ||
      new URL(c.req.url).origin + new URL(c.req.url).pathname;

    try {
      const connection = await engine.handleOAuthCallback({
        code,
        state,
        redirectUri,
      });
      return c.json({ success: true, connection });
    } catch (e: any) {
      return c.json({ error: e.message }, 500);
    }
  });

  // ---------------------------------------------------------------------------
  // Connections
  // ---------------------------------------------------------------------------
  router.get('/connections', async (c) => {
    const userId = getUserId(c);
    const list = await engine.repository.listConnectionsByUser(userId);
    // Return connection metadata without sensitive access tokens
    const safe = list.map((conn) => ({
      id: conn.id,
      userId: conn.userId,
      provider: conn.provider,
      accountEmail: conn.accountEmail,
      expiresAt: conn.expiresAt,
      scopes: conn.scopes,
      createdAt: conn.createdAt,
    }));
    return c.json({ connections: safe });
  });

  router.delete('/connections/:id', async (c) => {
    const id = c.req.param('id');
    await engine.repository.deleteConnection(id);
    return c.json({ success: true });
  });

  // ---------------------------------------------------------------------------
  // Calendars & Events
  // ---------------------------------------------------------------------------
  router.get('/calendars', async (c) => {
    const connectionId = c.req.query('connectionId');
    if (!connectionId) {
      return c.json({ error: 'Missing connectionId query param' }, 400);
    }
    const cals = await engine.repository.listCalendarsByConnection(connectionId);
    return c.json({ calendars: cals });
  });

  router.post('/calendars/:id/sync', async (c) => {
    const calendarId = c.req.param('id');
    const timeMin = c.req.query('timeMin');
    const timeMax = c.req.query('timeMax');

    try {
      const events = await engine.syncEvents(calendarId, { timeMin, timeMax });
      return c.json({ success: true, count: events.length, events });
    } catch (e: any) {
      return c.json({ error: e.message }, 500);
    }
  });

  router.get('/events', async (c) => {
    const calendarId = c.req.query('calendarId');
    if (!calendarId) {
      return c.json({ error: 'Missing calendarId' }, 400);
    }
    const startTime = c.req.query('startTime');
    const endTime = c.req.query('endTime');

    const events = await engine.repository.listEventsByCalendar(calendarId, { startTime, endTime });
    return c.json({ events });
  });

  router.post('/events', async (c) => {
    try {
      const body = await c.req.json<CreateEventInput>();
      const event = await engine.createEvent(body);
      return c.json({ success: true, event }, 201);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.patch('/events/:id', async (c) => {
    const id = c.req.param('id');
    try {
      const body = await c.req.json<Partial<CreateEventInput>>();
      const event = await engine.updateEvent(id, body);
      return c.json({ success: true, event });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.delete('/events/:id', async (c) => {
    const id = c.req.param('id');
    try {
      await engine.deleteEvent(id);
      return c.json({ success: true });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  // ---------------------------------------------------------------------------
  // Availability
  // ---------------------------------------------------------------------------
  router.post('/availability', async (c) => {
    try {
      const query = await c.req.json<AvailabilityQuery>();
      const slots = await engine.getAvailability(query);
      return c.json({ slots, count: slots.length });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  // ---------------------------------------------------------------------------
  // Meetings & Agendas (EOS L10, 1-on-1, etc.)
  // ---------------------------------------------------------------------------
  router.post('/meetings/agendas', async (c) => {
    try {
      const body = await c.req.json<{
        title: string;
        meetingType: MeetingType;
        eventId?: string;
        customSections?: Array<{ title: string; allocatedMinutes: number }>;
      }>();
      const userId = getUserId(c);

      const agenda = await engine.createMeetingAgenda({
        userId,
        title: body.title,
        meetingType: body.meetingType,
        eventId: body.eventId,
        customSections: body.customSections,
      });

      return c.json({ agenda }, 201);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.get('/meetings/agendas/:id', async (c) => {
    const id = c.req.param('id');
    const agenda = await engine.repository.getAgendaById(id);
    if (!agenda) return c.json({ error: 'Agenda not found' }, 404);
    return c.json({ agenda });
  });

  router.post('/meetings/agendas/:id/start', async (c) => {
    const id = c.req.param('id');
    try {
      const started = await engine.startMeeting(id);
      return c.json({ agenda: started });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.post('/meetings/agendas/:id/advance', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json<{ notes?: string }>().catch(() => ({ notes: undefined }));
    try {
      const updated = await engine.advanceMeetingSection(id, body.notes);
      return c.json({ agenda: updated });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.post('/meetings/agendas/:id/action-items', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json<{
      task: string;
      assigneeEmail?: string;
      assigneeName?: string;
      dueDate?: string;
    }>();
    try {
      const item = await engine.addMeetingActionItem({
        agendaId: id,
        task: body.task,
        assigneeEmail: body.assigneeEmail,
        assigneeName: body.assigneeName,
        dueDate: body.dueDate,
      });
      return c.json({ actionItem: item }, 201);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.post('/meetings/agendas/:id/ratings', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json<{
      attendeeEmail: string;
      score: number;
      feedback?: string;
    }>();
    try {
      const updated = await engine.recordMeetingRating({
        agendaId: id,
        attendeeEmail: body.attendeeEmail,
        score: body.score,
        feedback: body.feedback,
      });
      return c.json({ agenda: updated });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.post('/meetings/agendas/:id/complete', async (c) => {
    const id = c.req.param('id');
    try {
      const completed = await engine.completeMeeting(id);
      return c.json({ agenda: completed });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  router.get('/meetings/agendas/:id/summary', async (c) => {
    const id = c.req.param('id');
    try {
      const summary = await engine.generateMeetingSummary(id);
      const format = c.req.query('format');
      if (format === 'html') {
        return c.html(summary.htmlContent);
      }
      if (format === 'markdown') {
        return c.text(summary.markdownContent);
      }
      return c.json({ summary });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  // ---------------------------------------------------------------------------
  // Webhooks
  // ---------------------------------------------------------------------------
  router.all('/webhooks/google', async (c) => {
    const notif = handleGoogleWebhook(c.req.raw.headers);
    if (!notif) return c.text('Ignored', 200);
    // In production, push to Cloudflare Queue or trigger incremental sync
    return c.text('OK', 200);
  });

  router.all('/webhooks/microsoft', async (c) => {
    const url = new URL(c.req.url);
    const bodyText = c.req.method === 'POST' ? await c.req.text() : undefined;
    const { validationResponse } = await handleMicrosoftWebhook(url, bodyText);
    if (validationResponse) {
      return validationResponse;
    }
    return c.text('OK', 200);
  });

  return router;
}
