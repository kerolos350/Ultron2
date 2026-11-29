//! F101 Provider catalogue: the OpenCode / models.dev provider list.
//!
//! Browse the catalogue, inspect one entry's install plan, and turn any entry
//! into a configured F066 provider with its endpoint, key environment variable
//! and full chat-model list. The cache lives in `~/.ultron/catalog/` exactly
//! where the JavaScript build keeps it.

use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

const CATALOG_URL: &str = "https://models.dev/api.json";
const CATALOG_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT: usize = 50;

/// SDK packages whose base URL is known even when the catalogue omits `api`.
const NPM_BASE: &[(&str, &str)] = &[
    ("@ai-sdk/openai", "https://api.openai.com/v1"),
    ("@ai-sdk/anthropic", "https://api.anthropic.com/v1"),
    (
        "@ai-sdk/google",
        "https://generativelanguage.googleapis.com/v1beta",
    ),
    ("@ai-sdk/xai", "https://api.x.ai/v1"),
    ("@ai-sdk/groq", "https://api.groq.com/openai/v1"),
    ("@ai-sdk/mistral", "https://api.mistral.ai/v1"),
    ("@ai-sdk/cerebras", "https://api.cerebras.ai/v1"),
    ("@ai-sdk/togetherai", "https://api.together.xyz/v1"),
    ("@ai-sdk/deepinfra", "https://api.deepinfra.com/v1/openai"),
    ("@ai-sdk/perplexity", "https://api.perplexity.ai"),
    (
        "@openrouter/ai-sdk-provider",
        "https://openrouter.ai/api/v1",
    ),
];

/// Provider ids whose endpoint is not in `api`.
const ID_BASE: &[(&str, &str)] = &[
    ("openai", "https://api.openai.com/v1"),
    ("anthropic", "https://api.anthropic.com/v1"),
    ("google", "https://generativelanguage.googleapis.com/v1beta"),
    ("xai", "https://api.x.ai/v1"),
    ("groq", "https://api.groq.com/openai/v1"),
    ("mistral", "https://api.mistral.ai/v1"),
    ("deepseek", "https://api.deepseek.com/v1"),
    ("openrouter", "https://openrouter.ai/api/v1"),
    ("githubcopilot", "https://api.githubcopilot.com"),
];

const NON_CHAT: &[&str] = &[
    "image",
    "transcription",
    "embedding",
    "audio",
    "video",
    "speech",
    "rerank",
    "moderation",
];

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn entry_str<'a>(entry: &'a Value, key: &str) -> &'a str {
    entry.get(key).and_then(Value::as_str).unwrap_or("")
}

fn cache_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let dir = st.data_dir.join("catalog");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("models.dev.json"))
}

fn read_json_file(path: &PathBuf) -> Option<Value> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
}

fn now_ms() -> u64 {
    chrono::Utc::now().timestamp_millis().max(0) as u64
}

fn write_cache(state: &SharedState, providers: &Value, source: &str) -> Result<(), String> {
    let file = cache_file(state)?;
    let raw =
        serde_json::to_string(&json!({ "at": now_ms(), "source": source, "providers": providers }))
            .map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

fn fetch_catalog(url: &str, timeout_ms: u64) -> Result<Value, (String, String)> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(timeout_ms.max(1000)))
        .user_agent("ultron-provider-catalog")
        .build()
        .map_err(|error| ("ENETWORK".to_string(), error.to_string()))?;
    let response = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .map_err(|error| {
            let code = if error.is_timeout() {
                "ETIMEOUT"
            } else {
                "ENETWORK"
            };
            (code.to_string(), error.to_string())
        })?;
    if !response.status().is_success() {
        return Err((
            "EHTTP".to_string(),
            format!("HTTP {} from {url}", response.status().as_u16()),
        ));
    }
    let value = response
        .json::<Value>()
        .map_err(|error| ("EBADJSON".to_string(), error.to_string()))?;
    if !value.is_object() {
        return Err((
            "EBADJSON".to_string(),
            "Catalogue was not an object keyed by provider id".to_string(),
        ));
    }
    Ok(value)
}

/// F101: read the catalogue from a local file, the cache, or models.dev.
pub fn load_catalog(state: &SharedState, args: &Value) -> Result<Value, String> {
    let file = cache_file(state)?;
    let cached = read_json_file(&file);
    let cached_providers = cached
        .as_ref()
        .and_then(|value| value.get("providers"))
        .filter(|value| value.is_object())
        .cloned();
    let cached_at = cached
        .as_ref()
        .and_then(|value| value.get("at"))
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cached_source = cached
        .as_ref()
        .and_then(|value| value.get("source"))
        .and_then(Value::as_str)
        .unwrap_or(CATALOG_URL)
        .to_string();

    if let Some(path) = arg_str(args, "path").or_else(|| arg_str(args, "dir")) {
        let resolved = {
            let st = state.read().map_err(|e| e.to_string())?;
            st.resolve_in_root(&path)?
        };
        let providers = read_json_file(&resolved);
        let Some(providers) = providers.filter(|value| value.is_object()) else {
            return Ok(json!({
                "status": "error",
                "code": "EBADJSON",
                "detail": format!("Not a provider catalogue: {}", resolved.display()),
            }));
        };
        let source = resolved.display().to_string();
        write_cache(state, &providers, &source)?;
        let count = providers.as_object().map(|map| map.len()).unwrap_or(0);
        return Ok(json!({
            "status": "ok",
            "providers": providers,
            "count": count,
            "at": now_ms(),
            "source": source,
            "fromCache": false,
        }));
    }

    let ttl = args
        .get("ttlMs")
        .and_then(Value::as_u64)
        .unwrap_or(CATALOG_TTL_MS);
    let refresh = args
        .get("refresh")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if let Some(providers) = cached_providers.clone() {
        if !refresh && now_ms().saturating_sub(cached_at) < ttl {
            let count = providers.as_object().map(|map| map.len()).unwrap_or(0);
            return Ok(json!({
                "status": "ok",
                "providers": providers,
                "count": count,
                "at": cached_at,
                "source": cached_source,
                "fromCache": true,
            }));
        }
    }

    let url = arg_str(args, "url").unwrap_or_else(|| CATALOG_URL.to_string());
    let timeout = args
        .get("timeoutMs")
        .and_then(Value::as_u64)
        .unwrap_or(20_000);
    match fetch_catalog(&url, timeout) {
        Ok(providers) => {
            write_cache(state, &providers, &url)?;
            let count = providers.as_object().map(|map| map.len()).unwrap_or(0);
            Ok(json!({
                "status": "ok",
                "providers": providers,
                "count": count,
                "at": now_ms(),
                "source": url,
                "fromCache": false,
            }))
        }
        Err((code, detail)) => {
            if let Some(providers) = cached_providers {
                let count = providers.as_object().map(|map| map.len()).unwrap_or(0);
                Ok(json!({
                    "status": "ok",
                    "providers": providers,
                    "count": count,
                    "at": cached_at,
                    "source": cached_source,
                    "fromCache": true,
                    "stale": true,
                    "warning": detail,
                }))
            } else {
                Ok(json!({ "status": "error", "code": code, "detail": detail }))
            }
        }
    }
}

fn is_absolute_url(value: &str) -> bool {
    let text = value.trim();
    (text.starts_with("http://") || text.starts_with("https://")) && !text.contains("${")
}

/// F101: the protocol Ultron uses to reach this provider.
pub fn protocol_for(entry: &Value) -> &'static str {
    let npm = entry_str(entry, "npm").to_ascii_lowercase();
    let api = entry_str(entry, "api").to_ascii_lowercase();
    let id = entry_str(entry, "id").to_ascii_lowercase();
    if npm.contains("anthropic") || api.contains("anthropic") || id.contains("anthropic") {
        return "anthropic";
    }
    if npm.contains("google")
        || api.contains("generativelanguage")
        || api.contains("vertex")
        || api.contains("gemini")
        || id == "google"
        || id == "google-vertex"
        || id.contains("gemini")
    {
        return "gemini";
    }
    "openai"
}

/// F101: the endpoint requests go to, if the provider is supported.
pub fn base_url_for(entry: &Value) -> Option<String> {
    let api = entry_str(entry, "api");
    if is_absolute_url(api) {
        return Some(api.trim_end_matches('/').to_string());
    }
    let npm = entry_str(entry, "npm").to_ascii_lowercase();
    if let Some((_, base)) = NPM_BASE.iter().find(|(key, _)| *key == npm) {
        return Some((*base).to_string());
    }
    let id = entry_str(entry, "id").to_ascii_lowercase();
    ID_BASE
        .iter()
        .find(|(key, _)| *key == id)
        .map(|(_, base)| (*base).to_string())
}

fn unsupported_reason(entry: &Value) -> Option<String> {
    let haystack = format!(
        "{} {} {}",
        entry_str(entry, "id"),
        entry_str(entry, "npm"),
        entry_str(entry, "api")
    );
    let lower = haystack.to_ascii_lowercase();
    if lower.contains("amazon-bedrock") {
        return Some(
            "Amazon Bedrock needs AWS SigV4 credentials, which Ultron does not manage.".into(),
        );
    }
    if lower.contains("google-vertex") {
        return Some(
            "Vertex AI needs a Google service account, which Ultron does not manage.".into(),
        );
    }
    if lower.contains("@ai-sdk/azure") || lower.contains("azure") {
        return Some("Azure OpenAI needs a resource name and api-version; add it as a custom OpenAI-compatible provider.".into());
    }
    if lower.contains("cohere") {
        return Some("Cohere uses a bespoke /v2/chat protocol; add it as a custom provider when it speaks OpenAI.".into());
    }
    if base_url_for(entry).is_none() {
        return Some(
            "The catalogue lists no OpenAI-compatible API base URL for this provider.".into(),
        );
    }
    None
}

fn is_chat_model(model: &Value) -> bool {
    let kind = model
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("chat")
        .to_ascii_lowercase();
    if NON_CHAT.contains(&kind.as_str()) {
        return false;
    }
    if let Some(output) = model
        .get("modalities")
        .and_then(|value| value.get("output"))
        .and_then(Value::as_array)
    {
        if !output.is_empty() && !output.iter().any(|item| item.as_str() == Some("text")) {
            return false;
        }
    }
    true
}

/// F101: chat-capable models on one entry, tool-capable and newest first.
pub fn catalog_models(entry: &Value) -> Vec<Value> {
    let mut models: Vec<&Value> = entry
        .get("models")
        .and_then(Value::as_object)
        .map(|map| map.values().collect())
        .unwrap_or_default();
    models.retain(|model| is_chat_model(model));
    models.sort_by(|a, b| {
        let tool_a = a.get("tool_call").and_then(Value::as_bool).unwrap_or(false);
        let tool_b = b.get("tool_call").and_then(Value::as_bool).unwrap_or(false);
        tool_b
            .cmp(&tool_a)
            .then_with(|| release_of(b).cmp(&release_of(a)))
            .then_with(|| entry_str(a, "id").cmp(entry_str(b, "id")))
    });
    models
        .into_iter()
        .map(|model| {
            let limit = model.get("limit");
            let context = limit
                .and_then(|value| value.get("context").or_else(|| value.get("input")))
                .cloned()
                .unwrap_or(Value::Null);
            json!({
                "id": entry_str(model, "id"),
                "name": model.get("name").and_then(Value::as_str).filter(|name| !name.is_empty()).unwrap_or(entry_str(model, "id")),
                "context": context,
                "maxOutput": limit.and_then(|value| value.get("output")).cloned().unwrap_or(Value::Null),
                "toolCall": model.get("tool_call").and_then(Value::as_bool).unwrap_or(false),
                "reasoning": model.get("reasoning").and_then(Value::as_bool).unwrap_or(false),
                "cost": model.get("cost").cloned().unwrap_or(Value::Null),
                "releaseDate": model.get("release_date").or_else(|| model.get("last_updated")).cloned().unwrap_or(Value::Null),
            })
        })
        .collect()
}

fn release_of(model: &Value) -> String {
    model
        .get("release_date")
        .or_else(|| model.get("last_updated"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn env_list(entry: &Value) -> Vec<Value> {
    entry
        .get("env")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

/// F101: the full install plan for one catalogue entry.
pub fn plan_provider(entry: &Value, args: &Value) -> Value {
    let reason = unsupported_reason(entry);
    let models = catalog_models(entry);
    let default_model = arg_str(args, "model").or_else(|| {
        models
            .first()
            .and_then(|model| model.get("id"))
            .and_then(Value::as_str)
            .map(str::to_string)
    });
    json!({
        "id": entry_str(entry, "id"),
        "name": if entry_str(entry, "name").is_empty() { entry_str(entry, "id") } else { entry_str(entry, "name") },
        "protocol": protocol_for(entry),
        "baseUrl": base_url_for(entry),
        "env": env_list(entry),
        "npm": entry.get("npm").cloned().unwrap_or(Value::Null),
        "api": entry.get("api").cloned().unwrap_or(Value::Null),
        "doc": entry.get("doc").cloned().unwrap_or(Value::Null),
        "supported": reason.is_none(),
        "reason": reason,
        "models": models,
        "modelCount": models.len(),
        "defaultModel": default_model,
    })
}

fn summarize(entry: &Value) -> Value {
    let reason = unsupported_reason(entry);
    let models = entry.get("models").and_then(Value::as_object);
    let total = models.map(|map| map.len()).unwrap_or(0);
    let chat = models
        .map(|map| map.values().filter(|model| is_chat_model(model)).count())
        .unwrap_or(0);
    json!({
        "id": entry_str(entry, "id"),
        "name": if entry_str(entry, "name").is_empty() { entry_str(entry, "id") } else { entry_str(entry, "name") },
        "protocol": protocol_for(entry),
        "baseUrl": base_url_for(entry),
        "env": env_list(entry),
        "npm": entry.get("npm").cloned().unwrap_or(Value::Null),
        "doc": entry.get("doc").cloned().unwrap_or(Value::Null),
        "supported": reason.is_none(),
        "reason": reason,
        "models": total,
        "chatModels": chat,
    })
}

fn provider_map(providers: &Value) -> Vec<Value> {
    providers
        .as_object()
        .map(|map| map.values().cloned().collect())
        .unwrap_or_default()
}

/// F101: page through the catalogue, searching id, name, SDK package and env.
pub fn list_catalog_providers(state: &SharedState, args: &Value) -> Result<Value, String> {
    let catalog = load_catalog(state, args)?;
    if catalog.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(catalog);
    }
    let providers = catalog.get("providers").cloned().unwrap_or(json!({}));
    let query = arg_str(args, "query")
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let supported_only = args
        .get("supportedOnly")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let mut rows: Vec<Value> = provider_map(&providers)
        .iter()
        .map(summarize)
        .filter(|row| {
            !row.get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .is_empty()
        })
        .collect();
    let all = rows.len();
    if !query.is_empty() {
        rows.retain(|row| {
            let id = row
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            let name = row
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            let npm = row
                .get("npm")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            let env_match = row
                .get("env")
                .and_then(Value::as_array)
                .map(|env| {
                    env.iter().any(|name| {
                        name.as_str()
                            .unwrap_or("")
                            .to_ascii_lowercase()
                            .contains(&query)
                    })
                })
                .unwrap_or(false);
            id.contains(&query) || name.contains(&query) || npm.contains(&query) || env_match
        });
    }
    if supported_only {
        rows.retain(|row| row.get("supported").and_then(Value::as_bool) == Some(true));
    }
    rows.sort_by(|a, b| {
        let chat_a = a.get("chatModels").and_then(Value::as_u64).unwrap_or(0);
        let chat_b = b.get("chatModels").and_then(Value::as_u64).unwrap_or(0);
        chat_b.cmp(&chat_a).then_with(|| {
            a.get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .cmp(b.get("id").and_then(Value::as_str).unwrap_or(""))
        })
    });
    let matched = rows.len();
    let supported = rows
        .iter()
        .filter(|row| row.get("supported").and_then(Value::as_bool) == Some(true))
        .count();
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_LIMIT as u64)
        .clamp(1, 500) as usize;
    let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
    let page: Vec<Value> = rows.into_iter().skip(offset).take(limit).collect();
    Ok(json!({
        "status": "ok",
        "total": all,
        "matched": matched,
        "offset": offset,
        "limit": limit,
        "supported": supported,
        "providers": page,
        "fromCache": catalog.get("fromCache").cloned().unwrap_or(json!(false)),
        "stale": catalog.get("stale").cloned().unwrap_or(json!(false)),
        "source": catalog.get("source").cloned().unwrap_or(Value::Null),
        "at": catalog.get("at").cloned().unwrap_or(Value::Null),
    }))
}

fn find_entry(providers: &Value, id: &str) -> Option<Value> {
    let needle = id.trim();
    if needle.is_empty() {
        return None;
    }
    let map = providers.as_object()?;
    if let Some(entry) = map.get(needle) {
        return Some(entry.clone());
    }
    let lower = needle.to_ascii_lowercase();
    if let Some(entry) = map
        .values()
        .find(|entry| entry_str(entry, "id").to_ascii_lowercase() == lower)
    {
        return Some(entry.clone());
    }
    map.values()
        .find(|entry| entry_str(entry, "name").to_ascii_lowercase() == lower)
        .cloned()
}

/// F101: one catalogue entry with its ready-to-install plan.
pub fn catalog_provider(state: &SharedState, args: &Value) -> Result<Value, String> {
    let catalog = load_catalog(state, args)?;
    if catalog.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(catalog);
    }
    let wanted = arg_str(args, "id")
        .or_else(|| arg_str(args, "provider"))
        .unwrap_or_default();
    let providers = catalog.get("providers").cloned().unwrap_or(json!({}));
    let Some(entry) = find_entry(&providers, &wanted) else {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("No catalogue provider {wanted}") }),
        );
    };
    Ok(json!({
        "status": "ok",
        "provider": entry,
        "plan": plan_provider(&entry, args),
        "fromCache": catalog.get("fromCache").cloned().unwrap_or(json!(false)),
    }))
}

fn meta_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("catalog-meta.json"))
}

fn read_meta(state: &SharedState) -> Map<String, Value> {
    meta_file(state)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

fn write_meta(state: &SharedState, data: &Map<String, Value>) -> Result<(), String> {
    let file = meta_file(state)?;
    let raw = serde_json::to_string_pretty(&json!(data)).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

fn pick_key(entry: &Value, args: &Value) -> String {
    if let Some(key) = arg_str(args, "apiKey").filter(|key| !key.is_empty()) {
        return key;
    }
    if args.get("useEnv").and_then(Value::as_bool) == Some(false) {
        return String::new();
    }
    for name in env_list(entry) {
        if let Some(name) = name.as_str() {
            if let Ok(value) = std::env::var(name) {
                if !value.trim().is_empty() {
                    return value.trim().to_string();
                }
            }
        }
    }
    String::new()
}

/// F101: turn a catalogue entry into a configured F066 provider.
pub fn add_catalog_provider(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id")
        .or_else(|| arg_str(args, "provider"))
        .unwrap_or_default()
        .trim()
        .to_string();
    if id.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "provider id is required" }),
        );
    }
    let catalog = load_catalog(state, args)?;
    if catalog.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(catalog);
    }
    let providers = catalog.get("providers").cloned().unwrap_or(json!({}));
    let Some(entry) = find_entry(&providers, &id) else {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("No catalogue provider {id}") }),
        );
    };
    let plan = plan_provider(&entry, args);
    if plan.get("supported").and_then(Value::as_bool) != Some(true) {
        return Ok(json!({
            "status": "error",
            "code": "EUNSUPPORTED",
            "detail": plan.get("reason").cloned().unwrap_or(Value::Null),
            "provider": plan.get("id").cloned().unwrap_or(Value::Null),
        }));
    }
    let Some(base_url) = plan
        .get("baseUrl")
        .and_then(Value::as_str)
        .map(str::to_string)
    else {
        return Ok(
            json!({ "status": "error", "code": "ENOURL", "detail": format!("{id} has no usable API base URL"), "provider": id }),
        );
    };
    let api_key = pick_key(&entry, args);
    let models: Vec<String> = args
        .get("models")
        .and_then(Value::as_array)
        .filter(|models| !models.is_empty())
        .map(|models| {
            models
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_else(|| {
            plan.get("models")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|model| model.get("id").and_then(Value::as_str).map(str::to_string))
                .collect()
        });
    let provider_id = plan
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or(&id)
        .to_string();
    if models.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "ENOMODELS", "detail": format!("{provider_id} lists no chat models"), "provider": provider_id }),
        );
    }
    let default_model = arg_str(args, "model")
        .or_else(|| {
            plan.get("defaultModel")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .or_else(|| models.first().cloned());

    let added = super::providers::add_provider(
        state,
        &json!({
            "id": provider_id,
            "name": arg_str(args, "name").unwrap_or_else(|| plan.get("name").and_then(Value::as_str).unwrap_or(&provider_id).to_string()),
            "protocol": plan.get("protocol").cloned().unwrap_or(json!("openai")),
            "baseUrl": base_url,
            "models": models,
            "model": default_model,
            "apiKey": if api_key.is_empty() { Value::Null } else { json!(api_key) },
            "headers": args.get("headers").cloned().unwrap_or(json!({})),
            "discover": false,
        }),
    )?;
    if added.get("status").and_then(Value::as_str) != Some("ok") {
        let mut out = added;
        if let Some(object) = out.as_object_mut() {
            object.insert("provider".to_string(), json!(provider_id));
            object.insert("catalog".to_string(), json!(true));
        }
        return Ok(out);
    }

    let mut meta = read_meta(state);
    let key_from_env =
        arg_str(args, "apiKey").is_none_or(|key| key.is_empty()) && !api_key.is_empty();
    meta.insert(
        provider_id.clone(),
        json!({
            "catalog": true,
            "source": catalog.get("source").cloned().unwrap_or(Value::Null),
            "doc": plan.get("doc").cloned().unwrap_or(Value::Null),
            "npm": plan.get("npm").cloned().unwrap_or(Value::Null),
            "env": plan.get("env").cloned().unwrap_or(json!([])),
            "models": models.len(),
            "keyFromEnv": key_from_env,
            "at": chrono::Utc::now().to_rfc3339(),
        }),
    );
    write_meta(state, &meta)?;

    Ok(json!({
        "status": "ok",
        "catalog": true,
        "provider": provider_id,
        "name": plan.get("name").cloned().unwrap_or(Value::Null),
        "protocol": plan.get("protocol").cloned().unwrap_or(Value::Null),
        "baseUrl": base_url,
        "models": models,
        "count": models.len(),
        "defaultModel": default_model,
        "keyStored": !api_key.is_empty(),
        "env": plan.get("env").cloned().unwrap_or(json!([])),
        "doc": plan.get("doc").cloned().unwrap_or(Value::Null),
        "hasKey": !api_key.is_empty(),
        "reason": Value::Null,
    }))
}

/// F101: catalogue provenance for an installed provider.
pub fn catalog_meta(state: &SharedState, args: &Value) -> Result<Value, String> {
    let meta = read_meta(state);
    if let Some(id) = arg_str(args, "id").or_else(|| arg_str(args, "provider")) {
        return Ok(
            json!({ "status": "ok", "meta": meta.get(&id).cloned().unwrap_or(Value::Null) }),
        );
    }
    Ok(json!({ "status": "ok", "meta": meta, "count": meta.len() }))
}

/// F101: forget catalogue provenance for a provider.
pub fn remove_catalog_meta(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id")
        .or_else(|| arg_str(args, "provider"))
        .unwrap_or_default();
    let mut meta = read_meta(state);
    meta.remove(&id);
    write_meta(state, &meta)?;
    Ok(json!({ "status": "ok", "removed": id }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans_gateway_anthropic_and_bedrock() {
        let gateway = json!({
            "id": "demo-gw", "name": "Demo Gateway", "env": ["DEMO_GW_KEY"],
            "npm": "@ai-sdk/openai-compatible", "api": "https://gateway.example.com/v1",
            "doc": "https://example.com/docs",
            "models": {
                "gw-fast": { "id": "gw-fast", "name": "GW Fast", "tool_call": true, "modalities": { "output": ["text"] }, "limit": { "context": 128000, "output": 8192 } },
                "gw-image": { "id": "gw-image", "type": "image", "modalities": { "output": ["image"] } }
            }
        });
        let plan = plan_provider(&gateway, &json!({}));
        assert_eq!(plan.get("protocol").and_then(Value::as_str), Some("openai"));
        assert_eq!(plan.get("modelCount").and_then(Value::as_u64), Some(1));
        assert_eq!(plan.get("supported").and_then(Value::as_bool), Some(true));

        let anthropic = json!({ "id": "demo-anthropic", "npm": "@ai-sdk/anthropic", "models": {} });
        assert_eq!(protocol_for(&anthropic), "anthropic");
        assert_eq!(
            base_url_for(&anthropic).as_deref(),
            Some("https://api.anthropic.com/v1")
        );

        let bedrock =
            json!({ "id": "amazon-bedrock", "npm": "@ai-sdk/amazon-bedrock", "models": {} });
        assert_eq!(
            plan_provider(&bedrock, &json!({}))
                .get("supported")
                .and_then(Value::as_bool),
            Some(false)
        );
    }
}
