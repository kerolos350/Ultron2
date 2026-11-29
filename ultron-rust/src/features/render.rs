//! Render helpers used by the desktop renderer: markdown, tool cards, todos,
//! the status line, thinking blocks and the changes panel.
//!
//! These actions return HTML for the existing CSS instead of re-implementing
//! the UI in Rust. They mirror the JavaScript feature modules F070, F074, F075,
//! F052, F067 and F059 closely enough that the shipped stylesheet applies.

use crate::state::SharedState;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

pub fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

/* --------------------------------------------------------------- markdown */

fn inline(text: &str) -> String {
    let mut out = escape_html(text);
    let code = Regex::new(r"`([^`]+)`").unwrap();
    out = code.replace_all(&out, "<code>$1</code>").into_owned();
    let bold = Regex::new(r"\*\*([^*]+)\*\*").unwrap();
    out = bold.replace_all(&out, "<strong>$1</strong>").into_owned();
    // Italics only mid-word are skipped, matching the JavaScript renderer.
    let italic = Regex::new(r"(^|[^*])\*([^*]+)\*").unwrap();
    out = italic.replace_all(&out, "$1<em>$2</em>").into_owned();
    let strike = Regex::new(r"~~([^~]+)~~").unwrap();
    out = strike.replace_all(&out, "<del>$1</del>").into_owned();
    let link = Regex::new(r"\[([^\]]+)\]\((https?:[^)\s]+)\)").unwrap();
    out = link
        .replace_all(
            &out,
            r#"<a href="$2" target="_blank" rel="noreferrer">$1</a>"#,
        )
        .into_owned();
    out
}

fn starts_block(line: &str) -> bool {
    line.trim_start().starts_with("```")
        || line.starts_with('#')
        || line.trim_start().starts_with("- ")
        || line.trim_start().starts_with("* ")
        || line.trim_start().starts_with("+ ")
        || line.trim_start().starts_with("> ")
        || is_ordered(line)
        || line.trim().is_empty()
}

fn is_ordered(line: &str) -> bool {
    let trimmed = line.trim_start();
    let Some(dot) = trimmed.find('.') else {
        return false;
    };
    dot > 0
        && trimmed[..dot].chars().all(|c| c.is_ascii_digit())
        && trimmed[dot + 1..].starts_with(' ')
}

fn is_bullet(line: &str) -> bool {
    let trimmed = line.trim_start();
    trimmed.starts_with("- ") || trimmed.starts_with("* ") || trimmed.starts_with("+ ")
}

fn bullet_text(line: &str) -> String {
    line.trim_start()
        .trim_start_matches(['-', '*', '+'])
        .trim_start()
        .to_string()
}

fn ordered_text(line: &str) -> String {
    let trimmed = line.trim_start();
    match trimmed.find('.') {
        Some(dot) => trimmed[dot + 1..].trim_start().to_string(),
        None => trimmed.to_string(),
    }
}

/// F070: render a chat message to HTML (headings, lists, quotes, code fences).
pub fn markdown(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let source = arg_str(args, "text")
        .or_else(|| arg_str(args, "markdown"))
        .unwrap_or_default()
        .replace("\r\n", "\n");
    let lines: Vec<&str> = source.split('\n').collect();
    let mut html = String::new();
    let mut blocks: Vec<Value> = Vec::new();
    let mut i = 0usize;

    while i < lines.len() {
        let line = lines[i];

        if line.trim_start().starts_with("```") {
            let lang = line
                .trim_start()
                .trim_start_matches("```")
                .trim()
                .to_string();
            let lang = if lang.is_empty() {
                "text".to_string()
            } else {
                lang
            };
            i += 1;
            let mut body: Vec<&str> = Vec::new();
            while i < lines.len() && !lines[i].trim_start().starts_with("```") {
                body.push(lines[i]);
                i += 1;
            }
            i += 1;
            let code = body.join("\n");
            let id = format!("code-{}", blocks.len() + 1);
            blocks.push(json!({ "id": id, "language": lang, "code": code }));
            html.push_str(&format!(
                "<div class=\"code-block\" data-lang=\"{lang}\"><div class=\"code-head\"><span>{lang}</span></div><button class=\"copy-btn\" data-copy=\"{id}\" type=\"button\" title=\"Copy code\" aria-label=\"Copy code\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" aria-hidden=\"true\"><rect x=\"8\" y=\"8\" width=\"12\" height=\"12\" rx=\"2\"/><path d=\"M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3\"/></svg></button><pre><code id=\"{id}\" class=\"language-{lang}\">{}</code></pre></div>",
                escape_html(&code)
            ));
            continue;
        }

        let heading = Regex::new(r"^(#{1,6})\s+(.*)$").unwrap();
        if let Some(caps) = heading.captures(line) {
            let level = caps.get(1).map(|m| m.as_str().len()).unwrap_or(1);
            let text = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            html.push_str(&format!("<h{level}>{}</h{level}>", inline(text)));
            i += 1;
            continue;
        }

        if is_bullet(line) || is_ordered(line) {
            let ordered = is_ordered(line);
            let mut items: Vec<String> = Vec::new();
            while i < lines.len() && (is_bullet(lines[i]) || is_ordered(lines[i])) {
                let item = if ordered {
                    ordered_text(lines[i])
                } else {
                    bullet_text(lines[i])
                };
                items.push(format!("<li>{}</li>", inline(&item)));
                i += 1;
            }
            let tag = if ordered { "ol" } else { "ul" };
            html.push_str(&format!("<{tag}>{}</{tag}>", items.join("")));
            continue;
        }

        if line.trim_start().starts_with('>') {
            let mut quote: Vec<String> = Vec::new();
            while i < lines.len() && lines[i].trim_start().starts_with('>') {
                quote.push(
                    lines[i]
                        .trim_start()
                        .trim_start_matches('>')
                        .trim_start()
                        .to_string(),
                );
                i += 1;
            }
            html.push_str(&format!(
                "<blockquote>{}</blockquote>",
                inline(&quote.join(" "))
            ));
            continue;
        }

        let trimmed = line.trim();
        if !trimmed.is_empty()
            && trimmed.chars().all(|c| c == '-' || c == '*' || c == '_')
            && trimmed.len() >= 3
        {
            html.push_str("<hr />");
            i += 1;
            continue;
        }

        if trimmed.is_empty() {
            i += 1;
            continue;
        }

        let mut paragraph: Vec<&str> = Vec::new();
        while i < lines.len() && !starts_block(lines[i]) {
            paragraph.push(lines[i]);
            i += 1;
        }
        if paragraph.is_empty() {
            // Defensive: never loop forever on an unexpected line shape.
            paragraph.push(lines[i]);
            i += 1;
        }
        html.push_str(&format!("<p>{}</p>", inline(&paragraph.join(" "))));
    }

    let plain = source
        .split("```")
        .step_by(2)
        .collect::<Vec<_>>()
        .join(" ")
        .replace(['#', '>', '*', '_', '`', '~', '-'], " ");
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");

    Ok(json!({
        "status": "ok",
        "html": html,
        "text": plain,
        "blocks": blocks,
        "count": blocks.len(),
        "blockCount": blocks.len(),
        "copyButtons": blocks.len(),
        "chars": source.chars().count(),
    }))
}

/* -------------------------------------------------------------- tool cards */

struct Card {
    id: String,
    tool: String,
    args: Value,
    status: String,
    started: Instant,
    duration_ms: Option<u128>,
    output: Value,
    has_output: bool,
    error: Option<String>,
    collapsed: bool,
}

fn cards() -> &'static Mutex<HashMap<String, Card>> {
    static CARDS: OnceLock<Mutex<HashMap<String, Card>>> = OnceLock::new();
    CARDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn summarize(value: &Value, max: usize) -> String {
    let text = match value {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    };
    let single = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if single.chars().count() > max {
        format!("{}...", single.chars().take(max).collect::<String>())
    } else {
        single
    }
}

fn card_html(card: &Card) -> String {
    let (icon, duration) = match card.status.as_str() {
        "done" => (
            "✓",
            card.duration_ms
                .map(|ms| format!("{ms}ms"))
                .unwrap_or_default(),
        ),
        "error" => (
            "✗",
            card.duration_ms
                .map(|ms| format!("{ms}ms"))
                .unwrap_or_default(),
        ),
        _ => ("...", "running".to_string()),
    };
    let body = if let Some(error) = &card.error {
        format!("<pre class=\"tool-error\">{}</pre>", escape_html(error))
    } else if card.has_output {
        format!(
            "<pre class=\"tool-output\">{}</pre>",
            escape_html(&summarize(&card.output, 2000))
        )
    } else {
        String::new()
    };
    format!(
        "<details class=\"tool-card status-{}\" data-tool-id=\"{}\"{}><summary><span class=\"tool-status\">{}</span><span class=\"tool-name\">{}</span><span class=\"tool-args\">{}</span><span class=\"tool-duration\">{}</span></summary>{}</details>",
        escape_html(&card.status),
        escape_html(&card.id),
        if card.collapsed { "" } else { " open" },
        icon,
        escape_html(&card.tool),
        escape_html(&summarize(&card.args, 90)),
        escape_html(&duration),
        body,
    )
}

fn card_json(card: &Card) -> Value {
    json!({
        "id": card.id,
        "tool": card.tool,
        "args": card.args,
        "status": card.status,
        "durationMs": card.duration_ms,
        "output": if card.has_output { card.output.clone() } else { Value::Null },
        "error": card.error,
        "collapsed": card.collapsed,
    })
}

/// F074: create a tool card.
pub fn create_card(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").unwrap_or_else(|| format!("tool-{}", uuid::Uuid::new_v4()));
    let tool = arg_str(args, "tool")
        .or_else(|| arg_str(args, "name"))
        .unwrap_or_else(|| "tool".to_string());
    let card = Card {
        id: id.clone(),
        tool,
        args: args.get("args").cloned().unwrap_or(json!({})),
        status: arg_str(args, "status").unwrap_or_else(|| "running".to_string()),
        started: Instant::now(),
        duration_ms: None,
        output: Value::Null,
        has_output: false,
        error: None,
        collapsed: args
            .get("collapsed")
            .and_then(Value::as_bool)
            .unwrap_or(true),
    };
    let html = card_html(&card);
    let payload = card_json(&card);
    cards()
        .lock()
        .map_err(|err| err.to_string())?
        .insert(id, card);
    Ok(json!({ "status": "ok", "card": payload, "html": html }))
}

/// F074: update a tool card with its result.
pub fn update_card(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").ok_or("id is required")?;
    let mut store = cards().lock().map_err(|err| err.to_string())?;
    let Some(card) = store.get_mut(&id) else {
        return Ok(
            json!({ "status": "error", "code": "ENOENT", "detail": format!("No tool card {id}") }),
        );
    };
    if let Some(status) = arg_str(args, "status") {
        card.status = status;
    }
    if let Some(output) = args.get("output") {
        card.output = output.clone();
        card.has_output = true;
    }
    if let Some(error) = args.get("error").and_then(Value::as_str) {
        card.error = Some(error.to_string());
    }
    if card.status == "done" || card.status == "error" {
        card.duration_ms = Some(card.started.elapsed().as_millis());
    }
    let html = card_html(card);
    let payload = card_json(card);
    Ok(json!({ "status": "ok", "card": payload, "html": html }))
}

/* ------------------------------------------------------------------ todos */

/// F075: the checklist above the composer. No todo tool state exists yet, so
/// this renders the same empty panel the JavaScript module uses.
pub fn render_todos(_state: &SharedState, _args: &Value) -> Result<Value, String> {
    Ok(json!({
        "status": "ok",
        "html": "<div class=\"todo-panel empty\" id=\"todo-panel\" data-total=\"0\" data-done=\"0\"></div>",
        "todos": [],
        "total": 0,
        "done": 0,
        "percent": 0,
        "visible": false,
    }))
}

/* ------------------------------------------------------------- status line */

fn git_branch(workspace: &std::path::Path) -> String {
    let output = std::process::Command::new("git")
        .args(["branch", "--show-current"])
        .current_dir(workspace)
        .output();
    match output {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
        _ => String::new(),
    }
}

/// F052: the footer fields and text.
pub fn render_status(state: &SharedState, args: &Value) -> Result<Value, String> {
    let workspace = {
        let st = state.read().map_err(|err| err.to_string())?;
        st.workspace.clone()
    };
    let model = arg_str(args, "model")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "ultron-local".to_string());
    let mode = arg_str(args, "mode")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "ask".to_string());
    let agent = arg_str(args, "agent")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "build".to_string());
    let sandbox = arg_str(args, "sandbox")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "workspace".to_string());
    let style = arg_str(args, "style")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "concise".to_string());
    let branch = match args.get("branch").and_then(Value::as_str) {
        Some(b) => b.to_string(),
        None => git_branch(&workspace),
    };
    // The footer shows the workspace path, matching the JS `sandbox.relative`.
    let cwd = workspace.display().to_string();
    let tokens = args.get("tokens").and_then(Value::as_u64).unwrap_or(0);
    let cost = args.get("cost").and_then(Value::as_f64).unwrap_or(0.0);
    let text = format!(
        "{model} · {mode} · {sandbox} · {agent}/{style} · {tokens} tok · ${cost:.4}{} · {cwd}",
        if branch.is_empty() {
            String::new()
        } else {
            format!(" · {branch}")
        },
    );
    Ok(json!({
        "status": "ok",
        "text": text,
        "fields": {
            "model": model,
            "mode": mode,
            "sandbox": sandbox,
            "agent": agent,
            "style": style,
            "tokens": tokens,
            "cost": cost,
            "branch": branch,
            "cwd": cwd,
        },
        "custom": Value::Null,
    }))
}

/* -------------------------------------------------------------- thinking */

/// F067: a collapsible reasoning block.
pub fn render_thinking(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let reasoning = arg_str(args, "reasoning")
        .or_else(|| arg_str(args, "text"))
        .unwrap_or_default();
    let collapsed = args
        .get("collapsed")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let seconds = args.get("seconds").and_then(Value::as_u64).unwrap_or(0);
    let label = if seconds > 0 {
        format!("Thought for {seconds}s")
    } else {
        format!("Thought {} chars", reasoning.chars().count())
    };
    let html = format!(
        "<details class=\"thinking\"{}><summary>{}</summary><pre>{}</pre></details>",
        if collapsed { "" } else { " open" },
        escape_html(&label),
        escape_html(&reasoning),
    );
    Ok(json!({
        "status": "ok",
        "block": {
            "type": "thinking",
            "collapsed": collapsed,
            "label": label,
            "reasoning": reasoning,
            "chars": reasoning.chars().count(),
            "tokens": reasoning.chars().count() / 4,
        },
        "html": html,
    }))
}

/* --------------------------------------------------------------- changes */

/// F059: list work-tree changes relative to git HEAD.
pub fn render_changes(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let (workspace, data_dir) = {
        let st = state.read().map_err(|err| err.to_string())?;
        (st.workspace.clone(), st.data_dir.clone())
    };
    let baseline_file = data_dir.join("changes-baseline.json");
    let baseline_at = std::fs::read_to_string(&baseline_file)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.get("at").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default();

    let output = std::process::Command::new("git")
        .args(["status", "--porcelain=v1"])
        .current_dir(&workspace)
        .output();
    let Ok(output) = output else {
        return Ok(
            json!({ "status": "ok", "changes": [], "baselineAt": baseline_at, "detail": "git is not available" }),
        );
    };
    if !output.status.success() {
        return Ok(
            json!({ "status": "ok", "changes": [], "baselineAt": baseline_at, "detail": "Not a git repository" }),
        );
    }
    let mut changes: Vec<Value> = Vec::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        if line.len() < 4 {
            continue;
        }
        let code = line[..2].trim().to_string();
        let path = line[3..].trim().to_string();
        let status = match code.chars().next().unwrap_or('?') {
            'M' => "modified",
            'A' => "added",
            'D' => "deleted",
            'R' => "renamed",
            '?' => "untracked",
            _ => "modified",
        };
        changes.push(json!({
            "status": status,
            "code": code,
            "path": path,
            "added": 0,
            "removed": 0,
        }));
    }
    Ok(json!({
        "status": "ok",
        "changes": changes,
        "count": changes.len(),
        "baselineAt": baseline_at,
    }))
}

/// F059: mark a baseline timestamp (the files themselves are git's job).
pub fn mark_baseline(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let data_dir = {
        let st = state.read().map_err(|err| err.to_string())?;
        st.data_dir.clone()
    };
    let now = chrono::Utc::now().to_rfc3339();
    let payload = json!({ "at": now });
    let raw = serde_json::to_string_pretty(&payload).map_err(|err| err.to_string())?;
    crate::state::write_private(&data_dir.join("changes-baseline.json"), &raw)
        .map_err(|err| err.to_string())?;
    Ok(json!({ "status": "ok", "baselineAt": now }))
}

/// F059: clear the baseline marker.
pub fn clear_baseline(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let data_dir = {
        let st = state.read().map_err(|err| err.to_string())?;
        st.data_dir.clone()
    };
    let _ = std::fs::remove_file(data_dir.join("changes-baseline.json"));
    Ok(json!({ "status": "ok", "cleared": true }))
}
