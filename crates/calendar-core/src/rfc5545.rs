use crate::types::{Attendee, CalendarEvent};
use chrono::{DateTime, TimeZone, Utc};

/// Formats a UTC DateTime into RFC 5545 format: `YYYYMMDDTHHMMSSZ`
pub fn format_ics_datetime(dt: &DateTime<Utc>) -> String {
    dt.format("%Y%m%dT%H%M%SZ").to_string()
}

/// Parses an RFC 5545 date-time string into a UTC DateTime
pub fn parse_ics_datetime(s: &str) -> Result<DateTime<Utc>, String> {
    let clean = s.trim();
    // Try YYYYMMDDTHHMMSSZ
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(clean, "%Y%m%dT%H%M%SZ") {
        return Ok(Utc.from_utc_datetime(&dt));
    }
    // Try YYYYMMDDTHHMMSS (assumed UTC if no TZID)
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(clean, "%Y%m%dT%H%M%S") {
        return Ok(Utc.from_utc_datetime(&dt));
    }
    // Try date-only YYYYMMDD
    if let Ok(date) = chrono::NaiveDate::parse_from_str(clean, "%Y%m%d") {
        if let Some(dt) = date.and_hms_opt(0, 0, 0) {
            return Ok(Utc.from_utc_datetime(&dt));
        }
    }
    // Try ISO 8601 / RFC 3339 string (e.g. 2026-09-15T10:00:00Z)
    if let Ok(dt) = clean.parse::<DateTime<Utc>>() {
        return Ok(dt);
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(clean) {
        return Ok(dt.with_timezone(&Utc));
    }
    Err(format!("Invalid RFC 5545 datetime format: {}", s))
}

/// Escapes special characters for iCalendar text fields
pub fn escape_ics_text(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace('\r', "")
        .replace('\n', "\\n")
}

/// Unescapes special characters from iCalendar text fields
pub fn unescape_ics_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(&next) = chars.peek() {
                match next {
                    'n' | 'N' => {
                        chars.next();
                        out.push('\n');
                    }
                    '\\' => {
                        chars.next();
                        out.push('\\');
                    }
                    ';' => {
                        chars.next();
                        out.push(';');
                    }
                    ',' => {
                        chars.next();
                        out.push(',');
                    }
                    _ => out.push('\\'),
                }
            } else {
                out.push('\\');
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Generates a valid RFC 5545 VCALENDAR / VEVENT string from a CalendarEvent
pub fn generate_ics(event: &CalendarEvent) -> String {
    let mut out = String::new();
    let now_str = format_ics_datetime(&Utc::now());

    out.push_str("BEGIN:VCALENDAR\r\n");
    out.push_str("VERSION:2.0\r\n");
    out.push_str("PRODID:-//Cloudflare Calendar Engine//EN\r\n");
    out.push_str("CALSCALE:GREGORIAN\r\n");
    out.push_str("METHOD:REQUEST\r\n");

    out.push_str("BEGIN:VEVENT\r\n");
    out.push_str(&format!("UID:{}\r\n", event.uid));
    out.push_str(&format!("DTSTAMP:{}\r\n", now_str));
    out.push_str(&format!("DTSTART:{}\r\n", format_ics_datetime(&event.start)));
    out.push_str(&format!("DTEND:{}\r\n", format_ics_datetime(&event.end)));
    out.push_str(&format!("SUMMARY:{}\r\n", escape_ics_text(&event.summary)));

    if let Some(desc) = &event.description {
        out.push_str(&format!("DESCRIPTION:{}\r\n", escape_ics_text(desc)));
    }
    if let Some(loc) = &event.location {
        out.push_str(&format!("LOCATION:{}\r\n", escape_ics_text(loc)));
    }
    if let Some(conf) = &event.conference_url {
        out.push_str(&format!("X-CONFERENCE-URL:{}\r\n", conf));
    }
    if let Some(org) = &event.organizer {
        out.push_str(&format!("ORGANIZER:mailto:{}\r\n", org));
    }
    if let Some(rrule) = &event.rrule {
        out.push_str(&format!("RRULE:{}\r\n", rrule));
    }
    if let Some(status) = &event.status {
        out.push_str(&format!("STATUS:{}\r\n", status.to_uppercase()));
    } else {
        out.push_str("STATUS:CONFIRMED\r\n");
    }

    for att in &event.attendees {
        let name_param = if let Some(n) = &att.name {
            format!(";CN={}", escape_ics_text(n))
        } else {
            String::new()
        };
        let status_param = if let Some(st) = &att.status {
            format!(";PARTSTAT={}", st.to_uppercase())
        } else {
            ";PARTSTAT=NEEDS-ACTION".to_string()
        };
        out.push_str(&format!(
            "ATTENDEE;ROLE=REQ-PARTICIPANT{}{}:mailto:{}\r\n",
            name_param, status_param, att.email
        ));
    }

    out.push_str("END:VEVENT\r\n");
    out.push_str("END:VCALENDAR\r\n");

    out
}

/// Parses an RFC 5545 / ISO 8601 duration string into a chrono::Duration
pub fn parse_ics_duration(s: &str) -> Result<chrono::Duration, String> {
    let clean = s.trim();
    let (is_neg, rest) = if let Some(stripped) = clean.strip_prefix('-') {
        (true, stripped)
    } else if let Some(stripped) = clean.strip_prefix('+') {
        (false, stripped)
    } else {
        (false, clean)
    };

    if !rest.starts_with('P') && !rest.starts_with('p') {
        return Err(format!("Invalid duration: {}", s));
    }
    let rest = &rest[1..]; // skip 'P'

    let mut in_time = false;
    let mut num_buf = String::new();
    let mut total_duration = chrono::Duration::zero();

    for ch in rest.chars() {
        if ch == 'T' || ch == 't' {
            in_time = true;
            num_buf.clear();
        } else if ch.is_ascii_digit() {
            num_buf.push(ch);
        } else {
            if num_buf.is_empty() {
                continue;
            }
            let n: i64 = num_buf
                .parse()
                .map_err(|_| format!("Invalid number in duration: {}", s))?;
            num_buf.clear();
            let d = match ch.to_ascii_uppercase() {
                'W' => chrono::Duration::weeks(n),
                'D' => chrono::Duration::days(n),
                'H' if in_time => chrono::Duration::hours(n),
                'M' if in_time => chrono::Duration::minutes(n),
                'S' if in_time => chrono::Duration::seconds(n),
                _ => return Err(format!("Unknown unit '{}' in duration {}", ch, s)),
            };
            total_duration = total_duration + d;
        }
    }

    if is_neg {
        Ok(-total_duration)
    } else {
        Ok(total_duration)
    }
}

fn strip_mailto(val: &str) -> &str {
    let mut trimmed = val.trim();
    if trimmed.starts_with('<') && trimmed.ends_with('>') {
        trimmed = trimmed[1..trimmed.len() - 1].trim();
    }
    if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("mailto:") {
        trimmed = trimmed[7..].trim();
    }
    if trimmed.starts_with('<') && trimmed.ends_with('>') {
        trimmed = trimmed[1..trimmed.len() - 1].trim();
    }
    trimmed
}

/// Parses an RFC 5545 VCALENDAR payload into a list of CalendarEvent structs
pub fn parse_ics(ics_content: &str) -> Result<Vec<CalendarEvent>, String> {
    // Unfold lines: RFC 5545 states lines beginning with a space or tab are continuations
    let mut unfolded: Vec<String> = Vec::new();
    for line in ics_content.lines() {
        if (line.starts_with(' ') || line.starts_with('\t')) && !unfolded.is_empty() {
            let last = unfolded.last_mut().unwrap();
            last.push_str(&line[1..]);
        } else {
            unfolded.push(line.trim_end_matches('\r').to_string());
        }
    }

    let mut events = Vec::new();
    let mut in_vevent = false;

    let mut current_uid = None;
    let mut current_summary = None;
    let mut current_desc = None;
    let mut current_start = None;
    let mut current_end = None;
    let mut current_duration = None;
    let mut current_location = None;
    let mut current_conference = None;
    let mut current_organizer = None;
    let mut current_rrule = None;
    let mut current_status = None;
    let mut current_attendees = Vec::new();

    for line in unfolded {
        let trimmed = line.trim();
        if trimmed == "BEGIN:VEVENT" {
            in_vevent = true;
            current_uid = None;
            current_summary = None;
            current_desc = None;
            current_start = None;
            current_end = None;
            current_duration = None;
            current_location = None;
            current_conference = None;
            current_organizer = None;
            current_rrule = None;
            current_status = None;
            current_attendees.clear();
            continue;
        }

        if trimmed == "END:VEVENT" {
            if in_vevent {
                let end = current_end
                    .take()
                    .or_else(|| {
                        current_start.and_then(|st| current_duration.take().map(|dur| st + dur))
                    })
                    .or(current_start);

                if let (Some(uid), Some(start), Some(end)) = (
                    current_uid.take(),
                    current_start.take(),
                    end,
                ) {
                    events.push(CalendarEvent {
                        uid,
                        summary: current_summary.take().unwrap_or_default(),
                        description: current_desc.take(),
                        start,
                        end,
                        location: current_location.take(),
                        conference_url: current_conference.take(),
                        organizer: current_organizer.take(),
                        attendees: std::mem::take(&mut current_attendees),
                        rrule: current_rrule.take(),
                        status: current_status.take(),
                    });
                }
            }
            in_vevent = false;
            continue;
        }

        if !in_vevent {
            continue;
        }

        let parts: Vec<&str> = trimmed.splitn(2, ':').collect();
        if parts.len() < 2 {
            continue;
        }
        let (raw_prop, val) = (parts[0], parts[1]);
        let prop_tokens: Vec<&str> = raw_prop.split(';').collect();
        let prop_name = prop_tokens[0].to_uppercase();

        match prop_name.as_str() {
            "UID" => current_uid = Some(val.to_string()),
            "SUMMARY" => current_summary = Some(unescape_ics_text(val)),
            "DESCRIPTION" => current_desc = Some(unescape_ics_text(val)),
            "LOCATION" => current_location = Some(unescape_ics_text(val)),
            "DTSTART" => {
                if let Ok(dt) = parse_ics_datetime(val) {
                    current_start = Some(dt);
                }
            }
            "DTEND" => {
                if let Ok(dt) = parse_ics_datetime(val) {
                    current_end = Some(dt);
                }
            }
            "DURATION" => {
                if let Ok(dur) = parse_ics_duration(val) {
                    current_duration = Some(dur);
                }
            }
            "RRULE" => current_rrule = Some(val.to_string()),
            "STATUS" => current_status = Some(val.to_string()),
            "ORGANIZER" => {
                let email = strip_mailto(val);
                current_organizer = Some(email.to_string());
            }
            "X-CONFERENCE-URL" => current_conference = Some(val.to_string()),
            "ATTENDEE" => {
                let email = strip_mailto(val).to_string();
                let mut name = None;
                let mut status = None;
                let mut role = None;

                for param in &prop_tokens[1..] {
                    let kv: Vec<&str> = param.splitn(2, '=').collect();
                    if kv.len() == 2 {
                        let k = kv[0].to_uppercase();
                        let v = kv[1].trim_matches('"');
                        match k.as_str() {
                            "CN" => name = Some(unescape_ics_text(v)),
                            "PARTSTAT" => status = Some(v.to_lowercase()),
                            "ROLE" => role = Some(v.to_string()),
                            _ => {}
                        }
                    }
                }

                current_attendees.push(Attendee {
                    email,
                    name,
                    status,
                    role,
                });
            }
            _ => {}
        }
    }

    Ok(events)
}
