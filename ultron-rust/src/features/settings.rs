//! Layered settings (F050) and the tabbed settings screen (F078).
//!
//! Settings merge four layers — built-in defaults, the user file, the project
//! file and the project-local file — and the F078 tabs render the same markup
//! the JavaScript module produces so the shipped stylesheet applies as-is.

use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

const TABS: &[&str] = &["general", "rules", "hooks", "keys", "about"];
const PERMISSION_MODES: &[&str] = &["ask", "accept-edits", "plan", "bypass", "auto"];
const HOOK_EVENTS: &[&str] = &[
    "sessionStart",
    "promptSubmit",
    "preTool",
    "postTool",
    "stop",
    "notification",
];

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn defaults() -> Map<String, Value> {
    let mut map = Map::new();
    for (key, value) in [
        ("model", json!("ultron-local")),
        ("mode", json!("ask")),
        ("sandbox", json!("workspace")),
        ("style", json!("concise")),
        ("agent", json!("build")),
        ("theme", json!("dark")),
        ("maxTurns", json!(8)),
        ("temperature", json!(0.4)),
        ("searchProvider", json!("duckduckgo")),
        ("readBeforeWrite", json!(true)),
        ("notifications", json!(true)),
    ] {
        map.insert(key.to_string(), value);
    }
    map
}

/// The three writable settings files plus their layer names.
fn layer_files(state: &SharedState) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok((
        st.data_dir.join("settings.json"),
        st.workspace.join(".ultron").join("settings.json"),
        st.workspace.join(".ultron").join("settings.local.json"),
    ))
}

fn read_json(path: &Path) -> Map<String, Value> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

/// F050: merge the four layers and record where each key came from.
pub fn load_settings(state: &SharedState) -> Result<Value, String> {
    let (user_file, project_file, local_file) = layer_files(state)?;
    let defaults = defaults();
    let user = read_json(&user_file);
    let project = read_json(&project_file);
    let local = read_json(&local_file);

    let mut merged = defaults.clone();
    for layer in [&user, &project, &local] {
        for (key, value) in layer {
            merged.insert(key.clone(), value.clone());
        }
    }
    let mut provenance = Map::new();
    for key in merged.keys() {
        let source = if local.contains_key(key) {
            "local"
        } else if project.contains_key(key) {
            "project"
        } else if user.contains_key(key) {
            "user"
        } else {
            "defaults"
        };
        provenance.insert(key.clone(), json!(source));
    }
    Ok(json!({
        "status": "ok",
        "settings": merged,
        "provenance": provenance,
        "files": {
            "user": user_file.display().to_string(),
            "project": project_file.display().to_string(),
            "local": local_file.display().to_string(),
        },
    }))
}

/// F050: write one key into a chosen layer (user by default).
pub fn set_setting(state: &SharedState, args: &Value) -> Result<Value, String> {
    let key = arg_str(args, "key").unwrap_or_default();
    if key.trim().is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "key is required" }));
    }
    let layer = arg_str(args, "layer").unwrap_or_else(|| "user".to_string());
    let (user_file, project_file, local_file) = layer_files(state)?;
    let file = match layer.as_str() {
        "user" => user_file,
        "project" => project_file,
        "local" => local_file,
        _ => {
            return Ok(
                json!({ "status": "error", "code": "EBADLAYER", "detail": "layer must be user, project or local" }),
            )
        }
    };
    let mut data = read_json(&file);
    data.insert(
        key.clone(),
        args.get("value").cloned().unwrap_or(Value::Null),
    );
    let raw =
        serde_json::to_string_pretty(&Value::Object(data.clone())).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())?;
    Ok(json!({
        "status": "ok",
        "key": key,
        "value": args.get("value").cloned().unwrap_or(Value::Null),
        "layer": layer,
        "file": file.display().to_string(),
    }))
}

/// F050: drop a layer's settings file.
pub fn reset_layer(state: &SharedState, args: &Value) -> Result<Value, String> {
    let layer = arg_str(args, "layer").unwrap_or_else(|| "local".to_string());
    let (user_file, project_file, local_file) = layer_files(state)?;
    let file = match layer.as_str() {
        "user" => user_file,
        "project" => project_file,
        "local" => local_file,
        _ => {
            return Ok(
                json!({ "status": "error", "code": "EBADLAYER", "detail": "layer must be user, project or local" }),
            )
        }
    };
    let _ = std::fs::remove_file(file);
    Ok(json!({ "status": "ok", "cleared": layer }))
}

/// F050/F078: the merged settings object.
pub fn current_settings(state: &SharedState) -> Result<Value, String> {
    let loaded = load_settings(state)?;
    Ok(json!({ "status": "ok", "settings": loaded.get("settings").cloned().unwrap_or(json!({})) }))
}

/* ------------------------------------------------------------------ stores */

fn rules_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("rules.json"))
}

fn hooks_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("hooks.json"))
}

fn read_rules(state: &SharedState) -> Vec<Value> {
    let Some(raw) = rules_file(state)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
    else {
        return Vec::new();
    };
    // The JavaScript store keeps the list under a "rules" key; older files may
    // be a bare array, so accept both.
    if let Ok(value) = serde_json::from_str::<Value>(&raw) {
        if let Some(list) = value.get("rules").and_then(Value::as_array) {
            return list.clone();
        }
        if let Some(list) = value.as_array() {
            return list.clone();
        }
    }
    Vec::new()
}

fn write_rules(state: &SharedState, rules: &[Value]) -> Result<(), String> {
    let file = rules_file(state)?;
    let payload = json!({ "rules": rules });
    let raw = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

fn read_hooks(state: &SharedState) -> Map<String, Value> {
    hooks_file(state)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.get("hooks").and_then(Value::as_object).cloned())
        .unwrap_or_default()
}

fn write_hooks(state: &SharedState, hooks: &Map<String, Value>) -> Result<(), String> {
    let file = hooks_file(state)?;
    let payload = json!({ "hooks": Value::Object(hooks.clone()) });
    let raw = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

/// F040 List permission rules.
pub fn list_rules(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let rules = read_rules(state);
    let count = rules.len();
    Ok(json!({ "status": "ok", "rules": rules, "count": count }))
}

/// F040 Save (upsert) a permission rule.
pub fn save_rule(state: &SharedState, args: &Value) -> Result<Value, String> {
    let mut rules = read_rules(state);
    let id = arg_str(args, "id").unwrap_or_else(|| format!("rule-{}", uuid::Uuid::new_v4()));
    let rule = json!({
        "id": id,
        "tool": arg_str(args, "tool").unwrap_or_else(|| "*".into()),
        "pattern": arg_str(args, "pattern").unwrap_or_else(|| "*".into()),
        "action": arg_str(args, "action").unwrap_or_else(|| "ask".into()),
        "note": arg_str(args, "note").unwrap_or_default(),
    });
    if let Some(existing) = rules
        .iter_mut()
        .find(|r| r.get("id").and_then(Value::as_str) == Some(id.as_str()))
    {
        *existing = rule.clone();
    } else {
        rules.push(rule.clone());
    }
    write_rules(state, &rules)?;
    Ok(json!({ "status": "ok", "rule": rule }))
}

/// F040 Remove a permission rule.
pub fn remove_rule(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").ok_or("id is required")?;
    let mut rules = read_rules(state);
    let before = rules.len();
    rules.retain(|r| r.get("id").and_then(Value::as_str) != Some(id.as_str()));
    write_rules(state, &rules)?;
    Ok(json!({ "status": "ok", "removed": before - rules.len() }))
}

/// F047 List hooks grouped by event.
pub fn list_hooks(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let hooks = read_hooks(state);
    Ok(json!({ "status": "ok", "hooks": hooks }))
}

/// F047 Remove a hook by id.
pub fn remove_hook(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").ok_or("id is required")?;
    let mut hooks = read_hooks(state);
    for (_event, list) in hooks.iter_mut() {
        if let Some(arr) = list.as_array_mut() {
            arr.retain(|h| h.get("id").and_then(Value::as_str) != Some(id.as_str()));
        }
    }
    write_hooks(state, &hooks)?;
    Ok(json!({ "status": "ok", "removed": id }))
}

/* ---------------------------------------------------------------- F078 tabs */

fn render_general(settings: &Map<String, Value>) -> String {
    let get = |key: &str, fallback: &str| -> String {
        settings
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or(fallback)
            .to_string()
    };
    let number = |key: &str, fallback: i64| -> i64 {
        settings
            .get(key)
            .and_then(Value::as_i64)
            .unwrap_or(fallback)
    };
    let style = get("style", "concise");
    let sandbox = get("sandbox", "workspace");
    let max_turns = number("maxTurns", 8);
    let select = |key: &str, options: &[&str], value: &str| -> String {
        let opts: String = options
            .iter()
            .map(|o| {
                format!(
                    "<option{}>{o}</option>",
                    if *o == value { " selected" } else { "" }
                )
            })
            .collect();
        format!("<label class=\"setting-row\"><span>{}</span><select data-setting=\"{key}\">{opts}</select></label>",
            escape_html(match key {
                "style" => "Output style",
                "sandbox" => "Sandbox level",
                _ => key,
            }))
    };
    [
        select("style", &["concise", "explanatory", "formal", "playful", "review"], &style),
        format!(
            "<label class=\"setting-row\"><span>Max turns</span><input type=\"number\" data-setting=\"maxTurns\" value=\"{max_turns}\"/></label>"
        ),
        select("sandbox", &["read-only", "workspace", "full"], &sandbox),
    ]
    .join("\n")
}

fn render_rules(state: &SharedState) -> String {
    let rules = read_rules(state);
    let mode = "ask";
    let mode_options: String = PERMISSION_MODES
        .iter()
        .map(|m| {
            format!(
                "<option value=\"{m}\"{}>{m}</option>",
                if *m == mode { " selected" } else { "" }
            )
        })
        .collect();
    let rule_rows = if rules.is_empty() {
        "<div class=\"muted empty-row\">No rules yet — add one below to allow, ask about, or deny a tool call.</div>".to_string()
    } else {
        rules
            .iter()
            .map(|rule| {
                let id = rule.get("id").and_then(Value::as_str).unwrap_or("");
                let tool = rule.get("tool").and_then(Value::as_str).unwrap_or("*");
                let pattern = rule.get("pattern").and_then(Value::as_str).unwrap_or("*");
                let action = rule.get("action").and_then(Value::as_str).unwrap_or("ask");
                let note = rule.get("note").and_then(Value::as_str).unwrap_or("");
                format!(
                    "<div class=\"rule-row\" data-rule-id=\"{}\"><div class=\"rule-main\"><code class=\"rule-tool\">{}</code><span class=\"rule-pattern\" title=\"Argument pattern\">{}</span><em class=\"rule-action {}\">{}</em>{}</div><div class=\"row-actions\"><button type=\"button\" data-action=\"edit-rule\" data-id=\"{}\">Edit</button><button type=\"button\" data-action=\"remove-rule\" data-id=\"{}\">Remove</button></div></div>",
                    escape_html(id),
                    escape_html(tool),
                    escape_html(pattern),
                    escape_html(action),
                    escape_html(action),
                    if note.is_empty() { String::new() } else { format!("<span class=\"rule-note\">{}</span>", escape_html(note)) },
                    escape_html(id),
                    escape_html(id),
                )
            })
            .collect::<Vec<_>>()
            .join("")
    };
    format!(
        "<label class=\"setting-row\"><span>Permission mode</span><select data-setting=\"mode\">{mode_options}</select></label>\n<p class=\"muted settings-hint\">Rules are matched against the tool name and a regular expression over its JSON arguments. Deny beats ask, and ask beats allow.</p>\n<div class=\"rule-list\">{rule_rows}</div>"
    )
}

fn render_hooks(state: &SharedState) -> String {
    let hooks = read_hooks(state);
    let groups: String = HOOK_EVENTS
        .iter()
        .filter_map(|event| {
            let list = hooks.get(*event).and_then(Value::as_array).cloned().unwrap_or_default();
            if list.is_empty() {
                return None;
            }
            let rows: String = list
                .iter()
                .map(|hook| {
                    let id = hook.get("id").and_then(Value::as_str).unwrap_or("");
                    let matcher = hook.get("matcher").and_then(Value::as_str).unwrap_or("*");
                    let command = hook.get("command").and_then(Value::as_str).unwrap_or("");
                    let timeout = hook.get("timeoutMs").and_then(Value::as_f64).unwrap_or(10_000.0);
                    let secs = (timeout / 1000.0).round().max(1.0) as i64;
                    format!(
                        "<div class=\"hook-row\" data-hook-id=\"{}\"><div class=\"hook-main\"><strong class=\"hook-event\">{}</strong><code class=\"hook-matcher\" title=\"Tool matcher\">{}</code><code class=\"hook-command\" title=\"{}\">{}</code><span class=\"hook-timeout\">{secs}s</span></div><div class=\"row-actions\"><button type=\"button\" data-action=\"edit-hook\" data-id=\"{}\">Edit</button><button type=\"button\" data-action=\"remove-hook\" data-id=\"{}\">Remove</button></div></div>",
                        escape_html(id),
                        escape_html(event),
                        escape_html(matcher),
                        escape_html(command),
                        escape_html(command),
                        escape_html(id),
                        escape_html(id),
                    )
                })
                .collect();
            Some(format!("<div class=\"hook-group\"><h4 class=\"hook-group-title\">{}</h4>{rows}</div>", escape_html(event)))
        })
        .collect();
    format!(
        "<p class=\"muted settings-hint\">Hooks run a shell command on lifecycle events. The JSON payload arrives on stdin; exiting with status 2 (or printing <code>{{\"block\":true}}</code>) blocks the action.</p>\n<div class=\"hook-list\">{}</div>",
        if groups.is_empty() { "<div class=\"muted empty-row\">No hooks configured — add one below.</div>".to_string() } else { groups }
    )
}

fn render_keys(state: &SharedState) -> Result<String, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    if st.keys.is_empty() {
        return Ok("<div class=\"muted\">No keys stored</div>".to_string());
    }
    Ok(st
        .keys
        .values()
        .map(|k| {
            format!(
                "<div class=\"key-row\"><strong>{}</strong><code>{}</code><button data-action=\"delete-key\" data-name=\"{}\">Delete</button></div>",
                escape_html(&k.name),
                escape_html(&crate::features::keys::mask_key(&k.value)),
                escape_html(&k.name),
            )
        })
        .collect::<Vec<_>>()
        .join(""))
}

fn render_about(state: &SharedState) -> Result<String, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(format!(
        "<div class=\"about\"><h3>Ultron {} </h3><p>{}</p><p>{} features loaded</p></div>",
        escape_html(&st.version),
        escape_html(&st.workspace.display().to_string()),
        crate::features::CATALOGUE.len(),
    ))
}

/// F078 Render a settings tab to the markup the renderer inserts.
pub fn render_settings(state: &SharedState, args: &Value) -> Result<Value, String> {
    let requested = arg_str(args, "tab").unwrap_or_else(|| "general".to_string());
    let tab = if TABS.contains(&requested.as_str()) {
        requested
    } else {
        "general".to_string()
    };
    let settings = load_settings(state)?;
    let settings_map = settings
        .get("settings")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();

    let body = match tab.as_str() {
        "rules" => render_rules(state),
        "hooks" => render_hooks(state),
        "keys" => render_keys(state)?,
        "about" => render_about(state)?,
        _ => render_general(&settings_map),
    };
    let sections: String = TABS
        .iter()
        .map(|name| {
            format!(
                "<button type=\"button\" class=\"settings-tab{}\" data-tab=\"{name}\">{}</button>",
                if *name == tab { " active" } else { "" },
                escape_html(&format!("{}{}", name[..1].to_uppercase(), &name[1..])),
            )
        })
        .collect();
    let html = format!(
        "<div class=\"settings-screen\" id=\"settings-screen\"><nav class=\"settings-tabs\">{sections}</nav><section class=\"settings-body\" data-tab=\"{tab}\">{body}</section></div>"
    );
    Ok(json!({ "status": "ok", "tab": tab, "tabs": TABS, "settings": settings_map, "html": html }))
}

/// F078 Read one setting value.
pub fn read_setting(state: &SharedState, args: &Value) -> Result<Value, String> {
    let key = arg_str(args, "key").unwrap_or_default();
    let loaded = load_settings(state)?;
    let settings = loaded.get("settings").cloned().unwrap_or(json!({}));
    let exists = settings.get(&key).is_some();
    Ok(json!({
        "status": "ok",
        "key": key,
        "value": settings.get(&key).cloned().unwrap_or(Value::Null),
        "exists": exists,
    }))
}

/// F078 Save a setting; "mode" is a plain value in this build.
pub fn save_setting(state: &SharedState, args: &Value) -> Result<Value, String> {
    let key = arg_str(args, "key").unwrap_or_default();
    if key.trim().is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "key is required" }));
    }
    let mut stored = set_setting(state, args)?;
    if let Some(obj) = stored.as_object_mut() {
        obj.insert("persisted".to_string(), json!(true));
    }
    Ok(stored)
}
