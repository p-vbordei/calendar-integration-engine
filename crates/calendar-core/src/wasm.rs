#[cfg(feature = "wasm")]
use wasm_bindgen::prelude::*;

#[cfg(feature = "wasm")]
use crate::availability::{calculate_free_slots, intersect_slots};
#[cfg(feature = "wasm")]
use crate::rfc5545::{generate_ics, parse_ics};
#[cfg(feature = "wasm")]
use crate::types::{AvailabilityQuery, CalendarEvent, TimeSlot};

#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub fn wasm_generate_ics(event_json: &str) -> Result<String, JsValue> {
    let event: CalendarEvent = serde_json::from_str(event_json)
        .map_err(|e| JsValue::from_str(&format!("JSON deserialize error: {}", e)))?;
    Ok(generate_ics(&event))
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub fn wasm_parse_ics(ics_data: &str) -> Result<String, JsValue> {
    let events = parse_ics(ics_data).map_err(|e| JsValue::from_str(&e))?;
    serde_json::to_string(&events)
        .map_err(|e| JsValue::from_str(&format!("JSON serialize error: {}", e)))
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub fn wasm_calculate_free_slots(query_json: &str) -> Result<String, JsValue> {
    let query: AvailabilityQuery = serde_json::from_str(query_json)
        .map_err(|e| JsValue::from_str(&format!("JSON deserialize error: {}", e)))?;
    let slots = calculate_free_slots(&query);
    serde_json::to_string(&slots)
        .map_err(|e| JsValue::from_str(&format!("JSON serialize error: {}", e)))
}

#[cfg(feature = "wasm")]
use crate::rrule::expand_recurring_event;
#[cfg(feature = "wasm")]
use chrono::{DateTime, Utc};

#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub fn wasm_intersect_slots(participant_slots_json: &str) -> Result<String, JsValue> {
    let slots: Vec<Vec<TimeSlot>> = serde_json::from_str(participant_slots_json)
        .map_err(|e| JsValue::from_str(&format!("JSON deserialize error: {}", e)))?;
    let common = intersect_slots(&slots);
    serde_json::to_string(&common)
        .map_err(|e| JsValue::from_str(&format!("JSON serialize error: {}", e)))
}

#[cfg(feature = "wasm")]
#[wasm_bindgen]
pub fn wasm_expand_recurring_event(
    base_event_json: &str,
    range_start: &str,
    range_end: &str,
    max_occurrences: usize,
) -> Result<String, JsValue> {
    let base_event: CalendarEvent = serde_json::from_str(base_event_json)
        .map_err(|e| JsValue::from_str(&format!("JSON deserialize error: {}", e)))?;

    let parse_dt = |s: &str| -> Result<DateTime<Utc>, String> {
        if let Ok(dt) = s.parse::<DateTime<Utc>>() {
            return Ok(dt);
        }
        if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
            return Ok(dt.with_timezone(&Utc));
        }
        crate::rfc5545::parse_ics_datetime(s)
    };

    let start = parse_dt(range_start).map_err(|e| JsValue::from_str(&e))?;
    let end = parse_dt(range_end).map_err(|e| JsValue::from_str(&e))?;

    let instances = expand_recurring_event(&base_event, start, end, max_occurrences);
    serde_json::to_string(&instances)
        .map_err(|e| JsValue::from_str(&format!("JSON serialize error: {}", e)))
}
