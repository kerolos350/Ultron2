//! Sessions: JSONL transcripts, an index, export, and file checkpoints.
//!
//! The on-disk layout matches the JavaScript build: one `<id>.jsonl` per chat
//! whose first line is a `__meta` record and whose remaining lines are
//! messages, plus `<data>/checkpoints/<id>/manifest.json` for snapshots.

use crate::state::SharedState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn arg_str_any(args: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| arg_str(args, key))
}

/// The metadata row stored as the first JSONL line (camelCase, like the JS app).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct SessionMeta {
    #[serde(default, rename = "__meta")]
    marker: Option<bool>,
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    model: String,
    #[serde(default, rename = "createdAt")]
    created_at: String,
    #[serde(default, rename = "updatedAt")]
    updated_at: String,
    #[serde(default)]
    count: usize,
}

/// A session row as the sidebar expects it.
#[derive(Debug, Clone, Serialize, Default)]
struct SessionRow {
    id: String,
    title: String,
    model: String,
    #[serde(rename = "createdAt")]
    created_at: String,
    #[serde(rename = "updatedAt")]
    updated_at: String,
    count: usize,
    bytes: u64,
}

fn sessions_dir(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let dir = st.data_dir.join("sessions");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn checkpoints_dir(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let dir = st.data_dir.join("checkpoints");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// A single-folder-name id, mirroring `safeSegment` in the JS build.
fn safe_segment(raw: &str) -> Option<String> {
    if raw.is_empty() || raw.contains('/') || raw.contains('\\') || raw.contains("..") {
        return None;
    }
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn file_for(dir: &Path, id: &str) -> PathBuf {
    let segment = safe_segment(id).unwrap_or_else(|| "session".to_string());
    dir.join(format!("{segment}.jsonl"))
}

fn read_meta(file: &Path) -> Option<SessionMeta> {
    let raw = std::fs::read_to_string(file).ok()?;
    let first = raw.lines().find(|l| !l.trim().is_empty())?;
    let parsed: Value = serde_json::from_str(first).ok()?;
    if parsed.get("__meta").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    serde_json::from_value(parsed).ok()
}

fn read_messages(file: &Path) -> Vec<Value> {
    let Ok(raw) = std::fs::read_to_string(file) else {
        return Vec::new();
    };
    raw.lines()
        .filter(|l| !l.trim().is_empty())
        .filter_map(|l| serde_json::from_str::<Value>(l).ok())
        .filter(|v| v.get("__meta").and_then(Value::as_bool) != Some(true))
        .collect()
}

fn modified_iso(file: &Path) -> String {
    std::fs::metadata(file)
        .and_then(|m| m.modified())
        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
        .unwrap_or_default()
}

/// Scan the sessions directory into sidebar rows, newest first.
fn scan_sessions(dir: &Path) -> Vec<SessionRow> {
    let mut rows: Vec<SessionRow> = Vec::new();
    let Ok(read) = std::fs::read_dir(dir) else {
        return rows;
    };
    for entry in read.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            continue;
        }
        let fallback_id = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("session")
            .to_string();
        let bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let mtime = modified_iso(&path);
        let meta = read_meta(&path).unwrap_or_default();
        rows.push(SessionRow {
            id: if meta.id.is_empty() {
                fallback_id
            } else {
                meta.id
            },
            title: meta.title,
            model: meta.model,
            created_at: if meta.created_at.is_empty() {
                mtime.clone()
            } else {
                meta.created_at
            },
            updated_at: if mtime.is_empty() {
                meta.updated_at
            } else {
                mtime
            },
            count: meta.count,
            bytes,
        });
    }
    rows.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    rows
}

/// F055 List saved sessions, newest first.
pub fn list_sessions(state: &SharedState) -> Result<Value, String> {
    let dir = sessions_dir(state)?;
    let rows = scan_sessions(&dir);
    Ok(json!({ "status": "ok", "sessions": rows, "count": rows.len() }))
}

/// F069 Session index: the sidebar's read-only view of F055.
pub fn session_index(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let dir = sessions_dir(state)?;
    let rows = scan_sessions(&dir);
    Ok(json!({ "status": "ok", "sessions": rows, "count": rows.len() }))
}

/// F055 Save a session (upsert) as JSONL with a leading `__meta` row.
pub fn save_session(state: &SharedState, args: &Value) -> Result<Value, String> {
    let dir = sessions_dir(state)?;
    let id = arg_str_any(args, &["id", "sessionId"])
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("session-{}", uuid::Uuid::new_v4()));
    let messages = args
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let title = arg_str(args, "title")
        .filter(|s| !s.is_empty())
        .or_else(|| {
            messages
                .iter()
                .find(|m| m.get("role").and_then(Value::as_str) == Some("user"))
                .and_then(|m| m.get("content").and_then(Value::as_str))
                .map(|s| s.chars().take(60).collect::<String>())
        })
        .unwrap_or_else(|| "New chat".to_string());
    let model = arg_str(args, "model")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "ultron-local".to_string());
    let now = chrono::Utc::now().to_rfc3339();

    let meta = SessionMeta {
        marker: Some(true),
        id: id.clone(),
        title: title.clone(),
        model,
        created_at: arg_str(args, "createdAt")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| now.clone()),
        updated_at: now.clone(),
        count: messages.len(),
    };

    let mut jsonl = String::new();
    jsonl.push_str(&serde_json::to_string(&meta).map_err(|e| e.to_string())?);
    jsonl.push('\n');
    for message in &messages {
        jsonl.push_str(&serde_json::to_string(message).map_err(|e| e.to_string())?);
        jsonl.push('\n');
    }

    let file = file_for(&dir, &id);
    // Write-then-rename so a crash mid-write cannot truncate the saved chat.
    let tmp = dir.join(format!(
        "{}.{}.tmp",
        file.file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("session"),
        std::process::id()
    ));
    crate::state::write_private(&tmp, &jsonl).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())?;

    Ok(json!({
        "status": "ok",
        "id": id,
        "title": title,
        "count": messages.len(),
        "messages": messages.len(),
        "file": file.display().to_string(),
        "updatedAt": now,
    }))
}

/// F055 Resume a session by id ("latest" picks the most recent).
pub fn resume_session(state: &SharedState, args: &Value) -> Result<Value, String> {
    let dir = sessions_dir(state)?;
    let requested = arg_str_any(args, &["id", "sessionId"]).unwrap_or_else(|| "latest".into());
    let id = if requested.is_empty() || requested == "latest" {
        match scan_sessions(&dir).into_iter().next() {
            Some(row) => row.id,
            None => {
                return Ok(
                    json!({ "status": "error", "code": "ENOENT", "detail": "No saved sessions" }),
                )
            }
        }
    } else {
        requested
    };
    let file = file_for(&dir, &id);
    if !file.is_file() {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("Session not found: {id}") }),
        );
    }
    let meta = read_meta(&file).unwrap_or_default();
    let messages = read_messages(&file);
    Ok(json!({ "status": "ok", "id": id, "meta": meta, "messages": messages }))
}

/// F055 Delete a session file.
pub fn delete_session(state: &SharedState, args: &Value) -> Result<Value, String> {
    let dir = sessions_dir(state)?;
    let id = arg_str_any(args, &["id", "sessionId"]).ok_or("id is required")?;
    let file = file_for(&dir, &id);
    let _ = std::fs::remove_file(&file);
    Ok(json!({ "status": "ok", "deleted": id }))
}

/// F057 Export a session as md, json or html.
pub fn export_session(state: &SharedState, args: &Value) -> Result<Value, String> {
    let resumed = resume_session(
        state,
        &json!({ "id": args.get("sessionId").or_else(|| args.get("id")).cloned().unwrap_or_else(|| json!("latest")) }),
    )?;
    if resumed.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(resumed);
    }
    let id = resumed
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("session")
        .to_string();
    let messages = resumed
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let format = arg_str(args, "format").unwrap_or_else(|| "md".into());

    let body = match format.as_str() {
        "json" => serde_json::to_string_pretty(&json!({ "id": id, "messages": messages }))
            .unwrap_or_default(),
        "html" => {
            let mut html = String::from(
                "<!doctype html><meta charset=\"utf-8\"><title>Ultron export</title><body>",
            );
            for m in &messages {
                let role = m.get("role").and_then(Value::as_str).unwrap_or("assistant");
                let content = m.get("content").and_then(Value::as_str).unwrap_or("");
                html.push_str(&format!(
                    "<h3>{role}</h3><pre>{}</pre>",
                    html_escape(content)
                ));
            }
            html.push_str("</body>");
            html
        }
        _ => {
            let mut md = format!("# Ultron chat — {id}\n\n");
            for m in &messages {
                let role = m.get("role").and_then(Value::as_str).unwrap_or("assistant");
                let content = m.get("content").and_then(Value::as_str).unwrap_or("");
                md.push_str(&format!("## {role}\n\n{content}\n\n"));
            }
            md
        }
    };

    let st = state.read().map_err(|e| e.to_string())?;
    let out_path = match arg_str(args, "path") {
        Some(p) => PathBuf::from(p),
        None => st.data_dir.join(format!("exports/{id}.{format}")),
    };
    if let Some(parent) = out_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&out_path, &body).map_err(|e| e.to_string())?;
    Ok(json!({
        "status": "ok",
        "path": out_path.display().to_string(),
        "messages": messages.len(),
        "format": format,
    }))
}

fn html_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// F056 Snapshot: copy given files (or the workspace tree) into a checkpoint dir.
pub fn snapshot(state: &SharedState, args: &Value) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let id = match arg_str(args, "id") {
        Some(raw) => safe_segment(&raw).ok_or("Checkpoint id must be a single folder name")?,
        None => format!("cp-{}", uuid::Uuid::new_v4()),
    };
    let dir = st.data_dir.join("checkpoints").join(&id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let files: Vec<PathBuf> = match args.get("files").and_then(Value::as_array) {
        Some(list) => list
            .iter()
            .filter_map(Value::as_str)
            .filter_map(|p| st.resolve_in_root(p).ok())
            .collect(),
        None => {
            let mut found = Vec::new();
            collect_files(&st.workspace, &mut found);
            found
        }
    };

    let mut entries: Vec<Value> = Vec::new();
    let mut saved = 0usize;
    for file in files {
        if !file.is_file() {
            continue;
        }
        let rel = file.strip_prefix(&st.workspace).unwrap_or(&file);
        let dest = dir.join(rel);
        if let Some(parent) = dest.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if std::fs::copy(&file, &dest).is_ok() {
            saved += 1;
            entries.push(json!({
                "rel": rel.display().to_string(),
                "abs": file.display().to_string(),
                "bytes": std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0),
                "existed": true,
            }));
        }
    }
    let label = arg_str(args, "label").unwrap_or_default();
    let manifest = json!({
        "id": id,
        "label": label,
        "createdAt": chrono::Utc::now().to_rfc3339(),
        "files": entries,
    });
    let raw = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
    crate::state::write_private(&dir.join("manifest.json"), &raw).map_err(|e| e.to_string())?;
    Ok(
        json!({ "status": "ok", "id": id, "files": saved, "label": label, "dir": dir.display().to_string() }),
    )
}

fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if matches!(
                name,
                "node_modules" | ".git" | "target" | "dist" | "release" | "release-web"
            ) {
                continue;
            }
            if p.is_dir() {
                collect_files(&p, out);
            } else {
                out.push(p);
            }
        }
    }
}

/// F056 List checkpoints, newest first.
pub fn list_checkpoints(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let dir = checkpoints_dir(state)?;
    let mut items: Vec<Value> = Vec::new();
    if let Ok(read) = std::fs::read_dir(&dir) {
        for entry in read.flatten() {
            let manifest = entry.path().join("manifest.json");
            if let Ok(raw) = std::fs::read_to_string(&manifest) {
                if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                    items.push(value);
                }
            }
        }
    }
    items.sort_by(|a, b| {
        let left = a.get("createdAt").and_then(Value::as_str).unwrap_or("");
        let right = b.get("createdAt").and_then(Value::as_str).unwrap_or("");
        right.cmp(left)
    });
    Ok(json!({ "status": "ok", "checkpoints": items, "list": items, "count": items.len() }))
}

/// F056 Drop a checkpoint directory.
pub fn drop_checkpoint(state: &SharedState, args: &Value) -> Result<Value, String> {
    let dir = checkpoints_dir(state)?;
    let id = arg_str(args, "id").ok_or("id is required")?;
    let segment = safe_segment(&id).ok_or("Checkpoint id must be a single folder name")?;
    let _ = std::fs::remove_dir_all(dir.join(&segment));
    Ok(json!({ "status": "ok", "dropped": segment }))
}

/// F056 Rewind: restore files from a checkpoint.
pub fn rewind(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").ok_or("id is required")?;
    let segment = safe_segment(&id).ok_or("Checkpoint id must be a single folder name")?;
    let st = state.read().map_err(|e| e.to_string())?;
    let dir = st.data_dir.join("checkpoints").join(&segment);
    if !dir.is_dir() {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("Checkpoint not found: {segment}") }),
        );
    }
    let mut restored = 0usize;
    restore_tree(&dir, &dir, &st.workspace, &mut restored);
    Ok(json!({ "status": "ok", "id": segment, "restored": restored, "count": restored }))
}

fn restore_tree(root: &Path, dir: &Path, workspace: &Path, count: &mut usize) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                restore_tree(root, &p, workspace, count);
            } else if p.file_name().and_then(|n| n.to_str()) == Some("manifest.json") {
                continue;
            } else if let Ok(rel) = p.strip_prefix(root) {
                let dest = workspace.join(rel);
                if let Some(parent) = dest.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                if std::fs::copy(&p, &dest).is_ok() {
                    *count += 1;
                }
            }
        }
    }
}
