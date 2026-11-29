//! F094 View sessions and tool profiles: Chat and Code are separate execution
//! surfaces. They share configuration (skills, hooks, MCP servers, providers)
//! and project context, but never share a live session.

use crate::state::SharedState;
use serde_json::{json, Value};

const SURFACES: &[&str] = &["chat", "code"];

// Chat is conversational: it may inspect the project, search the web, ask the
// user and update shared project memory, but it cannot edit files or run shells.
const CHAT_TOOLS: &[&str] = &[
    "read",
    "glob",
    "grep",
    "websearch",
    "webfetch",
    "ask",
    "todo",
    "memory",
];

fn normalize_view(view: &str) -> &'static str {
    let value = view.to_lowercase();
    if value == "code" || value == "routines" {
        "code"
    } else {
        "chat"
    }
}

#[derive(Clone)]
struct Profile {
    view: &'static str,
    label: &'static str,
    kind: &'static str,
    can_write: bool,
    can_run: bool,
    tools: Option<Vec<&'static str>>,
    description: &'static str,
}

fn profile_for_view(view: &str) -> Profile {
    match normalize_view(view) {
        "code" => Profile {
            view: "code",
            label: "Code",
            kind: "execution",
            can_write: true,
            can_run: true,
            tools: None,
            description: "Execution surface: the full coding toolset, including file edits, shell commands and subagents.",
        },
        _ => Profile {
            view: "chat",
            label: "Chat",
            kind: "conversation",
            can_write: false,
            can_run: false,
            tools: Some(CHAT_TOOLS.to_vec()),
            description: "Conversational surface: reads context, searches and updates project memory, but cannot edit files or run commands.",
        },
    }
}

fn clone_profile(profile: &Profile) -> Value {
    json!({
        "view": profile.view,
        "label": profile.label,
        "kind": profile.kind,
        "canWrite": profile.can_write,
        "canRun": profile.can_run,
        "tools": profile.tools.as_ref().map(|t| t.iter().map(|s| json!(s)).collect::<Vec<Value>>()),
        "description": profile.description,
    })
}

/// F094: return the tool profile for a view ("chat" or "code"/"routines").
pub fn profile_for(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let view = args.get("view").and_then(Value::as_str).unwrap_or("");
    let mut value = clone_profile(&profile_for_view(view));
    if let Some(obj) = value.as_object_mut() {
        obj.insert("status".to_string(), json!("ok"));
    }
    Ok(value)
}

/// Return the tool names a surface may use. `available` is optional: when the
/// caller supplies the full list, Chat narrows it instead of inventing names.
fn tools_for(view: &str, available: Option<&Vec<Value>>) -> Option<Vec<Value>> {
    match normalize_view(view) {
        "code" => available.map(|a| a.iter().cloned().collect()),
        _ => {
            if let Some(avail) = available {
                let narrowed: Vec<Value> = avail
                    .iter()
                    .filter(|tool| {
                        let name = tool.as_str().unwrap_or("");
                        CHAT_TOOLS.contains(&name)
                    })
                    .cloned()
                    .collect();
                Some(narrowed)
            } else {
                Some(CHAT_TOOLS.iter().map(|s| json!(s)).collect())
            }
        }
    }
}

/// F094: tools allowed for a view, optionally narrowed by an available list.
pub fn tools_for_cmd(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let view = args.get("view").and_then(Value::as_str).unwrap_or("");
    let available = args.get("available").and_then(Value::as_array).cloned();
    match tools_for(view, available.as_ref()) {
        Some(tools) => Ok(json!({ "status": "ok", "tools": tools })),
        None => Ok(json!({ "status": "ok", "tools": Value::Null })),
    }
}

/// F094: does a view allow a given tool?
pub fn allows_tool(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let view = args.get("view").and_then(Value::as_str).unwrap_or("");
    let tool = args.get("tool").and_then(Value::as_str).unwrap_or("");
    if normalize_view(view) == "code" {
        return Ok(json!({ "status": "ok", "allows": true }));
    }
    Ok(json!({ "status": "ok", "allows": CHAT_TOOLS.contains(&tool) }))
}

/// F094: system prompt for a view.
pub fn prompt_for(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let view = args.get("view").and_then(Value::as_str).unwrap_or("");
    let prompt = match normalize_view(view) {
        "code" => [
            "You are in the Code view, Ultron's execution surface.",
            "You have the full coding toolset. Read before editing, keep changes small, verify with the project checks,",
            "and use project memory (ULTRON.md/AGENTS.md) as the durable context for this folder.",
        ]
        .join(" "),
        _ => [
            "You are in the Chat view, Ultron's conversational surface.",
            &format!("You may use only these tools: {}.", CHAT_TOOLS.join(", ")),
            "You cannot edit files or run shell commands here. Inspect the project with read/glob/grep, search the web when needed,",
            "and use the memory tool to read or update shared project memory. If a task needs file changes or commands,",
            "tell the user to continue in the Code view.",
        ]
        .join(" "),
    };
    Ok(json!({ "status": "ok", "prompt": prompt }))
}

/// F094: normalize a session's view.
pub fn view_of_session(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let view = args.get("view").and_then(Value::as_str).unwrap_or("");
    Ok(json!({ "status": "ok", "view": normalize_view(view) }))
}

/// F094: shared config surfaces.
pub fn shared_config(_state: &SharedState, _args: &Value) -> Result<Value, String> {
    let config = json!({
        "skills": "custom skills are shared by Chat, Code, the desktop and the CLI",
        "hooks": "lifecycle hooks are shared by Chat, Code, the desktop and the CLI",
        "mcp": "MCP servers are shared by Chat, Code, the desktop and the CLI",
        "providers": "provider keys and model pickers are shared by every surface",
        "project": "project memory and project folders are shared inside a project",
    });
    Ok(json!({
        "status": "ok",
        "surfaces": SURFACES,
        "config": config,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_code_profiles_differ() {
        let chat = profile_for_view("chat");
        let code = profile_for_view("code");
        let routines = profile_for_view("routines");
        assert!(chat.tools.as_ref().unwrap().contains(&"read"));
        assert!(!chat.tools.as_ref().unwrap().contains(&"write"));
        assert!(!chat.tools.as_ref().unwrap().contains(&"bash"));
        assert!(!chat.can_write);
        assert!(code.can_write);
        assert!(code.tools.is_none());
        assert_eq!(routines.view, "code");
    }

    #[test]
    fn tools_narrowed_for_chat() {
        let available = vec![
            json!("read"),
            json!("write"),
            json!("bash"),
            json!("grep"),
            json!("memory"),
        ];
        let narrowed = tools_for("chat", Some(&available)).unwrap();
        let names: Vec<&str> = narrowed.iter().map(|v| v.as_str().unwrap()).collect();
        assert!(names.contains(&"read"));
        assert!(names.contains(&"memory"));
        assert!(!names.contains(&"write"));
        assert!(!names.contains(&"bash"));
    }

    #[test]
    fn allows_tool_chat_vs_code() {
        assert!(!CHAT_TOOLS.contains(&"write"));
        assert!(CHAT_TOOLS.contains(&"memory"));
        assert_eq!(normalize_view("plans"), "chat");
        assert_eq!(normalize_view("code"), "code");
    }
}
