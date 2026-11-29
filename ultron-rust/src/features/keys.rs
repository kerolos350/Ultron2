//! Key store: persisted provider keys with masked display values.

use crate::state::{KeyEntry, SharedState};
use serde_json::{json, Value};

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Mask a secret, showing only the first and last four characters.
pub fn mask_key(value: &str) -> String {
    let chars: Vec<char> = value.chars().collect();
    if chars.len() <= 8 {
        return "•".repeat(chars.len().max(1));
    }
    let first: String = chars[..4].iter().collect();
    let last: String = chars[chars.len() - 4..].iter().collect();
    format!("{first}…{last}")
}

/// F037 List stored keys (never returns full values).
pub fn list_keys(state: &SharedState) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let keys: Vec<Value> = st
        .keys
        .values()
        .map(|k| {
            json!({
                "name": k.name,
                "provider": k.provider,
                "masked": mask_key(&k.value),
                "present": !k.value.is_empty(),
            })
        })
        .collect();
    Ok(json!({ "status": "ok", "keys": keys }))
}

/// F037 Save a key by name.
pub fn save_key(state: &SharedState, args: &Value) -> Result<Value, String> {
    let name = arg_str(args, "name").ok_or("name is required")?;
    let value = arg_str(args, "value").ok_or("value is required")?;
    let provider = arg_str(args, "provider").unwrap_or_else(|| name.clone());
    let mut st = state.write().map_err(|e| e.to_string())?;
    st.keys.insert(
        name.clone(),
        KeyEntry {
            name: name.clone(),
            value,
            provider,
        },
    );
    st.save_keys();
    Ok(
        json!({ "status": "ok", "name": name, "masked": mask_key(&arg_str(args, "value").unwrap_or_default()) }),
    )
}

/// F037 Load a key by name. Returns the full value for internal provider calls.
pub fn load_key(state: &SharedState, args: &Value) -> Result<Value, String> {
    let name = arg_str(args, "name").ok_or("name is required")?;
    let st = state.read().map_err(|e| e.to_string())?;
    match st.keys.get(&name) {
        Some(entry) => Ok(json!({
            "status": "ok",
            "name": entry.name,
            "provider": entry.provider,
            "value": entry.value,
            "masked": mask_key(&entry.value),
        })),
        None => Ok(json!({ "status": "error", "detail": format!("no key named {name}") })),
    }
}

/// F037 Remove a key by name.
pub fn remove_key(state: &SharedState, args: &Value) -> Result<Value, String> {
    let name = arg_str(args, "name").ok_or("name is required")?;
    let mut st = state.write().map_err(|e| e.to_string())?;
    st.keys.remove(&name);
    st.save_keys();
    Ok(json!({ "status": "ok", "name": name, "removed": true }))
}

/// Look up a key value by any of several names, for provider calls.
pub fn resolve_key(state: &SharedState, candidates: &[&str]) -> Option<String> {
    let st = state.read().ok()?;
    for name in candidates {
        if let Some(entry) = st.keys.get(*name) {
            if !entry.value.is_empty() {
                return Some(entry.value.clone());
            }
        }
    }
    None
}
