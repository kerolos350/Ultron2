//! F096 Cross-session messages: Code sessions can leave a message for another
//! Code session with `@session-name text`. The message waits in a small local
//! queue and is folded into the target session the next time it is opened.

use crate::state::SharedState;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;

const STORE_NAME: &str = "sessionMessages";
const QUEUES_KEY: &str = "queues";
const MAX_QUEUE: usize = 50;
const MAX_FROM: usize = 120;
const MAX_TO: usize = 120;
const MAX_TEXT: usize = 4000;

fn store_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join(format!("{STORE_NAME}.json")))
}

fn read_store(state: &SharedState) -> Map<String, Value> {
    store_file(state)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

fn write_store(state: &SharedState, data: &Map<String, Value>) -> Result<PathBuf, String> {
    let file = store_file(state)?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let raw =
        serde_json::to_string_pretty(&Value::Object(data.clone())).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())?;
    Ok(file)
}

fn queues(state: &SharedState) -> Map<String, Value> {
    read_store(state)
        .get(QUEUES_KEY)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

fn clean(value: &str, max: usize) -> String {
    value.trim().chars().take(max).collect()
}

fn queues_map(state: &SharedState) -> Map<String, Value> {
    queues(state)
}

fn persist(state: &SharedState, all: &Map<String, Value>) -> Result<(), String> {
    let mut store = read_store(state);
    store.insert(QUEUES_KEY.to_string(), json!(all));
    write_store(state, &store)?;
    Ok(())
}

/// F096: send a message from one session to another.
pub fn send(state: &SharedState, args: &Value) -> Result<Value, String> {
    let from = clean(
        args.get("from").and_then(Value::as_str).unwrap_or(""),
        MAX_FROM,
    );
    let to = clean(args.get("to").and_then(Value::as_str).unwrap_or(""), MAX_TO);
    let text = clean(
        args.get("text").and_then(Value::as_str).unwrap_or(""),
        MAX_TEXT,
    );
    let from_name = clean(
        args.get("fromName")
            .and_then(Value::as_str)
            .unwrap_or(&from),
        MAX_FROM,
    );
    if from.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EFROM", "detail": "A sending session is required" }),
        );
    }
    if to.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "ETO", "detail": "A target session is required" }),
        );
    }
    if text.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "A message is required" }),
        );
    }
    if from == to {
        return Ok(
            json!({ "status": "error", "code": "ESELF", "detail": "A session cannot message itself" }),
        );
    }
    let all = queues_map(state);
    let queue = all
        .get(&to)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut queue = queue;
    let id = format!("msg-{}-{}", time_ms(), rand_suffix());
    let message = json!({
        "id": id,
        "from": from,
        "fromName": from_name,
        "to": to,
        "text": text,
        "at": time_ms(),
    });
    queue.push(message.clone());
    // Bound the queue so a misbehaving loop cannot grow the store forever.
    if queue.len() > MAX_QUEUE {
        queue = queue[queue.len() - MAX_QUEUE..].to_vec();
    }
    let mut all = all;
    all.insert(to.clone(), json!(queue));
    persist(state, &all)?;
    Ok(json!({
        "status": "ok",
        "message": message,
        "queued": queue.len(),
    }))
}

/// F096: list pending messages for a session (without clearing).
pub fn pending(state: &SharedState, args: &Value) -> Result<Value, String> {
    let to = clean(
        args.get("sessionId")
            .or_else(|| args.get("to"))
            .and_then(Value::as_str)
            .unwrap_or(""),
        MAX_TO,
    );
    if to.is_empty() {
        return Ok(json!({ "status": "error", "code": "ETO", "detail": "A session is required" }));
    }
    let all = queues_map(state);
    let queue = all
        .get(&to)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    Ok(json!({
        "status": "ok",
        "sessionId": to,
        "messages": queue,
        "count": queue.len(),
    }))
}

/// F096: return and clear the target session's queue.
pub fn drain(state: &SharedState, args: &Value) -> Result<Value, String> {
    let to = clean(
        args.get("sessionId")
            .or_else(|| args.get("to"))
            .and_then(Value::as_str)
            .unwrap_or(""),
        MAX_TO,
    );
    if to.is_empty() {
        return Ok(json!({ "status": "error", "code": "ETO", "detail": "A session is required" }));
    }
    let mut all = queues_map(state);
    let messages = all
        .get(&to)
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let count = messages.len();
    if all.contains_key(&to) {
        all.remove(&to);
        persist(state, &all)?;
    }
    Ok(json!({ "status": "ok", "sessionId": to, "messages": messages, "count": count }))
}

/// F096: list all queues.
pub fn list_queues(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let all = queues_map(state);
    let queues: Vec<Value> = all
        .iter()
        .map(|(session_id, messages)| {
            let msgs = messages.as_array().cloned().unwrap_or_default();
            json!({
                "sessionId": session_id,
                "count": msgs.len(),
                "messages": msgs,
            })
        })
        .collect();
    Ok(json!({ "status": "ok", "queues": queues }))
}

fn time_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn rand_suffix() -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut hasher = DefaultHasher::new();
    time_ms().hash(&mut hasher);
    std::process::id().hash(&mut hasher);
    format!("{:x}", hasher.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self as fs2};
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, RwLock};

    fn tmp_dir(suffix: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "ultron-sessionmsg-test-{}-{}",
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
    fn send_pending_drain_roundtrip() {
        let dir = tmp_dir("sessionmsg-ws");
        let _ = fs2::remove_dir_all(&dir);
        fs2::create_dir_all(&dir).unwrap();
        let state = test_state(&dir);

        // Clean slate
        let _ = persist(&state, &Map::new());

        let sent = send(
            &state,
            &json!({ "from": "alpha", "to": "beta", "text": "please run the checks" }),
        )
        .unwrap();
        assert_eq!(sent.get("status").and_then(Value::as_str), Some("ok"));

        let second = send(
            &state,
            &json!({ "from": "alpha", "to": "beta", "text": "and send the diff" }),
        )
        .unwrap();
        assert_eq!(second.get("queued").and_then(Value::as_u64), Some(2));

        let waiting = pending(&state, &json!({ "sessionId": "beta" })).unwrap();
        assert_eq!(waiting.get("count").and_then(Value::as_u64), Some(2));
        assert!(
            waiting.get("messages").and_then(Value::as_array).unwrap()[0]
                .get("text")
                .and_then(Value::as_str)
                .unwrap()
                .contains("checks")
        );

        let self_msg = send(
            &state,
            &json!({ "from": "beta", "to": "beta", "text": "nope" }),
        )
        .unwrap();
        assert_eq!(self_msg.get("code").and_then(Value::as_str), Some("ESELF"));

        let drained = drain(&state, &json!({ "sessionId": "beta" })).unwrap();
        assert_eq!(drained.get("count").and_then(Value::as_u64), Some(2));

        let after = pending(&state, &json!({ "sessionId": "beta" })).unwrap();
        assert_eq!(after.get("count").and_then(Value::as_u64), Some(0));

        let _ = fs2::remove_dir_all(&dir);
    }
}
