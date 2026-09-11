import { describe, expect, test, mock } from 'bun:test';
import { GoogleCalendarProvider } from '../src/providers/google';
import { MicrosoftGraphProvider } from '../src/providers/microsoft';

describe('GoogleCalendarProvider Advanced Behaviors', () => {
  test('GoogleCalendarProvider normalizes non-UTC offsets to UTC ISO strings', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (url.includes('/events')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'evt_est',
                summary: 'New York Meeting',
                start: { dateTime: '2026-09-15T10:00:00-04:00' }, // EDT is UTC-4
                end: { dateTime: '2026-09-15T11:00:00-04:00' },
              },
              {
                id: 'evt_all_day',
                summary: 'All Day Event',
                start: { date: '2026-09-20' },
                end: { date: '2026-09-20' },
              },
            ],
            nextSyncToken: 'sync_abc',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as any;

    try {
      const provider = new GoogleCalendarProvider({
        clientId: 'g-id',
        clientSecret: 'g-sec',
      });

      const { events, nextSyncToken } = await provider.listEvents('fake-token', 'primary');
      expect(events.length).toBe(2);
      expect(nextSyncToken).toBe('sync_abc');

      // 10:00:00 -04:00 is 14:00:00Z
      expect(events[0].startTime).toBe('2026-09-15T14:00:00.000Z');
      expect(events[0].endTime).toBe('2026-09-15T15:00:00.000Z');

      // All day start is 00:00:00Z and end is 23:59:59Z
      expect(events[1].startTime).toBe('2026-09-20T00:00:00.000Z');
      expect(events[1].endTime).toBe('2026-09-20T23:59:59.000Z');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('GoogleCalendarProvider handles HTTP 410 on syncToken by retrying without syncToken', async () => {
    let callCount = 0;
    const requestedUrls: string[] = [];

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      requestedUrls.push(url.toString());
      callCount++;
      if (callCount === 1) {
        // Return 410 Gone for expired syncToken
        return new Response('Sync token expired', { status: 410 });
      }
      // Second call without syncToken succeeds
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'fresh_evt',
              summary: 'Fresh Sync Event',
              start: { dateTime: '2026-09-15T12:00:00Z' },
              end: { dateTime: '2026-09-15T13:00:00Z' },
            },
          ],
          nextSyncToken: 'new_fresh_token',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    try {
      const provider = new GoogleCalendarProvider({
        clientId: 'g-id',
        clientSecret: 'g-sec',
      });

      const { events, nextSyncToken } = await provider.listEvents('fake-token', 'primary', {
        syncToken: 'expired_token_123',
      });

      expect(callCount).toBe(2);
      expect(requestedUrls[0]).toContain('syncToken=expired_token_123');
      expect(requestedUrls[1]).not.toContain('syncToken');
      expect(events.length).toBe(1);
      expect(events[0].title).toBe('Fresh Sync Event');
      expect(nextSyncToken).toBe('new_fresh_token');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('MicrosoftGraphProvider Advanced Behaviors', () => {
  test('MicrosoftGraphProvider handles pagination via @odata.nextLink', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (url.includes('$skip=1')) {
        return new Response(
          JSON.stringify({
            value: [
              {
                id: 'evt_p2',
                subject: 'Page 2 Event',
                start: { dateTime: '2026-09-15T11:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-09-15T12:00:00', timeZone: 'UTC' },
              },
            ],
            '@odata.deltaLink': 'ms_delta_token_final',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('events?$top=100')) {
        return new Response(
          JSON.stringify({
            value: [
              {
                id: 'evt_p1',
                subject: 'Page 1 Event',
                start: { dateTime: '2026-09-15T09:00:00', timeZone: 'UTC' },
                end: { dateTime: '2026-09-15T10:00:00', timeZone: 'UTC' },
              },
            ],
            '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendars/cal_1/events?$top=100&$skip=1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as any;

    try {
      const provider = new MicrosoftGraphProvider({
        clientId: 'ms-id',
        clientSecret: 'ms-sec',
      });

      const { events, nextSyncToken } = await provider.listEvents('fake-ms-token', 'cal_1');
      expect(events.length).toBe(2);
      expect(events[0].title).toBe('Page 1 Event');
      expect(events[1].title).toBe('Page 2 Event');
      expect(nextSyncToken).toBe('ms_delta_token_final');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test('MicrosoftGraphProvider passes user SMTP email in getSchedule', async () => {
    let capturedBody: any;
    const origFetch = globalThis.fetch;
    // Create JWT with UPN claim
    const header = btoa(JSON.stringify({ alg: 'none' }));
    const payload = btoa(JSON.stringify({ upn: 'test.user@company.com' }));
    const fakeJwt = `${header}.${payload}.signature`;

    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (url.includes('/getSchedule')) {
        capturedBody = JSON.parse(init?.body as string);
        return new Response(
          JSON.stringify({
            value: [
              {
                scheduleId: 'test.user@company.com',
                scheduleItems: [
                  {
                    start: { dateTime: '2026-09-15T10:00:00' },
                    end: { dateTime: '2026-09-15T11:00:00' },
                    status: 'busy',
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as any;

    try {
      const provider = new MicrosoftGraphProvider({
        clientId: 'ms-id',
        clientSecret: 'ms-sec',
      });

      const slots = await provider.getFreeBusy(
        fakeJwt,
        ['calendar_guid_123'],
        '2026-09-15T09:00:00Z',
        '2026-09-15T17:00:00Z'
      );

      expect(capturedBody).toBeDefined();
      expect(capturedBody.schedules).toEqual(['test.user@company.com']);
      expect(slots.length).toBe(1);
      expect(slots[0].start).toBe('2026-09-15T10:00:00Z');
      expect(slots[0].end).toBe('2026-09-15T11:00:00Z');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
