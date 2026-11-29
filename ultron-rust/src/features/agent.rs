//! Agent loop and provider adapters (OpenAI, Anthropic, Gemini, NVIDIA, OpenRouter).
//!
//! The loop sends the conversation to a provider, runs any requested tools, feeds
//! the results back, and repeats until the model answers without tool calls — the
//! same contract as F001 in the JavaScript build.

use crate::features::{fs_tools, keys, shell, webtools};
use crate::state::SharedState;
use serde_json::{json, Value};

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Protocol {
    OpenAi,
    Anthropic,
    Gemini,
}

#[derive(Debug, Clone)]
struct ProviderConfig {
    protocol: Protocol,
    base_url: String,
    api_key: String,
    model: String,
    name: String,
}

fn config_for(state: &SharedState, model: &str) -> ProviderConfig {
    let lower = model.to_ascii_lowercase();
    // Known prefixes map to a protocol, base URL and key names.
    if lower.starts_with("gemini")
        || lower.starts_with("google/")
        || lower.starts_with("models/gemini")
    {
        return ProviderConfig {
            protocol: Protocol::Gemini,
            base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
            api_key: keys::resolve_key(state, &["gemini", "google", "GEMINI_API_KEY"])
                .unwrap_or_default(),
            model: model.trim_start_matches("google/").to_string(),
            name: "gemini".into(),
        };
    }
    if lower.starts_with("nvidia/") || lower.starts_with("nvidia-") || lower.contains("nemotron") {
        return ProviderConfig {
            protocol: Protocol::OpenAi,
            base_url: "https://integrate.api.nvidia.com/v1".into(),
            api_key: keys::resolve_key(state, &["nvidia", "NVIDIA_API_KEY"]).unwrap_or_default(),
            model: model.trim_start_matches("nvidia/").to_string(),
            name: "nvidia".into(),
        };
    }
    if lower.starts_with("anthropic/") || lower.starts_with("claude") {
        return ProviderConfig {
            protocol: Protocol::Anthropic,
            base_url: "https://api.anthropic.com/v1".into(),
            api_key: keys::resolve_key(state, &["anthropic", "claude", "ANTHROPIC_API_KEY"])
                .unwrap_or_default(),
            model: model.trim_start_matches("anthropic/").to_string(),
            name: "anthropic".into(),
        };
    }
    if lower.starts_with("openrouter/") || lower.contains('/') {
        return ProviderConfig {
            protocol: Protocol::OpenAi,
            base_url: "https://openrouter.ai/api/v1".into(),
            api_key: keys::resolve_key(state, &["openrouter", "OPENROUTER_API_KEY"])
                .unwrap_or_default(),
            model: model.trim_start_matches("openrouter/").to_string(),
            name: "openrouter".into(),
        };
    }
    if lower.starts_with("gpt")
        || lower.starts_with("o1")
        || lower.starts_with("o3")
        || lower.starts_with("o4")
    {
        return ProviderConfig {
            protocol: Protocol::OpenAi,
            base_url: "https://api.openai.com/v1".into(),
            api_key: keys::resolve_key(state, &["openai", "OPENAI_API_KEY"]).unwrap_or_default(),
            model: model.to_string(),
            name: "openai".into(),
        };
    }
    // Fallback: any stored custom key, OpenAI-compatible.
    ProviderConfig {
        protocol: Protocol::OpenAi,
        base_url: "https://api.openai.com/v1".into(),
        api_key: keys::resolve_key(state, &["custom", "openai", "OPENAI_API_KEY"])
            .unwrap_or_default(),
        model: model.to_string(),
        name: "custom".into(),
    }
}

fn http() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| format!("http client: {e}"))
}

#[derive(Debug, Clone, Default)]
struct ChatReply {
    content: String,
    tool_calls: Vec<Value>,
    usage: Value,
}

/// Send one completion to the selected provider.
fn chat(cfg: &ProviderConfig, messages: &[Value], tools: &Value) -> Result<ChatReply, String> {
    if cfg.api_key.is_empty() {
        return Err(format!(
            "{} API key is missing. Add it under Keys (name one of: {}, {}).",
            cfg.name,
            cfg.name,
            match cfg.name.as_str() {
                "gemini" => "google",
                "anthropic" => "claude",
                _ => "OPENAI_API_KEY",
            }
        ));
    }
    let client = http()?;
    match cfg.protocol {
        Protocol::OpenAi => chat_openai(&client, cfg, messages, tools),
        Protocol::Anthropic => chat_anthropic(&client, cfg, messages, tools),
        Protocol::Gemini => chat_gemini(&client, cfg, messages),
    }
}

fn chat_openai(
    client: &reqwest::blocking::Client,
    cfg: &ProviderConfig,
    messages: &[Value],
    tools: &Value,
) -> Result<ChatReply, String> {
    let mut body = json!({
        "model": cfg.model,
        "messages": messages,
    });
    if tools.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
        body["tools"] = tools.clone();
    }
    let url = format!("{}/chat/completions", cfg.base_url.trim_end_matches('/'));
    let resp = client
        .post(&url)
        .bearer_auth(&cfg.api_key)
        .json(&body)
        .send()
        .map_err(|e| format!("{url}: {e}"))?;
    let status = resp.status();
    let payload: Value = resp.json().map_err(|e| format!("invalid JSON: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "{} returned HTTP {}: {}",
            cfg.name,
            status.as_u16(),
            payload
        ));
    }
    let choice = payload
        .get("choices")
        .and_then(|c| c.get(0))
        .cloned()
        .unwrap_or(Value::Null);
    let message = choice.get("message").cloned().unwrap_or(Value::Null);
    let content = message
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let tool_calls = message
        .get("tool_calls")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let usage = payload.get("usage").cloned().unwrap_or(Value::Null);
    Ok(ChatReply {
        content,
        tool_calls,
        usage,
    })
}

fn chat_anthropic(
    client: &reqwest::blocking::Client,
    cfg: &ProviderConfig,
    messages: &[Value],
    _tools: &Value,
) -> Result<ChatReply, String> {
    // Split a system message out of the history.
    let mut system = String::new();
    let mut turns: Vec<Value> = Vec::new();
    for m in messages {
        let role = m.get("role").and_then(Value::as_str).unwrap_or("user");
        let content = m.get("content").and_then(Value::as_str).unwrap_or("");
        if role == "system" {
            if !system.is_empty() {
                system.push('\n');
            }
            system.push_str(content);
        } else {
            turns.push(json!({
                "role": if role == "assistant" { "assistant" } else { "user" },
                "content": content,
            }));
        }
    }
    let mut body = json!({
        "model": cfg.model,
        "max_tokens": 4096,
        "messages": turns,
    });
    if !system.is_empty() {
        body["system"] = Value::String(system);
    }
    let url = format!("{}/messages", cfg.base_url.trim_end_matches('/'));
    let resp = client
        .post(&url)
        .header("x-api-key", &cfg.api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .map_err(|e| format!("{url}: {e}"))?;
    let status = resp.status();
    let payload: Value = resp.json().map_err(|e| format!("invalid JSON: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "{} returned HTTP {}: {}",
            cfg.name,
            status.as_u16(),
            payload
        ));
    }
    let content = payload
        .get("content")
        .and_then(Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|b| b.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();
    let usage = payload.get("usage").cloned().unwrap_or(Value::Null);
    Ok(ChatReply {
        content,
        tool_calls: Vec::new(),
        usage,
    })
}

fn chat_gemini(
    client: &reqwest::blocking::Client,
    cfg: &ProviderConfig,
    messages: &[Value],
) -> Result<ChatReply, String> {
    let mut system = String::new();
    let mut contents: Vec<Value> = Vec::new();
    for m in messages {
        let role = m.get("role").and_then(Value::as_str).unwrap_or("user");
        let content = m.get("content").and_then(Value::as_str).unwrap_or("");
        if role == "system" {
            if !system.is_empty() {
                system.push('\n');
            }
            system.push_str(content);
        } else {
            contents.push(json!({
                "role": if role == "assistant" { "model" } else { "user" },
                "parts": [{ "text": content }],
            }));
        }
    }
    let mut body = json!({ "contents": contents });
    if !system.is_empty() {
        body["systemInstruction"] = json!({ "parts": [{ "text": system }] });
    }
    let url = format!(
        "{}/models/{}:generateContent?key={}",
        cfg.base_url.trim_end_matches('/'),
        cfg.model,
        cfg.api_key
    );
    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .map_err(|e| format!("gemini: {e}"))?;
    let status = resp.status();
    let payload: Value = resp.json().map_err(|e| format!("invalid JSON: {e}"))?;
    if !status.is_success() {
        return Err(format!(
            "gemini returned HTTP {}: {}",
            status.as_u16(),
            payload
        ));
    }
    let content = payload
        .get("candidates")
        .and_then(Value::as_array)
        .and_then(|c| c.first())
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(Value::as_array)
        .map(|parts| {
            parts
                .iter()
                .filter_map(|p| p.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    let usage = payload.get("usageMetadata").cloned().unwrap_or(Value::Null);
    Ok(ChatReply {
        content,
        tool_calls: Vec::new(),
        usage,
    })
}

/// Tool schema list sent to OpenAI-compatible providers.
fn tool_schema() -> Value {
    json!([
        tool_def(
            "read",
            "Read a file with line numbers",
            json!({
                "type": "object",
                "properties": { "path": {"type": "string"}, "offset": {"type": "integer"}, "limit": {"type": "integer"} },
                "required": ["path"]
            })
        ),
        tool_def(
            "write",
            "Create or overwrite a file",
            json!({
                "type": "object",
                "properties": { "path": {"type": "string"}, "content": {"type": "string"} },
                "required": ["path", "content"]
            })
        ),
        tool_def(
            "edit",
            "Replace one unique string in a file",
            json!({
                "type": "object",
                "properties": { "path": {"type": "string"}, "old": {"type": "string"}, "new": {"type": "string"} },
                "required": ["path", "old", "new"]
            })
        ),
        tool_def(
            "glob",
            "List files matching a glob pattern",
            json!({
                "type": "object",
                "properties": { "pattern": {"type": "string"} },
                "required": ["pattern"]
            })
        ),
        tool_def(
            "grep",
            "Search file contents with a regex",
            json!({
                "type": "object",
                "properties": { "pattern": {"type": "string"}, "path": {"type": "string"} },
                "required": ["pattern"]
            })
        ),
        tool_def(
            "bash",
            "Run a shell command",
            json!({
                "type": "object",
                "properties": { "command": {"type": "string"} },
                "required": ["command"]
            })
        ),
        tool_def(
            "webfetch",
            "Fetch a URL and return text",
            json!({
                "type": "object",
                "properties": { "url": {"type": "string"} },
                "required": ["url"]
            })
        ),
        tool_def(
            "websearch",
            "Search the web",
            json!({
                "type": "object",
                "properties": { "query": {"type": "string"} },
                "required": ["query"]
            })
        ),
    ])
}

fn tool_def(name: &str, description: &str, parameters: Value) -> Value {
    json!({
        "type": "function",
        "function": { "name": name, "description": description, "parameters": parameters }
    })
}

/// Execute a tool call by name and return its JSON result as text.
fn execute_tool(state: &SharedState, name: &str, input: &Value) -> String {
    let result = match name {
        "read" => fs_tools::read(state, input),
        "write" => fs_tools::write(state, input),
        "edit" => fs_tools::edit(state, input),
        "glob" => fs_tools::glob(state, input),
        "grep" => fs_tools::grep(state, input),
        "bash" => shell::bash(state, input),
        "webfetch" => webtools::web_fetch(state, input),
        "websearch" => webtools::web_search(state, input),
        other => Err(format!("unknown tool: {other}")),
    };
    match result {
        Ok(value) => value.to_string(),
        Err(err) => json!({ "status": "error", "detail": err }).to_string(),
    }
}

fn build_system_prompt(state: &SharedState, cwd: &str) -> String {
    let mut prompt = String::new();
    prompt.push_str("You are Ultron, an agentic coding assistant. Think carefully, use the provided tools to inspect and modify files, and answer concisely.\n");
    prompt.push_str(&format!("Workspace: {cwd}\n"));
    prompt.push_str(&format!(
        "Today: {}\n",
        chrono::Utc::now().format("%Y-%m-%d")
    ));
    let st = match state.read() {
        Ok(st) => st,
        Err(_) => return prompt,
    };
    if !st.memory.is_empty() {
        prompt.push_str("\nFacts about the user (always respect them):\n");
        for fact in st.memory.iter().take(40) {
            prompt.push_str(&format!("- {}\n", fact.text));
        }
    }
    drop(st);
    if let Ok(agents) = fs_tools::load_agents_md(state, &json!({ "cwd": cwd })) {
        if let Some(files) = agents.get("files").and_then(Value::as_array) {
            for file in files {
                if let Some(text) = file.get("text").and_then(Value::as_str) {
                    prompt.push_str("\n# Project instructions\n");
                    prompt.push_str(text);
                    prompt.push('\n');
                    break;
                }
            }
        }
    }
    prompt
}

/// F001 Run one agent turn: provider call + tool loop.
pub fn run_turn(state: &SharedState, args: &Value) -> Result<Value, String> {
    let prompt = arg_str(args, "prompt").ok_or("prompt is required")?;
    let model = arg_str(args, "model")
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| "ultron-local".to_string());
    let max_turns = args
        .get("maxTurns")
        .and_then(Value::as_u64)
        .unwrap_or(8)
        .max(1) as usize;
    // Tool access for remote callers: "off", "read-only" or "full". Desktop
    // turns omit it, so the default keeps every tool available.
    let tool_policy = arg_str(args, "toolPolicy").unwrap_or_else(|| "full".to_string());
    let allowed_tool = |name: &str| -> bool {
        match tool_policy.as_str() {
            "off" => false,
            "read-only" => matches!(name, "read" | "glob" | "grep" | "webfetch" | "websearch"),
            _ => true,
        }
    };

    let cwd = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.workspace.display().to_string()
    };

    // Local offline simulator keeps the app usable without keys.
    if model == "ultron-local" || model.starts_with("ultron-local") {
        let reply = format!(
            "Ultron local model reply: {prompt}\n\n(Running in the Rust build with no provider key. Add a key under Keys to use Gemini, OpenRouter, NVIDIA, Anthropic or OpenAI.)"
        );
        let transcript = json!([
            { "role": "user", "content": prompt },
            { "role": "assistant", "content": reply },
        ]);
        return Ok(json!({
            "status": "ok",
            "transcript": transcript,
            "turns": 1,
            "usage": { "promptTokens": prompt.len() / 4, "completionTokens": reply.len() / 4 },
            "model": model,
        }));
    }

    let cfg = config_for(state, &model);
    let system = build_system_prompt(state, &cwd);
    // Record the stable prefix so Settings → Usage shows a real warm/cold state.
    let cache = super::prompt_cache::remember(state, &system);
    let mut messages: Vec<Value> = Vec::new();
    messages.push(json!({ "role": "system", "content": system }));

    // Prepend prior history if supplied.
    if let Some(history) = args.get("messages").and_then(Value::as_array) {
        for m in history {
            if let (Some(role), Some(content)) = (
                m.get("role").and_then(Value::as_str),
                m.get("content").and_then(Value::as_str),
            ) {
                messages.push(json!({ "role": role, "content": content }));
            }
        }
    }
    messages.push(json!({ "role": "user", "content": prompt }));

    let mut tools = if cfg.protocol == Protocol::OpenAi {
        tool_schema()
    } else {
        json!([])
    };
    if let Some(list) = tools.as_array_mut() {
        list.retain(|definition| {
            definition
                .get("function")
                .and_then(|function| function.get("name"))
                .and_then(Value::as_str)
                .map(allowed_tool)
                .unwrap_or(false)
        });
    }
    let mut transcript: Vec<Value> = vec![json!({ "role": "user", "content": prompt })];
    let mut total_usage = json!({ "promptTokens": 0, "completionTokens": 0 });
    let mut turns = 0usize;

    while turns < max_turns {
        turns += 1;
        let reply = chat(&cfg, &messages, &tools)?;
        if let Some(pt) = reply.usage.get("prompt_tokens").and_then(Value::as_u64) {
            total_usage["promptTokens"] =
                json!(total_usage["promptTokens"].as_u64().unwrap_or(0) + pt);
        }
        if let Some(ct) = reply.usage.get("completion_tokens").and_then(Value::as_u64) {
            total_usage["completionTokens"] =
                json!(total_usage["completionTokens"].as_u64().unwrap_or(0) + ct);
        }

        if reply.tool_calls.is_empty() {
            transcript.push(json!({ "role": "assistant", "content": reply.content }));
            return Ok(json!({
                "status": "ok",
                "transcript": transcript,
                "turns": turns,
                "usage": total_usage,
                "model": model,
                "prefixCache": cache,
            }));
        }

        // Record the assistant's tool-call message, then execute each call.
        messages.push(json!({ "role": "assistant", "content": reply.content, "tool_calls": reply.tool_calls }));
        for call in &reply.tool_calls {
            let name = call
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("unknown");
            let raw_args = call
                .get("function")
                .and_then(|f| f.get("arguments"))
                .and_then(Value::as_str)
                .unwrap_or("{}");
            let input: Value = serde_json::from_str(raw_args).unwrap_or_else(|_| json!({}));
            let output = if allowed_tool(name) {
                execute_tool(state, name, &input)
            } else {
                json!({
                    "status": "error",
                    "code": "EBLOCKED",
                    "detail": format!("{name} is not allowed by the {tool_policy} tool policy."),
                })
                .to_string()
            };
            let call_id = call.get("id").and_then(Value::as_str).unwrap_or("");
            messages.push(json!({ "role": "tool", "tool_call_id": call_id, "content": output }));
            transcript.push(
                json!({ "role": "tool", "name": name, "toolCalls": [call], "content": output }),
            );
        }
    }

    Ok(json!({
        "status": "ok",
        "transcript": transcript,
        "turns": turns,
        "usage": total_usage,
        "model": model,
        "prefixCache": cache,
        "detail": "max turns reached",
    }))
}

/// F003/F004/F005/F066 Direct provider chat (no tool loop).
pub fn provider_chat(state: &SharedState, provider: &str, args: &Value) -> Result<Value, String> {
    let model = arg_str(args, "model").unwrap_or_else(|| match provider {
        "gemini" => "gemini-2.5-flash".to_string(),
        "openrouter" => "openai/gpt-4o-mini".to_string(),
        "nvidia" => "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning".to_string(),
        _ => "gpt-4o-mini".to_string(),
    });
    let cfg = config_for(state, &model);
    let messages = args
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_else(|| {
            vec![json!({ "role": "user", "content": arg_str(args, "prompt").unwrap_or_default() })]
        });
    let reply = chat(&cfg, &messages, &json!([]))?;
    Ok(json!({
        "status": "ok",
        "provider": provider,
        "model": model,
        "content": reply.content,
        "usage": reply.usage,
    }))
}

/// F007 Model catalogue shown in the picker.
pub fn list_models(_state: &SharedState, _args: &Value) -> Result<Value, String> {
    Ok(json!({
        "status": "ok",
        "models": [
            { "id": "ultron-local", "provider": "local", "name": "Ultron local (offline)" },
            { "id": "gemini-2.5-flash", "provider": "gemini", "name": "Gemini 2.5 Flash" },
            { "id": "gemini-2.5-pro", "provider": "gemini", "name": "Gemini 2.5 Pro" },
            { "id": "openrouter/openai/gpt-4o-mini", "provider": "openrouter", "name": "GPT-4o mini (OpenRouter)" },
            { "id": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", "provider": "nvidia", "name": "Nemotron 3 Nano (NVIDIA)" },
            { "id": "anthropic/claude-3-5-sonnet", "provider": "anthropic", "name": "Claude 3.5 Sonnet" },
            { "id": "gpt-4o-mini", "provider": "openai", "name": "GPT-4o mini" },
        ],
        "cached": false,
    }))
}
