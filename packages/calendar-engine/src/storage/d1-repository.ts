import type { D1Database } from '@cloudflare/workers-types';
import type { CalendarRepository } from '../core/interfaces';
import type {
  Calendar,
  CalendarConnection,
  CalendarEvent,
  MeetingActionItem,
  MeetingAgenda,
  ProviderType,
} from '../core/types';
import { decryptToken, encryptToken } from '../crypto/token-crypto';

export class D1CalendarRepository implements CalendarRepository {
  private db: D1Database;
  private encryptionSecret: string;

  constructor(db: D1Database, encryptionSecret: string) {
    this.db = db;
    this.encryptionSecret = encryptionSecret;
  }

  // ---------------------------------------------------------------------------
  // Connections
  // ---------------------------------------------------------------------------

  async saveConnection(conn: CalendarConnection): Promise<void> {
    const encryptedAccess = await encryptToken(conn.accessToken, this.encryptionSecret);
    const encryptedRefresh = conn.refreshToken
      ? await encryptToken(conn.refreshToken, this.encryptionSecret)
      : null;

    const sql = `
      INSERT INTO calendar_connections (
        id, user_id, provider, account_email, encrypted_access_token,
        encrypted_refresh_token, expires_at, scopes, metadata, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, provider) DO UPDATE SET
        account_email = excluded.account_email,
        encrypted_access_token = excluded.encrypted_access_token,
        encrypted_refresh_token = excluded.encrypted_refresh_token,
        expires_at = excluded.expires_at,
        scopes = excluded.scopes,
        metadata = excluded.metadata,
        updated_at = excluded.updated_at
    `;

    await this.db
      .prepare(sql)
      .bind(
        conn.id,
        conn.userId,
        conn.provider,
        conn.accountEmail,
        encryptedAccess,
        encryptedRefresh,
        conn.expiresAt,
        JSON.stringify(conn.scopes),
        conn.metadata ? JSON.stringify(conn.metadata) : null,
        conn.createdAt,
        conn.updatedAt
      )
      .run();
  }

  async getConnectionById(id: string): Promise<CalendarConnection | null> {
    const row = await this.db
      .prepare('SELECT * FROM calendar_connections WHERE id = ?')
      .bind(id)
      .first<any>();

    if (!row) return null;
    return this.mapConnectionRow(row);
  }

  async getConnectionByUserAndProvider(
    userId: string,
    provider: ProviderType
  ): Promise<CalendarConnection | null> {
    const row = await this.db
      .prepare('SELECT * FROM calendar_connections WHERE user_id = ? AND provider = ?')
      .bind(userId, provider)
      .first<any>();

    if (!row) return null;
    return this.mapConnectionRow(row);
  }

  async listConnectionsByUser(userId: string): Promise<CalendarConnection[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM calendar_connections WHERE user_id = ? ORDER BY created_at DESC')
      .bind(userId)
      .all<any>();

    const out: CalendarConnection[] = [];
    for (const r of results || []) {
      out.push(await this.mapConnectionRow(r));
    }
    return out;
  }

  async deleteConnection(id: string): Promise<void> {
    // Manually cascade delete dependent records in case foreign keys are not enabled in D1
    await this.db
      .prepare('DELETE FROM calendar_events WHERE calendar_id IN (SELECT id FROM calendars WHERE connection_id = ?)')
      .bind(id)
      .run();
    await this.db
      .prepare('DELETE FROM calendars WHERE connection_id = ?')
      .bind(id)
      .run();
    await this.db.prepare('DELETE FROM calendar_connections WHERE id = ?').bind(id).run();
  }

  private async mapConnectionRow(row: any): Promise<CalendarConnection> {
    const accessToken = await decryptToken(row.encrypted_access_token, this.encryptionSecret);
    const refreshToken = row.encrypted_refresh_token
      ? await decryptToken(row.encrypted_refresh_token, this.encryptionSecret)
      : undefined;

    return {
      id: row.id,
      userId: row.user_id,
      provider: row.provider as ProviderType,
      accountEmail: row.account_email,
      accessToken,
      refreshToken,
      expiresAt: row.expires_at,
      scopes: row.scopes ? JSON.parse(row.scopes) : [],
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // ---------------------------------------------------------------------------
  // Calendars
  // ---------------------------------------------------------------------------

  async saveCalendars(cals: Calendar[]): Promise<void> {
    if (cals.length === 0) return;
    const stmts = cals.map((c) =>
      this.db
        .prepare(
          `INSERT INTO calendars (id, connection_id, external_id, name, is_primary, time_zone, color, read_only, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             is_primary = excluded.is_primary,
             time_zone = excluded.time_zone,
             color = excluded.color,
             read_only = excluded.read_only`
        )
        .bind(
          c.id,
          c.connectionId,
          c.externalId,
          c.name,
          c.isPrimary ? 1 : 0,
          c.timeZone,
          c.color || null,
          c.readOnly ? 1 : 0,
          Date.now()
        )
    );

    await this.db.batch(stmts);
  }

  async listCalendarsByConnection(connectionId: string): Promise<Calendar[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM calendars WHERE connection_id = ?')
      .bind(connectionId)
      .all<any>();

    return (results || []).map((r) => ({
      id: r.id,
      connectionId: r.connection_id,
      externalId: r.external_id,
      name: r.name,
      isPrimary: !!r.is_primary,
      timeZone: r.time_zone,
      color: r.color || undefined,
      readOnly: !!r.read_only,
    }));
  }

  async getCalendarById(id: string): Promise<Calendar | null> {
    const r = await this.db
      .prepare('SELECT * FROM calendars WHERE id = ?')
      .bind(id)
      .first<any>();
    if (!r) return null;
    return {
      id: r.id,
      connectionId: r.connection_id,
      externalId: r.external_id,
      name: r.name,
      isPrimary: !!r.is_primary,
      timeZone: r.time_zone,
      color: r.color || undefined,
      readOnly: !!r.read_only,
    };
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  async saveEvents(evts: CalendarEvent[]): Promise<void> {
    if (evts.length === 0) return;
    const now = Date.now();
    const stmts = evts.map((e) =>
      this.db
        .prepare(
          `INSERT INTO calendar_events (
            id, calendar_id, external_id, title, description, start_time, end_time,
            is_all_day, location, conference_url, organizer_email, attendees, rrule, status, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            description = excluded.description,
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            is_all_day = excluded.is_all_day,
            location = excluded.location,
            conference_url = excluded.conference_url,
            organizer_email = excluded.organizer_email,
            attendees = excluded.attendees,
            rrule = excluded.rrule,
            status = excluded.status,
            updated_at = excluded.updated_at`
        )
        .bind(
          e.id,
          e.calendarId,
          e.externalId,
          e.title,
          e.description || null,
          e.startTime,
          e.endTime,
          e.isAllDay ? 1 : 0,
          e.location || null,
          e.conferenceUrl || null,
          e.organizerEmail || null,
          JSON.stringify(e.attendees || []),
          e.rrule || null,
          e.status,
          now
        )
    );

    await this.db.batch(stmts);
  }

  async listEventsByCalendar(
    calendarId: string,
    options?: { startTime?: string; endTime?: string }
  ): Promise<CalendarEvent[]> {
    let sql = 'SELECT * FROM calendar_events WHERE calendar_id = ?';
    const params: any[] = [calendarId];

    if (options?.startTime) {
      sql += ' AND end_time >= ?';
      params.push(options.startTime);
    }
    if (options?.endTime) {
      sql += ' AND start_time <= ?';
      params.push(options.endTime);
    }
    sql += ' ORDER BY start_time ASC';

    const { results } = await this.db.prepare(sql).bind(...params).all<any>();

    return (results || []).map((r) => ({
      id: r.id,
      calendarId: r.calendar_id,
      externalId: r.external_id,
      title: r.title,
      description: r.description || undefined,
      startTime: r.start_time,
      endTime: r.end_time,
      isAllDay: !!r.is_all_day,
      location: r.location || undefined,
      conferenceUrl: r.conference_url || undefined,
      organizerEmail: r.organizer_email || undefined,
      attendees: r.attendees ? JSON.parse(r.attendees) : [],
      rrule: r.rrule || undefined,
      status: r.status as any,
    }));
  }

  async getEventById(id: string): Promise<CalendarEvent | null> {
    const r = await this.db
      .prepare('SELECT * FROM calendar_events WHERE id = ?')
      .bind(id)
      .first<any>();
    if (!r) return null;
    return {
      id: r.id,
      calendarId: r.calendar_id,
      externalId: r.external_id,
      title: r.title,
      description: r.description || undefined,
      startTime: r.start_time,
      endTime: r.end_time,
      isAllDay: !!r.is_all_day,
      location: r.location || undefined,
      conferenceUrl: r.conference_url || undefined,
      organizerEmail: r.organizer_email || undefined,
      attendees: r.attendees ? JSON.parse(r.attendees) : [],
      rrule: r.rrule || undefined,
      status: r.status as any,
    };
  }

  async deleteEvent(id: string): Promise<void> {
    await this.db.prepare('DELETE FROM calendar_events WHERE id = ?').bind(id).run();
  }

  // ---------------------------------------------------------------------------
  // Agendas (EOS L10, 1-on-1, etc.)
  // ---------------------------------------------------------------------------

  async saveAgenda(agenda: MeetingAgenda): Promise<void> {
    const sql = `
      INSERT INTO meeting_agendas (
        id, user_id, event_id, title, meeting_type, status, current_section_index,
        sections, ratings, general_notes, started_at, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        meeting_type = excluded.meeting_type,
        status = excluded.status,
        current_section_index = excluded.current_section_index,
        sections = excluded.sections,
        ratings = excluded.ratings,
        general_notes = excluded.general_notes,
        started_at = excluded.started_at,
        completed_at = excluded.completed_at,
        updated_at = excluded.updated_at
    `;

    await this.db
      .prepare(sql)
      .bind(
        agenda.id,
        agenda.userId,
        agenda.eventId || null,
        agenda.title,
        agenda.meetingType,
        agenda.status,
        agenda.currentSectionIndex,
        JSON.stringify(agenda.sections),
        JSON.stringify(agenda.ratings || []),
        agenda.generalNotes || null,
        agenda.startedAt || null,
        agenda.completedAt || null,
        agenda.createdAt,
        agenda.updatedAt
      )
      .run();
  }

  async getAgendaById(id: string): Promise<MeetingAgenda | null> {
    const r = await this.db
      .prepare('SELECT * FROM meeting_agendas WHERE id = ?')
      .bind(id)
      .first<any>();
    if (!r) return null;

    const actionItems = await this.listActionItemsByAgenda(id);

    return {
      id: r.id,
      userId: r.user_id,
      eventId: r.event_id || undefined,
      title: r.title,
      meetingType: r.meeting_type as any,
      status: r.status as any,
      currentSectionIndex: r.current_section_index,
      sections: JSON.parse(r.sections),
      actionItems,
      ratings: r.ratings ? JSON.parse(r.ratings) : [],
      generalNotes: r.general_notes || undefined,
      startedAt: r.started_at || undefined,
      completedAt: r.completed_at || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async listAgendasByUser(userId: string, options?: { limit?: number }): Promise<MeetingAgenda[]> {
    const limit = options?.limit || 50;
    const { results } = await this.db
      .prepare('SELECT * FROM meeting_agendas WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .bind(userId, limit)
      .all<any>();

    const out: MeetingAgenda[] = [];
    for (const r of results || []) {
      const actionItems = await this.listActionItemsByAgenda(r.id);
      out.push({
        id: r.id,
        userId: r.user_id,
        eventId: r.event_id || undefined,
        title: r.title,
        meetingType: r.meeting_type as any,
        status: r.status as any,
        currentSectionIndex: r.current_section_index,
        sections: JSON.parse(r.sections),
        actionItems,
        ratings: r.ratings ? JSON.parse(r.ratings) : [],
        generalNotes: r.general_notes || undefined,
        startedAt: r.started_at || undefined,
        completedAt: r.completed_at || undefined,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    }
    return out;
  }

  async deleteAgenda(id: string): Promise<void> {
    await this.db.prepare('DELETE FROM meeting_action_items WHERE agenda_id = ?').bind(id).run();
    await this.db.prepare('DELETE FROM meeting_agendas WHERE id = ?').bind(id).run();
  }

  // ---------------------------------------------------------------------------
  // Action Items
  // ---------------------------------------------------------------------------

  async saveActionItem(item: MeetingActionItem): Promise<void> {
    const sql = `
      INSERT INTO meeting_action_items (
        id, agenda_id, task, assignee_email, assignee_name, due_date, is_completed, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        task = excluded.task,
        assignee_email = excluded.assignee_email,
        assignee_name = excluded.assignee_name,
        due_date = excluded.due_date,
        is_completed = excluded.is_completed
    `;

    await this.db
      .prepare(sql)
      .bind(
        item.id,
        item.agendaId,
        item.task,
        item.assigneeEmail || null,
        item.assigneeName || null,
        item.dueDate || null,
        item.isCompleted ? 1 : 0,
        item.createdAt
      )
      .run();
  }

  async listActionItemsByAgenda(agendaId: string): Promise<MeetingActionItem[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM meeting_action_items WHERE agenda_id = ? ORDER BY created_at ASC')
      .bind(agendaId)
      .all<any>();

    return (results || []).map((r) => ({
      id: r.id,
      agendaId: r.agenda_id,
      task: r.task,
      assigneeEmail: r.assignee_email || undefined,
      assigneeName: r.assignee_name || undefined,
      dueDate: r.due_date || undefined,
      isCompleted: !!r.is_completed,
      createdAt: r.created_at,
    }));
  }

  async updateActionItemStatus(id: string, isCompleted: boolean): Promise<void> {
    await this.db
      .prepare('UPDATE meeting_action_items SET is_completed = ? WHERE id = ?')
      .bind(isCompleted ? 1 : 0, id)
      .run();
  }
}
