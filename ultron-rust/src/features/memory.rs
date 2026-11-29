//! Memory: long-term user facts (`~/.ultron/memory.json`) and project memory lines.

use crate::state::{MemoryFact, SharedState};
use serde_json::{json, Value};

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

/// The default project memory file inside the workspace.
fn project_memory_path(workspace: &std::path::Path) -> std::path::PathBuf {
    workspace.join(".ultron").join("memory.md")
}

/// F054 Load memory. `scope` defaults to `project`; `user` returns stored facts.
pub fn load_memory(state: &SharedState, args: &Value) -> Result<Value, String> {
    let scope = arg_str(args, "scope").unwrap_or_else(|| "project".into());
    let st = state.read().map_err(|e| e.to_string())?;
    if scope == "user" {
        return Ok(json!({
            "status": "ok",
            "scope": "user",
            "facts": st.memory,
            "text": st.memory.iter().map(|f| f.text.clone()).collect::<Vec<_>>().join("\n"),
        }));
    }
    let path = project_memory_path(&st.workspace);
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    Ok(json!({
        "status": "ok",
        "scope": "project",
        "file": path.display().to_string(),
        "text": text,
        "lines": lines.len(),
    }))
}

/// F054 Edit project or user memory. Actions: add, remove, clear.
pub fn edit_memory(state: &SharedState, args: &Value) -> Result<Value, String> {
    let scope = arg_str(args, "scope").unwrap_or_else(|| "project".into());
    let action = arg_str(args, "action").unwrap_or_else(|| "add".into());
    let text = arg_str(args, "text").unwrap_or_default();

    if scope == "user" {
        let mut st = state.write().map_err(|e| e.to_string())?;
        match action.as_str() {
            "add" => {
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    return Ok(json!({ "status": "error", "detail": "text is required" }));
                }
                if st.memory.iter().any(|f| f.text == trimmed) {
                    return Ok(
                        json!({ "status": "ok", "facts": st.memory.len(), "detail": "duplicate ignored" }),
                    );
                }
                if st.memory.len() >= 200 {
                    return Ok(
                        json!({ "status": "error", "detail": "memory is full (200 facts)" }),
                    );
                }
                st.memory.push(MemoryFact {
                    id: uuid::Uuid::new_v4().to_string(),
                    text: trimmed.to_string(),
                    source: arg_str(args, "source").unwrap_or_else(|| "manual".into()),
                    created_at: chrono::Utc::now().to_rfc3339(),
                });
                st.save_memory();
                Ok(json!({ "status": "ok", "facts": st.memory.len() }))
            }
            "remove" => {
                let needle = text.trim();
                st.memory.retain(|f| f.id != needle && f.text != needle);
                st.save_memory();
                Ok(json!({ "status": "ok", "facts": st.memory.len() }))
            }
            "clear" => {
                st.memory.clear();
                st.save_memory();
                Ok(json!({ "status": "ok", "facts": 0 }))
            }
            other => Err(format!("unknown memory action: {other}")),
        }
    } else {
        let st = state.read().map_err(|e| e.to_string())?;
        let path = project_memory_path(&st.workspace);
        let mut lines: Vec<String> = std::fs::read_to_string(&path)
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .filter(|l| !l.trim().is_empty())
            .collect();
        match action.as_str() {
            "add" => {
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    lines.push(trimmed.to_string());
                }
            }
            "remove" => {
                let needle = text.trim();
                lines.retain(|l| l.trim() != needle);
            }
            "clear" => lines.clear(),
            other => return Err(format!("unknown memory action: {other}")),
        }
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(
            &path,
            lines.join("\n") + if lines.is_empty() { "" } else { "\n" },
        );
        Ok(
            json!({ "status": "ok", "scope": "project", "file": path.display().to_string(), "lines": lines.len() }),
        )
    }
}

/// Shell-level memory API used by `window.ultron.memory` (get/add/update/remove/clear).
pub fn handle_user_memory(
    state: &SharedState,
    action: &str,
    args: &Value,
) -> Result<Value, String> {
    match action {
        "get" => {
            let st = state.read().map_err(|e| e.to_string())?;
            Ok(json!({ "status": "ok", "facts": st.memory }))
        }
        "add" => edit_memory(
            state,
            &json!({ "scope": "user", "action": "add", "text": args.get("text").cloned().unwrap_or(Value::Null) }),
        ),
        "update" => {
            let mut st = state.write().map_err(|e| e.to_string())?;
            let id = arg_str(args, "id").unwrap_or_default();
            let text = arg_str(args, "text").unwrap_or_default();
            if let Some(fact) = st.memory.iter_mut().find(|f| f.id == id) {
                fact.text = text;
                st.save_memory();
                Ok(json!({ "status": "ok", "facts": st.memory.len() }))
            } else {
                Ok(json!({ "status": "error", "detail": "fact not found" }))
            }
        }
        "remove" => edit_memory(
            state,
            &json!({ "scope": "user", "action": "remove", "text": args.get("id").cloned().unwrap_or(Value::Null) }),
        ),
        "clear" => edit_memory(state, &json!({ "scope": "user", "action": "clear" })),
        other => Err(format!("unknown memory action: {other}")),
    }
}
