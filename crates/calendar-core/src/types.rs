use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimeSlot {
    #[serde(alias = "startTime", alias = "start_time")]
    pub start: DateTime<Utc>,
    #[serde(alias = "endTime", alias = "end_time")]
    pub end: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BusySlot {
    #[serde(alias = "startTime", alias = "start_time")]
    pub start: DateTime<Utc>,
    #[serde(alias = "endTime", alias = "end_time")]
    pub end: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkingHours {
    /// 1 = Monday, 2 = Tuesday, ..., 7 = Sunday (ISO weekday)
    #[serde(alias = "iso_weekday", alias = "dayOfWeek", alias = "day_of_week")]
    pub iso_weekday: u32,
    #[serde(alias = "start_hour")]
    pub start_hour: u32,
    #[serde(alias = "start_minute")]
    pub start_minute: u32,
    #[serde(alias = "end_hour")]
    pub end_hour: u32,
    #[serde(alias = "end_minute")]
    pub end_minute: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailabilityQuery {
    #[serde(alias = "start_range")]
    pub start_range: DateTime<Utc>,
    #[serde(alias = "end_range")]
    pub end_range: DateTime<Utc>,
    #[serde(alias = "slot_duration_minutes")]
    pub slot_duration_minutes: u32,
    #[serde(default, alias = "buffer_before_minutes")]
    pub buffer_before_minutes: u32,
    #[serde(default, alias = "buffer_after_minutes")]
    pub buffer_after_minutes: u32,
    #[serde(default, alias = "working_hours")]
    pub working_hours: Vec<WorkingHours>,
    #[serde(default, alias = "busy_slots")]
    pub busy_slots: Vec<BusySlot>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Attendee {
    pub email: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>, // "accepted", "declined", "needsAction", "tentative"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    #[serde(alias = "id", alias = "external_id", alias = "externalId")]
    pub uid: String,
    #[serde(default, alias = "title")]
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(alias = "start_time", alias = "startTime")]
    pub start: DateTime<Utc>,
    #[serde(alias = "end_time", alias = "endTime")]
    pub end: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", alias = "conference_url")]
    pub conference_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", alias = "organizer_email", alias = "organizerEmail")]
    pub organizer: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attendees: Vec<Attendee>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rrule: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<String>, // "CONFIRMED", "CANCELLED", "TENTATIVE"
}
