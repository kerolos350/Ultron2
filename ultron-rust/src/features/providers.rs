//! Custom provider registry (F066).
//!
//! Orders for hosted and local gateways live in `~/.ultron/providers.json`
//! under a `list` key — the same file and shape the JavaScript build uses, so
//! progress carries over between the two. Provider keys reuse the F037 store
//! under the name `provider:<id>`.
//!
//! The Rust build does not call out to discover a provider's model catalogue;
//! `add` records exactly the models the caller supplied and reports
//! `discovered: false` so the UI never claims a list it did not fetch.

use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

const PROTOCOLS: &[&str] = &["openai", "anthropic", "gemini"];

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn store_file(state: &SharedState, name: &str) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join(format!("{name}.json")))
}

fn read_store(state: &SharedState, name: &str) -> Map<String, Value> {
    store_file(state, name)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

fn write_store(
    state: &SharedState,
    name: &str,
    data: &Map<String, Value>,
) -> Result<PathBuf, String> {
    let file = store_file(state, name)?;
    let raw =
        serde_json::to_string_pretty(&Value::Object(data.clone())).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())?;
    Ok(file)
}

/// The stored provider list (`providers.json` → `list`).
pub fn provider_list(state: &SharedState) -> Vec<Value> {
    read_store(state, "providers")
        .get("list")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

pub fn save_provider_list(state: &SharedState, list: &[Value]) -> Result<(), String> {
    let mut store = read_store(state, "providers");
    store.insert("list".to_string(), json!(list));
    write_store(state, "providers", &store)?;
    Ok(())
}

/// F066: drop the merged model catalogue so the picker rebuilds it.
pub fn invalidate_model_cache(state: &SharedState) {
    let mut store = read_store(state, "models");
    if store.is_empty() {
        return;
    }
    store.insert("cache".to_string(), Value::Null);
    let _ = write_store(state, "models", &store);
}

fn normalize_protocol(value: Option<String>) -> String {
    let protocol = value.unwrap_or_default().to_lowercase();
    if PROTOCOLS.contains(&protocol.as_str()) {
        protocol
    } else {
        "openai".to_string()
    }
}

fn normalize_models(values: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for value in values {
        // Providers return bare ids, `models/<id>` (Gemini) or plain names;
        // strip the prefix and drop duplicates, exactly like the JS helper.
        let trimmed = value.trim();
        let id = trimmed
            .strip_prefix("models/")
            .or_else(|| trimmed.strip_prefix("Models/"))
            .unwrap_or(trimmed)
            .trim();
        if !id.is_empty() && !out.iter().any(|existing| existing == id) {
            out.push(id.to_string());
        }
    }
    out
}

fn slug(value: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    out
}

fn key_store_has(state: &SharedState, name: &str) -> Option<String> {
    state.read().ok().and_then(|st| {
        st.keys
            .get(name)
            .map(|entry| crate::features::keys::mask_key(&entry.value))
    })
}

/// F066: list every configured provider, decorated like the JavaScript module.
pub fn list_providers(state: &SharedState) -> Result<Value, String> {
    let providers: Vec<Value> = provider_list(state)
        .into_iter()
        .map(|provider| {
            let mut provider = provider;
            let key_name = provider
                .get("keyName")
                .and_then(Value::as_str)
                .map(str::to_string);
            let masked = key_name
                .as_deref()
                .and_then(|name| key_store_has(state, name));
            if let Some(object) = provider.as_object_mut() {
                object.insert(
                    "key".to_string(),
                    masked.clone().map_or(Value::Null, Value::String),
                );
                object.insert("hasKey".to_string(), json!(masked.is_some()));
            }
            provider
        })
        .collect();
    let count = providers.len();
    Ok(json!({ "status": "ok", "providers": providers, "count": count }))
}

/// F066: add or replace a provider.
pub fn add_provider(state: &SharedState, args: &Value) -> Result<Value, String> {
    let name = arg_str(args, "name")
        .or_else(|| arg_str(args, "id"))
        .unwrap_or_default()
        .trim()
        .to_string();
    if name.is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "name is required" }));
    }
    let base_url = arg_str(args, "baseUrl")
        .or_else(|| arg_str(args, "endpoint"))
        .map(|url| url.trim_end_matches('/').to_string());
    let Some(base_url) = base_url else {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "baseUrl is required" }));
    };

    let id = slug(&arg_str(args, "id").unwrap_or_else(|| name.clone()));
    let key_name = format!("provider:{id}");
    let api_key = arg_str(args, "apiKey").unwrap_or_default();
    if !api_key.is_empty() {
        let mut st = state.write().map_err(|e| e.to_string())?;
        st.keys.insert(
            key_name.clone(),
            crate::state::KeyEntry {
                name: key_name.clone(),
                value: api_key,
                provider: id.clone(),
            },
        );
        st.save_keys();
    }
    let supplied: Vec<String> = args
        .get("models")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|item| match item {
                    Value::String(text) => Some(text.clone()),
                    Value::Object(_) => item
                        .get("id")
                        .or_else(|| item.get("name"))
                        .or_else(|| item.get("model"))
                        .and_then(Value::as_str)
                        .map(str::to_string),
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();
    let models = normalize_models(&supplied);
    let default_model = arg_str(args, "model")
        .or_else(|| models.first().cloned())
        .unwrap_or_default();
    let has_key = key_store_has(state, &key_name).is_some();

    let provider = json!({
        "id": id,
        "name": name,
        "protocol": normalize_protocol(arg_str(args, "protocol")),
        "baseUrl": base_url,
        "models": models,
        "defaultModel": if default_model.is_empty() { Value::Null } else { json!(default_model) },
        "keyName": if has_key { json!(key_name) } else { Value::Null },
        "headers": args.get("headers").cloned().unwrap_or(json!({})),
        "createdAt": chrono::Utc::now().to_rfc3339(),
    });

    let mut list = provider_list(state);
    list.retain(|item| item.get("id").and_then(Value::as_str) != Some(id.as_str()));
    list.push(provider.clone());
    save_provider_list(state, &list)?;
    invalidate_model_cache(state);

    let mut public = provider;
    if let Some(object) = public.as_object_mut() {
        object.remove("keyName");
    }
    Ok(json!({
        "status": "ok",
        "provider": public,
        "discovered": false,
        "discovery": Value::Null,
        "count": list.len(),
    }))
}

/// F066: edit an existing provider in place.
pub fn update_provider(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id")
        .or_else(|| arg_str(args, "provider"))
        .unwrap_or_default();
    if id.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "provider id is required" }),
        );
    }
    let mut list = provider_list(state);
    let Some(index) = list.iter().position(|item| {
        item.get("id").and_then(Value::as_str) == Some(id.as_str())
            || item.get("name").and_then(Value::as_str) == Some(id.as_str())
    }) else {
        let ids: Vec<Value> = list
            .iter()
            .map(|item| item.get("id").cloned().unwrap_or(Value::Null))
            .collect();
        return Ok(
            json!({ "status": "error", "code": "ENOTFOUND", "detail": format!("No provider {id}"), "providers": ids }),
        );
    };
    let mut next = list[index].clone();
    {
        let object = next
            .as_object_mut()
            .ok_or("provider entry is not an object")?;
        if let Some(name) = arg_str(args, "name") {
            if !name.trim().is_empty() {
                object.insert("name".to_string(), json!(name.trim()));
            }
        }
        if let Some(protocol) = arg_str(args, "protocol") {
            object.insert(
                "protocol".to_string(),
                json!(normalize_protocol(Some(protocol))),
            );
        }
        if let Some(url) = arg_str(args, "baseUrl").or_else(|| arg_str(args, "endpoint")) {
            object.insert("baseUrl".to_string(), json!(url.trim_end_matches('/')));
        }
        if let Some(api_key) = arg_str(args, "apiKey").filter(|key| !key.is_empty()) {
            let key_name = format!("provider:{id}");
            let mut st = state.write().map_err(|e| e.to_string())?;
            st.keys.insert(
                key_name.clone(),
                crate::state::KeyEntry {
                    name: key_name.clone(),
                    value: api_key,
                    provider: id.clone(),
                },
            );
            st.save_keys();
            drop(st);
            object.insert("keyName".to_string(), json!(key_name));
        }
        if args.get("models").and_then(Value::as_array).is_some() {
            let supplied: Vec<String> = args["models"]
                .as_array()
                .map(|items| items.iter().filter_map(value_to_model_id).collect())
                .unwrap_or_default();
            object.insert("models".to_string(), json!(normalize_models(&supplied)));
        }
        if let Some(model) = arg_str(args, "model").or_else(|| arg_str(args, "defaultModel")) {
            object.insert("defaultModel".to_string(), json!(model));
        }
        let models = object
            .get("models")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let current_default = object
            .get("defaultModel")
            .and_then(Value::as_str)
            .map(str::to_string);
        let valid = current_default
            .as_ref()
            .map(|value| {
                models
                    .iter()
                    .any(|item| item.as_str() == Some(value.as_str()))
            })
            .unwrap_or(false);
        if !valid {
            let fallback = models.first().and_then(Value::as_str).map(str::to_string);
            object.insert(
                "defaultModel".to_string(),
                fallback.map_or(Value::Null, Value::String),
            );
        }
        object.insert(
            "updatedAt".to_string(),
            json!(chrono::Utc::now().to_rfc3339()),
        );
    }
    list[index] = next.clone();
    save_provider_list(state, &list)?;
    invalidate_model_cache(state);
    let key_name = next
        .get("keyName")
        .and_then(Value::as_str)
        .map(str::to_string);
    let has_key = key_name
        .as_deref()
        .and_then(|name| key_store_has(state, name))
        .is_some();
    let mut public = next;
    if let Some(object) = public.as_object_mut() {
        object.remove("keyName");
        object.insert("hasKey".to_string(), json!(has_key));
    }
    Ok(json!({ "status": "ok", "provider": public, "discovery": Value::Null, "count": list.len() }))
}

fn value_to_model_id(item: &Value) -> Option<String> {
    match item {
        Value::String(text) => Some(text.clone()),
        Value::Object(_) => item
            .get("id")
            .or_else(|| item.get("name"))
            .or_else(|| item.get("model"))
            .and_then(Value::as_str)
            .map(str::to_string),
        _ => None,
    }
}

/// F066: remove a provider and its stored key.
pub fn remove_provider(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id")
        .or_else(|| arg_str(args, "name"))
        .unwrap_or_default();
    let mut list = provider_list(state);
    let before = list.len();
    list.retain(|item| item.get("id").and_then(Value::as_str) != Some(id.as_str()));
    save_provider_list(state, &list)?;
    let key_name = format!("provider:{id}");
    if let Ok(mut st) = state.write() {
        if st.keys.remove(&key_name).is_some() {
            st.save_keys();
        }
    }
    invalidate_model_cache(state);
    Ok(
        json!({ "status": "ok", "removed": id, "removedCount": before - list.len(), "count": list.len() }),
    )
}
