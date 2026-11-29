//! F009 Context management: estimate tokens and compact old turns when near the
//! limit.
//!
//! Mirrors `js/features/f009-context.js`. The tokenizer is the same rough
//! heuristic (~4 chars per token, min 1) so results match the JavaScript build.

use crate::state::SharedState;
use serde_json::{json, Value};

/// Rough token estimate matching the JavaScript build: ~4 chars per token,
/// minimum 1.
pub fn tokenize(text: &str) -> u64 {
    if text.is_empty() {
        return 0;
    }
    let len = text.chars().count();
    let tokens = (len as f64 / 4.0).round() as u64;
    tokens.max(1)
}

/// F009: count tokens in a string or a message array.
pub fn count_tokens(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let text = args.get("text").and_then(Value::as_str);
    let serialized = if let Some(t) = text {
        t.to_string()
    } else if let Some(messages) = args.get("messages") {
        serde_json::to_string(messages).unwrap_or_default()
    } else {
        String::new()
    };
    let tokens = tokenize(&serialized);
    Ok(json!({ "status": "ok", "tokens": tokens, "chars": serialized.len() }))
}

/// Summarize a batch of messages into a single system message.
fn summarize(messages: &[Value]) -> Value {
    let user_turns = messages
        .iter()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .count();
    let assistant_turns = messages
        .iter()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("assistant"))
        .count();
    let topics: Vec<String> = messages
        .iter()
        .filter(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        .take(5)
        .filter_map(|m| {
            m.get("content")
                .and_then(Value::as_str)
                .map(|s| s.trim().split_whitespace().collect::<Vec<_>>().join(" "))
        })
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(80).collect::<String>())
        .collect();
    let topic_list = topics.join(" | ");
    let content = if topic_list.is_empty() {
        format!("[compacted] {user_turns} user turns and {assistant_turns} assistant turns. Earlier topics: none")
    } else {
        format!("[compacted] {user_turns} user turns and {assistant_turns} assistant turns. Earlier topics: {topic_list}")
    };
    json!({ "role": "system", "content": content })
}

/// F009: compact old turns when near the token limit, keeping recent turns.
pub fn compact_history(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let messages: Vec<Value> = args
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let max_tokens = args
        .get("maxTokens")
        .and_then(Value::as_u64)
        .unwrap_or(4000);
    let keep_recent = args
        .get("keepRecent")
        .and_then(Value::as_u64)
        .unwrap_or(6)
        .max(2) as usize;

    let before = tokenize(&serde_json::to_string(&messages).unwrap_or_default());
    if before <= max_tokens {
        return Ok(json!({
            "status": "unchanged",
            "messages": messages,
            "before": before,
            "after": before,
            "compacted": false,
        }));
    }

    // Never cut inside a tool call/result pair: move cut forward to a user boundary.
    let mut cut = messages.len().saturating_sub(keep_recent);
    while cut < messages.len() {
        if let Some(role) = messages[cut].get("role").and_then(Value::as_str) {
            if role == "tool" {
                cut += 1;
            } else {
                break;
            }
        } else {
            break;
        }
    }

    let head: Vec<Value> = messages[..cut].to_vec();
    let tail: Vec<Value> = messages[cut..].to_vec();
    let mut compacted: Vec<Value> = vec![summarize(&head)];
    compacted.extend(tail);

    let mut after = tokenize(&serde_json::to_string(&compacted).unwrap_or_default());
    while after > max_tokens && compacted.len() > 2 {
        let first = compacted[0].clone();
        let rest: Vec<Value> = compacted[2..].to_vec();
        let mut new_vec = vec![first];
        new_vec.extend(rest);
        compacted = new_vec;
        after = tokenize(&serde_json::to_string(&compacted).unwrap_or_default());
    }

    let removed = head.len();
    Ok(json!({
        "status": "compacted",
        "messages": compacted,
        "before": before,
        "after": after,
        "removed": removed,
        "compacted": true,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::AppState;
    use std::path::PathBuf;
    use std::sync::{Arc, RwLock};

    #[test]
    fn tokenize_matches_js_heuristic() {
        assert_eq!(tokenize(""), 0);
        assert_eq!(tokenize("abcd"), 1);
        // 5 chars / 4 = 1.25, round = 1, min 1 -> 1
        assert_eq!(tokenize("abcde"), 1);
        assert_eq!(tokenize("hello world"), 3); // 11/4 = 2.75 -> round = 3
    }

    #[test]
    fn compact_history_keeps_recent() {
        let mut messages = Vec::new();
        for i in 0..40 {
            messages.push(json!({
                "role": if i % 2 == 0 { "user" } else { "assistant" },
                "content": format!("turn {} {}", i, "x".repeat(200))
            }));
        }
        let result = compact_history(
            &Arc::new(RwLock::new(AppState::new(
                PathBuf::from("/tmp"),
                PathBuf::from("/tmp/.ultron"),
                "0.1.0".to_string(),
            ))),
            &json!({ "messages": messages, "maxTokens": 800, "keepRecent": 6 }),
        )
        .unwrap();
        assert_eq!(
            result.get("status").and_then(Value::as_str),
            Some("compacted")
        );
        assert!(
            result.get("after").and_then(Value::as_u64).unwrap()
                < result.get("before").and_then(Value::as_u64).unwrap()
        );
        let last = result
            .get("messages")
            .and_then(Value::as_array)
            .unwrap()
            .last()
            .unwrap();
        assert!(last
            .get("content")
            .and_then(Value::as_str)
            .unwrap()
            .contains("turn 39"));
    }
}
