pub mod availability;
pub mod rfc5545;
pub mod rrule;
pub mod types;
pub mod wasm;

pub use availability::{calculate_free_slots, intersect_slots};
pub use rfc5545::{format_ics_datetime, generate_ics, parse_ics, parse_ics_datetime, parse_ics_duration};
pub use rrule::{expand_recurring_event, ParsedRRule};
pub use types::{
    Attendee, AvailabilityQuery, BusySlot, CalendarEvent, TimeSlot, WorkingHours,
};

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{TimeZone, Utc};

    #[test]
    fn test_ics_generation_and_parsing() {
        let start = Utc.with_ymd_and_hms(2026, 9, 15, 14, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2026, 9, 15, 15, 0, 0).unwrap();

        let event = CalendarEvent {
            uid: "test-event-1234@example.com".to_string(),
            summary: "Quarterly EOS L10 Meeting".to_string(),
            description: Some("Agenda:\n1. Segue (5m)\n2. Scorecard (5m)\n3. IDS (60m)".to_string()),
            start,
            end,
            location: Some("Conference Room A / Remote".to_string()),
            conference_url: Some("https://meet.google.com/abc-defg-hij".to_string()),
            organizer: Some("leader@company.com".to_string()),
            attendees: vec![
                Attendee {
                    email: "alice@company.com".to_string(),
                    name: Some("Alice Smith".to_string()),
                    status: Some("accepted".to_string()),
                    role: Some("REQ-PARTICIPANT".to_string()),
                },
                Attendee {
                    email: "bob@company.com".to_string(),
                    name: Some("Bob Jones".to_string()),
                    status: Some("needs-action".to_string()),
                    role: Some("REQ-PARTICIPANT".to_string()),
                },
            ],
            rrule: Some("FREQ=WEEKLY;BYDAY=TU".to_string()),
            status: Some("CONFIRMED".to_string()),
        };

        let ics = generate_ics(&event);
        assert!(ics.contains("BEGIN:VCALENDAR"));
        assert!(ics.contains("SUMMARY:Quarterly EOS L10 Meeting"));
        assert!(ics.contains("ATTENDEE;ROLE=REQ-PARTICIPANT;CN=Alice Smith;PARTSTAT=ACCEPTED:mailto:alice@company.com"));

        let parsed = parse_ics(&ics).expect("Failed to parse generated ICS");
        assert_eq!(parsed.len(), 1);
        let p = &parsed[0];
        assert_eq!(p.uid, event.uid);
        assert_eq!(p.summary, event.summary);
        assert_eq!(p.start, event.start);
        assert_eq!(p.end, event.end);
        assert_eq!(p.conference_url, event.conference_url);
        assert_eq!(p.attendees.len(), 2);
        assert_eq!(p.attendees[0].email, "alice@company.com");
    }

    #[test]
    fn test_availability_calculation() {
        // Tuesday 2026-09-15 (weekday 2)
        let day_start = Utc.with_ymd_and_hms(2026, 9, 15, 0, 0, 0).unwrap();
        let day_end = Utc.with_ymd_and_hms(2026, 9, 15, 23, 59, 59).unwrap();

        // Working hours: 09:00 - 17:00 (8 hours)
        let working_hours = vec![WorkingHours {
            iso_weekday: 2, // Tuesday
            start_hour: 9,
            start_minute: 0,
            end_hour: 17,
            end_minute: 0,
        }];

        // Busy slot: 11:00 - 12:00
        let busy_slots = vec![BusySlot {
            start: Utc.with_ymd_and_hms(2026, 9, 15, 11, 0, 0).unwrap(),
            end: Utc.with_ymd_and_hms(2026, 9, 15, 12, 0, 0).unwrap(),
            source: Some("Google Calendar".to_string()),
        }];

        let query = AvailabilityQuery {
            start_range: day_start,
            end_range: day_end,
            slot_duration_minutes: 60,
            buffer_before_minutes: 0,
            buffer_after_minutes: 0,
            working_hours,
            busy_slots,
        };

        let slots = calculate_free_slots(&query);

        // Expect 9:00-10:00, 10:00-11:00, 12:00-13:00, 13:00-14:00, 14:00-15:00, 15:00-16:00, 16:00-17:00
        // Total 7 one-hour slots (out of 8, minus the 11-12 busy slot)
        assert_eq!(slots.len(), 7);
        assert_eq!(
            slots[0].start,
            Utc.with_ymd_and_hms(2026, 9, 15, 9, 0, 0).unwrap()
        );
        assert_eq!(
            slots[1].start,
            Utc.with_ymd_and_hms(2026, 9, 15, 10, 0, 0).unwrap()
        );
        assert_eq!(
            slots[2].start,
            Utc.with_ymd_and_hms(2026, 9, 15, 12, 0, 0).unwrap()
        );
    }

    #[test]
    fn test_availability_with_buffers() {
        // Working hours 10:00 - 13:00
        let day_start = Utc.with_ymd_and_hms(2026, 9, 15, 9, 0, 0).unwrap();
        let day_end = Utc.with_ymd_and_hms(2026, 9, 15, 14, 0, 0).unwrap();

        let working_hours = vec![WorkingHours {
            iso_weekday: 2,
            start_hour: 10,
            start_minute: 0,
            end_hour: 13,
            end_minute: 0,
        }];

        // Busy slot: 11:00 - 12:00 with 15-min buffers before and after
        // Blocked: 10:45 - 12:15
        let busy_slots = vec![BusySlot {
            start: Utc.with_ymd_and_hms(2026, 9, 15, 11, 0, 0).unwrap(),
            end: Utc.with_ymd_and_hms(2026, 9, 15, 12, 0, 0).unwrap(),
            source: None,
        }];

        let query = AvailabilityQuery {
            start_range: day_start,
            end_range: day_end,
            slot_duration_minutes: 30,
            buffer_before_minutes: 15,
            buffer_after_minutes: 15,
            working_hours,
            busy_slots,
        };

        let slots = calculate_free_slots(&query);
        // Available: 10:00 - 10:45 -> [10:00-10:30]
        // Available: 12:15 - 13:00 -> [12:15-12:45]
        assert_eq!(slots.len(), 2);
        assert_eq!(
            slots[0].start,
            Utc.with_ymd_and_hms(2026, 9, 15, 10, 0, 0).unwrap()
        );
        assert_eq!(
            slots[0].end,
            Utc.with_ymd_and_hms(2026, 9, 15, 10, 30, 0).unwrap()
        );
        assert_eq!(
            slots[1].start,
            Utc.with_ymd_and_hms(2026, 9, 15, 12, 15, 0).unwrap()
        );
        assert_eq!(
            slots[1].end,
            Utc.with_ymd_and_hms(2026, 9, 15, 12, 45, 0).unwrap()
        );
    }

    #[test]
    fn test_intersect_multiple_participants() {
        let s1 = TimeSlot {
            start: Utc.with_ymd_and_hms(2026, 9, 15, 10, 0, 0).unwrap(),
            end: Utc.with_ymd_and_hms(2026, 9, 15, 10, 30, 0).unwrap(),
        };
        let s2 = TimeSlot {
            start: Utc.with_ymd_and_hms(2026, 9, 15, 10, 30, 0).unwrap(),
            end: Utc.with_ymd_and_hms(2026, 9, 15, 11, 0, 0).unwrap(),
        };
        let s3 = TimeSlot {
            start: Utc.with_ymd_and_hms(2026, 9, 15, 14, 0, 0).unwrap(),
            end: Utc.with_ymd_and_hms(2026, 9, 15, 14, 30, 0).unwrap(),
        };

        let user_a = vec![s1.clone(), s2.clone(), s3.clone()];
        let user_b = vec![s1.clone(), s3.clone()];
        let user_c = vec![s1.clone(), s2.clone()];

        let common = intersect_slots(&[user_a, user_b, user_c]);
        assert_eq!(common.len(), 1);
        assert_eq!(common[0], s1);
    }

    #[test]
    fn test_rrule_expansion() {
        let start = Utc.with_ymd_and_hms(2026, 9, 1, 10, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2026, 9, 1, 11, 0, 0).unwrap();

        let event = CalendarEvent {
            uid: "daily-standup".to_string(),
            summary: "Daily Standup".to_string(),
            description: None,
            start,
            end,
            location: None,
            conference_url: None,
            organizer: None,
            attendees: Vec::new(),
            rrule: Some("FREQ=DAILY;COUNT=5".to_string()),
            status: Some("CONFIRMED".to_string()),
        };

        let range_start = Utc.with_ymd_and_hms(2026, 9, 1, 0, 0, 0).unwrap();
        let range_end = Utc.with_ymd_and_hms(2026, 9, 10, 0, 0, 0).unwrap();

        let instances = expand_recurring_event(&event, range_start, range_end, 10);
        assert_eq!(instances.len(), 5);
        assert_eq!(instances[0].start, start);
        assert_eq!(
            instances[1].start,
            start + chrono::Duration::days(1)
        );
        assert_eq!(
            instances[4].start,
            start + chrono::Duration::days(4)
        );
    }

    #[test]
    fn test_rfc5545_edge_cases() {
        let ics = "BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
BEGIN:VEVENT\r\n\
UID:no-summary-test\r\n\
DTSTART:20260915T100000Z\r\n\
DURATION:PT1H30M\r\n\
ORGANIZER:MAILTO:BOSS@EXAMPLE.COM\r\n\
ATTENDEE;ROLE=REQ-PARTICIPANT:MailTo:worker@example.com\r\n\
END:VEVENT\r\n\
END:VCALENDAR";

        let events = parse_ics(ics).expect("should parse");
        assert_eq!(events.len(), 1);
        let ev = &events[0];
        assert_eq!(ev.uid, "no-summary-test");
        assert_eq!(ev.summary, ""); // optional summary defaults to empty string
        assert_eq!(ev.organizer, Some("BOSS@EXAMPLE.COM".to_string()));
        assert_eq!(ev.attendees.len(), 1);
        assert_eq!(ev.attendees[0].email, "worker@example.com");
        // Start: 2026-09-15 10:00:00, Duration: 1h30m -> End: 2026-09-15 11:30:00
        let expected_start = Utc.with_ymd_and_hms(2026, 9, 15, 10, 0, 0).unwrap();
        let expected_end = Utc.with_ymd_and_hms(2026, 9, 15, 11, 30, 0).unwrap();
        assert_eq!(ev.start, expected_start);
        assert_eq!(ev.end, expected_end);
    }

    #[test]
    fn test_rrule_weekly_stepping_with_interval() {
        // 2026-09-07 is a Monday
        let start = Utc.with_ymd_and_hms(2026, 9, 7, 10, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2026, 9, 7, 11, 0, 0).unwrap();

        let event = CalendarEvent {
            uid: "biweekly-sync".to_string(),
            summary: "Biweekly Sync".to_string(),
            description: None,
            start,
            end,
            location: None,
            conference_url: None,
            organizer: None,
            attendees: Vec::new(),
            rrule: Some("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE".to_string()),
            status: Some("CONFIRMED".to_string()),
        };

        // Query covers 4 weeks
        let range_start = Utc.with_ymd_and_hms(2026, 9, 1, 0, 0, 0).unwrap();
        let range_end = Utc.with_ymd_and_hms(2026, 10, 1, 0, 0, 0).unwrap();

        let instances = expand_recurring_event(&event, range_start, range_end, 20);
        // Week 1 (starting Sep 7): Mon Sep 7, Wed Sep 9
        // Week 2 (starting Sep 14): SKIPPED
        // Week 3 (starting Sep 21): Mon Sep 21, Wed Sep 23
        // Week 4 (starting Sep 28): SKIPPED
        assert_eq!(instances.len(), 4);
        assert_eq!(instances[0].start, Utc.with_ymd_and_hms(2026, 9, 7, 10, 0, 0).unwrap());
        assert_eq!(instances[1].start, Utc.with_ymd_and_hms(2026, 9, 9, 10, 0, 0).unwrap());
        assert_eq!(instances[2].start, Utc.with_ymd_and_hms(2026, 9, 21, 10, 0, 0).unwrap());
        assert_eq!(instances[3].start, Utc.with_ymd_and_hms(2026, 9, 23, 10, 0, 0).unwrap());
    }

    #[test]
    fn test_rrule_fast_forward() {
        // Event started in 2020
        let start = Utc.with_ymd_and_hms(2020, 1, 6, 9, 0, 0).unwrap(); // Monday
        let end = Utc.with_ymd_and_hms(2020, 1, 6, 10, 0, 0).unwrap();

        let event = CalendarEvent {
            uid: "ancient-weekly".to_string(),
            summary: "Ancient Weekly".to_string(),
            description: None,
            start,
            end,
            location: None,
            conference_url: None,
            organizer: None,
            attendees: Vec::new(),
            rrule: Some("FREQ=WEEKLY;INTERVAL=1".to_string()),
            status: Some("CONFIRMED".to_string()),
        };

        let range_start = Utc.with_ymd_and_hms(2026, 9, 1, 0, 0, 0).unwrap();
        let range_end = Utc.with_ymd_and_hms(2026, 9, 15, 0, 0, 0).unwrap();

        let instances = expand_recurring_event(&event, range_start, range_end, 10);
        // Mondays in range: Sep 7 and Sep 14
        assert_eq!(instances.len(), 2);
        assert_eq!(instances[0].start, Utc.with_ymd_and_hms(2026, 9, 7, 9, 0, 0).unwrap());
        assert_eq!(instances[1].start, Utc.with_ymd_and_hms(2026, 9, 14, 9, 0, 0).unwrap());
    }

    #[test]
    fn test_types_camelcase_and_snakecase_serde() {
        // Test camelCase deserialization
        let camel_json = r#"{
            "startRange": "2026-09-01T00:00:00Z",
            "endRange": "2026-09-02T00:00:00Z",
            "slotDurationMinutes": 30,
            "bufferBeforeMinutes": 5,
            "bufferAfterMinutes": 10,
            "workingHours": [
                {
                    "isoWeekday": 1,
                    "startHour": 9,
                    "startMinute": 0,
                    "endHour": 17,
                    "endMinute": 0
                }
            ],
            "busySlots": []
        }"#;

        let query: AvailabilityQuery = serde_json::from_str(camel_json).unwrap();
        assert_eq!(query.slot_duration_minutes, 30);
        assert_eq!(query.buffer_before_minutes, 5);
        assert_eq!(query.working_hours[0].iso_weekday, 1);

        // Test snake_case deserialization
        let snake_json = r#"{
            "start_range": "2026-09-01T00:00:00Z",
            "end_range": "2026-09-02T00:00:00Z",
            "slot_duration_minutes": 45,
            "buffer_before_minutes": 15,
            "buffer_after_minutes": 15,
            "working_hours": [
                {
                    "iso_weekday": 2,
                    "start_hour": 8,
                    "start_minute": 30,
                    "end_hour": 16,
                    "end_minute": 30
                }
            ],
            "busy_slots": []
        }"#;

        let query2: AvailabilityQuery = serde_json::from_str(snake_json).unwrap();
        assert_eq!(query2.slot_duration_minutes, 45);
        assert_eq!(query2.working_hours[0].iso_weekday, 2);

        // Serializing produces camelCase
        let serialized = serde_json::to_string(&query).unwrap();
        assert!(serialized.contains("startRange"));
        assert!(serialized.contains("slotDurationMinutes"));
    }

    #[test]
    fn test_types_typescript_compatibility_and_defaults() {
        // Query without workingHours or busySlots must deserialize with empty defaults
        let query_minimal = r#"{
            "startRange": "2026-09-01T00:00:00Z",
            "endRange": "2026-09-02T00:00:00Z",
            "slotDurationMinutes": 60
        }"#;
        let q: AvailabilityQuery = serde_json::from_str(query_minimal).expect("minimal query with defaults");
        assert!(q.working_hours.is_empty());
        assert!(q.busy_slots.is_empty());

        // WorkingHours with TypeScript dayOfWeek field
        let wh_json = r#"{
            "dayOfWeek": 3,
            "startHour": 9,
            "startMinute": 0,
            "endHour": 17,
            "endMinute": 0
        }"#;
        let wh: WorkingHours = serde_json::from_str(wh_json).expect("dayOfWeek deserialization");
        assert_eq!(wh.iso_weekday, 3);

        // TypeScript CalendarEvent JSON format
        let ts_event_json = r#"{
            "id": "evt_abc123",
            "title": "TypeScript Standup",
            "startTime": "2026-09-15T09:00:00Z",
            "endTime": "2026-09-15T09:30:00Z",
            "organizerEmail": "organizer@example.com"
        }"#;
        let ev: CalendarEvent = serde_json::from_str(ts_event_json).expect("TypeScript CalendarEvent deserialization");
        assert_eq!(ev.uid, "evt_abc123");
        assert_eq!(ev.summary, "TypeScript Standup");
        assert_eq!(ev.organizer, Some("organizer@example.com".to_string()));
    }

    #[test]
    fn test_rrule_fast_forward_overlapping_duration() {
        // Daily event starting at 09:00 and running 36 hours (ends at 21:00 the next day)
        let start = Utc.with_ymd_and_hms(2020, 1, 1, 9, 0, 0).unwrap();
        let end = Utc.with_ymd_and_hms(2020, 1, 2, 21, 0, 0).unwrap();

        let event = CalendarEvent {
            uid: "overnight-sync".to_string(),
            summary: "Overnight Sync".to_string(),
            description: None,
            start,
            end,
            location: None,
            conference_url: None,
            organizer: None,
            attendees: Vec::new(),
            rrule: Some("FREQ=DAILY;INTERVAL=1".to_string()),
            status: Some("CONFIRMED".to_string()),
        };

        // Query starts at 10:00 on 2026-09-01
        // The occurrence that started on 2026-08-31 09:00 ends on 2026-09-01 21:00
        // It overlaps the query range [2026-09-01 10:00, 2026-09-01 12:00] and MUST be included!
        let range_start = Utc.with_ymd_and_hms(2026, 9, 1, 10, 0, 0).unwrap();
        let range_end = Utc.with_ymd_and_hms(2026, 9, 1, 12, 0, 0).unwrap();

        let instances = expand_recurring_event(&event, range_start, range_end, 10);
        assert!(!instances.is_empty(), "Should capture the ongoing event from yesterday");
        assert_eq!(
            instances[0].start,
            Utc.with_ymd_and_hms(2026, 8, 31, 9, 0, 0).unwrap()
        );
        assert_eq!(
            instances[0].end,
            Utc.with_ymd_and_hms(2026, 9, 1, 21, 0, 0).unwrap()
        );
    }

    #[test]
    fn test_rfc5545_iso_dates_and_angle_brackets() {
        let ics = "BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
BEGIN:VEVENT\r\n\
UID:iso-test-1\r\n\
DTSTART:2026-09-15T10:00:00Z\r\n\
DTEND:2026-09-15T11:00:00Z\r\n\
ORGANIZER:<mailto:lead@company.com>\r\n\
ATTENDEE;ROLE=REQ-PARTICIPANT:<mailto:guest@company.com>\r\n\
RRULE:FREQ=WEEKLY;BYDAY=1MO,2WE\r\n\
END:VEVENT\r\n\
END:VCALENDAR";

        let events = parse_ics(ics).expect("should parse RFC 3339/ISO dates and angle brackets");
        assert_eq!(events.len(), 1);
        let ev = &events[0];
        assert_eq!(ev.organizer, Some("lead@company.com".to_string()));
        assert_eq!(ev.attendees[0].email, "guest@company.com");
        let rule = ParsedRRule::parse(ev.rrule.as_ref().unwrap()).expect("parse rrule");
        assert_eq!(rule.by_day, vec![1, 3]); // MO, WE
    }
}
