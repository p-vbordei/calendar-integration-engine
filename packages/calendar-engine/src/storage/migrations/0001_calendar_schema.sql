-- Cloudflare D1 Schema Migration for Calendar Integration Engine
-- Version: 0001_calendar_schema.sql

-- 1. Calendar Connections (OAuth credentials and tokens encrypted with AES-256-GCM)
CREATE TABLE IF NOT EXISTS calendar_connections (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL CHECK(provider IN ('google', 'microsoft', 'caldav', 'mock')),
    account_email TEXT NOT NULL,
    encrypted_access_token TEXT NOT NULL,
    encrypted_refresh_token TEXT,
    expires_at INTEGER NOT NULL,
    scopes TEXT NOT NULL, -- JSON array of strings
    metadata TEXT,        -- JSON object
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_connections_user_id ON calendar_connections(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connections_user_provider ON calendar_connections(user_id, provider);

-- 2. Calendars
CREATE TABLE IF NOT EXISTS calendars (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    external_id TEXT NOT NULL,
    name TEXT NOT NULL,
    is_primary INTEGER NOT NULL DEFAULT 0,
    time_zone TEXT NOT NULL DEFAULT 'UTC',
    color TEXT,
    read_only INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_calendars_conn_id ON calendars(connection_id);

-- 3. Cached Calendar Events
CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL,
    external_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    start_time TEXT NOT NULL, -- ISO 8601 UTC
    end_time TEXT NOT NULL,   -- ISO 8601 UTC
    is_all_day INTEGER NOT NULL DEFAULT 0,
    location TEXT,
    conference_url TEXT,
    organizer_email TEXT,
    attendees TEXT,           -- JSON array
    rrule TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed',
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(calendar_id) REFERENCES calendars(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_events_calendar_id ON calendar_events(calendar_id);
CREATE INDEX IF NOT EXISTS idx_events_time_range ON calendar_events(calendar_id, start_time, end_time);

-- 4. Meeting Agendas (EOS L10, 1-on-1, Standups)
CREATE TABLE IF NOT EXISTS meeting_agendas (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event_id TEXT,
    title TEXT NOT NULL,
    meeting_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned',
    current_section_index INTEGER NOT NULL DEFAULT 0,
    sections TEXT NOT NULL,      -- JSON array of AgendaSection
    ratings TEXT,               -- JSON array of MeetingRating
    general_notes TEXT,
    started_at INTEGER,
    completed_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agendas_user_id ON meeting_agendas(user_id);

-- 5. Meeting Action Items (To-Dos generated during meetings)
CREATE TABLE IF NOT EXISTS meeting_action_items (
    id TEXT PRIMARY KEY,
    agenda_id TEXT NOT NULL,
    task TEXT NOT NULL,
    assignee_email TEXT,
    assignee_name TEXT,
    due_date TEXT,
    is_completed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(agenda_id) REFERENCES meeting_agendas(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_action_items_agenda ON meeting_action_items(agenda_id);

-- 6. Webhook Subscriptions (Google push, Microsoft Graph subscriptions)
CREATE TABLE IF NOT EXISTS webhook_subscriptions (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL,
    calendar_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    resource_id TEXT,
    expiration INTEGER NOT NULL,
    sync_token TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY(connection_id) REFERENCES calendar_connections(id) ON DELETE CASCADE
);
