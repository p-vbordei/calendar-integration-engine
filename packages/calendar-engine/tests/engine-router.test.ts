import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createCalendarEngine } from '../src/index';
import { createCalendarRouter } from '../src/router/hono-router';

describe('CalendarEngine & Hono Sub-Router End-to-End', () => {
  const engine = createCalendarEngine({
    encryptionSecret: 'test-secret-key-32-bytes-long!!',
    enableMock: true,
  });

  const app = new Hono();
  app.route('/calendar', createCalendarRouter({ engine }));

  test('GET /calendar/health returns 200 ok', async () => {
    const res = await app.request('/calendar/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.status).toBe('ok');
  });

  test('OAuth flow with mock provider creates connection and initial calendar', async () => {
    // 1. Get OAuth login URL
    const loginRes = await app.request('/calendar/auth/mock/login?userId=usr_1&format=json');
    expect(loginRes.status).toBe(200);
    const { url } = (await loginRes.json()) as any;
    expect(url).toContain('code=mock_auth_code');

    // 2. Call OAuth callback with code and state
    const authUrl = new URL(url);
    const code = authUrl.searchParams.get('code')!;
    const state = authUrl.searchParams.get('state')!;

    const callbackRes = await app.request(`/calendar/auth/callback?code=${code}&state=${state}`);
    expect(callbackRes.status).toBe(200);
    const cbData = (await callbackRes.json()) as any;
    expect(cbData.success).toBe(true);
    expect(cbData.connection.provider).toBe('mock');

    // 3. List connections
    const connsRes = await app.request('/calendar/connections?userId=usr_1');
    expect(connsRes.status).toBe(200);
    const connsData = (await connsRes.json()) as any;
    expect(connsData.connections.length).toBe(1);
    expect(connsData.connections[0].accountEmail).toBe('user@example.com');
  });

  test('Event creation and sync via router', async () => {
    // 1. Get the calendar associated with the connection
    const connsRes = await app.request('/calendar/connections?userId=usr_1');
    const connsData = (await connsRes.json()) as any;
    const connId = connsData.connections[0].id;

    const calsRes = await app.request(`/calendar/calendars?connectionId=${connId}`);
    const { calendars } = (await calsRes.json()) as any;
    const targetCalId = calendars[0].id;

    // 2. Create an event
    const createEvtRes = await app.request('/calendar/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        calendarId: targetCalId,
        title: 'Strategy Session',
        startTime: '2026-09-15T10:00:00.000Z',
        endTime: '2026-09-15T11:00:00.000Z',
        createConference: true,
      }),
    });

    expect(createEvtRes.status).toBe(201);
    const evtData = (await createEvtRes.json()) as any;
    expect(evtData.event.title).toBe('Strategy Session');
    expect(evtData.event.conferenceUrl).toContain('https://meet.google.com/mock-');

    // 3. Query events
    const listRes = await app.request(`/calendar/events?calendarId=${targetCalId}`);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as any;
    expect(listData.events.length).toBeGreaterThanOrEqual(1);
  });

  test('POST /calendar/availability calculates free slots', async () => {
    const availRes = await app.request('/calendar/availability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        startRange: '2026-09-15T09:00:00.000Z',
        endRange: '2026-09-15T13:00:00.000Z',
        slotDurationMinutes: 60,
        workingHours: [
          {
            dayOfWeek: 2,
            startHour: 9,
            startMinute: 0,
            endHour: 13,
            endMinute: 0,
          },
        ],
        busySlots: [
          {
            start: '2026-09-15T10:00:00.000Z',
            end: '2026-09-15T11:00:00.000Z',
          },
        ],
      }),
    });

    expect(availRes.status).toBe(200);
    const data = (await availRes.json()) as any;
    expect(data.count).toBe(3); // 9-10, 11-12, 12-13
  });

  test('EOS L10 Meeting lifecycle and summary via router', async () => {
    // 1. Create EOS L10 Agenda
    const createAgendaRes = await app.request('/calendar/meetings/agendas?userId=usr_1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Product Leadership L10',
        meetingType: 'l10',
      }),
    });

    expect(createAgendaRes.status).toBe(201);
    const { agenda } = (await createAgendaRes.json()) as any;
    const agendaId = agenda.id;
    expect(agenda.sections.length).toBe(7);

    // 2. Advance section
    const advanceRes = await app.request(`/calendar/meetings/agendas/${agendaId}/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: 'Reviewing KPI scorecard metrics' }),
    });
    expect(advanceRes.status).toBe(200);

    // 3. Add action item
    const actionItemRes = await app.request(`/calendar/meetings/agendas/${agendaId}/action-items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'Setup D1 database in staging Cloudflare account',
        assigneeName: 'Vlad',
        dueDate: '2026-09-20',
      }),
    });
    expect(actionItemRes.status).toBe(201);

    // 4. Rate meeting
    const rateRes = await app.request(`/calendar/meetings/agendas/${agendaId}/ratings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attendeeEmail: 'vlad@example.com',
        score: 10,
      }),
    });
    expect(rateRes.status).toBe(200);

    // 5. Complete meeting
    const completeRes = await app.request(`/calendar/meetings/agendas/${agendaId}/complete`, {
      method: 'POST',
    });
    expect(completeRes.status).toBe(200);

    // 6. Get HTML summary
    const summaryRes = await app.request(`/calendar/meetings/agendas/${agendaId}/summary?format=html`);
    expect(summaryRes.status).toBe(200);
    const html = await summaryRes.text();
    expect(html).toContain('Product Leadership L10');
    expect(html).toContain('Setup D1 database in staging Cloudflare account');
    expect(html).toContain('10 / 10');
  });

  test('POST /calendar/meetings/agendas/:id/start transitions agenda to in_progress', async () => {
    const createRes = await app.request('/calendar/meetings/agendas?userId=usr_1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Sprint Planning',
        meetingType: 'l10',
      }),
    });
    const { agenda } = (await createRes.json()) as any;
    expect(agenda.status).toBe('planned');

    const startRes = await app.request(`/calendar/meetings/agendas/${agenda.id}/start`, {
      method: 'POST',
    });
    expect(startRes.status).toBe(200);
    const started = (await startRes.json()) as any;
    expect(started.agenda.status).toBe('in_progress');
    expect(started.agenda.startedAt).toBeDefined();
    expect(started.agenda.sections[0].startedAt).toBeDefined();
  });

  test('PATCH /events/:id and DELETE /events/:id via router and engine', async () => {
    const connsRes = await app.request('/calendar/connections?userId=usr_1');
    const connsData = (await connsRes.json()) as any;
    const connId = connsData.connections[0].id;
    const calsRes = await app.request(`/calendar/calendars?connectionId=${connId}`);
    const { calendars } = (await calsRes.json()) as any;
    const targetCalId = calendars[0].id;

    // Create event
    const createRes = await app.request('/calendar/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        calendarId: targetCalId,
        title: 'Initial Event Title',
        startTime: '2026-09-15T14:00:00.000Z',
        endTime: '2026-09-15T15:00:00.000Z',
      }),
    });
    expect(createRes.status).toBe(201);
    const { event } = (await createRes.json()) as any;

    // PATCH event
    const patchRes = await app.request(`/calendar/events/${event.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Updated Event Title',
        location: 'Room 404',
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchedData = (await patchRes.json()) as any;
    expect(patchedData.event.title).toBe('Updated Event Title');
    expect(patchedData.event.location).toBe('Room 404');

    // Verify in repository
    const stored = await engine.repository.getEventById(event.id);
    expect(stored?.title).toBe('Updated Event Title');

    // DELETE event
    const delRes = await app.request(`/calendar/events/${event.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);

    const afterDel = await engine.repository.getEventById(event.id);
    expect(afterDel).toBeNull();
  });

  test('Router basePath option mounts cleanly without outer app.route prefix', async () => {
    const standaloneRouter = createCalendarRouter({
      engine,
      basePath: '/api/calendar',
    });

    const testApp = new Hono();
    testApp.all('/api/calendar/*', (c) => {
      let executionCtx: any;
      try {
        executionCtx = c.executionCtx;
      } catch {
        executionCtx = undefined;
      }
      return standaloneRouter.fetch(c.req.raw, c.env, executionCtx);
    });

    const res = await testApp.request('/api/calendar/health');
    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.status).toBe('ok');

    // Also test root endpoint on basePath
    const rootRes = await testApp.request('/api/calendar');
    expect(rootRes.status).toBe(200);
    const rootData = (await rootRes.json()) as any;
    expect(rootData.status).toBe('ok');
  });

  test('OAuth callback decodes redirectUri from state query parameter', async () => {
    const { decodeOAuthState } = await import('../src/crypto/token-crypto');
    const customRedirect = 'https://app.example.com/custom/callback';
    const authUrlStr = await engine.getAuthorizationUrl({
      provider: 'mock',
      userId: 'usr_oauth_test',
      redirectUri: customRedirect,
    });

    const authUrl = new URL(authUrlStr);
    const code = authUrl.searchParams.get('code')!;
    const state = authUrl.searchParams.get('state')!;

    // Verify state contains redirectUri
    const decodedState = decodeOAuthState(state);
    expect(decodedState.redirectUri).toBe(customRedirect);

    // Call callback without explicit redirectUri query parameter: router should decode from state
    const callbackRes = await app.request(`/calendar/auth/callback?code=${code}&state=${state}`);
    expect(callbackRes.status).toBe(200);
    const data = (await callbackRes.json()) as any;
    expect(data.success).toBe(true);
    expect(data.connection.userId).toBe('usr_oauth_test');
  });

  test('MemoryCalendarRepository cascade deletes events on connection delete', async () => {
    const conn = await engine.repository.getConnectionByUserAndProvider('usr_1', 'mock');
    expect(conn).not.toBeNull();
    const cals = await engine.repository.listCalendarsByConnection(conn!.id);
    expect(cals.length).toBeGreaterThanOrEqual(1);

    // Create an event in this calendar
    await engine.createEvent({
      calendarId: cals[0].id,
      title: 'Event to be cascaded',
      startTime: '2026-09-15T16:00:00.000Z',
      endTime: '2026-09-15T17:00:00.000Z',
    });

    const eventsBefore = await engine.repository.listEventsByCalendar(cals[0].id);
    expect(eventsBefore.length).toBeGreaterThanOrEqual(1);

    // Delete connection
    await engine.repository.deleteConnection(conn!.id);

    // Calendar should be deleted
    const calsAfter = await engine.repository.listCalendarsByConnection(conn!.id);
    expect(calsAfter.length).toBe(0);

    // Events should be deleted
    const eventsAfter = await engine.repository.listEventsByCalendar(cals[0].id);
    expect(eventsAfter.length).toBe(0);
  });
});
