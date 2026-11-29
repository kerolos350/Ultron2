//! F092 Config file: one hand-editable file for settings and providers.
//!
//! Reads an OpenCode-style JSONC config from the workspace or data directory,
//! merges its `settings` into the layered settings store and its `provider`
//! map into the F066 provider list (tagged `source: "config"`). Env var
//! placeholders (`{env:NAME}` / `${NAME}`) are resolved for API keys, which are
//! saved under `config:<id>` so they survive a restart.

use crate::features::{keys, providers, settings, SharedState, CATALOGUE};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;

const CONFIG_NAMES: &[&str] = &["ultron.config.json", "opencode.json"];

fn strip_comments(text: &str) -> String {
    let mut out = String::new();
    let mut quote: Option<char> = None;
    let mut escape = false;
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let char = chars[i];
        let next = chars.get(i + 1).copied().unwrap_or('\0');
        if let Some(q) = quote {
            out.push(char);
            if escape {
                escape = false;
            } else if char == '\\' {
                escape = true;
            } else if char == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        if char == '"' || char == '\'' {
            quote = Some(char);
            out.push(char);
            i += 1;
            continue;
        }
        if char == '/' && next == '/' {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            out.push('\n');
            continue;
        }
        if char == '/' && next == '*' {
            i += 2;
            while i < chars.len()
                && !(chars[i] == '*' && chars.get(i + 1).copied().unwrap_or('\0') == '/')
            {
                i += 1;
            }
            // Skip past the closing `*/` (two characters).
            i += 2;
            continue;
        }
        out.push(char);
        i += 1;
    }
    // Trailing commas before a closing brace/bracket are a common hand-edit slip.
    remove_trailing_commas(&out)
}

/// Remove a comma that is followed (ignoring whitespace) by `}` or `]`.
fn remove_trailing_commas(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && (chars[j] == '}' || chars[j] == ']') {
                i += 1;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn parse_jsonc(text: &str) -> serde_json::Result<Value> {
    let cleaned = strip_comments(text);
    let cleaned = cleaned.trim_start_matches('\u{FEFF}');
    serde_json::from_str::<Value>(cleaned)
}

fn is_plain_object(value: &Value) -> bool {
    value.is_object()
}

fn deep_merge(base: &Map<String, Value>, next: &Map<String, Value>) -> Map<String, Value> {
    let mut out = base.clone();
    for (key, value) in next {
        let merged =
            if is_plain_object(value) && is_plain_object(out.get(key).unwrap_or(&Value::Null)) {
                Value::Object(deep_merge(
                    out.get(key).unwrap().as_object().unwrap(),
                    value.as_object().unwrap(),
                ))
            } else {
                value.clone()
            };
        out.insert(key.clone(), merged);
    }
    out
}

fn env_value(value: &str) -> String {
    if let Some(name) = env_var_name(value) {
        return std::env::var(name).unwrap_or_default();
    }
    value.to_string()
}

/// Extract the env var name from `{env:NAME}`, `${NAME}`, or `$NAME`.
fn env_var_name(value: &str) -> Option<String> {
    if let Some(rest) = value.strip_prefix("{env:") {
        let end = rest.find('}')?;
        let name = &rest[..end];
        (name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && &rest[end..] == "}")
            .then_some(name.to_string())
    } else if let Some(rest) = value.strip_prefix("${") {
        let end = rest.find('}')?;
        let name = &rest[..end];
        (name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && &rest[end..] == "}")
            .then_some(name.to_string())
    } else if let Some(rest) = value.strip_prefix('$') {
        let name: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
            .collect();
        (!name.is_empty() && rest.len() == name.len()).then_some(name)
    } else {
        None
    }
}

fn provider_protocol(id: &str, def: &Map<String, Value>) -> String {
    let declared = def
        .get("protocol")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_lowercase();
    if matches!(declared.as_str(), "anthropic" | "gemini" | "openai") {
        return declared;
    }
    let npm = def
        .get("npm")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_lowercase();
    if npm.contains("anthropic") {
        return "anthropic".to_string();
    }
    if npm.contains("google") {
        return "gemini".to_string();
    }
    let name = format!(
        "{} {}",
        id,
        def.get("name").and_then(Value::as_str).unwrap_or("")
    )
    .to_lowercase();
    if name.contains("anthropic") || name.contains("claude") {
        return "anthropic".to_string();
    }
    if name.contains("gemini") || name.contains("google") {
        return "gemini".to_string();
    }
    "openai".to_string()
}

fn model_ids(def: &Map<String, Value>) -> Vec<String> {
    let mut list = Vec::new();
    let mut push = |value: &Value| {
        let id = value
            .as_str()
            .map(|s| s.trim_start_matches("models/").trim().to_string())
            .or_else(|| {
                value
                    .as_object()
                    .and_then(|o| {
                        o.get("id")
                            .or_else(|| o.get("name"))
                            .and_then(Value::as_str)
                    })
                    .map(|s| s.trim().to_string())
            })
            .filter(|s| !s.is_empty());
        if let Some(id) = id {
            if !list.contains(&id) {
                list.push(id);
            }
        }
    };
    match def.get("models") {
        Some(Value::Array(models)) => {
            for m in models {
                push(m);
            }
        }
        Some(Value::Object(models)) => {
            for k in models.keys() {
                push(&Value::String(k.clone()));
            }
        }
        _ => {}
    }
    if let Some(m) = def.get("model") {
        push(m);
    }
    if let Some(models) = def.get("model").and_then(Value::as_array) {
        models.iter().for_each(push);
    }
    list
}

/// Normalize the config's `provider` map into F066 records, saving any env
/// keys under `config:<id>`. Returns the records and whether F007 exists.
fn normalize_provider_config(
    state: &SharedState,
    config: &Map<String, Value>,
) -> (Vec<Value>, bool) {
    let map = config
        .get("provider")
        .and_then(Value::as_object)
        .or_else(|| config.get("providers").and_then(Value::as_object))
        .cloned()
        .unwrap_or_default();
    let mut providers = Vec::new();
    for (raw_id, def) in map {
        if !is_plain_object(&def) {
            continue;
        }
        let obj = def.as_object().unwrap();
        let id = raw_id
            .to_lowercase()
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '-'
                }
            })
            .collect::<String>();
        let options = obj
            .get("options")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let base_url = obj
            .get("baseUrl")
            .or_else(|| obj.get("baseURL"))
            .or_else(|| obj.get("endpoint"))
            .or_else(|| options.get("baseURL"))
            .or_else(|| options.get("baseUrl"))
            .or_else(|| options.get("endpoint"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim_end_matches('/')
            .to_string();
        if base_url.is_empty() {
            continue;
        }
        let models = model_ids(obj);
        let api_key = obj
            .get("apiKey")
            .or_else(|| options.get("apiKey"))
            .or_else(|| options.get("key"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let key_name = if !api_key.is_empty() {
            Some(format!("config:{}", id))
        } else {
            None
        };
        if let Some(name) = &key_name {
            let _ = keys::save_key(state, &json!({ "name": name, "value": env_value(api_key) }));
        }
        let model_meta = obj
            .get("models")
            .and_then(Value::as_object)
            .cloned()
            .map(Value::Object)
            .unwrap_or(Value::Object(Map::new()));
        let headers = obj
            .get("headers")
            .or_else(|| options.get("headers"))
            .and_then(Value::as_object)
            .cloned()
            .map(Value::Object)
            .unwrap_or(Value::Object(Map::new()));
        let name = obj
            .get("name")
            .or_else(|| options.get("name"))
            .and_then(Value::as_str)
            .unwrap_or(&raw_id)
            .to_string();
        providers.push(json!({
            "id": id,
            "name": name,
            "protocol": provider_protocol(&id, obj),
            "baseUrl": base_url,
            "models": models,
            "defaultModel": def.get("model").and_then(Value::as_str)
                .or_else(|| models.first().map(|s| s.as_str()))
                .unwrap_or(""),
            "keyName": key_name,
            "headers": headers,
            "source": "config",
            "modelMeta": model_meta,
            "updatedAt": chrono::Utc::now().to_rfc3339(),
        }));
    }
    let has_f007 = CATALOGUE.iter().any(|spec| spec.id == "F007");
    (providers, has_f007)
}

fn candidate_files(state: &SharedState, explicit: Option<&str>) -> Vec<PathBuf> {
    if let Some(file) = explicit {
        return vec![PathBuf::from(file)];
    }
    let st = state.read().expect("state lock");
    let root = st.workspace.clone();
    let data_dir = st.data_dir.clone();
    drop(st);
    let mut files = Vec::new();
    let mut push = |file: PathBuf| {
        if !files.iter().any(|f| f == &file) {
            files.push(file);
        }
    };
    for name in CONFIG_NAMES {
        push(root.join(name));
    }
    push(root.join(".ultron").join("config.json"));
    push(data_dir.join("config.json"));
    files
}

/// F092: load a config file, apply its settings and import its providers.
pub fn load_config(state: &SharedState, args: &Value) -> Result<Value, String> {
    let explicit = args.get("file").and_then(Value::as_str);
    let files = candidate_files(state, explicit);
    let mut loaded = Vec::new();
    let mut merged: Map<String, Value> = Map::new();

    for file in &files {
        if !file.is_file() {
            continue;
        }
        let parsed = match fs::read_to_string(file)
            .map_err(|e| e.to_string())
            .and_then(|raw| parse_jsonc(&raw).map_err(|e| e.to_string()))
        {
            Ok(value) => value,
            Err(detail) => {
                loaded.push(json!({
                    "file": file.display().to_string(),
                    "status": "error",
                    "detail": detail,
                }));
                continue;
            }
        };
        if !is_plain_object(&parsed) {
            loaded.push(json!({
                "file": file.display().to_string(),
                "status": "error",
                "detail": "Config root must be an object",
            }));
            continue;
        }
        let obj = parsed.as_object().unwrap();
        merged = deep_merge(&merged, obj);
        loaded.push(json!({ "file": file.display().to_string(), "status": "ok" }));
    }

    let settings_obj = merged
        .get("settings")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    for (key, value) in &settings_obj {
        let _ = settings::set_setting(state, &json!({ "key": key, "value": value }));
    }

    let (providers, _has_f007) = normalize_provider_config(state, &merged);
    let kept = providers::provider_list(state)
        .into_iter()
        .filter(|p| p.get("source").and_then(Value::as_str) != Some("config"))
        .collect::<Vec<Value>>();
    let mut next = kept;
    next.extend(providers.iter().cloned());
    providers::save_provider_list(state, &next)?;
    providers::invalidate_model_cache(state);

    let ok_files: Vec<Value> = loaded
        .iter()
        .filter(|e| e.get("status").and_then(Value::as_str) == Some("ok"))
        .map(|e| e.get("file").cloned().unwrap_or(Value::Null))
        .collect();
    let setting_keys: Vec<String> = settings_obj.keys().cloned().collect();

    Ok(json!({
        "status": "ok",
        "files": loaded,
        "used": ok_files,
        "settings": setting_keys,
        "providers": providers
            .iter()
            .map(|p| {
                json!({
                    "id": p.get("id").and_then(Value::as_str),
                    "name": p.get("name").and_then(Value::as_str),
                    "models": p.get("models").and_then(Value::as_array).map(|a| a.len()),
                })
            })
            .collect::<Vec<Value>>(),
    }))
}

/// F092: list the candidate config file path names (read-only preview).
pub fn config_paths(_state: &SharedState, _args: &Value) -> Result<Value, String> {
    Ok(json!({
        "status": "ok",
        "files": CONFIG_NAMES.iter().map(|name| name.to_string()).collect::<Vec<_>>(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self as fs2};
    use std::path::Path;
    use std::sync::{Arc, RwLock};

    fn tmp_dir(suffix: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "ultron-config-test-{}-{}",
            std::process::id(),
            suffix
        ));
        p
    }

    fn test_state(workspace: &Path, data_dir: &Path) -> SharedState {
        let store = crate::state::AppState::new(
            workspace.to_path_buf(),
            data_dir.to_path_buf(),
            "0.1.0".to_string(),
        );
        Arc::new(RwLock::new(store))
    }

    #[test]
    fn loads_settings_providers_and_parse_jsonc() {
        let workspace = tmp_dir("cfg-ws");
        let data_dir = tmp_dir("cfg-data");
        let _ = fs2::remove_dir_all(&workspace);
        let _ = fs2::remove_dir_all(&data_dir);
        fs2::create_dir_all(&workspace).unwrap();
        fs2::create_dir_all(&data_dir).unwrap();
        let state = test_state(&workspace, &data_dir);

        let file = workspace.join("ultron.config.json");
        fs2::write(
            &file,
            r#"{
      // hand-editable comments are allowed
      "settings": { "theme": "light", "model": "acme:free-model:free" },
      "provider": {
        "acme": {
          "npm": "@ai-sdk/openai-compatible",
          "name": "Acme Gateway",
          "options": { "baseURL": "https://acme.test/v1", "apiKey": "{env:ULTRON_TEST_KEY}" },
          "models": { "free-model:free": { "name": "Free model" }, "paid-model": {} },
        },
      },
    }"#,
        )
        .unwrap();
        std::env::set_var("ULTRON_TEST_KEY", "sk-config-selftest");

        let result = load_config(&state, &json!({ "file": file.to_string_lossy() })).unwrap();
        assert_eq!(result.get("status").and_then(Value::as_str), Some("ok"));

        let stored = providers::provider_list(&state)
            .iter()
            .find(|p| {
                p.get("id").and_then(Value::as_str) == Some("acme")
                    && p.get("source").and_then(Value::as_str) == Some("config")
            })
            .cloned();
        assert!(stored.is_some());
        let stored = stored.unwrap();
        assert_eq!(
            stored
                .get("models")
                .and_then(Value::as_array)
                .map(|a| a.len()),
            Some(2)
        );
        assert_eq!(
            stored.get("keyName").and_then(Value::as_str),
            Some("config:acme")
        );
        assert_eq!(
            stored.get("protocol").and_then(Value::as_str),
            Some("openai")
        );
        assert_eq!(
            stored.get("baseUrl").and_then(Value::as_str),
            Some("https://acme.test/v1")
        );

        let settings = settings::load_settings(&state).unwrap();
        let model = settings
            .get("settings")
            .and_then(|s| s.get("model"))
            .and_then(Value::as_str);
        assert_eq!(model, Some("acme:free-model:free"));

        let parsed = parse_jsonc(r#"{ "a": 1, /* comment */ "b": [1,2,], }"#).unwrap();
        assert_eq!(parsed.get("a").and_then(Value::as_u64), Some(1));
        assert_eq!(
            parsed.get("b").and_then(Value::as_array).map(|a| a.len()),
            Some(2)
        );

        std::env::remove_var("ULTRON_TEST_KEY");
        let _ = fs2::remove_dir_all(&workspace);
        let _ = fs2::remove_dir_all(&data_dir);
    }
}
