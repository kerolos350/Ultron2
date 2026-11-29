//! Cache-friendly prompt bookkeeping (F068).
//!
//! The agent builds a stable system prompt so provider-side prompt caches can
//! hit. This module records that prefix (`~/.ultron/prompt-cache.json`, the same
//! store the JavaScript build uses) and answers the Settings → Usage cache
//! panel, so the dashboard shows the real warm/cold state instead of a stub.
//!
//! The JavaScript module hashes with SHA-256. This build has no crypto
//! dependency, so it stores an FNV-1a fingerprint instead; both are opaque
//! identifiers and the panel only ever shows the first 12 characters.

use crate::state::SharedState;
use serde_json::{json, Value};
use std::path::PathBuf;

fn cache_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("prompt-cache.json"))
}

fn read_cache(state: &SharedState) -> Value {
    cache_file(state)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .unwrap_or_else(|| json!({}))
}

fn write_cache(state: &SharedState, value: &Value) -> Result<(), String> {
    let file = cache_file(state)?;
    let raw = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

/// Hex fingerprint used as the stable-prefix key.
fn fingerprint(text: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// Build the canonical stable prefix for a turn.
pub fn build_prefix(
    state: &SharedState,
    cwd: &str,
    style: &str,
    agent: &str,
    tools: &[&str],
) -> String {
    let mut sorted: Vec<&str> = tools.to_vec();
    sorted.sort_unstable();
    let mut prefix = String::new();
    prefix.push_str(
        "You are Ultron, a coding agent. Work directly in the workspace and verify changes.\n",
    );
    prefix.push_str(&format!("Workspace: {cwd}\n"));
    prefix.push_str(&format!("Agent: {agent}\n"));
    prefix.push_str(&format!("Output style: {style}\n"));
    prefix.push_str(&format!("Tools (stable order): {}\n", sorted.join(", ")));
    if let Ok(st) = state.read() {
        if !st.memory.is_empty() {
            prefix.push_str("\nProject memory:\n");
            for fact in st.memory.iter().take(40) {
                prefix.push_str(&format!("- {}\n", fact.text));
            }
        }
    }
    prefix
}

/// Remember a built prefix and report whether it was already warm.
pub fn remember(state: &SharedState, prefix: &str) -> Value {
    let hash = fingerprint(prefix);
    let bytes = prefix.len();
    let mut store = read_cache(state);
    let previous = store
        .get("prefix")
        .and_then(|value| value.get("hash"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let reused = previous.as_deref() == Some(hash.as_str());
    if !reused {
        let at = chrono::Utc::now().timestamp_millis();
        if let Some(object) = store.as_object_mut() {
            object.insert(
                "prefix".to_string(),
                json!({ "hash": hash, "bytes": bytes, "at": at }),
            );
        } else {
            store = json!({ "prefix": { "hash": hash, "bytes": bytes, "at": at } });
        }
        let _ = write_cache(state, &store);
    }
    json!({ "hash": hash, "bytes": bytes, "reused": reused })
}

/// F068: the state of the cached prefix.
pub fn cache_stats(state: &SharedState) -> Result<Value, String> {
    let cached = read_cache(state)
        .get("prefix")
        .cloned()
        .unwrap_or(Value::Null);
    let valid = !cached.is_null();
    Ok(json!({ "status": "ok", "cached": cached, "valid": valid }))
}

/// F068: forget the cached prefix.
pub fn invalidate(state: &SharedState) -> Result<Value, String> {
    let mut store = read_cache(state);
    if let Some(object) = store.as_object_mut() {
        object.insert("prefix".to_string(), Value::Null);
    } else {
        store = json!({ "prefix": Value::Null });
    }
    write_cache(state, &store)?;
    Ok(json!({ "status": "ok", "invalidated": true }))
}

/// F068: expose the stable prefix for callers that want to inspect it.
pub fn stable_prefix(state: &SharedState, args: &Value) -> Result<Value, String> {
    let cwd = args
        .get("cwd")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| {
            state
                .read()
                .map(|st| st.workspace.display().to_string())
                .unwrap_or_default()
        });
    let style = args
        .get("style")
        .and_then(Value::as_str)
        .unwrap_or("concise");
    let agent = args.get("agent").and_then(Value::as_str).unwrap_or("build");
    let tools: Vec<String> = args
        .get("tools")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_else(|| {
            [
                "ask", "bash", "edit", "glob", "grep", "read", "task", "todo", "write",
            ]
            .iter()
            .map(|name| (*name).to_string())
            .collect()
        });
    let refs: Vec<&str> = tools.iter().map(String::as_str).collect();
    let prefix = build_prefix(state, &cwd, style, agent, &refs);
    let memo = remember(state, &prefix);
    Ok(json!({
        "status": "ok",
        "prefix": prefix,
        "hash": memo["hash"],
        "bytes": memo["bytes"],
        "tools": tools,
    }))
}
