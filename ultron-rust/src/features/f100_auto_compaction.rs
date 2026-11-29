//! F100 Chat auto-compaction: when a conversation grows past a token budget the
//! older turns are replaced with a short deterministic summary before the next
//! model call. The full transcript stays on disk and in the UI; only the
//! context sent to the provider is compacted, which cuts input tokens and cost
//! without losing the visible history.

use crate::features::f009_context;
use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

const DEFAULTS_MAX_TOKENS: u64 = 6000;
const DEFAULTS_KEEP_RECENT: u64 = 6;

fn clamp_int(value: u64, min: u64, max: u64, _fallback: u64) -> u64 {
    value.clamp(min, max).max(min).min(max)
}

fn read_settings(state: &SharedState) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let data_dir = st.data_dir.clone();
    drop(st);
    let file = data_dir.join("compaction.json");
    let saved: Map<String, Value> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let enabled = saved
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let max_tokens = clamp_int(
        saved
            .get("maxTokens")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULTS_MAX_TOKENS),
        500,
        200000,
        DEFAULTS_MAX_TOKENS,
    );
    let keep_recent = clamp_int(
        saved
            .get("keepRecent")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULTS_KEEP_RECENT),
        2,
        50,
        DEFAULTS_KEEP_RECENT,
    );
    Ok(json!({ "enabled": enabled, "maxTokens": max_tokens, "keepRecent": keep_recent }))
}

fn read_stats(state: &SharedState) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let data_dir = st.data_dir.clone();
    drop(st);
    let file = data_dir.join("compaction.json");
    let saved: Map<String, Value> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    let stats = saved
        .get("stats")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    Ok(json!({
        "compactions": stats.get("compactions").and_then(Value::as_u64).unwrap_or(0),
        "beforeTokens": stats.get("beforeTokens").and_then(Value::as_u64).unwrap_or(0),
        "afterTokens": stats.get("afterTokens").and_then(Value::as_u64).unwrap_or(0),
        "lastSaved": stats.get("lastSaved").and_then(Value::as_u64).unwrap_or(0),
    }))
}

fn write_json(state: &SharedState, file: &std::path::Path, value: &Value) -> Result<(), String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let _data_dir = st.data_dir.clone();
    drop(st);
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let raw = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    crate::state::write_private(file, &raw).map_err(|e| e.to_string())
}

fn settings_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("compaction.json"))
}

/// Merge a settings object into a json! value.
fn merge_settings(value: Value, settings: &Value) -> Value {
    let mut result = value;
    if let Some(obj) = result.as_object_mut() {
        if let Some(settings_obj) = settings.as_object() {
            for (k, v) in settings_obj {
                obj.insert(k.clone(), v.clone());
            }
        }
    }
    result
}

/// F100: report compaction status and settings.
pub fn status(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let settings = read_settings(state)?;
    let stats = read_stats(state)?;
    Ok(merge_settings(
        json!({ "status": "ok", "stats": stats }),
        &settings,
    ))
}

/// F100: configure compaction settings.
pub fn configure(state: &SharedState, args: &Value) -> Result<Value, String> {
    let current = read_settings(state)?;
    let enabled = args
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or_else(|| {
            current
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(true)
        });
    let max_tokens = clamp_int(
        args.get("maxTokens")
            .and_then(Value::as_u64)
            .unwrap_or_else(|| {
                current
                    .get("maxTokens")
                    .and_then(Value::as_u64)
                    .unwrap_or(DEFAULTS_MAX_TOKENS)
            }),
        500,
        200000,
        DEFAULTS_MAX_TOKENS,
    );
    let keep_recent = clamp_int(
        args.get("keepRecent")
            .and_then(Value::as_u64)
            .unwrap_or_else(|| {
                current
                    .get("keepRecent")
                    .and_then(Value::as_u64)
                    .unwrap_or(DEFAULTS_KEEP_RECENT)
            }),
        2,
        50,
        DEFAULTS_KEEP_RECENT,
    );
    let file = settings_file(state)?;
    let mut existing: Map<String, Value> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    existing.insert("enabled".to_string(), json!(enabled));
    existing.insert("maxTokens".to_string(), json!(max_tokens));
    existing.insert("keepRecent".to_string(), json!(keep_recent));
    write_json(state, &file, &json!(existing))?;
    let stats = read_stats(state)?;
    Ok(
        json!({ "status": "ok", "enabled": enabled, "maxTokens": max_tokens, "keepRecent": keep_recent, "stats": stats }),
    )
}

/// F100: reset compaction stats.
pub fn reset_stats(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let file = settings_file(state)?;
    let mut existing: Map<String, Value> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    existing.insert(
        "stats".to_string(),
        json!({ "compactions": 0, "beforeTokens": 0, "afterTokens": 0, "lastSaved": 0 }),
    );
    write_json(state, &file, &json!(existing))?;
    let settings = read_settings(state)?;
    let stats = read_stats(state)?;
    Ok(merge_settings(
        json!({ "status": "ok", "stats": stats }),
        &settings,
    ))
}

/// F100: estimate tokens for a message list.
pub fn estimate(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let messages = args
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let tokens = f009_context::tokenize(&serde_json::to_string(&messages).unwrap_or_default());
    Ok(json!({ "status": "ok", "tokens": tokens, "messages": messages.len() }))
}

/// F100: compact before a turn if needed. Returns the message list to send.
pub fn maybe_compact(state: &SharedState, args: &Value) -> Result<Value, String> {
    let settings = read_settings(state)?;
    let enabled = settings
        .get("enabled")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let max_tokens = settings
        .get("maxTokens")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULTS_MAX_TOKENS);
    let keep_recent = settings
        .get("keepRecent")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULTS_KEEP_RECENT);

    let messages: Vec<Value> = args
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let before = f009_context::tokenize(&serde_json::to_string(&messages).unwrap_or_default());

    if !enabled {
        return Ok(
            json!({ "status": "disabled", "messages": messages, "before": before, "after": before, "compacted": false }),
        );
    }
    if messages.len() <= (keep_recent as usize) + 2 {
        return Ok(
            json!({ "status": "unchanged", "messages": messages, "before": 0, "after": 0, "compacted": false }),
        );
    }
    if before <= max_tokens {
        return Ok(
            json!({ "status": "unchanged", "messages": messages, "before": before, "after": before, "compacted": false }),
        );
    }

    let result = f009_context::compact_history(
        state,
        &json!({
            "messages": messages,
            "maxTokens": max_tokens,
            "keepRecent": keep_recent,
        }),
    )?;

    if result.get("status").and_then(Value::as_str) != Some("compacted") {
        return Ok(
            json!({ "status": "unchanged", "messages": messages, "before": before, "after": before, "compacted": false }),
        );
    }

    let saved = result.get("saved").and_then(Value::as_u64).unwrap_or(0);
    let mut stats_val = read_stats(state)?;
    let stats_map = stats_val.as_object_mut().unwrap();
    let compactions = stats_map
        .get("compactions")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        + 1;
    let before_tokens = stats_map
        .get("beforeTokens")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        + result.get("before").and_then(Value::as_u64).unwrap_or(0);
    let after_tokens = stats_map
        .get("afterTokens")
        .and_then(Value::as_u64)
        .unwrap_or(0)
        + result.get("after").and_then(Value::as_u64).unwrap_or(0);
    stats_map.insert("compactions".to_string(), json!(compactions));
    stats_map.insert("beforeTokens".to_string(), json!(before_tokens));
    stats_map.insert("afterTokens".to_string(), json!(after_tokens));
    stats_map.insert("lastSaved".to_string(), json!(saved));

    let file = settings_file(state)?;
    let mut existing: Map<String, Value> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    existing.insert("stats".to_string(), json!(stats_map));
    write_json(state, &file, &json!(existing))?;

    Ok(json!({
        "status": "compacted",
        "messages": result.get("messages").cloned().unwrap_or(Value::Null),
        "before": result.get("before"),
        "after": result.get("after"),
        "removed": result.get("removed").and_then(Value::as_u64).unwrap_or(0),
        "saved": saved,
        "compacted": true,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppState;
    use std::sync::{Arc, RwLock};

    fn test_state() -> SharedState {
        let _ = std::fs::remove_dir_all("/tmp/.ultron-test-compaction");
        let mut store = AppState::new(
            PathBuf::from("/tmp"),
            PathBuf::from("/tmp/.ultron-test-compaction"),
            "0.1.0".to_string(),
        );
        store.data_dir = PathBuf::from("/tmp/.ultron-test-compaction");
        Arc::new(RwLock::new(store))
    }

    #[test]
    fn status_and_configure() {
        let state = test_state();
        let s = status(&state, &json!({})).unwrap();
        assert_eq!(s.get("status").and_then(Value::as_str), Some("ok"));
        assert_eq!(s.get("enabled").and_then(Value::as_bool), Some(true));
        assert_eq!(
            s.get("maxTokens").and_then(Value::as_u64),
            Some(DEFAULTS_MAX_TOKENS)
        );
        assert_eq!(
            s.get("keepRecent").and_then(Value::as_u64),
            Some(DEFAULTS_KEEP_RECENT)
        );

        let c = configure(
            &state,
            &json!({ "enabled": false, "maxTokens": 800, "keepRecent": 4 }),
        )
        .unwrap();
        assert_eq!(c.get("enabled").and_then(Value::as_bool), Some(false));
        assert_eq!(c.get("maxTokens").and_then(Value::as_u64), Some(800));
        assert_eq!(c.get("keepRecent").and_then(Value::as_u64), Some(4));

        let s2 = status(&state, &json!({})).unwrap();
        assert_eq!(s2.get("enabled").and_then(Value::as_bool), Some(false));
    }

    #[test]
    fn maybe_compact_disabled() {
        let state = test_state();
        // Enable first, then disable
        let _ = configure(&state, &json!({ "enabled": false })).unwrap();
        let mut messages = Vec::new();
        for i in 0..40 {
            messages.push(json!({ "role": if i % 2 == 0 { "user" } else { "assistant" }, "content": format!("turn {}", i) }));
        }
        let r = maybe_compact(&state, &json!({ "messages": messages })).unwrap();
        assert_eq!(r.get("status").and_then(Value::as_str), Some("disabled"));
        assert_eq!(r.get("compacted").and_then(Value::as_bool), Some(false));
    }
}
