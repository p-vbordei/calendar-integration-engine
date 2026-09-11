use crate::rfc5545::parse_ics_datetime;
use crate::types::CalendarEvent;
use chrono::{DateTime, Datelike, Duration, Utc};
use std::collections::HashMap;

#[derive(Debug, PartialEq, Eq)]
pub enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

#[derive(Debug)]
pub struct ParsedRRule {
    pub freq: Freq,
    pub interval: u32,
    pub count: Option<u32>,
    pub until: Option<DateTime<Utc>>,
    pub by_day: Vec<u32>, // 1 = Mon .. 7 = Sun
}

impl ParsedRRule {
    pub fn parse(rule_str: &str) -> Result<Self, String> {
        let clean = rule_str.trim().trim_start_matches("RRULE:");
        let mut map = HashMap::new();

        for part in clean.split(';') {
            let kv: Vec<&str> = part.splitn(2, '=').collect();
            if kv.len() == 2 {
                map.insert(kv[0].to_uppercase(), kv[1].to_uppercase());
            }
        }

        let freq = match map.get("FREQ").map(String::as_str) {
            Some("DAILY") => Freq::Daily,
            Some("WEEKLY") => Freq::Weekly,
            Some("MONTHLY") => Freq::Monthly,
            Some("YEARLY") => Freq::Yearly,
            _ => return Err("Missing or unsupported FREQ in RRULE".to_string()),
        };

        let interval = map
            .get("INTERVAL")
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(1);

        let count = map.get("COUNT").and_then(|s| s.parse::<u32>().ok());
        let until = map.get("UNTIL").and_then(|s| parse_ics_datetime(s).ok());

        let mut by_day = Vec::new();
        if let Some(byday_str) = map.get("BYDAY") {
            for day in byday_str.split(',') {
                let d = day.trim().trim_start_matches(|c: char| c.is_ascii_digit() || c == '+' || c == '-');
                match d {
                    "MO" => by_day.push(1),
                    "TU" => by_day.push(2),
                    "WE" => by_day.push(3),
                    "TH" => by_day.push(4),
                    "FR" => by_day.push(5),
                    "SA" => by_day.push(6),
                    "SU" => by_day.push(7),
                    _ => {}
                }
            }
        }

        Ok(ParsedRRule {
            freq,
            interval: if interval == 0 { 1 } else { interval },
            count,
            until,
            by_day,
        })
    }
}

/// Expands a recurring event into concrete instances occurring within `[range_start, range_end]`
pub fn expand_recurring_event(
    base_event: &CalendarEvent,
    range_start: DateTime<Utc>,
    range_end: DateTime<Utc>,
    max_occurrences: usize,
) -> Vec<CalendarEvent> {
    let rrule_str = match &base_event.rrule {
        Some(r) => r,
        None => {
            // Not recurring: check if it overlaps the query range
            if base_event.end > range_start && base_event.start < range_end {
                return vec![base_event.clone()];
            } else {
                return Vec::new();
            }
        }
    };

    let parsed = match ParsedRRule::parse(rrule_str) {
        Ok(p) => p,
        Err(_) => {
            return vec![base_event.clone()];
        }
    };

    let duration = base_event.end - base_event.start;
    let mut instances = Vec::new();
    let mut current_start = base_event.start;
    let mut generated_count = 0u32;

    // Fast-forward past recurring events if range_start is well after base_event.start
    if parsed.count.is_none() {
        let cycle_days: i64 = match parsed.freq {
            Freq::Daily => parsed.interval as i64,
            Freq::Weekly => (parsed.interval * 7) as i64,
            Freq::Monthly => (parsed.interval * 30) as i64,
            Freq::Yearly => (parsed.interval * 365) as i64,
        };

        if cycle_days > 0 {
            // Safety margin: ensure we land at least 1 cycle + duration before range_start
            // so ongoing multi-day/multi-hour events and weekday offsets are never missed.
            let safety_margin = duration + Duration::days(cycle_days);
            if range_start > current_start + safety_margin {
                let diff = range_start - safety_margin - current_start;
                let cycles = diff.num_days() / cycle_days;
                if cycles > 0 {
                    current_start = current_start + Duration::days(cycles * cycle_days);
                }
            }
        }
    }

    while instances.len() < max_occurrences {
        if let Some(limit) = parsed.count {
            if generated_count >= limit {
                break;
            }
        }
        if let Some(until_dt) = parsed.until {
            if current_start > until_dt {
                break;
            }
        }
        if current_start >= range_end {
            break;
        }

        let current_end = current_start + duration;

        // Check weekday filter if BYDAY is provided
        let matches_weekday = if parsed.by_day.is_empty() {
            true
        } else {
            let wd = current_start.weekday().number_from_monday();
            parsed.by_day.contains(&wd)
        };

        if matches_weekday {
            generated_count += 1;

            if current_end > range_start && current_start < range_end {
                let mut instance = base_event.clone();
                instance.uid = format!("{}_{}", base_event.uid, current_start.timestamp());
                instance.start = current_start;
                instance.end = current_end;
                instances.push(instance);
            }
        }

        // Advance to next period
        current_start = match parsed.freq {
            Freq::Daily => current_start + Duration::days(parsed.interval as i64),
            Freq::Weekly => {
                if !parsed.by_day.is_empty() {
                    let wd = current_start.weekday().number_from_monday();
                    if wd == 7 {
                        // End of Sunday: jump into the next active week respecting interval
                        current_start + Duration::days(1 + ((parsed.interval - 1) * 7) as i64)
                    } else {
                        // Step daily within the active week
                        current_start + Duration::days(1)
                    }
                } else {
                    current_start + Duration::weeks(parsed.interval as i64)
                }
            }
            Freq::Monthly => {
                // Approximate monthly as 30 days
                current_start + Duration::days((parsed.interval * 30) as i64)
            }
            Freq::Yearly => {
                current_start + Duration::days((parsed.interval * 365) as i64)
            }
        };
    }

    instances
}
