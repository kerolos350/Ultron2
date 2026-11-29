//! F099 Data reset: one audited entry point for erasing everything the app has
//! stored for this user.
//!
//! Chats, projects, artifacts, checkpoints, settings and caches live under the
//! data directory (`~/.ultron` by default). API keys and downloaded models are
//! credentials/assets rather than user content, so they are kept unless asked
//! otherwise. The bridge config (`bridge.json`) is runtime state and is kept.
//! The module never touches the project workspace itself.

use crate::state::SharedState;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

const KEY_FILES: &[&str] = &["keys.json", ".keysalt"];
const MODEL_DIRS: &[&str] = &["models"];
const RUNTIME_FILES: &[&str] = &["bridge.json"];

fn is_key_file(name: &str) -> bool {
    KEY_FILES.contains(&name) || name.starts_with(".keysalt")
}

fn is_model_dir(name: &str) -> bool {
    MODEL_DIRS.contains(&name)
}

fn is_runtime_file(name: &str) -> bool {
    RUNTIME_FILES.contains(&name)
}

/// Recursive on-disk size and file count for a path.
fn size_of(target: &Path) -> (u64, u64) {
    let mut total = 0u64;
    let mut files = 0u64;
    let mut stack = Vec::new();
    if target.is_dir() {
        stack.push(target.to_path_buf());
    }
    while let Some(current) = stack.pop() {
        let entries = match fs::read_dir(&current) {
            Ok(entries) => entries,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            match fs::symlink_metadata(&path) {
                Ok(meta) => {
                    if meta.is_dir() {
                        stack.push(path);
                    } else {
                        total += meta.len();
                        files += 1;
                    }
                }
                Err(_) => {}
            }
        }
    }
    (total, files)
}

#[derive(Clone, Debug)]
struct InventoryEntry {
    name: String,
    bytes: u64,
    files: u64,
    is_dir: bool,
    reason: Option<String>,
}

/// Read-only preview of what `reset` would delete under `dir`.
fn inventory_dir(dir: &Path, keep_keys: bool, keep_models: bool) -> Value {
    let mut removed = Vec::new();
    let mut kept = Vec::new();
    let mut bytes = 0u64;
    let mut files = 0u64;
    let mut entries = 0usize;

    let names = match fs::read_dir(dir) {
        Ok(read_dir) => read_dir
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect::<Vec<_>>(),
        Err(_) => Vec::new(),
    };

    for name in &names {
        entries += 1;
        let target = dir.join(name);
        if is_runtime_file(name) {
            kept.push(InventoryEntry {
                name: name.clone(),
                bytes: 0,
                files: 0,
                is_dir: false,
                reason: Some("runtime bridge".to_string()),
            });
            continue;
        }
        if is_key_file(name) && keep_keys {
            kept.push(InventoryEntry {
                name: name.clone(),
                bytes: 0,
                files: 0,
                is_dir: false,
                reason: Some("API keys".to_string()),
            });
            continue;
        }
        if is_model_dir(name) && keep_models {
            let (b, f) = size_of(&target);
            kept.push(InventoryEntry {
                name: name.clone(),
                bytes: b,
                files: f,
                is_dir: true,
                reason: Some("downloaded models".to_string()),
            });
            continue;
        }
        let (b, f) = size_of(&target);
        let is_dir = target.is_dir();
        bytes += b;
        files += f;
        removed.push(InventoryEntry {
            name: name.clone(),
            bytes: b,
            files: f,
            is_dir,
            reason: None,
        });
    }

    json!({
        "dir": dir.display().to_string(),
        "entries": entries,
        "removed": removed
            .into_iter()
            .map(|e| {
                json!({
                    "name": e.name,
                    "bytes": e.bytes,
                    "files": e.files,
                    "dir": e.is_dir,
                })
            })
            .collect::<Vec<Value>>(),
        "kept": kept
            .into_iter()
            .map(|e| {
                json!({
                    "name": e.name,
                    "reason": e.reason.unwrap_or_default(),
                })
            })
            .collect::<Vec<Value>>(),
        "bytes": bytes,
        "files": files,
    })
}

/// F099: preview everything that would be deleted, without touching disk.
pub fn inventory(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let mut base = inventory_dir(&st.data_dir, true, true);
    if let Some(obj) = base.as_object_mut() {
        obj.insert("status".to_string(), json!("ok"));
    }
    Ok(base)
}

/// Actually remove the entries selected by `inventory`, honoring keep flags.
fn reset_dir(dir: &Path, keep_keys: bool, keep_models: bool) -> Value {
    let before = inventory_dir(dir, keep_keys, keep_models);
    let removed_before = before
        .get("removed")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut removed = Vec::new();
    let mut errors = Vec::new();
    for entry in removed_before {
        let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
        let target = dir.join(name);
        let removal = fs::remove_dir_all(&target).or_else(|_| fs::remove_file(&target));
        match removal {
            Ok(()) => removed.push(name.to_string()),
            Err(error) => errors.push(json!({
                "name": name,
                "detail": error.to_string(),
            })),
        }
    }
    let freed = before.get("bytes").and_then(Value::as_u64).unwrap_or(0);
    json!({
        "status": if errors.is_empty() { "ok" } else { "error" },
        "dir": dir.display().to_string(),
        "removed": removed,
        "kept": before.get("kept").cloned().unwrap_or_default(),
        "freedBytes": freed,
        "errors": errors,
    })
}

/// F099: erase local user data under the data directory.
pub fn reset(state: &SharedState, args: &Value) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let keep_keys = args
        .get("keepKeys")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let keep_models = args
        .get("keepModels")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let data_dir = st.data_dir.clone();
    drop(st);
    Ok(reset_dir(&data_dir, keep_keys, keep_models))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self as fs2};
    use std::path::PathBuf;

    fn tmp_dir(suffix: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "ultron-reset-test-{}-{}",
            std::process::id(),
            suffix
        ));
        p
    }

    #[test]
    fn inventory_keeps_keys_models_bridge() {
        let path = tmp_dir("inv");
        let _ = fs2::remove_dir_all(&path);
        fs2::create_dir_all(&path).unwrap();
        fs2::create_dir_all(path.join("sessions")).unwrap();
        fs2::write(path.join("sessions").join("chat.jsonl"), "hello\n").unwrap();
        fs2::create_dir_all(path.join("models")).unwrap();
        fs2::write(path.join("models").join("whisper.bin"), "weights").unwrap();
        fs2::create_dir_all(path.join("plugins")).unwrap();
        fs2::write(path.join("plugins").join("demo.js"), "// plugin\n").unwrap();
        fs2::write(path.join("settings.json"), r#"{"theme":"dark"}"#).unwrap();
        fs2::write(path.join("artifacts.json"), "[]").unwrap();
        fs2::write(path.join("keys.json"), r#"{"nvidia":"secret"}"#).unwrap();
        fs2::write(path.join(".keysalt"), "salt").unwrap();
        fs2::write(path.join("bridge.json"), r#"{"port":1}"#).unwrap();

        let inv = inventory_dir(&path, true, true);
        let entries = inv.get("entries").and_then(Value::as_u64).unwrap() as usize;
        let mut kept: Vec<String> = inv
            .get("kept")
            .and_then(Value::as_array)
            .unwrap()
            .iter()
            .map(|e| e.get("name").and_then(Value::as_str).unwrap().to_string())
            .collect();
        let mut removed: Vec<String> = inv
            .get("removed")
            .and_then(Value::as_array)
            .unwrap()
            .iter()
            .map(|e| e.get("name").and_then(Value::as_str).unwrap().to_string())
            .collect();
        kept.sort();
        removed.sort();
        assert_eq!(entries, 8);
        assert_eq!(
            kept,
            vec![
                ".keysalt".to_string(),
                "bridge.json".to_string(),
                "keys.json".to_string(),
                "models".to_string()
            ]
        );
        assert_eq!(
            removed,
            vec![
                "artifacts.json".to_string(),
                "plugins".to_string(),
                "sessions".to_string(),
                "settings.json".to_string()
            ]
        );
        assert!(inv.get("bytes").and_then(Value::as_u64).unwrap() > 0);
        let _ = fs2::remove_dir_all(&path);
    }

    #[test]
    fn reset_keeps_and_removes() {
        let path = tmp_dir("rst");
        let _ = fs2::remove_dir_all(&path);
        fs2::create_dir_all(&path).unwrap();
        fs2::create_dir_all(path.join("sessions")).unwrap();
        fs2::write(path.join("settings.json"), r#"{"theme":"dark"}"#).unwrap();
        fs2::write(path.join("keys.json"), r#"{"nvidia":"secret"}"#).unwrap();
        fs2::write(path.join("bridge.json"), r#"{"port":1}"#).unwrap();

        let first = reset_dir(&path, true, true);
        assert_eq!(first.get("status").and_then(Value::as_str).unwrap(), "ok");
        let after: Vec<String> = fs2::read_dir(&path)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(
            after,
            vec!["bridge.json".to_string(), "keys.json".to_string()]
        );

        let second = reset_dir(&path, false, false);
        assert_eq!(second.get("status").and_then(Value::as_str).unwrap(), "ok");
        let empty: Vec<String> = fs2::read_dir(&path)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(empty, vec!["bridge.json".to_string()]);
        let _ = fs2::remove_dir_all(&path);
    }
}
