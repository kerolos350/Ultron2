//! F093 Artifact library: per-chat index of files created or changed by the
//! agent.
//!
//! The filesystem stays the source of truth; this module keeps a small index
//! (under `~/.ultron/artifacts.json`) so the Artifacts window can list work
//! from every chat long after the session is gone. Re-writing the same file in
//! the same chat updates the row instead of adding a duplicate. Rows are keyed
//! by session + workspace-relative path. Deleting a chat drops its rows here
//! (the files on disk are untouched).

use crate::state::SharedState;
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_ROWS: usize = 2000;
const STORE_NAME: &str = "artifacts";
const LIST_KEY: &str = "list";

fn artifacts_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join(format!("{STORE_NAME}.json")))
}

fn read_artifacts(state: &SharedState) -> Result<Vec<Value>, String> {
    let file = artifacts_file(state)?;
    let raw = match fs::read_to_string(&file) {
        Ok(raw) => raw,
        Err(_) => return Ok(Vec::new()),
    };
    let parsed: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
    match parsed.get(LIST_KEY).and_then(Value::as_array) {
        Some(list) => Ok(list.clone()),
        None => Ok(Vec::new()),
    }
}

fn write_artifacts(state: &SharedState, list: &[Value]) -> Result<(), String> {
    let file = artifacts_file(state)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let value = json!({ LIST_KEY: list });
    let raw = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    fs::write(&file, raw).map_err(|e| e.to_string())?;
    Ok(())
}

/// `art-` + first 12 hex chars of SHA-1(sessionId NUL relativePath).
fn artifact_id(session_id: &str, relative_path: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(session_id.as_bytes());
    hasher.update(&[0u8]);
    hasher.update(relative_path.as_bytes());
    let result = hasher.finalize();
    let hex: String = result.iter().map(|b| format!("{b:02x}")).collect();
    format!("art-{}", &hex[..12.min(hex.len())])
}

fn stat_of(absolute: &Path) -> Value {
    match fs::metadata(absolute) {
        Ok(stat) => json!({
            "size": stat.len(),
            "exists": stat.is_file(),
            "modifiedAt": stat
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis().to_string())
                .unwrap_or_default(),
        }),
        Err(_) => json!({ "size": 0, "exists": false, "modifiedAt": Value::Null }),
    }
}

fn resolve_entry(state: &SharedState, root: &Path, input: &str) -> Value {
    let raw = input.trim();
    if raw.is_empty() {
        return json!({ "absolute": Value::Null, "relative": Value::Null });
    }
    let st = match state.read() {
        Ok(st) => st,
        Err(_) => {
            let absolute = root.join(raw);
            let relative = raw.to_string();
            return json!({ "absolute": absolute.display().to_string(), "relative": relative });
        }
    };
    match st.resolve_in_root(raw) {
        Ok(absolute) => {
            let relative = absolute
                .strip_prefix(&st.workspace)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| absolute.to_string_lossy().replace('\\', "/"));
            json!({ "absolute": absolute.display().to_string(), "relative": relative })
        }
        Err(_) => {
            let absolute = root.join(raw);
            let relative = raw.to_string();
            json!({ "absolute": absolute.display().to_string(), "relative": relative })
        }
    }
}

/// F093: record (or update) an artifact row for a file a chat produced.
pub fn record_artifact(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = args
        .get("path")
        .or_else(|| args.get("file"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if raw.trim().is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "path is required" }));
    }

    let st = state.read().map_err(|e| e.to_string())?;
    let root = st.workspace.clone();
    drop(st);

    let entry = resolve_entry(state, &root, raw);
    let absolute = entry.get("absolute").and_then(Value::as_str).unwrap_or("");
    let relative = entry.get("relative").and_then(Value::as_str).unwrap_or("");

    let session_id = args
        .get("sessionId")
        .and_then(Value::as_str)
        .unwrap_or("cli");
    let id = artifact_id(session_id, relative);
    let now = chrono::Utc::now().to_rfc3339();

    let list = read_artifacts(state)?;
    let index = list
        .iter()
        .position(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str()));
    let previous = index.map(|i| &list[i]).cloned().unwrap_or_default();
    let stat = stat_of(Path::new(absolute));
    let size = stat.get("size").and_then(Value::as_u64).unwrap_or(0);
    let exists = stat.get("exists").and_then(Value::as_bool).unwrap_or(false);
    let modified_at = stat.get("modifiedAt").and_then(Value::as_str).unwrap_or("");

    let row = json!({
        "id": id,
        "path": relative,
        "absolutePath": absolute,
        "name": Path::new(relative).file_name().and_then(|n| n.to_str()).unwrap_or(relative),
        "sessionId": session_id,
        "sessionTitle": args.get("sessionTitle").and_then(Value::as_str)
            .or_else(|| previous.get("sessionTitle").and_then(Value::as_str))
            .unwrap_or("Untitled chat")
            .to_string(),
        "action": args.get("action").and_then(Value::as_str).unwrap_or("write"),
        "size": size,
        "exists": exists,
        "createdAt": if index.is_some() {
            previous.get("createdAt").cloned().unwrap_or(json!(now))
        } else {
            json!(now)
        },
        "updatedAt": now,
        "modifiedAt": modified_at,
        "archived": if index.is_some() {
            previous.get("archived").and_then(Value::as_bool).unwrap_or(false)
        } else {
            false
        },
    });
    let mut next = list.clone();
    if let Some(i) = index {
        next[i] = row.clone();
    } else {
        next.insert(0, row.clone());
    }
    next.truncate(MAX_ROWS);
    write_artifacts(state, &next)?;
    let created = index.is_none();
    Ok(json!({ "status": "ok", "artifact": row, "created": created }))
}

/// F093: create a workspace file via F014 and index it as an artifact.
pub fn create_artifact(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = args
        .get("path")
        .or_else(|| args.get("name"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if raw.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "A file name is required" }),
        );
    }
    // F014 must exist to write through the sandboxed write tool.
    let has_f014 = crate::features::CATALOGUE
        .iter()
        .any(|spec| spec.id == "F014");
    if !has_f014 {
        return Ok(
            json!({ "status": "error", "code": "ENOFEATURE", "detail": "Write tool is unavailable" }),
        );
    }
    let written = crate::features::fs_tools::write(
        state,
        &json!({
            "path": raw,
            "content": args.get("content").cloned().unwrap_or(Value::Null),
            "force": true,
        }),
    );
    let written = match written {
        Ok(v) => v,
        Err(e) => return Ok(json!({ "status": "error", "code": "EWRITE", "detail": e })),
    };
    if written.get("status").and_then(Value::as_str) != Some("ok") {
        return Ok(
            json!({ "status": "error", "code": "EWRITE", "detail": written.get("detail").and_then(Value::as_str).unwrap_or("Could not create that file") }),
        );
    }
    let relative_path = written
        .get("relativePath")
        .and_then(Value::as_str)
        .map(|s| s.to_string())
        .unwrap_or_else(|| raw.to_string());
    let recorded = record_artifact(
        state,
        &json!({
            "path": relative_path,
            "sessionId": args.get("sessionId").cloned().unwrap_or(json!("cli")),
            "sessionTitle": args.get("sessionTitle").cloned().unwrap_or(json!("Ultron")),
            "action": "create",
        }),
    );
    let recorded = recorded?;
    Ok(
        json!({ "status": "ok", "artifact": recorded.get("artifact"), "created": recorded.get("created"), "path": relative_path }),
    )
}

/// F093: list artifacts, refreshing existence/size from disk, optionally
/// filtered by sessionId.
pub fn list_artifacts(state: &SharedState, args: &Value) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let root = st.workspace.clone();
    drop(st);

    let list = read_artifacts(state)?;
    let refreshed: Vec<Value> = list
        .into_iter()
        .map(|entry| {
            let absolute_path = entry
                .get("absolutePath")
                .and_then(Value::as_str)
                .unwrap_or("");
            let path = entry.get("path").and_then(Value::as_str).unwrap_or("");
            let absolute = if !absolute_path.is_empty() {
                PathBuf::from(absolute_path)
            } else {
                root.join(path)
            };
            let stat = stat_of(&absolute);
            let mut next = entry.clone();
            if let Some(obj) = next.as_object_mut() {
                obj.insert(
                    "size".to_string(),
                    stat.get("size").cloned().unwrap_or(json!(0)),
                );
                obj.insert(
                    "exists".to_string(),
                    stat.get("exists").cloned().unwrap_or(json!(false)),
                );
                if let Some(ma) = stat.get("modifiedAt").and_then(Value::as_str) {
                    obj.insert("modifiedAt".to_string(), json!(ma));
                }
            }
            next
        })
        .collect();
    // Persist refreshed state so disk removals stay visible.
    let _ = write_artifacts(state, &refreshed);

    let session_filter = args.get("sessionId").and_then(Value::as_str);
    let list: Vec<Value> = match session_filter {
        Some(sid) => refreshed
            .into_iter()
            .filter(|e| e.get("sessionId").and_then(Value::as_str) == Some(sid))
            .collect(),
        None => refreshed,
    };
    let sessions: Vec<String> = list
        .iter()
        .filter_map(|e| {
            e.get("sessionId")
                .and_then(Value::as_str)
                .map(|s| s.to_string())
        })
        .collect();
    let sessions: Vec<String> = sessions
        .into_iter()
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect();
    let total_bytes: u64 = list
        .iter()
        .filter_map(|e| e.get("size").and_then(Value::as_u64))
        .sum();

    Ok(json!({
        "status": "ok",
        "artifacts": list,
        "count": list.len(),
        "sessions": sessions.len(),
        "totalBytes": total_bytes,
    }))
}

/// F093: remove a single artifact row by id.
pub fn remove_artifact(state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = args.get("id").and_then(Value::as_str).unwrap_or("").trim();
    if id.is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "id is required" }));
    }
    let mut list = read_artifacts(state)?;
    let before = list.len();
    list.retain(|e| e.get("id").and_then(Value::as_str) != Some(id));
    write_artifacts(state, &list)?;
    Ok(json!({ "status": "ok", "removed": before - list.len(), "id": id }))
}

/// F093: remove many artifact rows by id.
pub fn remove_artifacts(state: &SharedState, args: &Value) -> Result<Value, String> {
    let ids: Vec<String> = args
        .get("ids")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .collect();
    if ids.is_empty() {
        return Ok(json!({ "status": "ok", "removed": 0 }));
    }
    let id_set: std::collections::HashSet<String> = ids.into_iter().collect();
    let mut list = read_artifacts(state)?;
    let before = list.len();
    list.retain(|e| !id_set.contains(e.get("id").and_then(Value::as_str).unwrap_or("")));
    write_artifacts(state, &list)?;
    Ok(json!({ "status": "ok", "removed": before - list.len() }))
}

/// F093: set the archived flag on one or more rows.
pub fn set_artifact_archived(state: &SharedState, args: &Value) -> Result<Value, String> {
    let ids: Vec<String> = match args.get("ids") {
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect(),
        _ => args
            .get("id")
            .and_then(Value::as_str)
            .map(|s| vec![s.to_string()])
            .unwrap_or_default(),
    };
    let ids: Vec<String> = ids.into_iter().filter(|s| !s.is_empty()).collect();
    if ids.is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "id is required" }));
    }
    let archived = args
        .get("archived")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let id_set: std::collections::HashSet<String> = ids.into_iter().collect();
    let mut list = read_artifacts(state)?;
    let mut changed = 0usize;
    for entry in &mut list {
        if id_set.contains(entry.get("id").and_then(Value::as_str).unwrap_or("")) {
            if let Some(obj) = entry.as_object_mut() {
                obj.insert("archived".to_string(), json!(archived));
            }
            changed += 1;
        }
    }
    write_artifacts(state, &list)?;
    Ok(
        json!({ "status": "ok", "archived": archived, "changed": changed, "ids": id_set.into_iter().collect::<Vec<_>>() }),
    )
}

/// F093: remove all rows for a session (called when a chat is deleted).
pub fn remove_session_artifacts(state: &SharedState, args: &Value) -> Result<Value, String> {
    let session_id = args
        .get("sessionId")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if session_id.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "sessionId is required" }),
        );
    }
    let mut list = read_artifacts(state)?;
    let before = list.len();
    list.retain(|e| e.get("sessionId").and_then(Value::as_str) != Some(session_id));
    write_artifacts(state, &list)?;
    Ok(json!({ "status": "ok", "sessionId": session_id, "removed": before - list.len() }))
}

/// F093: clear every artifact row.
pub fn clear_artifacts(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let mut list = read_artifacts(state)?;
    let count = list.len();
    list.clear();
    write_artifacts(state, &list)?;
    Ok(json!({ "status": "ok", "removed": count }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self as fs2};
    use std::sync::{Arc, RwLock};

    fn tmp_dir(suffix: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "ultron-artifact-test-{}-{}",
            std::process::id(),
            suffix
        ));
        p
    }

    fn test_state(workspace: &Path) -> SharedState {
        let mut store = crate::state::AppState::new(
            workspace.to_path_buf(),
            workspace.join(".ultron"),
            "0.1.0".to_string(),
        );
        store.workspace = workspace.to_path_buf();
        Arc::new(RwLock::new(store))
    }

    #[test]
    fn record_list_remove_roundtrip() {
        let dir = tmp_dir("artifact-ws");
        let _ = fs2::remove_dir_all(&dir);
        fs2::create_dir_all(&dir).unwrap();
        let state = test_state(&dir);

        fs2::create_dir_all(dir.join(".ultron-test")).unwrap();
        fs2::write(dir.join(".ultron-test/note.md"), "# Note\n").unwrap();

        let first = record_artifact(&state, &json!({ "path": ".ultron-test/note.md", "sessionId": "s-one", "sessionTitle": "First chat" })).unwrap();
        assert_eq!(first.get("status").and_then(Value::as_str), Some("ok"));
        assert_eq!(first.get("created").and_then(Value::as_bool), Some(true));

        fs2::write(dir.join(".ultron-test/note.md"), "# Note\n\nmore\n").unwrap();
        let second = record_artifact(&state, &json!({ "path": ".ultron-test/note.md", "sessionId": "s-one", "sessionTitle": "First chat" })).unwrap();
        assert_eq!(second.get("created").and_then(Value::as_bool), Some(false));

        record_artifact(&state, &json!({ "path": ".ultron-test/note.md", "sessionId": "s-two", "sessionTitle": "Second chat" })).unwrap();

        let listed = list_artifacts(&state, &json!({})).unwrap();
        assert_eq!(listed.get("count").and_then(Value::as_u64), Some(2));
        assert_eq!(listed.get("sessions").and_then(Value::as_u64), Some(2));

        let first_id = first
            .get("artifact")
            .and_then(|a| a.get("id"))
            .and_then(Value::as_str)
            .unwrap()
            .to_string();
        let bulk = remove_artifacts(&state, &json!({ "ids": [first_id] })).unwrap();
        assert_eq!(bulk.get("removed").and_then(Value::as_u64), Some(1));

        let cleared = remove_session_artifacts(&state, &json!({ "sessionId": "s-two" })).unwrap();
        assert_eq!(cleared.get("removed").and_then(Value::as_u64), Some(1));

        let empty = list_artifacts(&state, &json!({})).unwrap();
        assert_eq!(empty.get("count").and_then(Value::as_u64), Some(0));

        let clear_all = clear_artifacts(&state, &json!({})).unwrap();
        assert_eq!(clear_all.get("removed").and_then(Value::as_u64), Some(0));

        let _ = fs2::remove_dir_all(&dir);
    }
}
