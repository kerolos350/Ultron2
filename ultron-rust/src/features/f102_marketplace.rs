//! F102 Claude Code marketplace: browse a `marketplace.json` catalogue of many
//! plugins and skills and install any entry.
//!
//! Browsing never clones: a GitHub manifest is fetched over HTTPS and cached in
//! `~/.ultron/marketplaces/<id>/marketplace.json`, so a catalogue of thousands
//! of entries opens instantly. An install clones or copies only what that one
//! entry needs, then records it in the plugin store.

use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

const CACHE_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const DEFAULT_LIMIT: usize = 40;

struct Builtin {
    id: &'static str,
    name: &'static str,
    url: &'static str,
    homepage: &'static str,
    description: &'static str,
}

const MARKETPLACES: &[Builtin] = &[
    Builtin {
        id: "claude-plugins-community",
        name: "Claude plugins community",
        url: "https://github.com/anthropics/claude-plugins-community.git",
        homepage: "https://github.com/anthropics/claude-plugins-community",
        description: "Anthropic's community marketplace: thousands of third-party Claude Code plugins and skills.",
    },
    Builtin {
        id: "superpowers-marketplace",
        name: "Superpowers marketplace",
        url: "https://github.com/obra/superpowers-marketplace.git",
        homepage: "https://github.com/obra/superpowers-marketplace",
        description: "Curated Claude Code marketplace of skills, workflows and productivity tools.",
    },
];

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn entry_str<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("")
}

fn now_ms() -> u64 {
    chrono::Utc::now().timestamp_millis().max(0) as u64
}

/// A single safe folder segment (`a/b` → `a-b`).
pub fn safe_segment(value: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in value.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '.' {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if ch == '-' {
            out.push('-');
            last_dash = true;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_matches('-').to_string()
}

fn marketplaces_dir(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let dir = st.data_dir.join("marketplaces");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn cache_file(state: &SharedState, id: &str) -> Result<PathBuf, String> {
    let segment = safe_segment(id);
    let dir = marketplaces_dir(state)?.join(if segment.is_empty() {
        "marketplace"
    } else {
        &segment
    });
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("marketplace.json"))
}

fn store_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("marketplaces.json"))
}

fn read_store(state: &SharedState) -> Map<String, Value> {
    store_file(state)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

fn write_store(state: &SharedState, data: &Map<String, Value>) -> Result<(), String> {
    let file = store_file(state)?;
    let raw = serde_json::to_string_pretty(&json!(data)).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

fn added_marketplaces(state: &SharedState) -> Vec<Value> {
    read_store(state)
        .get("added")
        .and_then(Value::as_object)
        .map(|map| map.values().cloned().collect())
        .unwrap_or_default()
}

fn catalog_entry(state: &SharedState, id: &str) -> Option<Value> {
    read_store(state)
        .get("catalog")
        .and_then(Value::as_object)
        .and_then(|map| map.get(id))
        .cloned()
}

fn write_catalog(state: &SharedState, id: &str, value: Value) -> Result<(), String> {
    let mut store = read_store(state);
    let mut catalog = store
        .get("catalog")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    catalog.insert(id.to_string(), value);
    store.insert("catalog".to_string(), Value::Object(catalog));
    write_store(state, &store)
}

fn find_known(state: &SharedState, id: &str) -> Option<Value> {
    let needle = id.trim().to_ascii_lowercase();
    if needle.is_empty() {
        return None;
    }
    if let Some(builtin) = MARKETPLACES.iter().find(|market| market.id == needle) {
        return Some(json!({
            "id": builtin.id,
            "name": builtin.name,
            "url": builtin.url,
            "homepage": builtin.homepage,
            "description": builtin.description,
        }));
    }
    added_marketplaces(state).into_iter().find(|market| {
        entry_str(market, "id").to_ascii_lowercase() == needle
            || entry_str(market, "name").to_ascii_lowercase() == needle
    })
}

fn git_available() -> bool {
    std::process::Command::new("git")
        .arg("--version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

fn normalize_git_url(value: &str) -> String {
    let mut url = value.trim().to_string();
    if url.is_empty() {
        return String::new();
    }
    let known_scheme = ["https://", "http://", "git@", "ssh://", "file://"]
        .iter()
        .any(|prefix| url.to_ascii_lowercase().starts_with(prefix));
    if !known_scheme {
        let parts: Vec<&str> = url.split('/').collect();
        if parts.len() == 2 && parts.iter().all(|part| !part.is_empty()) {
            url = format!("https://github.com/{url}");
        } else {
            return String::new();
        }
    }
    if (url.starts_with("http://") || url.starts_with("https://")) && !url.ends_with(".git") {
        url.push_str(".git");
    }
    url
}

fn manifest_candidates(url: &str) -> Vec<(String, String)> {
    let http_url = normalize_git_url(url);
    if http_url.is_empty() {
        return Vec::new();
    }
    let Some(rest) = http_url
        .strip_prefix("https://")
        .or_else(|| http_url.strip_prefix("http://"))
    else {
        return Vec::new();
    };
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() != 3 {
        return Vec::new();
    }
    let host = parts[0];
    if !host.eq_ignore_ascii_case("github.com") {
        return Vec::new();
    }
    let repo = parts[2].trim_end_matches(".git");
    let mut out = Vec::new();
    for reference in ["main", "master"] {
        for file in [".claude-plugin/marketplace.json", "marketplace.json"] {
            out.push((
                format!(
                    "https://raw.githubusercontent.com/{}/{}/{reference}/{file}",
                    parts[1], repo
                ),
                reference.to_string(),
            ));
        }
    }
    out
}

fn fetch_manifest(url: &str, timeout_ms: u64) -> Option<(Value, String, String)> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(timeout_ms.max(1000)))
        .user_agent("ultron-marketplace")
        .build()
        .ok()?;
    for (raw_url, reference) in manifest_candidates(url) {
        let Ok(response) = client
            .get(&raw_url)
            .header("Accept", "application/json")
            .send()
        else {
            continue;
        };
        if !response.status().is_success() {
            continue;
        }
        let Ok(raw) = response.json::<Value>() else {
            continue;
        };
        if raw.get("plugins").and_then(Value::as_array).is_some() {
            return Some((raw, raw_url, reference));
        }
    }
    None
}

fn normalize_entry(entry: &Value) -> Value {
    let raw = entry.get("source").cloned().unwrap_or(Value::Null);
    let mut kind = "path".to_string();
    let mut url = String::new();
    let mut subpath = String::new();
    match &raw {
        Value::String(text) => subpath = text.clone(),
        Value::Object(map) => {
            let source_type = map
                .get("source")
                .or_else(|| map.get("type"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_ascii_lowercase();
            match source_type.as_str() {
                "git-subdir" => {
                    kind = "git".into();
                    url = normalize_git_url(map.get("url").and_then(Value::as_str).unwrap_or(""));
                    subpath = map
                        .get("path")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                }
                "github" | "git" | "url" => {
                    kind = "git".into();
                    url = normalize_git_url(
                        map.get("url")
                            .or_else(|| map.get("repo"))
                            .or_else(|| map.get("repository"))
                            .and_then(Value::as_str)
                            .unwrap_or(""),
                    );
                }
                "directory" | "local" | "path" => {
                    kind = "path".into();
                    subpath = map
                        .get("path")
                        .or_else(|| map.get("url"))
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                }
                _ => {
                    if let Some(raw_url) = map.get("url").and_then(Value::as_str) {
                        kind = "git".into();
                        url = normalize_git_url(raw_url);
                    } else if let Some(path) = map.get("path").and_then(Value::as_str) {
                        subpath = path.to_string();
                    }
                }
            }
        }
        _ => {}
    }
    let author = entry.get("author").map(|author| {
        author
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| author.as_str().unwrap_or("").to_string())
    });
    json!({
        "name": entry.get("name").or_else(|| entry.get("id")).and_then(Value::as_str).unwrap_or(""),
        "displayName": entry.get("displayName").cloned().unwrap_or(Value::Null),
        "description": entry.get("description").and_then(Value::as_str).unwrap_or(""),
        "category": entry.get("category").cloned().unwrap_or(Value::Null),
        "tags": entry.get("tags").cloned().unwrap_or(json!([])),
        "homepage": entry.get("homepage").cloned().unwrap_or(Value::Null),
        "version": entry.get("version").cloned().unwrap_or(Value::Null),
        "author": author.map_or(Value::Null, Value::String),
        "strict": entry.get("strict").and_then(Value::as_bool).unwrap_or(false),
        "skills": entry.get("skills").cloned().unwrap_or(json!([])),
        "mcpServers": entry.get("mcpServers").cloned().unwrap_or(Value::Null),
        "source": {
            "kind": kind,
            "url": url,
            "path": subpath,
            "ref": raw.get("ref").cloned().unwrap_or(Value::Null),
            "sha": raw.get("sha").cloned().unwrap_or(Value::Null),
        },
    })
}

fn manifest_file(dir: &Path) -> Option<PathBuf> {
    [".claude-plugin/marketplace.json", "marketplace.json"]
        .iter()
        .map(|name| dir.join(name))
        .find(|path| path.is_file())
}

fn read_marketplace(dir: &Path) -> Option<Value> {
    let file = manifest_file(dir)?;
    let raw = std::fs::read_to_string(&file).ok()?;
    let raw: Value = serde_json::from_str(&raw).ok()?;
    descriptor_from_raw(&raw, dir, &file)
}

fn descriptor_from_raw(raw: &Value, dir: &Path, file: &Path) -> Option<Value> {
    if !raw.is_object() {
        return None;
    }
    let plugins: Vec<Value> = raw
        .get("plugins")
        .and_then(Value::as_array)
        .map(|plugins| {
            plugins
                .iter()
                .map(normalize_entry)
                .filter(|entry| !entry_str(entry, "name").is_empty())
                .collect()
        })
        .unwrap_or_default();
    let owner = raw.get("owner").map(|owner| {
        owner
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| owner.as_str().unwrap_or("").to_string())
    });
    Some(json!({
        "file": file.display().to_string(),
        "root": dir.display().to_string(),
        "name": raw.get("name").and_then(Value::as_str).unwrap_or_else(|| dir.file_name().and_then(|n| n.to_str()).unwrap_or("")).to_string(),
        "owner": owner.map_or(Value::Null, Value::String),
        "description": raw.get("metadata").and_then(|meta| meta.get("description")).and_then(Value::as_str)
            .or_else(|| raw.get("description").and_then(Value::as_str)).unwrap_or(""),
        "version": raw.get("metadata").and_then(|meta| meta.get("version")).and_then(Value::as_str)
            .or_else(|| raw.get("version").and_then(Value::as_str)).map(str::to_string),
        "renames": raw.get("renames").cloned().unwrap_or(json!({})),
        "plugins": plugins,
    }))
}

/// F102: built-in and user-added marketplaces with their cache state.
pub fn list_marketplaces(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let added = added_marketplaces(state);
    let mut known: Vec<(Value, &str)> = MARKETPLACES
        .iter()
        .map(|market| {
            (
                json!({
                    "id": market.id,
                    "name": market.name,
                    "url": market.url,
                    "homepage": market.homepage,
                    "description": market.description,
                }),
                "builtin",
            )
        })
        .collect();
    known.extend(added.into_iter().map(|market| (market, "added")));
    let marketplaces: Vec<Value> = known
        .into_iter()
        .map(|(market, source)| {
            let id = entry_str(&market, "id").to_string();
            let cached = catalog_entry(state, &id);
            let cache_exists = cache_file(state, &id).map(|path| path.is_file()).unwrap_or(false);
            let fetched_at = cached
                .as_ref()
                .and_then(|value| value.get("fetchedAt"))
                .and_then(Value::as_u64);
            json!({
                "id": id,
                "name": cached.as_ref().and_then(|value| value.get("name")).and_then(Value::as_str)
                    .or_else(|| market.get("name").and_then(Value::as_str)).unwrap_or(""),
                "url": market.get("url").cloned().unwrap_or(Value::Null),
                "path": market.get("path").cloned().unwrap_or(Value::Null),
                "homepage": market.get("homepage").cloned().unwrap_or_else(|| {
                    market.get("url").and_then(Value::as_str).map(|url| json!(url.trim_end_matches(".git"))).unwrap_or(Value::Null)
                }),
                "description": market.get("description").and_then(Value::as_str)
                    .or_else(|| cached.as_ref().and_then(|value| value.get("description")).and_then(Value::as_str))
                    .unwrap_or(""),
                "source": source,
                "cached": cached.is_some() && cache_exists,
                "fetchedAt": fetched_at.map_or(Value::Null, |value| json!(value)),
                "pluginCount": cached.as_ref().and_then(|value| value.get("pluginCount")).cloned().unwrap_or(Value::Null),
                "stale": fetched_at.map(|value| now_ms().saturating_sub(value) > CACHE_TTL_MS).unwrap_or(false),
            })
        })
        .collect();
    let count = marketplaces.len();
    Ok(
        json!({ "status": "ok", "marketplaces": marketplaces, "count": count, "git": git_available() }),
    )
}

fn read_cached_manifest(state: &SharedState, id: &str) -> Option<Value> {
    let file = cache_file(state, id).ok()?;
    std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

fn synthetic_root(state: &SharedState, id: &str) -> Result<PathBuf, String> {
    let dir = marketplaces_dir(state)?.join(safe_segment(id));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn descriptor_for_cache(state: &SharedState, id: &str, raw: &Value) -> Option<Value> {
    let root = synthetic_root(state, id).ok()?;
    let file = cache_file(state, id).ok()?;
    descriptor_from_raw(raw, &root, &file)
}

/// F102: read a marketplace from a local folder, the cache, or the network.
pub fn load_marketplace(state: &SharedState, args: &Value) -> Result<Value, String> {
    if let Some(path) = arg_str(args, "path").or_else(|| arg_str(args, "dir")) {
        let resolved = {
            let st = state.read().map_err(|e| e.to_string())?;
            st.resolve_in_root(&path)?
        };
        let Some(mut descriptor) = read_marketplace(&resolved) else {
            return Ok(json!({
                "status": "error",
                "code": "ENOMARKETPLACE",
                "detail": format!("No .claude-plugin/marketplace.json in {}", resolved.display()),
            }));
        };
        let default_id = entry_str(&descriptor, "name").to_string();
        let resolved_id = safe_segment(&arg_str(args, "id").unwrap_or(default_id));
        if let Some(object) = descriptor.as_object_mut() {
            object.insert("id".to_string(), json!(resolved_id));
            object.insert("local".to_string(), json!(true));
        }
        return Ok(json!({ "status": "ok", "marketplace": descriptor }));
    }

    let known = find_known(
        state,
        &arg_str(args, "id")
            .or_else(|| arg_str(args, "marketplace"))
            .unwrap_or_default(),
    );
    let id = safe_segment(
        &known
            .as_ref()
            .and_then(|market| market.get("id").and_then(Value::as_str))
            .map(str::to_string)
            .or_else(|| arg_str(args, "id"))
            .or_else(|| {
                known
                    .as_ref()
                    .and_then(|market| market.get("name").and_then(Value::as_str))
                    .map(str::to_string)
            })
            .or_else(|| arg_str(args, "marketplace"))
            .unwrap_or_default(),
    );
    let url = known
        .as_ref()
        .and_then(|market| {
            market
                .get("url")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .or_else(|| arg_str(args, "url"));
    if id.is_empty() && url.is_none() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "A marketplace id, url or path is required" }),
        );
    }
    let cache_id = if id.is_empty() {
        url.clone().unwrap_or_default()
    } else {
        id.clone()
    };
    let cached = catalog_entry(state, &cache_id);
    let raw_cached = read_cached_manifest(state, &cache_id);
    let fresh = cached
        .as_ref()
        .and_then(|value| value.get("fetchedAt"))
        .and_then(Value::as_u64)
        .map(|at| now_ms().saturating_sub(at) < CACHE_TTL_MS)
        .unwrap_or(false);
    let refresh = args
        .get("refresh")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if fresh && !refresh {
        if let Some(raw) = raw_cached.clone() {
            if let Some(descriptor) = descriptor_for_cache(state, &cache_id, &raw) {
                let mut out = descriptor;
                if let Some(object) = out.as_object_mut() {
                    object.insert("manifest".to_string(), raw);
                    object.insert("fromCache".to_string(), json!(true));
                }
                return Ok(json!({ "status": "ok", "marketplace": out }));
            }
        }
    }
    let Some(url) = url else {
        return Ok(
            json!({ "status": "error", "code": "ENOURL", "detail": format!("Marketplace {id} has no URL to refresh from") }),
        );
    };
    let timeout = args
        .get("timeoutMs")
        .and_then(Value::as_u64)
        .unwrap_or(15_000);
    let Some((raw, source, reference)) = fetch_manifest(&url, timeout) else {
        if let Some(raw) = raw_cached {
            if let Some(mut descriptor) = descriptor_for_cache(state, &cache_id, &raw) {
                if let Some(object) = descriptor.as_object_mut() {
                    object.insert("manifest".to_string(), raw);
                    object.insert("fromCache".to_string(), json!(true));
                }
                return Ok(json!({ "status": "ok", "marketplace": descriptor, "stale": true }));
            }
        }
        return Ok(
            json!({ "status": "error", "code": "EFETCH", "detail": format!("Could not read the marketplace manifest from {url}") }),
        );
    };
    if let Some(file) = cache_file(state, &cache_id).ok() {
        if let Ok(text) = serde_json::to_string(&raw) {
            let _ = crate::state::write_private(&file, &text);
        }
    }
    let plugin_count = raw
        .get("plugins")
        .and_then(Value::as_array)
        .map(|list| list.len())
        .unwrap_or(0);
    let _ = write_catalog(
        state,
        &cache_id,
        json!({
            "name": raw.get("name").and_then(Value::as_str).unwrap_or(&cache_id),
            "owner": raw.get("owner").and_then(|owner| owner.get("name")).cloned().unwrap_or_else(|| raw.get("owner").cloned().unwrap_or(Value::Null)),
            "description": raw.get("metadata").and_then(|meta| meta.get("description")).and_then(Value::as_str)
                .or_else(|| raw.get("description").and_then(Value::as_str)).unwrap_or(""),
            "version": raw.get("metadata").and_then(|meta| meta.get("version")).cloned().unwrap_or(Value::Null),
            "pluginCount": plugin_count,
            "source": source,
            "ref": reference,
            "fetchedAt": now_ms(),
        }),
    );
    let Some(mut descriptor) = descriptor_for_cache(state, &cache_id, &raw) else {
        return Ok(
            json!({ "status": "error", "code": "EFETCH", "detail": "The marketplace manifest had no readable plugins" }),
        );
    };
    if let Some(object) = descriptor.as_object_mut() {
        object.insert("manifest".to_string(), raw);
        object.insert("fromCache".to_string(), json!(false));
    }
    Ok(json!({ "status": "ok", "marketplace": descriptor }))
}

fn clone_repo(
    url: &str,
    dest: &Path,
    reference: Option<&str>,
    timeout_ms: u64,
) -> Result<(), (String, String)> {
    if !git_available() {
        return Err(("ENOGIT".to_string(), "git is not installed".to_string()));
    }
    let _ = std::fs::remove_dir_all(dest);
    if let Some(parent) = dest.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut command = std::process::Command::new("git");
    command.args(["clone", "--depth", "1"]);
    if let Some(reference) = reference {
        command.args(["--branch", reference]);
    } else {
        command.arg("--single-branch");
    }
    command.arg(url).arg(dest);
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "echo");
    let _ = timeout_ms;
    let output = command
        .output()
        .map_err(|error| ("EGIT".to_string(), error.to_string()))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err((
            "EGIT".to_string(),
            if detail.is_empty() {
                format!("git clone exited {:?}", output.status.code())
            } else {
                detail
            },
        ));
    }
    Ok(())
}

/// F102: register a marketplace from a folder or a git URL.
pub fn add_marketplace(state: &SharedState, args: &Value) -> Result<Value, String> {
    if let Some(path) = arg_str(args, "path").or_else(|| arg_str(args, "dir")) {
        let resolved = {
            let st = state.read().map_err(|e| e.to_string())?;
            st.resolve_in_root(&path)?
        };
        let Some(descriptor) = read_marketplace(&resolved) else {
            return Ok(json!({
                "status": "error",
                "code": "ENOMARKETPLACE",
                "detail": format!("No .claude-plugin/marketplace.json in {}", resolved.display()),
            }));
        };
        let name = entry_str(&descriptor, "name").to_string();
        let id = safe_segment(
            &arg_str(args, "id")
                .or_else(|| Some(name.clone()))
                .unwrap_or_else(|| {
                    resolved
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("marketplace")
                        .to_string()
                }),
        );
        let mut store = read_store(state);
        let mut added = store
            .get("added")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        added.insert(
            id.clone(),
            json!({
                "id": id,
                "name": name,
                "path": resolved.display().to_string(),
                "url": Value::Null,
                "description": entry_str(&descriptor, "description"),
                "addedAt": chrono::Utc::now().to_rfc3339(),
            }),
        );
        store.insert("added".to_string(), Value::Object(added));
        write_store(state, &store)?;
        let count = descriptor
            .get("plugins")
            .and_then(Value::as_array)
            .map(|list| list.len())
            .unwrap_or(0);
        return Ok(
            json!({ "status": "ok", "id": id, "name": name, "path": resolved.display().to_string(), "plugins": count }),
        );
    }

    let url = arg_str(args, "url").or_else(|| {
        find_known(state, &arg_str(args, "id").unwrap_or_default()).and_then(|market| {
            market
                .get("url")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
    });
    let Some(url) = url else {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "A marketplace url or path is required" }),
        );
    };
    let fallback_id = url
        .trim_end_matches(".git")
        .rsplit('/')
        .take(2)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join("-");
    let id = safe_segment(
        &arg_str(args, "id")
            .filter(|id| !id.is_empty())
            .unwrap_or(fallback_id),
    );
    let timeout = args
        .get("timeoutMs")
        .and_then(Value::as_u64)
        .unwrap_or(15_000);
    let mut name = arg_str(args, "name").unwrap_or_else(|| id.clone());
    let mut plugins = 0usize;
    let mut description = String::new();
    if let Some((raw, source, reference)) = fetch_manifest(&url, timeout) {
        name = raw
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(&name)
            .to_string();
        plugins = raw
            .get("plugins")
            .and_then(Value::as_array)
            .map(|list| list.len())
            .unwrap_or(0);
        description = raw
            .get("metadata")
            .and_then(|meta| meta.get("description"))
            .and_then(Value::as_str)
            .or_else(|| raw.get("description").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        if let Ok(file) = cache_file(state, &id) {
            if let Ok(text) = serde_json::to_string(&raw) {
                let _ = crate::state::write_private(&file, &text);
            }
        }
        let _ = write_catalog(
            state,
            &id,
            json!({
                "name": name,
                "owner": raw.get("owner").cloned().unwrap_or(Value::Null),
                "description": description,
                "pluginCount": plugins,
                "source": source,
                "ref": reference,
                "fetchedAt": now_ms(),
            }),
        );
    } else if !git_available() {
        return Ok(
            json!({ "status": "error", "code": "ENOGIT", "detail": "git is required to add a marketplace from a URL but was not found on PATH" }),
        );
    } else {
        let dest = marketplaces_dir(state)?.join(format!("{id}-repo"));
        if let Err((code, detail)) = clone_repo(&url, &dest, None, timeout) {
            return Ok(json!({ "status": "error", "code": code, "detail": detail }));
        }
        if let Some(descriptor) = read_marketplace(&dest) {
            name = entry_str(&descriptor, "name").to_string();
            plugins = descriptor
                .get("plugins")
                .and_then(Value::as_array)
                .map(|list| list.len())
                .unwrap_or(0);
            description = entry_str(&descriptor, "description").to_string();
        }
    }
    let mut store = read_store(state);
    let mut added = store
        .get("added")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    added.insert(
        id.clone(),
        json!({
            "id": id,
            "name": name,
            "url": url,
            "homepage": url.trim_end_matches(".git"),
            "description": description,
            "addedAt": chrono::Utc::now().to_rfc3339(),
        }),
    );
    store.insert("added".to_string(), Value::Object(added));
    write_store(state, &store)?;
    Ok(
        json!({ "status": "ok", "id": id, "name": name, "url": url, "plugins": plugins, "added": true }),
    )
}

fn is_entry_installed(state: &SharedState, entry: &Value) -> bool {
    let name = safe_segment(entry_str(entry, "name"));
    let installed = installed_plugins(state);
    installed.values().any(|plugin| {
        plugin.get("name").and_then(Value::as_str) == Some(name.as_str())
            || plugin.get("preset").and_then(Value::as_str)
                == Some(format!("mkt:{}", entry_str(entry, "name")).as_str())
    })
}

/// F102: browse (and search) a marketplace without cloning it.
pub fn browse_marketplace(state: &SharedState, args: &Value) -> Result<Value, String> {
    let loaded = load_marketplace(state, args)?;
    if loaded.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(loaded);
    }
    let marketplace = loaded.get("marketplace").cloned().unwrap_or(Value::Null);
    let all = marketplace
        .get("plugins")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let query = arg_str(args, "query")
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let category = arg_str(args, "category").map(|value| value.to_ascii_lowercase());
    let filtered: Vec<&Value> = all
        .iter()
        .filter(|entry| {
            if let Some(category) = &category {
                if entry_str(entry, "category").to_ascii_lowercase() != *category {
                    return false;
                }
            }
            if query.is_empty() {
                return true;
            }
            let tags = entry.get("tags").and_then(Value::as_array);
            entry_str(entry, "name")
                .to_ascii_lowercase()
                .contains(&query)
                || entry_str(entry, "displayName")
                    .to_ascii_lowercase()
                    .contains(&query)
                || entry_str(entry, "description")
                    .to_ascii_lowercase()
                    .contains(&query)
                || entry_str(entry, "category")
                    .to_ascii_lowercase()
                    .contains(&query)
                || tags
                    .map(|tags| {
                        tags.iter().any(|tag| {
                            tag.as_str()
                                .unwrap_or("")
                                .to_ascii_lowercase()
                                .contains(&query)
                        })
                    })
                    .unwrap_or(false)
        })
        .collect();
    let matched = filtered.len();
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_LIMIT as u64)
        .clamp(1, 200) as usize;
    let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
    let mut categories: Vec<String> = all
        .iter()
        .filter_map(|entry| {
            entry
                .get("category")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .collect();
    categories.sort();
    categories.dedup();
    let items: Vec<Value> = filtered
        .into_iter()
        .skip(offset)
        .take(limit)
        .map(|entry| {
            json!({
                "name": entry_str(entry, "name"),
                "displayName": entry.get("displayName").cloned().unwrap_or(Value::Null),
                "description": entry_str(entry, "description"),
                "category": entry.get("category").cloned().unwrap_or(Value::Null),
                "tags": entry.get("tags").cloned().unwrap_or(json!([])),
                "homepage": entry.get("homepage").cloned().unwrap_or(Value::Null),
                "version": entry.get("version").cloned().unwrap_or(Value::Null),
                "author": entry.get("author").cloned().unwrap_or(Value::Null),
                "skills": entry.get("skills").and_then(Value::as_array).map(|list| list.len()).unwrap_or(0),
                "kind": entry.get("source").and_then(|source| source.get("kind")).and_then(Value::as_str).unwrap_or("path"),
                "installed": is_entry_installed(state, entry),
            })
        })
        .collect();
    Ok(json!({
        "status": "ok",
        "id": marketplace.get("id").cloned().or_else(|| args.get("id").cloned()).unwrap_or(Value::Null),
        "name": marketplace.get("name").cloned().unwrap_or(Value::Null),
        "owner": marketplace.get("owner").cloned().unwrap_or(Value::Null),
        "total": all.len(),
        "matched": matched,
        "offset": offset,
        "limit": limit,
        "categories": categories,
        "fromCache": marketplace.get("fromCache").cloned().unwrap_or(json!(false)),
        "items": items,
    }))
}

/// Look up one marketplace entry by name.
pub fn marketplace_item(state: &SharedState, args: &Value) -> Result<Value, String> {
    let loaded = load_marketplace(state, args)?;
    if loaded.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(loaded);
    }
    let marketplace = loaded.get("marketplace").cloned().unwrap_or(Value::Null);
    let wanted = arg_str(args, "name")
        .or_else(|| arg_str(args, "plugin"))
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let entry = marketplace
        .get("plugins")
        .and_then(Value::as_array)
        .and_then(|plugins| {
            plugins
                .iter()
                .find(|entry| entry_str(entry, "name").to_ascii_lowercase() == wanted)
                .cloned()
        });
    let Some(entry) = entry else {
        let name = arg_str(args, "name")
            .or_else(|| arg_str(args, "plugin"))
            .unwrap_or_default();
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("No plugin named {name} in this marketplace") }),
        );
    };
    Ok(json!({
        "status": "ok",
        "entry": entry,
        "marketplace": marketplace,
        "id": marketplace.get("id").cloned().unwrap_or(Value::Null),
    }))
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        if name == ".git" {
            continue;
        }
        let source = entry.path();
        let target = to.join(&name);
        if entry.file_type()?.is_dir() {
            copy_dir(&source, &target)?;
        } else {
            std::fs::copy(&source, &target)?;
        }
    }
    Ok(())
}

fn materialize(
    state: &SharedState,
    entry: &Value,
    marketplace: &Value,
    args: &Value,
) -> Result<PathBuf, Value> {
    let source = entry.get("source").cloned().unwrap_or(Value::Null);
    let kind = entry_str(&source, "kind");
    if kind == "path" {
        let rel = entry_str(&source, "path")
            .trim_start_matches("./")
            .to_string();
        if let Some(root) = arg_str(args, "repoRoot") {
            return Ok(Path::new(&root).join(rel));
        }
        let loaded = load_marketplace(state, args).unwrap_or_else(
            |error| json!({ "status": "error", "code": "EMARKETPLACE", "detail": error }),
        );
        if loaded.get("status").and_then(Value::as_str) != Some("ok") {
            return Err(json!({
                "status": "error",
                "code": loaded.get("code").cloned().unwrap_or(json!("EMARKETPLACE")),
                "detail": loaded.get("detail").cloned().unwrap_or(json!("Marketplace unavailable")),
            }));
        }
        let loaded_market = loaded.get("marketplace").cloned().unwrap_or(Value::Null);
        let local = loaded_market
            .get("local")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let root = if local {
            Some(PathBuf::from(entry_str(&loaded_market, "root")))
        } else {
            let id = entry_str(&loaded_market, "id");
            let clone = marketplaces_dir(state)
                .ok()
                .map(|dir| dir.join(format!("{}-repo", safe_segment(id))))
                .filter(|path| path.is_dir());
            clone.or_else(|| Some(PathBuf::from(entry_str(&loaded_market, "root"))))
        };
        let Some(root) = root else {
            return Err(
                json!({ "status": "error", "code": "ENOREPO", "detail": "Marketplace checkout unavailable" }),
            );
        };
        let path = root.join(rel);
        if !path.exists() {
            if let Some(url) = marketplace.get("url").and_then(Value::as_str) {
                return Err(json!({
                    "status": "error",
                    "code": "ENOREPO",
                    "detail": format!("This entry lives inside {url}, which must be added with /plugins marketplace add first"),
                }));
            }
            return Err(
                json!({ "status": "error", "code": "ENOREPO", "detail": "Marketplace checkout unavailable" }),
            );
        }
        return Ok(path);
    }

    let url = entry_str(&source, "url");
    if url.is_empty() {
        if let Some(root) = arg_str(args, "repoRoot") {
            return Ok(Path::new(&root).join(entry_str(&source, "path").trim_start_matches("./")));
        }
        return Err(
            json!({ "status": "error", "code": "ENOREPO", "detail": "Marketplace entry has no source URL" }),
        );
    }
    if !git_available() {
        return Err(
            json!({ "status": "error", "code": "ENOGIT", "detail": "git is required to install from a marketplace" }),
        );
    }
    let temp = {
        let st = state.read().map_err(
            |error| json!({ "status": "error", "code": "ESTATE", "detail": error.to_string() }),
        )?;
        st.data_dir.join("packs").join(format!("mkt-{}", now_ms()))
    };
    let reference = entry_str(&source, "ref");
    let timeout = args
        .get("timeoutMs")
        .and_then(Value::as_u64)
        .unwrap_or(120_000);
    if let Err((code, detail)) = clone_repo(
        url,
        &temp,
        Some(reference).filter(|value| !value.is_empty()),
        timeout,
    ) {
        return Err(json!({ "status": "error", "code": code, "detail": detail }));
    }
    if entry_str(&source, "path").is_empty() {
        Ok(temp)
    } else {
        Ok(temp.join(entry_str(&source, "path").trim_start_matches("./")))
    }
}

fn plugins_dir(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let dir = st.data_dir.join("plugins");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn installed_plugins(state: &SharedState) -> Map<String, Value> {
    let st = match state.read() {
        Ok(st) => st,
        Err(_) => return Map::new(),
    };
    std::fs::read_to_string(st.data_dir.join("plugins.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.get("installed").and_then(Value::as_object).cloned())
        .unwrap_or_default()
}

fn record_installed(
    state: &SharedState,
    name: &str,
    manifest: &Value,
    format: &str,
    preset: &str,
    source: &str,
) -> Result<(), String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let file = st.data_dir.join("plugins.json");
    drop(st);
    let mut store = std::fs::read_to_string(&file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default();
    let mut installed = store
        .get("installed")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    installed.insert(
        name.to_string(),
        json!({
            "name": name,
            "version": manifest.get("version").and_then(Value::as_str).unwrap_or("0.0.0"),
            "format": format,
            "installedAt": chrono::Utc::now().to_rfc3339(),
            "source": source,
            "preset": if preset.is_empty() { Value::Null } else { json!(preset) },
        }),
    );
    store.insert("installed".to_string(), Value::Object(installed));
    let raw = serde_json::to_string_pretty(&json!(store)).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

/// F102: install one marketplace entry as a plugin bundle.
pub fn install_marketplace_item(state: &SharedState, args: &Value) -> Result<Value, String> {
    let found = marketplace_item(state, args)?;
    if found.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(found);
    }
    let entry = found.get("entry").cloned().unwrap_or(Value::Null);
    let marketplace = found.get("marketplace").cloned().unwrap_or(Value::Null);
    let marketplace_id = found
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("marketplace")
        .to_string();
    let source = match materialize(state, &entry, &marketplace, args) {
        Ok(path) => path,
        Err(mut error) => {
            if let Some(object) = error.as_object_mut() {
                object.insert("name".to_string(), json!(entry_str(&entry, "name")));
            }
            return Ok(error);
        }
    };
    if !source.exists() {
        return Ok(json!({
            "status": "error",
            "code": "ENOENT",
            "detail": format!("Marketplace item not found: {}", source.display()),
            "name": entry_str(&entry, "name"),
        }));
    }
    let name = safe_segment(
        &arg_str(args, "name_as")
            .or_else(|| arg_str(args, "name"))
            .unwrap_or_else(|| entry_str(&entry, "name").to_string()),
    );
    if name.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EBADNAME", "detail": "Plugin name must be a single folder name" }),
        );
    }
    let target = plugins_dir(state)?.join(&name);
    let _ = std::fs::remove_dir_all(&target);
    if let Err(error) = copy_dir(&source, &target) {
        return Ok(
            json!({ "status": "error", "code": "ECOPY", "detail": error.to_string(), "name": name }),
        );
    }
    let native = ["plugin.json", "manifest.json", "ultron-plugin.json"]
        .iter()
        .any(|file| target.join(file).is_file());
    let description = entry_str(&entry, "description").to_string();
    let version = entry
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or("0.0.0")
        .to_string();
    if !native {
        let manifest = json!({
            "name": name,
            "version": version,
            "description": description,
            "format": "claude",
            "source": source.display().to_string(),
            "installedAt": chrono::Utc::now().to_rfc3339(),
        });
        let text = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
        crate::state::write_private(&target.join("plugin.json"), &text)
            .map_err(|e| e.to_string())?;
    }
    record_installed(
        state,
        &name,
        &json!({ "version": version }),
        "claude",
        &format!("mkt:{marketplace_id}"),
        &source.display().to_string(),
    )?;
    let skills = entry
        .get("skills")
        .and_then(Value::as_array)
        .map(|list| list.len())
        .unwrap_or(0);
    Ok(json!({
        "status": "ok",
        "name": name,
        "format": "claude",
        "as": "plugin",
        "marketplace": marketplace_id,
        "homepage": entry.get("homepage").cloned().unwrap_or(Value::Null),
        "skills": skills,
    }))
}

/// F102: remove a user-added marketplace and its cached files.
pub fn remove_marketplace(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = safe_segment(
        &arg_str(args, "id")
            .or_else(|| arg_str(args, "marketplace"))
            .unwrap_or_default(),
    );
    if id.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "A marketplace id is required" }),
        );
    }
    if MARKETPLACES.iter().any(|market| market.id == id) {
        return Ok(
            json!({ "status": "error", "code": "EBUILTIN", "detail": format!("{id} is a built-in marketplace and cannot be removed") }),
        );
    }
    let mut store = read_store(state);
    let mut added = store
        .get("added")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if !added.contains_key(&id) {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("Marketplace not found: {id}") }),
        );
    }
    added.remove(&id);
    store.insert("added".to_string(), Value::Object(added));
    if let Some(catalog) = store.get("catalog").and_then(Value::as_object).cloned() {
        let mut catalog = catalog;
        catalog.remove(&id);
        store.insert("catalog".to_string(), Value::Object(catalog));
    }
    write_store(state, &store)?;
    if let Ok(dir) = marketplaces_dir(state) {
        let _ = std::fs::remove_dir_all(dir.join(&id));
        let _ = std::fs::remove_dir_all(dir.join(format!("{id}-repo")));
    }
    Ok(json!({ "status": "ok", "removed": id }))
}

/// F102: search every cached marketplace without touching the network.
pub fn search_marketplaces(state: &SharedState, args: &Value) -> Result<Value, String> {
    let query = arg_str(args, "query")
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(20)
        .clamp(1, 100) as usize;
    let catalog = read_store(state)
        .get("catalog")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut known: Vec<(String, String)> = MARKETPLACES
        .iter()
        .map(|market| (market.id.to_string(), market.name.to_string()))
        .collect();
    known.extend(added_marketplaces(state).into_iter().map(|market| {
        (
            entry_str(&market, "id").to_string(),
            entry_str(&market, "name").to_string(),
        )
    }));
    let mut hits: Vec<Value> = Vec::new();
    for (id, name) in &known {
        if hits.len() >= limit {
            break;
        }
        if !catalog.contains_key(id) {
            continue;
        }
        let Some(raw) = read_cached_manifest(state, id) else {
            continue;
        };
        let Some(descriptor) = descriptor_for_cache(state, id, &raw) else {
            continue;
        };
        for entry in descriptor
            .get("plugins")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if hits.len() >= limit {
                break;
            }
            if !query.is_empty()
                && !format!(
                    "{} {}",
                    entry_str(entry, "name"),
                    entry_str(entry, "description")
                )
                .to_ascii_lowercase()
                .contains(&query)
            {
                continue;
            }
            hits.push(json!({
                "marketplace": id,
                "marketplaceName": name,
                "name": entry_str(entry, "name"),
                "description": entry_str(entry, "description"),
                "category": entry.get("category").cloned().unwrap_or(Value::Null),
            }));
        }
    }
    Ok(
        json!({ "status": "ok", "hits": hits, "count": hits.len(), "query": query, "scanned": catalog.len() }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_path_and_git_entries() {
        let path =
            normalize_entry(&json!({ "name": "alpha", "description": "d", "skills": ["a"] }));
        assert_eq!(
            path.get("source")
                .and_then(|s| s.get("kind"))
                .and_then(Value::as_str),
            Some("path")
        );

        let git = normalize_entry(&json!({
            "name": "beta",
            "source": { "source": "git-subdir", "url": "https://github.com/acme/repo", "path": "plugins/beta" }
        }));
        assert_eq!(
            git.get("source")
                .and_then(|s| s.get("kind"))
                .and_then(Value::as_str),
            Some("git")
        );
        assert_eq!(
            git.get("source")
                .and_then(|s| s.get("url"))
                .and_then(Value::as_str),
            Some("https://github.com/acme/repo.git")
        );
        assert_eq!(
            git.get("source")
                .and_then(|s| s.get("path"))
                .and_then(Value::as_str),
            Some("plugins/beta")
        );
    }

    #[test]
    fn github_manifest_candidates_are_ordered() {
        let candidates = manifest_candidates("https://github.com/acme/tools.git");
        assert_eq!(
            candidates.first().map(|(url, _)| url.as_str()),
            Some(
                "https://raw.githubusercontent.com/acme/tools/main/.claude-plugin/marketplace.json"
            )
        );
        assert_eq!(candidates.len(), 4);
        assert!(manifest_candidates("https://example.com/x").is_empty());
    }
}
