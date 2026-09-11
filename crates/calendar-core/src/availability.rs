use crate::types::{AvailabilityQuery, TimeSlot, WorkingHours};
use chrono::{DateTime, Datelike, Duration, TimeZone, Utc};
use std::cmp::{max, min};

#[derive(Debug, Clone, PartialEq, Eq)]
struct Interval {
    start: DateTime<Utc>,
    end: DateTime<Utc>,
}

/// Merges overlapping and adjacent intervals
fn merge_intervals(mut intervals: Vec<Interval>) -> Vec<Interval> {
    if intervals.is_empty() {
        return Vec::new();
    }
    intervals.sort_by_key(|i| i.start);

    let mut merged = Vec::with_capacity(intervals.len());
    let mut current = intervals[0].clone();

    for next in intervals.into_iter().skip(1) {
        if next.start <= current.end {
            current.end = max(current.end, next.end);
        } else {
            merged.push(current);
            current = next;
        }
    }
    merged.push(current);
    merged
}

/// Subtracts blocked intervals from a base interval, returning the remaining free intervals
fn subtract_intervals(base: &Interval, blocked: &[Interval]) -> Vec<Interval> {
    let mut free = vec![base.clone()];

    for block in blocked {
        let mut next_free = Vec::new();
        for f in free {
            // Case 1: no overlap
            if block.end <= f.start || block.start >= f.end {
                next_free.push(f);
                continue;
            }

            // Case 2: block starts after f.start, keep left piece
            if block.start > f.start {
                next_free.push(Interval {
                    start: f.start,
                    end: block.start,
                });
            }

            // Case 3: block ends before f.end, keep right piece
            if block.end < f.end {
                next_free.push(Interval {
                    start: block.end,
                    end: f.end,
                });
            }
        }
        free = next_free;
    }

    free
}

/// Generates working intervals for the specified date range and working hours configuration
fn generate_working_windows(
    start_range: DateTime<Utc>,
    end_range: DateTime<Utc>,
    working_hours: &[WorkingHours],
) -> Vec<Interval> {
    let mut windows = Vec::new();
    let mut current_day = start_range.date_naive();
    let end_day = end_range.date_naive();

    while current_day <= end_day {
        let weekday = current_day.weekday().number_from_monday(); // 1 = Mon .. 7 = Sun

        for wh in working_hours {
            if wh.iso_weekday == weekday {
                if let (Some(day_start_naive), Some(day_end_naive)) = (
                    current_day.and_hms_opt(wh.start_hour, wh.start_minute, 0),
                    current_day.and_hms_opt(wh.end_hour, wh.end_minute, 0),
                ) {
                    let w_start = Utc.from_utc_datetime(&day_start_naive);
                    let w_end = Utc.from_utc_datetime(&day_end_naive);

                    // Clamp to query range
                    let clamped_start = max(w_start, start_range);
                    let clamped_end = min(w_end, end_range);

                    if clamped_start < clamped_end {
                        windows.push(Interval {
                            start: clamped_start,
                            end: clamped_end,
                        });
                    }
                }
            }
        }

        current_day = current_day.succ_opt().unwrap_or(current_day);
        if current_day == end_day && end_day == start_range.date_naive() {
            break;
        }
    }

    merge_intervals(windows)
}

/// Calculates free time slots based on working hours, busy events, buffers, and slot duration
pub fn calculate_free_slots(query: &AvailabilityQuery) -> Vec<TimeSlot> {
    if query.start_range >= query.end_range || query.slot_duration_minutes == 0 {
        return Vec::new();
    }

    // 1. Expand busy slots by buffers
    let buffer_before = Duration::minutes(query.buffer_before_minutes as i64);
    let buffer_after = Duration::minutes(query.buffer_after_minutes as i64);

    let blocked_intervals: Vec<Interval> = query
        .busy_slots
        .iter()
        .map(|b| Interval {
            start: b.start - buffer_before,
            end: b.end + buffer_after,
        })
        .collect();

    let merged_blocked = merge_intervals(blocked_intervals);

    // 2. Generate working windows
    let working_windows = if query.working_hours.is_empty() {
        // If no working hours defined, treat entire start_range..end_range as available window
        vec![Interval {
            start: query.start_range,
            end: query.end_range,
        }]
    } else {
        generate_working_windows(query.start_range, query.end_range, &query.working_hours)
    };

    // 3. For each working window, subtract blocked intervals
    let mut available_intervals = Vec::new();
    for window in working_windows {
        let free = subtract_intervals(&window, &merged_blocked);
        available_intervals.extend(free);
    }

    // 4. Divide available intervals into discrete TimeSlots
    let slot_dur = Duration::minutes(query.slot_duration_minutes as i64);
    let mut slots = Vec::new();

    for interval in available_intervals {
        let mut curr_start = interval.start;
        while curr_start + slot_dur <= interval.end {
            let curr_end = curr_start + slot_dur;
            slots.push(TimeSlot {
                start: curr_start,
                end: curr_end,
            });
            curr_start = curr_end;
        }
    }

    slots
}

/// Finds the intersection of free slots among multiple participants
pub fn intersect_slots(participant_slots: &[Vec<TimeSlot>]) -> Vec<TimeSlot> {
    if participant_slots.is_empty() {
        return Vec::new();
    }
    if participant_slots.len() == 1 {
        return participant_slots[0].clone();
    }

    let mut common = participant_slots[0].clone();

    for other_slots in &participant_slots[1..] {
        let mut matched = Vec::new();
        for slot in &common {
            for other in other_slots {
                if slot.start == other.start && slot.end == other.end {
                    matched.push(slot.clone());
                    break;
                }
            }
        }
        common = matched;
        if common.is_empty() {
            break;
        }
    }

    common
}
