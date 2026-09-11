import type { CalendarProvider, CalendarRepository } from './core/interfaces';
import type {
  AvailabilityQuery,
  Calendar,
  CalendarConnection,
  CalendarEvent,
  CreateEventInput,
  MeetingActionItem,
  MeetingAgenda,
  MeetingSummary,
  MeetingType,
  ProviderType,
  TimeSlot,
} from './core/types';
import { calculateFreeSlots, intersectAvailabilities } from './availability/slot-calculator';
import { encodeOAuthState, decodeOAuthState } from './crypto/token-crypto';
import { AgendaEngine } from './meetings/agenda-engine';
import { GoogleCalendarProvider } from './providers/google';
import { MicrosoftGraphProvider } from './providers/microsoft';
import { MockCalendarProvider } from './providers/mock';

export interface CalendarEngineOptions {
  repository: CalendarRepository;
  providers?: {
    google?: CalendarProvider;
    microsoft?: CalendarProvider;
    mock?: CalendarProvider;
    [key: string]: CalendarProvider | undefined;
  };
}

export class CalendarEngine {
  readonly repository: CalendarRepository;
  private providers: Map<ProviderType, CalendarProvider> = new Map();

  constructor(options: CalendarEngineOptions) {
    this.repository = options.repository;

    // Register provided or default mock provider
    if (options.providers?.google) this.providers.set('google', options.providers.google);
    if (options.providers?.microsoft) this.providers.set('microsoft', options.providers.microsoft);
    if (options.providers?.mock) {
      this.providers.set('mock', options.providers.mock);
    } else {
      this.providers.set('mock', new MockCalendarProvider());
    }
  }

  registerProvider(provider: CalendarProvider) {
    this.providers.set(provider.providerType, provider);
  }

  getProvider(type: ProviderType): CalendarProvider {
    const p = this.providers.get(type);
    if (!p) {
      throw new Error(`Calendar provider '${type}' is not configured.`);
    }
    return p;
  }

  // ---------------------------------------------------------------------------
  // OAuth Flow
  // ---------------------------------------------------------------------------

  async getAuthorizationUrl(params: {
    provider: ProviderType;
    userId: string;
    redirectUri: string;
    scopes?: string[];
  }): Promise<string> {
    const prov = this.getProvider(params.provider);
    const state = encodeOAuthState({
      userId: params.userId,
      provider: params.provider,
      redirectUri: params.redirectUri,
      nonce: crypto.randomUUID(),
    });
    return prov.getAuthUrl({ state, redirectUri: params.redirectUri, scopes: params.scopes });
  }

  async handleOAuthCallback(params: {
    code: string;
    state: string;
    redirectUri?: string;
  }): Promise<CalendarConnection> {
    let stateData: { userId: string; provider: ProviderType; redirectUri?: string };
    try {
      stateData = decodeOAuthState(params.state);
    } catch {
      throw new Error('Invalid OAuth state parameter');
    }

    const redirectUri = params.redirectUri || stateData.redirectUri;
    if (!redirectUri) {
      throw new Error('redirectUri is required in callback parameters or state');
    }

    const prov = this.getProvider(stateData.provider);
    const tokenResult = await prov.exchangeCode({
      code: params.code,
      redirectUri,
    });

    const now = Date.now();
    const conn: CalendarConnection = {
      id: `conn_${stateData.provider}_${stateData.userId}`,
      userId: stateData.userId,
      provider: stateData.provider,
      accountEmail: tokenResult.accountEmail,
      accessToken: tokenResult.accessToken,
      refreshToken: tokenResult.refreshToken,
      expiresAt: Math.floor(now / 1000) + tokenResult.expiresIn,
      scopes: tokenResult.scopes,
      metadata: tokenResult.metadata,
      createdAt: now,
      updatedAt: now,
    };

    await this.repository.saveConnection(conn);

    // Initial sync of calendars
    await this.syncCalendars(conn.id);

    return conn;
  }

  /**
   * Retrieves a valid access token for a connection, automatically refreshing if expired
   */
  async getValidAccessToken(connectionId: string): Promise<string> {
    const conn = await this.repository.getConnectionById(connectionId);
    if (!conn) {
      throw new Error(`Calendar connection '${connectionId}' not found.`);
    }

    const nowSeconds = Math.floor(Date.now() / 1000);
    // If token has at least 60 seconds of validity remaining, return it
    if (conn.expiresAt > nowSeconds + 60) {
      return conn.accessToken;
    }

    if (!conn.refreshToken) {
      throw new Error(`Access token expired and no refresh token available for connection '${connectionId}'`);
    }

    const prov = this.getProvider(conn.provider);
    const refreshed = await prov.refreshToken(conn.refreshToken);

    const updated: CalendarConnection = {
      ...conn,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken || conn.refreshToken,
      expiresAt: nowSeconds + refreshed.expiresIn,
      updatedAt: Date.now(),
    };

    await this.repository.saveConnection(updated);
    return updated.accessToken;
  }

  // ---------------------------------------------------------------------------
  // Calendar Synchronization & Management
  // ---------------------------------------------------------------------------

  async syncCalendars(connectionId: string): Promise<Calendar[]> {
    const conn = await this.repository.getConnectionById(connectionId);
    if (!conn) throw new Error(`Connection ${connectionId} not found`);

    const token = await this.getValidAccessToken(connectionId);
    const prov = this.getProvider(conn.provider);
    const remoteCals = await prov.listCalendars(token, connectionId);

    await this.repository.saveCalendars(remoteCals);
    return remoteCals;
  }

  async syncEvents(calendarId: string, options?: { timeMin?: string; timeMax?: string }): Promise<CalendarEvent[]> {
    const cal = await this.repository.getCalendarById(calendarId);
    if (!cal) throw new Error(`Calendar ${calendarId} not found`);

    const conn = await this.repository.getConnectionById(cal.connectionId);
    if (!conn) throw new Error(`Connection ${cal.connectionId} not found`);

    const token = await this.getValidAccessToken(conn.id);
    const prov = this.getProvider(conn.provider);

    const { events } = await prov.listEvents(token, cal.externalId, options);
    // Assign local calendarId to each event
    const mappedEvents = events.map((e) => ({
      ...e,
      calendarId,
    }));

    await this.repository.saveEvents(mappedEvents);
    return mappedEvents;
  }

  async createEvent(input: CreateEventInput): Promise<CalendarEvent> {
    const cal = await this.repository.getCalendarById(input.calendarId);
    if (!cal) throw new Error(`Calendar ${input.calendarId} not found`);

    const conn = await this.repository.getConnectionById(cal.connectionId);
    if (!conn) throw new Error(`Connection ${cal.connectionId} not found`);

    const token = await this.getValidAccessToken(conn.id);
    const prov = this.getProvider(conn.provider);

    const created = await prov.createEvent(token, cal.externalId, input);
    const eventWithCal = { ...created, calendarId: input.calendarId };
    await this.repository.saveEvents([eventWithCal]);
    return eventWithCal;
  }

  async updateEvent(eventId: string, patch: Partial<CreateEventInput>): Promise<CalendarEvent> {
    const existing = await this.repository.getEventById(eventId);
    if (!existing) throw new Error(`Event ${eventId} not found`);

    const cal = await this.repository.getCalendarById(existing.calendarId);
    if (!cal) throw new Error(`Calendar ${existing.calendarId} not found`);

    const conn = await this.repository.getConnectionById(cal.connectionId);
    if (!conn) throw new Error(`Connection ${cal.connectionId} not found`);

    const token = await this.getValidAccessToken(conn.id);
    const prov = this.getProvider(conn.provider);

    const updated = await prov.updateEvent(token, cal.externalId, existing.externalId, patch);
    const eventWithCal: CalendarEvent = {
      ...updated,
      id: existing.id,
      calendarId: existing.calendarId,
    };
    await this.repository.saveEvents([eventWithCal]);
    return eventWithCal;
  }

  async deleteEvent(eventId: string): Promise<void> {
    const existing = await this.repository.getEventById(eventId);
    if (!existing) throw new Error(`Event ${eventId} not found`);

    const cal = await this.repository.getCalendarById(existing.calendarId);
    if (!cal) throw new Error(`Calendar ${existing.calendarId} not found`);

    const conn = await this.repository.getConnectionById(cal.connectionId);
    if (!conn) throw new Error(`Connection ${cal.connectionId} not found`);

    const token = await this.getValidAccessToken(conn.id);
    const prov = this.getProvider(conn.provider);

    await prov.deleteEvent(token, cal.externalId, existing.externalId);
    await this.repository.deleteEvent(eventId);
  }

  // ---------------------------------------------------------------------------
  // Availability Engine
  // ---------------------------------------------------------------------------

  async getAvailability(query: AvailabilityQuery): Promise<TimeSlot[]> {
    return calculateFreeSlots(query);
  }

  intersectMultipleAvailabilities(attendeeSlots: TimeSlot[][]): TimeSlot[] {
    return intersectAvailabilities(attendeeSlots);
  }

  // ---------------------------------------------------------------------------
  // Meeting & Agenda Engine (Success.co / EOS L10)
  // ---------------------------------------------------------------------------

  async createMeetingAgenda(params: {
    userId: string;
    title: string;
    meetingType: MeetingType;
    eventId?: string;
    customSections?: Array<{ title: string; allocatedMinutes: number }>;
  }): Promise<MeetingAgenda> {
    const agenda = AgendaEngine.createAgenda(params);
    await this.repository.saveAgenda(agenda);
    return agenda;
  }

  async startMeeting(agendaId: string): Promise<MeetingAgenda> {
    const agenda = await this.repository.getAgendaById(agendaId);
    if (!agenda) throw new Error(`Agenda ${agendaId} not found`);

    const started = AgendaEngine.startMeeting(agenda);
    await this.repository.saveAgenda(started);
    return started;
  }

  async advanceMeetingSection(agendaId: string, notes?: string): Promise<MeetingAgenda> {
    const agenda = await this.repository.getAgendaById(agendaId);
    if (!agenda) throw new Error(`Agenda ${agendaId} not found`);

    const updated = AgendaEngine.advanceSection(agenda, notes);
    await this.repository.saveAgenda(updated);
    return updated;
  }

  async addMeetingActionItem(params: {
    agendaId: string;
    task: string;
    assigneeEmail?: string;
    assigneeName?: string;
    dueDate?: string;
  }): Promise<MeetingActionItem> {
    const agenda = await this.repository.getAgendaById(params.agendaId);
    if (!agenda) throw new Error(`Agenda ${params.agendaId} not found`);

    const { updatedAgenda, actionItem } = AgendaEngine.addActionItem(agenda, params);
    await this.repository.saveAgenda(updatedAgenda);
    await this.repository.saveActionItem(actionItem);
    return actionItem;
  }

  async recordMeetingRating(params: {
    agendaId: string;
    attendeeEmail: string;
    score: number;
    feedback?: string;
  }): Promise<MeetingAgenda> {
    const agenda = await this.repository.getAgendaById(params.agendaId);
    if (!agenda) throw new Error(`Agenda ${params.agendaId} not found`);

    const updated = AgendaEngine.recordRating(agenda, params);
    await this.repository.saveAgenda(updated);
    return updated;
  }

  async completeMeeting(agendaId: string): Promise<MeetingAgenda> {
    const agenda = await this.repository.getAgendaById(agendaId);
    if (!agenda) throw new Error(`Agenda ${agendaId} not found`);

    const completed = AgendaEngine.completeMeeting(agenda);
    await this.repository.saveAgenda(completed);
    return completed;
  }

  async generateMeetingSummary(agendaId: string): Promise<MeetingSummary> {
    const agenda = await this.repository.getAgendaById(agendaId);
    if (!agenda) throw new Error(`Agenda ${agendaId} not found`);

    return AgendaEngine.generateSummary(agenda);
  }
}
