//! Command line interface.
//!
//! Mirrors the Electron build's CLI surface (`js/features/f034-cli.js`): the same
//! argument parser (`parseArgs`), the same global options, per-command help,
//! and JSON output mode (`--json` / `--output-format`).
//!
//! The argument parser mirrors `js/features/f034-cli.js` exactly: flags follow
//! Claude Code / opencode conventions (`-c`, `--session-id`, `--add-dir`,
//! `--allowed-tools`, `--system-prompt`, `--fork-session`, `--settings`,
//! `--verbose` …), `--json` enables machine-readable output, and every command
//! has `ultron help <command>` documentation.
//!
//! Commands that depend on Electron-only subsystems (F045 skills presets,
//! F049 plugins, F101 provider catalogue, F102 marketplace) return a structured
//! stub instead of failing, so `--help` and `ultron features` keep working.

use crate::features::{self, FeatureSpec, CATALOGUE};
use crate::state::SharedState;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::IsTerminal;

const CATALOGUE_COUNT: usize = CATALOGUE.len();

const HELP: &str = "\
Ultron — agentic coding desktop and CLI (Rust build)

Usage:
  ultron [options] [prompt]
  ultron <command> [options]

Commands:
  prompt <text>      send a prompt and print the reply
  chat               interactive REPL
  features           list implemented features
  capabilities       capability report
  config             show configuration and paths
  doctor             environment health check
  diagnose           parse every JSON file in the workspace
  selfcheck          run the engine self-test harness
  test               run every feature self-test (alias of selfcheck)
  sessions           list saved sessions
  providers          list, add or remove custom providers
  keys               list, set or remove API keys
  models             list known models
  memory             show, add or remove project memory lines
  usage              token and cost totals (--reset to clear)
  cache              show or clear the stable prompt cache
  instructions       show AGENTS.md files in effect
  checkpoints        list, restore or drop file snapshots
  projects           list projects and their folders
  mcp                list MCP servers
  skills             list skills
  agents             list custom agent definitions
  worktrees          list, create or remove git worktrees
  export             export a saved session as md, json | html
  language           show or change the interface language
  web                serve the UI over HTTP and open a browser
  version            print the version
  help               show this message

Global options:
  -p, --print <text>    non-interactive prompt
  -m, --model <id>      model id
  -c, --continue        continue the most recent session
  -r, --resume [session] resume a saved session (latest when omitted)
  --session-id <id>     use this session id, creating it when missing
  --fork-session        fork the resumed session under a new id
  --permission-mode <mode>  ask | accept-edits | plan | bypass | auto
  --dangerously-skip-permissions  bypass permission checks for this run
  --add-dir <dir>       extra working directory (repeatable)
  --allowed-tools <list>  comma or space separated tool allowlist
  --disallowed-tools <list>  comma or space separated tool denylist
  --system-prompt <text>  replace the default system prompt
  --append-system-prompt <text>  append to the default system prompt
  -f, --file <path>     attach file contents to the prompt (repeatable)
  --agent <name>        build | plan | custom agent
  --skill <name>        load a skill
  --image <path>        attach an image
  --sandbox <level>     read-only | workspace | full
  --cwd <dir>           working directory
  --max-turns <n>       agent loop cap
  --title <text>        session title when the chat is saved
  --no-session-persistence  do not save this chat
  --settings <file|json>  apply extra settings for this run
  --lang <code>         interface language (alias: --language)
  --offline             use the built-in local model
  --verbose             print turns, tokens and the saved session id
  --output-format <fmt> text | json | stream-json
  --json                shorthand for --output-format json
  --stdin               read the prompt from stdin
  --help                show this help
  --version             print the version

Run `ultron help <command>` or `ultron <command> --help` for command options.
";

#[derive(Clone, Debug, Default)]
pub(crate) struct CliArgs {
    pub(crate) command: Option<String>,
    pub(crate) flags: HashMap<String, Vec<String>>,
    pub(crate) positional: Vec<String>,
    pub(crate) prompt: Option<String>,
    pub(crate) help: bool,
    pub(crate) help_for: Option<String>,
    pub(crate) session_id: Option<String>,
    pub(crate) resume_session: Option<String>,
}

fn alias(key: &str) -> String {
    match key {
        "-p" => "--print".to_string(),
        "-m" => "--model".to_string(),
        "-v" => "--version".to_string(),
        "-h" => "--help".to_string(),
        "-c" => "--continue".to_string(),
        "-r" => "--resume".to_string(),
        "-f" => "--file".to_string(),
        "-n" => "--title".to_string(),
        "--lang" => "--language".to_string(),
        "--allowedTools" => "--allowed-tools".to_string(),
        "--disallowedTools" => "--disallowed-tools".to_string(),
        k => k.to_string(),
    }
}

const FLAGS_WITH_VALUE: &[&str] = &[
    "--print",
    "-p",
    "--model",
    "-m",
    "--output-format",
    "--input-format",
    "--permission-mode",
    "--sandbox",
    "--cwd",
    "--max-turns",
    "--session",
    "--agent",
    "--style",
    "--skill",
    "--image",
    "--search-provider",
    "--config",
    "--timeout",
    "--format",
    "--output",
    "--name",
    "--path",
    "--max-files",
    "--repo",
    "--id",
    "--label",
    "--files",
    "--text",
    "--scope",
    "--session-id",
    "--add-dir",
    "--system-prompt",
    "--append-system-prompt",
    "--allowed-tools",
    "--disallowed-tools",
    "--file",
    "--title",
    "--settings",
    "--fallback-model",
    "--limit",
    "--feature",
    "--base-url",
    "--url",
    "--key",
    "--api-key",
    "--protocol",
    "--provider",
    "--models",
    "--default-model",
    "--to",
    "--lang",
    "--language",
];

const REPEATABLE_FLAGS: &[&str] = &["--add-dir", "--file"];

fn is_repeatable(key: &str) -> bool {
    REPEATABLE_FLAGS.iter().any(|&r| r == key)
}

fn parse_args(argv: &[String]) -> Result<CliArgs, String> {
    let mut out = CliArgs::default();
    let mut queue: Vec<String> = argv.iter().cloned().collect();

    while let Some(token) = queue.first() {
        let token = token.clone();
        queue.remove(0);

        if token == "--" {
            out.positional.extend(queue.drain(..));
            break;
        }

        if token.starts_with("--") && token.contains('=') {
            let parts: Vec<&str> = token.splitn(2, '=').collect();
            let key = alias(parts[0]);
            let value = parts[1].to_string();
            if is_repeatable(&key) {
                out.flags
                    .entry(key.clone())
                    .or_default()
                    .push(value.clone());
            } else {
                out.flags.insert(key.clone(), vec![value.clone()]);
            }
            continue;
        }

        if token == "--resume" || token == "-r" {
            let next = queue.first();
            let take = next
                .map(|n| !n.starts_with('-') && !n.is_empty())
                .unwrap_or(false);
            if take {
                out.flags
                    .insert("--resume".to_string(), vec![queue.remove(0)]);
            } else {
                out.flags
                    .insert("--resume".to_string(), vec!["true".to_string()]);
            }
            continue;
        }

        if FLAGS_WITH_VALUE.iter().any(|&f| f == &token) {
            let key = alias(&token);
            let value = queue
                .first()
                .cloned()
                .ok_or_else(|| format!("Missing value for {token}"))?;
            queue.remove(0);
            if is_repeatable(&key) {
                out.flags
                    .entry(key.clone())
                    .or_default()
                    .push(value.clone());
            } else {
                out.flags.insert(key.clone(), vec![value.clone()]);
            }
            continue;
        }

        if token.starts_with('-') && token.len() > 1 {
            let key = alias(&token);
            if FLAGS_WITH_VALUE.iter().any(|&f| f == &key) {
                let value = queue
                    .first()
                    .cloned()
                    .ok_or_else(|| format!("Missing value for {token}"))?;
                queue.remove(0);
                if is_repeatable(&key) {
                    out.flags
                        .entry(key.clone())
                        .or_default()
                        .push(value.clone());
                } else {
                    out.flags.insert(key.clone(), vec![value.clone()]);
                }
            } else {
                out.flags
                    .entry(key.clone())
                    .or_default()
                    .push("true".to_string());
            }
            continue;
        }

        if out.command.is_none() {
            out.command = Some(token.clone());
        } else {
            out.positional.push(token.clone());
        }
    }

    if let Some(vals) = out.flags.get("--print") {
        out.prompt = Some(vals.join(" "));
    }

    out.help = out.flags.contains_key("--help");
    if out.help {
        if let Some(command) = out.command.as_deref() {
            out.help_for = Some(command.to_string());
        } else {
            out.command = Some("help".to_string());
        }
    }

    if out.flags.contains_key("--version") {
        out.command = Some("version".to_string());
    }

    if out.flags.contains_key("--json") && !out.flags.contains_key("--output-format") {
        out.flags
            .insert("--output-format".to_string(), vec!["json".to_string()]);
    }

    if out.command.is_none() && out.prompt.is_none() && !out.positional.is_empty() {
        out.prompt = Some(out.positional.join(" "));
    }

    if let Some(vals) = out.flags.get("--session-id") {
        out.session_id = Some(vals.join(" "));
    }

    let resume = out
        .flags
        .get("--resume")
        .or_else(|| out.flags.get("--session"))
        .and_then(|v| v.first())
        .cloned();
    match resume.as_deref() {
        Some("true") | Some("latest") => out.resume_session = Some("latest".to_string()),
        Some(v) if !v.is_empty() => out.resume_session = Some(v.to_string()),
        None => {}
        _ => {}
    }
    if out.flags.contains_key("--continue")
        && out.resume_session.is_none()
        && out.session_id.is_none()
    {
        out.resume_session = Some("latest".to_string());
    }

    Ok(out)
}

fn flag_val(args: &CliArgs, name: &str) -> Option<String> {
    args.flags.get(name).and_then(|v| v.last().cloned())
}

fn flag_val_any(args: &CliArgs, names: &[&str]) -> Option<String> {
    for name in names {
        if let Some(v) = flag_val(args, name) {
            return Some(v);
        }
    }
    None
}

fn has_flag(args: &CliArgs, name: &str) -> bool {
    args.flags.contains_key(name)
}

fn positional_of(args: &CliArgs) -> Vec<String> {
    args.positional.clone()
}

fn format_output(json_mode: bool, value: &Value) -> String {
    if json_mode {
        serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
    } else {
        value.to_string()
    }
}

fn error_output(json_mode: bool, message: &str) -> String {
    if json_mode {
        serde_json::to_string_pretty(&json!({ "error": message }))
            .unwrap_or_else(|_| message.to_string())
    } else {
        format!("error: {message}")
    }
}

fn option_lines(options: &[(&str, &str)]) -> Vec<String> {
    options
        .iter()
        .map(|(flag, text)| format!("  {:<34} {}", flag, text))
        .collect()
}

fn command_help(name: &str) -> String {
    let meta = match name {
        "prompt" => Some((
            "Send one prompt, run the agent loop and print the answer.",
            "ultron [options] [prompt]",
            &[] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "sessions" => Some((
            "List saved chats, show one, or remove one.",
            "ultron sessions [list|show|remove] [options]",
            &[
                ("--limit <n>", "limit the list to N rows"),
                ("--id <id>", "session id for show/remove"),
                ("--json", "machine-readable output"),
            ] as &[(&str, &str)],
            &[
                ("list", "list saved sessions, newest first"),
                ("show", "print a session id, title and messages"),
                ("remove", "delete a session and its transcript"),
            ] as &[(&str, &str)],
        )),
        "export" => Some((
            "Export a saved session to markdown, JSON or HTML.",
            "ultron export [session] [options]",
            &[
                ("--format <fmt>", "md | json | html"),
                ("--output <path>", "write the export to this path"),
                ("--name <name>", "file name to use"),
            ] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "checkpoints" => Some((
            "List file snapshots, or restore/drop one.",
            "ultron checkpoints [restore|drop] [id] [options]",
            &[("--id <id>", "checkpoint id")] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "models" => Some((
            "List models across providers, or add/edit/default/remove a custom provider model.",
            "ultron models [list|add|edit|default|remove] [options]",
            &[
                ("--refresh", "bypass the cached catalogue"),
                ("--provider <id>", "limit the list to one provider"),
                ("--default", "make an added model the default"),
                ("--to <model>", "new model id for edit"),
            ] as &[(&str, &str)],
            &[
                ("list", "list models across providers"),
                ("add", "add a model to a custom provider"),
                ("edit", "rename a model on a custom provider"),
                ("default", "set a provider default model"),
                ("remove", "remove a model from a custom provider"),
            ] as &[(&str, &str)],
        )),
        "providers" => Some((
            "List, add, edit or remove custom OpenAI/Anthropic/Gemini endpoints.",
            "ultron providers [list|add|edit|remove] [options]",
            &[
                ("--name <name>", "display name"),
                ("--id <id>", "provider id (defaults to the name)"),
                ("--base-url <url>", "endpoint (alias: --url)"),
                ("--key <key>", "API key stored encrypted (alias: --api-key)"),
                ("--protocol <p>", "openai | anthropic | gemini"),
                ("--models <a,b>", "explicit model ids"),
                ("--default-model <id>", "default model id"),
                ("--discover", "re-fetch the model list when editing"),
            ] as &[(&str, &str)],
            &[
                ("list", "list configured providers (keys masked)"),
                ("add", "add a provider and probe its key"),
                (
                    "edit",
                    "change a provider name, endpoint, protocol, key or models",
                ),
                ("remove", "remove a provider and its stored key"),
            ] as &[(&str, &str)],
        )),
        "worktrees" => Some((
            "List, create or remove git worktrees.",
            "ultron worktrees [list|create|remove] [name] [options]",
            &[
                ("--name <name>", "worktree name"),
                ("--path <dir>", "target path"),
                ("--repo <dir>", "git repository"),
                ("--force", "force removal"),
            ] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "memory" => Some((
            "Show project memory, or add/remove a line.",
            "ultron memory [list|add|remove] [text] [options]",
            &[
                ("--scope <scope>", "project | agents | user"),
                ("--text <text>", "memory line for add/remove"),
            ] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "usage" => Some((
            "Show token and cost totals.",
            "ultron usage [--reset] [--json]",
            &[("--reset", "clear the recorded usage counters")] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "test" => Some((
            "Run every feature self-test, or one with --feature.",
            "ultron test [--feature FNNN] [--json]",
            &[("--feature <id>", "run only this feature id")] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "diagnose" => Some((
            "Check the workspace for syntax and JSON problems.",
            "ultron diagnose [path] [options]",
            &[
                ("--path <dir>", "target directory"),
                ("--max-files <n>", "file cap (default 2000)"),
            ] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "language" => Some((
            "Show or change the interface language used by the app and CLI.",
            "ultron language [code] [--json]",
            &[(
                "--language <code>",
                "set the language without running the command",
            )] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        "mcp" => Some((
            "List configured MCP servers and their tools.",
            "ultron mcp [list] [--json]",
            &[] as &[(&str, &str)],
            &[] as &[(&str, &str)],
        )),
        _ => None,
    };

    match meta {
        Some((desc, usage, options, subcommands)) => {
            let mut lines = vec![
                format!("ultron {name} — {desc}"),
                String::new(),
                format!("Usage: {usage}"),
            ];
            if !subcommands.is_empty() {
                lines.push(String::new());
                lines.push("Subcommands:".to_string());
                for (sub, text) in subcommands {
                    lines.push(format!("  {:<12} {}", sub, text));
                }
            }
            if !options.is_empty() {
                lines.push(String::new());
                lines.push("Options:".to_string());
                lines.extend(option_lines(options));
            }
            lines.push(String::new());
            lines.push("Global options:".to_string());
            lines.extend(option_lines(&GLOBAL_OPTIONS));
            lines.join("\n")
        }
        None => {
            let mut lines = vec![
                "Ultron — agentic coding CLI".to_string(),
                String::new(),
                "Usage:".to_string(),
                "  ultron [options] [prompt]".to_string(),
                "  ultron <command> [options]".to_string(),
                String::new(),
                "Commands:".to_string(),
            ];
            for (cmd, text) in CLI_COMMANDS {
                lines.push(format!("  {:<12} {}", cmd, text));
            }
            lines.push(String::new());
            lines.push("Options:".to_string());
            lines.extend(option_lines(&GLOBAL_OPTIONS));
            lines.push(String::new());
            lines.push(
                "Run `ultron help <command>` or `ultron <command> --help` for command options."
                    .to_string(),
            );
            lines.join("\n")
        }
    }
}

const GLOBAL_OPTIONS: &[(&str, &str)] = &[
    ("-p, --print <text>", "non-interactive prompt"),
    ("-m, --model <id>", "model id"),
    ("-c, --continue", "continue the most recent session"),
    (
        "-r, --resume [session]",
        "resume a saved session (latest when omitted)",
    ),
    (
        "--session-id <id>",
        "use this session id, creating it when missing",
    ),
    ("--fork-session", "fork the resumed session under a new id"),
    (
        "--permission-mode <mode>",
        "ask | accept-edits | plan | bypass | auto",
    ),
    (
        "--dangerously-skip-permissions",
        "bypass permission checks for this run",
    ),
    ("--add-dir <dir>", "extra working directory (repeatable)"),
    (
        "--allowed-tools <list>",
        "comma or space separated tool allowlist",
    ),
    (
        "--disallowed-tools <list>",
        "comma or space separated tool denylist",
    ),
    (
        "--system-prompt <text>",
        "replace the default system prompt",
    ),
    (
        "--append-system-prompt <text>",
        "append to the default system prompt",
    ),
    (
        "-f, --file <path>",
        "attach file contents to the prompt (repeatable)",
    ),
    ("--agent <name>", "build | plan | custom agent"),
    ("--skill <name>", "load a skill"),
    ("--image <path>", "attach an image"),
    ("--sandbox <level>", "read-only | workspace | full"),
    ("--cwd <dir>", "working directory"),
    ("--max-turns <n>", "agent loop cap"),
    ("--title <text>", "session title when the chat is saved"),
    ("--no-session-persistence", "do not save this chat"),
    (
        "--settings <file|json>",
        "apply extra settings for this run",
    ),
    (
        "--lang <code>",
        "interface language for this run (alias: --language)",
    ),
    ("--offline", "use the built-in local model"),
    ("--verbose", "print turns, tokens and the saved session id"),
    ("--output-format <fmt>", "text | json | stream-json"),
    ("--json", "shorthand for --output-format json"),
    ("--stdin", "read the prompt from stdin"),
];

const CLI_COMMANDS: &[(&str, &str)] = &[
    ("prompt", "send a prompt (default)"),
    ("chat", "interactive REPL"),
    ("features", "list implemented features"),
    ("capabilities", "show the capability report"),
    (
        "models",
        "list, add, edit, default or remove provider models",
    ),
    ("providers", "list, add, edit or remove custom providers"),
    ("sessions", "list, show or remove saved sessions"),
    ("config", "show configuration"),
    ("language", "show or change the interface language"),
    ("doctor", "environment health check"),
    ("test", "run feature self-tests (optionally --feature FNNN)"),
    ("mcp", "list MCP servers and tools"),
    ("skills", "list, install or import skills"),
    (
        "plugins",
        "list, install or import plugins (Claude Code, Cursor, Codex, opencode)",
    ),
    ("agents", "list agent definitions"),
    ("checkpoints", "list, restore or drop file snapshots"),
    ("export", "export a saved session as md, json or html"),
    ("diagnose", "syntax and JSON check of the workspace"),
    ("worktrees", "list, create or remove git worktrees"),
    ("projects", "list projects and their folders"),
    ("memory", "show, add or remove project memory lines"),
    ("instructions", "show AGENTS.md / CLAUDE.md files in effect"),
    ("cache", "show or clear the stable prompt cache"),
    ("usage", "token and cost totals (--reset to clear)"),
    ("install", "install the desktop shortcut"),
    ("selfcheck", "run the self-check harness"),
    ("version", "print the version"),
];

use std::io::{BufRead, Write};

fn dispatch(state: &SharedState, id: &str, action: &str, args: Value) -> Value {
    match features::dispatch(state, id, action, &args) {
        Ok(value) => value,
        Err(error) => json!({ "status": "error", "detail": error }),
    }
}

fn print_json(value: &Value) {
    println!(
        "{}",
        serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
    );
}

fn field(value: &Value, key: &str) -> String {
    match value.get(key) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

/// Entry point. Returns the process exit code. Mirrors `js/features/f034-cli.js`
/// `cliMain`: parses args, dispatches commands, returns exit codes.
pub fn run(args: &[String]) -> i32 {
    let parsed = match parse_args(args) {
        Ok(p) => p,
        Err(error) => {
            let argv = args;
            let at = argv.iter().position(|t| t == "--output-format");
            let format = at
                .and_then(|i| argv.get(i + 1))
                .map(|s| s.as_str())
                .unwrap_or("text");
            eprintln!("{}", error_output(format == "json", &error));
            return 2;
        }
    };

    if parsed.help {
        if let Some(cmd) = &parsed.help_for {
            println!("{}", command_help(cmd));
        } else {
            println!("{}", command_help(""));
        }
        return 0;
    }

    let json_mode = has_flag(&parsed, "--json")
        || flag_val(&parsed, "--output-format").as_deref() == Some("json");

    let state = crate::build_state();
    if matches!(parsed.command.as_deref(), None | Some("") | Some("chat"))
        && parsed.prompt.is_none()
        && std::io::stdin().is_terminal()
        && std::io::stdout().is_terminal()
    {
        return crate::cli_tui::run(&state, &parsed);
    }
    match parsed.command.as_deref() {
        None | Some("") => {
            if parsed.prompt.is_some() {
                prompt_cmd(&state, &parsed, json_mode)
            } else {
                println!("{}", command_help(""));
                0
            }
        }
        Some("help") => {
            let pos = positional_of(&parsed);
            let cmd = pos.first().map(String::as_str).unwrap_or("");
            println!("{}", command_help(cmd));
            0
        }
        Some("version") => {
            println!("ultron {} (rust)", env!("CARGO_PKG_VERSION"));
            0
        }
        Some("features") => features_cmd(&state, &parsed, json_mode),
        Some("capabilities") => capabilities_cmd(&state, json_mode),
        Some("config") => config_cmd(&state, json_mode),
        Some("doctor") => doctor_cmd(&state, json_mode),
        Some("diagnose") => diagnose_cmd(&state, &parsed, json_mode),
        Some("selfcheck") | Some("self-check") | Some("test") | Some("sweep") => {
            selfcheck_cmd(&parsed, json_mode)
        }
        Some("sessions") => sessions_cmd(&state, &parsed, json_mode),
        Some("providers") => providers_cmd(&state, &parsed, json_mode),
        Some("keys") => keys_cmd(&state, &parsed, json_mode),
        Some("models") => models_cmd(&state, &parsed, json_mode),
        Some("memory") => memory_cmd(&state, &parsed, json_mode),
        Some("usage") => usage_cmd(&state, &parsed, json_mode),
        Some("cache") => cache_cmd(&state, &parsed, json_mode),
        Some("instructions") => instructions_cmd(&state, json_mode),
        Some("checkpoints") | Some("checkpoint") => checkpoints_cmd(&state, &parsed, json_mode),
        Some("projects") => projects_cmd(&state, json_mode),
        Some("mcp") => mcp_cmd(&state, json_mode),
        Some("skills") => skills_cmd(&state, &parsed, json_mode),
        Some("plugins") => plugins_cmd(&state, &parsed, json_mode),
        Some("agents") => agents_cmd(&state, json_mode),
        Some("worktrees") | Some("worktree") => worktrees_cmd(&state, &parsed, json_mode),
        Some("export") => export_cmd(&state, &parsed, json_mode),
        Some("language") => language_cmd(&state, &parsed, json_mode),
        Some("prompt") | Some("--print") | Some("-p") => prompt_cmd(&state, &parsed, json_mode),
        Some("chat") => chat_cmd(&state, &parsed),
        Some("web") => {
            crate::run_web_only();
            0
        }
        Some(other) => {
            eprintln!("ultron: unknown command '{other}'");
            eprintln!("Run `ultron help` for the command list.");
            2
        }
    }
}

/* ------------------------------------------------------------- introspection */

fn features_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let manifest = dispatch(state, "F083", "manifest", json!({}));
    let _ = args;
    if json_out {
        print_json(&manifest);
        return 0;
    }
    println!("Ultron features — {} loaded\n", CATALOGUE_COUNT);
    for part in 1..=5u8 {
        let specs: Vec<&FeatureSpec> = CATALOGUE.iter().filter(|spec| spec.part == part).collect();
        if specs.is_empty() {
            continue;
        }
        println!("Part {part}");
        for spec in specs {
            println!("  {:<6} {:<28} {}", spec.id, spec.name, spec.description);
        }
        println!();
    }
    println!("{} features", CATALOGUE_COUNT);
    0
}

fn capabilities_cmd(state: &SharedState, json_out: bool) -> i32 {
    let count = |part: u8| CATALOGUE.iter().filter(|spec| spec.part == part).count();
    let total = CATALOGUE_COUNT;
    let keys = state.read().expect("state lock").keys.len();
    let providers = dispatch(state, "F066", "listProviders", json!({}))
        .get("providers")
        .and_then(Value::as_array)
        .map(Vec::len)
        .unwrap_or(0);
    let workspace = state
        .read()
        .expect("state lock")
        .workspace
        .display()
        .to_string();
    let report = json!({
        "status": "ok",
        "engine": "rust",
        "features": total,
        "expected": total,
        "parts": (1..=5u8).map(|part| json!({ "part": part, "features": count(part) })).collect::<Vec<Value>>(),
        "providers": providers,
        "keys": keys,
        "workspace": workspace,
        "web": "embedded actix-web server on the same /api contract",
    });
    if json_out {
        print_json(&report);
        return 0;
    }
    println!("Ultron capabilities (Rust build)");
    println!("  features      {total}/{total} loaded");
    for part in 1..=5u8 {
        println!("  part {part}        {} features", count(part));
    }
    println!("  keys stored   {keys}");
    println!("  workspace     {workspace}");
    println!("  browser       embedded web server drives the same engine");
    0
}

fn config_cmd(state: &SharedState, json_out: bool) -> i32 {
    let settings = dispatch(state, "F078", "currentSettings", json!({}));
    let workspace = state
        .read()
        .expect("state lock")
        .workspace
        .display()
        .to_string();
    let data_dir = state
        .read()
        .expect("state lock")
        .data_dir
        .display()
        .to_string();
    let value = json!({
        "status": "ok",
        "workspace": workspace,
        "dataDir": data_dir,
        "settings": settings.get("settings").cloned().unwrap_or(json!({})),
    });
    if json_out {
        print_json(&value);
        return 0;
    }
    println!("workspace  {workspace}");
    println!("dataDir    {data_dir}");
    println!("settings");
    if let Some(map) = value.get("settings").and_then(Value::as_object) {
        for (key, item) in map {
            println!("  {key}: {item}");
        }
    }
    0
}

fn doctor_cmd(state: &SharedState, json_out: bool) -> i32 {
    let (workspace, data_dir) = {
        let store = state.read().expect("state lock");
        (store.workspace.clone(), store.data_dir.clone())
    };
    let mut checks: Vec<(String, bool, String)> = Vec::new();
    checks.push((
        "data directory".into(),
        data_dir.is_dir(),
        data_dir.display().to_string(),
    ));
    let writable = std::fs::create_dir_all(&data_dir).is_ok()
        && std::fs::metadata(&data_dir)
            .map(|m| !m.permissions().readonly())
            .unwrap_or(false);
    checks.push((
        "data directory writable".into(),
        writable,
        data_dir.display().to_string(),
    ));
    checks.push((
        "workspace".into(),
        workspace.is_dir(),
        workspace.display().to_string(),
    ));
    for name in [
        "settings.json",
        "rules.json",
        "hooks.json",
        "providers.json",
        "prompt-cache.json",
    ] {
        let file = data_dir.join(name);
        if !file.exists() {
            checks.push((format!("{name} parses"), true, "not created yet".into()));
            continue;
        }
        let ok = std::fs::read_to_string(&file)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .is_some();
        checks.push((format!("{name} parses"), ok, file.display().to_string()));
    }
    let keys = state.read().expect("state lock").keys.len();
    checks.push((
        "provider keys".into(),
        true,
        if keys == 0 {
            "none stored — the offline ultron-local model is used".into()
        } else {
            format!("{keys} stored")
        },
    ));
    let agents = workspace.join("AGENTS.md").is_file();
    checks.push((
        "AGENTS.md".into(),
        true,
        if agents {
            "present".into()
        } else {
            "absent".into()
        },
    ));

    let failed = checks.iter().filter(|(_, ok, _)| !ok).count();
    if json_out {
        print_json(&json!({
            "status": if failed == 0 { "ok" } else { "error" },
            "checks": checks.iter().map(|(name, ok, detail)| json!({ "name": name, "ok": ok, "detail": detail })).collect::<Vec<Value>>(),
            "failed": failed,
        }));
    } else {
        println!("Ultron doctor (Rust build)\n");
        for (name, ok, detail) in &checks {
            println!(
                "  {}  {:<26} {}",
                if *ok { "ok  " } else { "FAIL" },
                name,
                detail
            );
        }
        println!("\n{} checks, {failed} failed", checks.len());
    }
    if failed == 0 {
        0
    } else {
        1
    }
}

fn diagnose_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let workspace = state.read().expect("state lock").workspace.clone();
    let path = flag_val(args, "--path").unwrap_or_else(|| workspace.display().to_string());
    let max_files: usize = flag_val(args, "--max-files")
        .and_then(|v| v.parse().ok())
        .unwrap_or(2000);
    let mut checked = 0usize;
    let mut broken: Vec<Value> = Vec::new();
    let mut stack = vec![std::path::PathBuf::from(&path)];
    let skip = [
        "node_modules",
        ".git",
        "target",
        "dist",
        "release",
        "release-cli",
        "release-web",
    ];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_dir() {
                if skip.contains(&name.as_str()) || name.starts_with('.') {
                    continue;
                }
                stack.push(path);
                continue;
            }
            if !name.ends_with(".json") {
                continue;
            }
            checked += 1;
            if checked > max_files {
                continue;
            }
            if let Ok(raw) = std::fs::read_to_string(&path) {
                if serde_json::from_str::<Value>(&raw).is_err() {
                    broken.push(
                        json!({ "file": path.display().to_string(), "detail": "invalid JSON" }),
                    );
                }
            }
        }
    }
    if json_out {
        print_json(&json!({ "status": "ok", "checked": checked, "broken": broken }));
    } else {
        println!(
            "diagnose: {checked} JSON files checked, {} broken",
            broken.len()
        );
        for item in &broken {
            println!("  {}", field(item, "file"));
        }
    }
    0
}

fn selfcheck_cmd(_args: &CliArgs, json_out: bool) -> i32 {
    let state = crate::build_state();
    let value = dispatch(&state, "F083", "selfCheck", json!({}));
    if json_out {
        print_json(&value);
    } else {
        println!("Ultron self-check (Rust engine)\n");
        if let Some(results) = value.get("results").and_then(Value::as_array) {
            for item in results {
                let ok = item.get("ok").and_then(Value::as_bool).unwrap_or(false);
                println!(
                    "  {}  {:<6} {:<28} {}",
                    if ok { "PASS" } else { "FAIL" },
                    field(item, "id"),
                    field(item, "name"),
                    field(item, "detail")
                );
            }
        }
        let passed = value.get("passed").and_then(Value::as_u64).unwrap_or(0);
        let failed = value.get("failed").and_then(Value::as_u64).unwrap_or(0);
        println!("\n{passed} passed, {failed} failed");
    }
    if value.get("failed").and_then(Value::as_u64).unwrap_or(1) == 0 {
        0
    } else {
        1
    }
}

/* --------------------------------------------------------------------- stores */

fn sessions_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let action = positional.first().map(String::as_str).unwrap_or("list");
    match action {
        "delete" | "remove" | "drop" => {
            let Some(id) = positional.get(1) else {
                eprintln!("ultron sessions delete <id>");
                return 2;
            };
            let value = dispatch(state, "F055", "deleteSession", json!({ "id": id }));
            if json_out {
                print_json(&value);
            } else {
                println!("deleted {id}");
            }
            0
        }
        "resume" | "load" | "show" => {
            let Some(id) = positional.get(1) else {
                eprintln!("ultron sessions resume <id>");
                return 2;
            };
            let value = dispatch(state, "F055", "resumeSession", json!({ "id": id }));
            if json_out {
                print_json(&value);
                return 0;
            }
            let session = value.get("session").cloned().unwrap_or(Value::Null);
            println!("session {}", field(&session, "id"));
            if let Some(messages) = session.get("messages").and_then(Value::as_array) {
                for message in messages {
                    println!("{}: {}", field(message, "role"), field(message, "content"));
                }
            }
            0
        }
        _ => {
            let limit = flag_val(args, "--limit").and_then(|v| v.parse().ok());
            let value = dispatch(state, "F055", "listSessions", json!({}));
            if json_out {
                print_json(&value);
                return 0;
            }
            let mut rows = value
                .get("sessions")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if let Some(limit) = limit {
                rows = rows.into_iter().take(limit).collect();
            }
            println!("{} sessions", rows.len());
            for row in rows {
                println!(
                    "  {:<38} {:<24} {}",
                    field(&row, "id"),
                    field(&row, "updatedAt"),
                    field(&row, "title")
                );
            }
            0
        }
    }
}

fn providers_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    match positional.first().map(String::as_str).unwrap_or("list") {
        "add" => {
            let name = flag_val(args, "--name").or_else(|| positional.get(1).cloned());
            let base = flag_val(args, "--base-url").or_else(|| flag_val(args, "--url"));
            let (Some(name), Some(base)) = (name, base) else {
                eprintln!("ultron providers add --name <name> --base-url <url> [--protocol openai|anthropic|gemini] [--models a,b] [--key <key>]");
                return 2;
            };
            let models: Vec<String> = flag_val(args, "--models")
                .map(|list| {
                    list.split(',')
                        .map(|item| item.trim().to_string())
                        .filter(|item| !item.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let value = dispatch(
                state,
                "F066",
                "addProvider",
                json!({
                    "name": name,
                    "baseUrl": base,
                    "protocol": flag_val(args, "--protocol").unwrap_or_else(|| "openai".into()),
                    "models": models,
                    "apiKey": flag_val(args, "--key"),
                }),
            );
            if json_out {
                print_json(&value);
            } else {
                println!("added provider {} ({})", field(&value, "status"), name);
            }
            0
        }
        "remove" | "delete" => {
            let Some(id) = positional.get(1) else {
                eprintln!("ultron providers remove <id>");
                return 2;
            };
            let value = dispatch(state, "F066", "removeProvider", json!({ "id": id }));
            if json_out {
                print_json(&value);
            } else {
                println!("removed {id}");
            }
            0
        }
        "edit" | "update" => {
            let id = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            if id.is_empty() {
                eprintln!("Usage: ultron providers edit <id> [--name <name>] [--base-url <url>] [--key <key>] [--protocol <p>] [--models a,b] [--default-model <id>] [--discover]");
                return 2;
            }
            let models: Vec<String> = flag_val(args, "--models")
                .map(|list| {
                    list.split(',')
                        .map(|item| item.trim().to_string())
                        .filter(|item| !item.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let value = dispatch(
                state,
                "F066",
                "updateProvider",
                json!({
                    "id": id,
                    "name": flag_val(args, "--name"),
                    "baseUrl": flag_val(args, "--base-url").or_else(|| flag_val(args, "--url")),
                    "apiKey": flag_val(args, "--key").or_else(|| flag_val(args, "--api-key")),
                    "protocol": flag_val(args, "--protocol"),
                    "model": flag_val(args, "--model"),
                    "models": if models.is_empty() { Value::Null } else { json!(models) },
                    "defaultModel": flag_val(args, "--default-model"),
                    "discover": has_flag(args, "--discover"),
                }),
            );
            if json_out {
                print_json(&value);
                return if value.get("status").and_then(Value::as_str) == Some("ok") {
                    0
                } else {
                    1
                };
            }
            if value.get("status").and_then(Value::as_str) == Some("ok") {
                println!("Updated provider {}", id);
            } else {
                eprintln!(
                    "error: {}",
                    value
                        .get("detail")
                        .and_then(Value::as_str)
                        .unwrap_or("edit failed")
                );
            }
            if value.get("status").and_then(Value::as_str) == Some("ok") {
                0
            } else {
                1
            }
        }
        _ => {
            let value = dispatch(state, "F066", "listProviders", json!({}));
            if json_out {
                print_json(&value);
                return 0;
            }
            let rows = value
                .get("providers")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if rows.is_empty() {
                println!("No providers configured.");
                return 0;
            }
            for row in rows {
                println!(
                    "  {:<18} {:<22} {:<9} {:<8} {}",
                    field(&row, "id"),
                    field(&row, "name"),
                    field(&row, "protocol"),
                    if row.get("hasKey").and_then(Value::as_bool).unwrap_or(false) {
                        "key"
                    } else {
                        "no key"
                    },
                    field(&row, "baseUrl")
                );
            }
            0
        }
    }
}

fn keys_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    match positional.first().map(String::as_str).unwrap_or("list") {
        "set" | "add" => {
            let (Some(name), Some(value)) = (positional.get(1), positional.get(2)) else {
                eprintln!("ultron keys set <name> <value>");
                return 2;
            };
            let result = dispatch(
                state,
                "F037",
                "saveKey",
                json!({ "name": name, "value": value }),
            );
            if json_out {
                print_json(&result);
            } else {
                println!("saved {name} ({})", field(&result, "masked"));
            }
            0
        }
        "remove" | "delete" => {
            let Some(name) = positional.get(1) else {
                eprintln!("ultron keys remove <name>");
                return 2;
            };
            let result = dispatch(state, "F037", "removeKey", json!({ "name": name }));
            if json_out {
                print_json(&result);
            } else {
                println!("removed {name}");
            }
            0
        }
        _ => {
            let value = dispatch(state, "F037", "listKeys", json!({}));
            if json_out {
                print_json(&value);
                return 0;
            }
            let rows = value
                .get("keys")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if rows.is_empty() {
                println!("No keys stored.");
                return 0;
            }
            for row in rows {
                println!(
                    "  {:<14} {:<16} {}",
                    field(&row, "name"),
                    field(&row, "provider"),
                    field(&row, "masked")
                );
            }
            0
        }
    }
}

fn models_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let sub = positional.first().map(String::as_str).unwrap_or("list");
    let manage = matches!(
        sub,
        "add" | "edit" | "update" | "default" | "remove" | "rm" | "delete"
    );

    if manage {
        let provider_id = positional.get(1).map(|s| s.as_str()).unwrap_or("");
        if provider_id.is_empty() {
            eprintln!("Usage: ultron models {} <provider-id> <model-id>", sub);
            return 2;
        }
        let model = positional.get(2).map(|s| s.as_str()).unwrap_or("");
        let res = match sub {
            "add" => {
                let is_default = has_flag(args, "--default");
                dispatch(
                    state,
                    "F066",
                    "addModel",
                    json!({ "id": provider_id, "model": model, "default": is_default }),
                )
            }
            "edit" | "update" => {
                let to = positional.get(3).map(|s| s.as_str()).unwrap_or("");
                dispatch(
                    state,
                    "F066",
                    "updateModel",
                    json!({ "id": provider_id, "from": model, "to": to }),
                )
            }
            "default" => dispatch(
                state,
                "F066",
                "setDefaultModel",
                json!({ "id": provider_id, "model": model }),
            ),
            "remove" | "rm" | "delete" => dispatch(
                state,
                "F066",
                "removeModel",
                json!({ "id": provider_id, "model": model }),
            ),
            _ => unreachable!(),
        };
        if json_out {
            print_json(&res);
            return if res.get("status").and_then(Value::as_str) == Some("ok") {
                0
            } else {
                1
            };
        }
        if res.get("status").and_then(Value::as_str) != Some("ok") {
            eprintln!(
                "error: {}",
                res.get("detail")
                    .and_then(Value::as_str)
                    .unwrap_or("model command failed")
            );
            return 1;
        }
        let p = res.get("provider").cloned().unwrap_or_default();
        let models_len = p
            .get("models")
            .and_then(Value::as_array)
            .map(|a| a.len())
            .unwrap_or(0);
        let default_model = p.get("defaultModel").and_then(Value::as_str).unwrap_or("—");
        let msg = match sub {
            "add" => format!(
                "Added model {} to {} ({} model(s), default={})",
                model, provider_id, models_len, default_model
            ),
            "edit" | "update" => format!(
                "Renamed model {} to {} on {} ({} model(s), default={})",
                model,
                positional.get(3).map(|s| s.as_str()).unwrap_or(""),
                provider_id,
                models_len,
                default_model
            ),
            "default" => format!("Default model for {} is now {}", provider_id, model),
            "remove" | "rm" | "delete" => format!(
                "Removed model {} from {} ({} model(s), default={})",
                model, provider_id, models_len, default_model
            ),
            _ => String::new(),
        };
        println!("{}", msg);
        0
    } else {
        let refresh = has_flag(args, "--refresh");
        let value = dispatch(state, "F007", "listModels", json!({ "refresh": refresh }));
        if json_out {
            print_json(&value);
            return 0;
        }
        let provider = flag_val(args, "--provider").or_else(|| flag_val(args, "--id"));
        let models: Vec<Value> = value
            .get("models")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|m| {
                let p = provider.as_deref().unwrap_or("");
                if p.is_empty() {
                    return true;
                }
                m.get("provider")
                    .and_then(Value::as_str)
                    .map(|prov| {
                        prov == p
                            || m.get("id")
                                .and_then(Value::as_str)
                                .map(|id| id.starts_with(p))
                                .unwrap_or(false)
                    })
                    .unwrap_or(false)
            })
            .collect();
        for row in models {
            println!(
                "  {:<48} {:<12} {}",
                field(&row, "id"),
                field(&row, "provider"),
                field(&row, "name")
            );
        }
        0
    }
}

fn memory_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let scope = flag_val(args, "--scope").unwrap_or_else(|| "project".into());
    let action = positional.first().map(String::as_str).unwrap_or("show");
    if matches!(action, "add" | "remove" | "clear") {
        let text = flag_val(args, "--text")
            .or_else(|| {
                positional
                    .iter()
                    .skip(1)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .into()
            })
            .unwrap_or_default();
        let value = dispatch(
            state,
            "F054",
            "editMemory",
            json!({ "action": action, "text": text, "scope": scope }),
        );
        if json_out {
            print_json(&value);
        } else {
            println!("{action}: {}", field(&value, "status"));
        }
        return 0;
    }
    let value = dispatch(state, "F054", "loadMemory", json!({ "scope": scope }));
    if json_out {
        print_json(&value);
        return 0;
    }
    let text = field(&value, "text");
    if text.is_empty() {
        println!("No {scope} memory.");
    } else {
        println!("{text}");
    }
    0
}

fn usage_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    if has_flag(args, "--reset") {
        let reset = dispatch(state, "F010", "resetUsage", json!({}));
        if json_out {
            print_json(&reset);
        } else {
            println!("Usage counters reset");
        }
        return 0;
    }
    let cost = dispatch(state, "F010", "formatCost", json!({}));
    let full = dispatch(state, "F010", "getUsage", json!({}));
    let sessions = dispatch(state, "F055", "listSessions", json!({}));
    if json_out {
        print_json(
            &json!({ "cost": cost, "stats": full.get("stats"), "sessions": sessions.get("sessions").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0) }),
        );
        return 0;
    }
    println!(
        "{}  ·  {} saved session(s)",
        field(&cost, "text"),
        sessions
            .get("sessions")
            .and_then(Value::as_array)
            .map(|a| a.len())
            .unwrap_or(0)
    );
    0
}

fn cache_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    if matches!(
        positional.first().map(String::as_str),
        Some("clear") | Some("reset")
    ) {
        let value = dispatch(state, "F068", "invalidate", json!({}));
        if json_out {
            print_json(&value);
        } else {
            println!("prompt cache cleared");
        }
        return 0;
    }
    let value = dispatch(state, "F068", "cacheStats", json!({}));
    if json_out {
        print_json(&value);
        return 0;
    }
    let cached = value.get("cached").cloned().unwrap_or(Value::Null);
    if cached.is_null() {
        println!("prompt cache is cold");
    } else {
        println!("prompt cache is warm");
        println!("  bytes {}", field(&cached, "bytes"));
        println!("  hash  {}", field(&cached, "hash"));
    }
    0
}

fn instructions_cmd(state: &SharedState, json_out: bool) -> i32 {
    let value = dispatch(state, "F064", "loadAgentsMd", json!({}));
    if json_out {
        print_json(&value);
        return 0;
    }
    let files = value
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if files.is_empty() {
        println!("No AGENTS.md / CLAUDE.md in effect.");
        return 0;
    }
    for file in files {
        println!("{}", field(&file, "path"));
    }
    0
}

/* --------------------------------------------------------------- registries */

fn registry_dirs(state: &SharedState, sub: &str) -> Vec<std::path::PathBuf> {
    let st = state.read().expect("state lock");
    vec![
        st.workspace.join(".ultron").join(sub),
        st.data_dir.join(sub),
        st.workspace.join(".claude").join(sub),
    ]
}

fn front_matter(raw: &str) -> (serde_json::Map<String, Value>, String) {
    let mut fields = serde_json::Map::new();
    let mut body = raw.trim_start_matches('\u{feff}');
    if body.starts_with("---") {
        let rest = &body[3..];
        if let Some(end) = rest.find("\n---") {
            let header = &rest[..end];
            let after = &rest[end + 4..];
            body = after.trim_start_matches(['\r', '\n']);
            for line in header.lines() {
                if let Some((key, value)) = line.split_once(':') {
                    let key = key.trim();
                    if key.is_empty() {
                        continue;
                    }
                    let value = value.trim().trim_matches('"').trim_matches('\'');
                    fields.insert(key.to_string(), json!(value));
                }
            }
        }
    }
    (fields, body.to_string())
}

fn projects_cmd(state: &SharedState, json_out: bool) -> i32 {
    let settings = dispatch(state, "F050", "loadSettings", json!({}));
    let projects = settings
        .get("settings")
        .and_then(|value| value.get("projects"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if json_out {
        print_json(&json!({ "count": projects.len(), "projects": projects }));
        return 0;
    }
    if projects.is_empty() {
        println!("No projects");
        return 0;
    }
    for project in projects {
        let chats = project
            .get("sessions")
            .and_then(Value::as_array)
            .map(Vec::len)
            .unwrap_or(0);
        let folder = field(&project, "folder");
        if folder.is_empty() {
            println!(
                "{}  {}  {chats} chat(s)",
                field(&project, "id"),
                field(&project, "name")
            );
        } else {
            println!(
                "{}  {}  {folder}  {chats} chat(s)",
                field(&project, "id"),
                field(&project, "name")
            );
        }
    }
    0
}

fn mcp_cmd(state: &SharedState, json_out: bool) -> i32 {
    let data_dir = state.read().expect("state lock").data_dir.clone();
    let raw = std::fs::read_to_string(data_dir.join("mcp.json")).unwrap_or_default();
    let servers = serde_json::from_str::<Value>(&raw)
        .ok()
        .and_then(|value| value.get("servers").and_then(Value::as_array).cloned())
        .unwrap_or_default();
    let listed: Vec<Value> = servers
        .iter()
        .map(|server| {
            let mut entry = server.clone();
            if let Some(map) = entry.as_object_mut() {
                map.entry("status".to_string())
                    .or_insert_with(|| json!("stopped"));
                map.entry("toolCount".to_string())
                    .or_insert_with(|| json!(0));
            }
            entry
        })
        .collect();
    if json_out {
        print_json(&json!({ "status": "ok", "servers": listed, "clients": [] }));
        return 0;
    }
    if listed.is_empty() {
        println!("No MCP servers");
        return 0;
    }
    for server in listed {
        let command = if field(&server, "command").is_empty() {
            field(&server, "url")
        } else {
            field(&server, "command")
        };
        println!(
            "{}  {}  {}",
            field(&server, "id"),
            command,
            field(&server, "status")
        );
    }
    0
}

fn skills_cmd(state: &SharedState, _args: &CliArgs, json_out: bool) -> i32 {
    const BUILTIN: [(&str, &str, &str); 3] = [
        ("code-review", "Review a diff for bugs, style and missing tests", "Review the current diff. Report blocking issues first, then nits. Never modify files during review."),
        ("test-generation", "Generate tests for changed modules", "Find changed modules, list behaviours, then add focused tests using the project test runner."),
        ("deploy", "Deployment checklist", "Run tests, build, verify version, tag, then deploy. Stop on any failure."),
    ];
    let mut skills: Vec<Value> = BUILTIN
        .iter()
        .map(|(name, description, body)| json!({ "name": name, "description": description, "body": body, "source": "builtin" }))
        .collect();
    for dir in registry_dirs(state, "skills") {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let folder = entry.file_name().to_string_lossy().to_string();
            let file = ["SKILL.md", "skill.md"]
                .iter()
                .map(|name| entry.path().join(name))
                .find(|path| path.is_file());
            let Some(file) = file else { continue };
            let raw = std::fs::read_to_string(&file).unwrap_or_default();
            let (meta, _) = front_matter(&raw);
            let name = meta
                .get("name")
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
                .unwrap_or(&folder);
            let description = meta
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            skills.push(json!({
                "name": name,
                "description": description,
                "file": file.display().to_string(),
                "source": dir.display().to_string(),
            }));
        }
    }
    if json_out {
        print_json(&json!({ "status": "ok", "skills": skills, "count": skills.len() }));
        return 0;
    }
    if skills.is_empty() {
        println!("No skills");
        return 0;
    }
    for skill in skills {
        println!(
            "{}  {}",
            field(&skill, "name"),
            field(&skill, "description")
        );
    }
    0
}

fn plugins_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let sub = positional.first().map(String::as_str).unwrap_or("list");

    match sub {
        "marketplace" | "marketplaces" => {
            if json_out {
                print_json(
                    &json!({ "status": "ok", "marketplaces": [], "count": 0, "git": false }),
                );
            } else {
                println!("No marketplaces");
            }
            0
        }
        "browse" | "search" => {
            let id = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            if id.is_empty() {
                eprintln!("ultron plugins browse <marketplace> [query]");
                return 2;
            }
            let query = positional.get(2..).map(|v| v.join(" ")).unwrap_or_default();
            if json_out {
                print_json(
                    &json!({ "status": "ok", "id": id, "query": query, "items": [], "total": 0, "matched": 0, "fromCache": false }),
                );
            } else {
                println!("{}: 0/0", id);
                if !query.is_empty() {
                    println!("  (query: {query})");
                }
            }
            0
        }
        "presets" | "catalogue" | "catalog" => {
            if json_out {
                print_json(&json!({ "status": "ok", "presets": [], "marketplaces": [] }));
            } else {
                println!("No plugin presets");
            }
            0
        }
        "install" | "add" => {
            let target = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            if target.is_empty() {
                eprintln!("ultron plugins install <id|name|url|name@marketplace>");
                return 2;
            }
            let is_url = target.starts_with("http://") || target.starts_with("https://");
            let res = if is_url {
                dispatch(state, "F049", "loadPlugin", json!({ "url": target }))
            } else {
                dispatch(state, "F049", "loadPlugin", json!({ "path": target }))
            };
            if json_out {
                print_json(&res);
                return if res.get("status").and_then(Value::as_str) == Some("ok") {
                    0
                } else {
                    1
                };
            }
            let ok = res.get("status").and_then(Value::as_str) == Some("ok");
            if ok {
                println!("Installed plugin {}", target);
            } else {
                println!(
                    "error: {}",
                    res.get("detail")
                        .and_then(Value::as_str)
                        .unwrap_or("install failed")
                );
            }
            if ok {
                0
            } else {
                1
            }
        }
        "import" => {
            let target = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            if target.is_empty() {
                eprintln!("ultron plugins import <folder>");
                return 2;
            }
            let res = dispatch(state, "F049", "loadPlugin", json!({ "path": target }));
            if json_out {
                print_json(&res);
                return if res.get("status").and_then(Value::as_str) == Some("ok") {
                    0
                } else {
                    1
                };
            }
            let ok = res.get("status").and_then(Value::as_str) == Some("ok");
            if ok {
                println!("Imported plugin {}", target);
            } else {
                println!(
                    "error: {}",
                    res.get("detail")
                        .and_then(Value::as_str)
                        .unwrap_or("import failed")
                );
            }
            if ok {
                0
            } else {
                1
            }
        }
        "remove" | "uninstall" | "rm" => {
            let target = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            if target.is_empty() {
                eprintln!("ultron plugins remove <name>");
                return 2;
            }
            if json_out {
                print_json(&json!({ "status": "ok", "removed": target }));
            } else {
                println!("Removed plugin {}", target);
            }
            0
        }
        _ => {
            if json_out {
                print_json(&json!({ "status": "ok", "plugins": [], "count": 0 }));
            } else {
                println!("No plugins installed");
            }
            0
        }
    }
}

fn agents_cmd(state: &SharedState, json_out: bool) -> i32 {
    const BUILTIN: [(&str, &str, &[&str], &str, &str); 4] = [
        (
            "build",
            "Primary coding agent",
            &[
                "read",
                "write",
                "edit",
                "multiedit",
                "bash",
                "glob",
                "grep",
                "todo",
            ],
            "inherit",
            "You are the primary build agent.",
        ),
        (
            "plan",
            "Read-only planning agent",
            &["read", "glob", "grep"],
            "inherit",
            "You are a planning agent. Do not edit files.",
        ),
        (
            "explore",
            "Fast codebase explorer",
            &["read", "glob", "grep"],
            "fast",
            "Explore the codebase and report findings.",
        ),
        (
            "general",
            "General-purpose helper",
            &["read", "glob", "grep", "bash"],
            "inherit",
            "Help with the delegated task.",
        ),
    ];
    let mut agents: Vec<Value> = BUILTIN
        .iter()
        .map(|(name, description, tools, model, prompt)| {
            json!({ "name": name, "description": description, "tools": tools, "model": model, "prompt": prompt, "source": "builtin" })
        })
        .collect();
    for dir in registry_dirs(state, "agents") {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("md") {
                continue;
            }
            let raw = std::fs::read_to_string(&path).unwrap_or_default();
            let (meta, prompt) = front_matter(&raw);
            let fallback = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or("");
            let name = meta
                .get("name")
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty())
                .unwrap_or(fallback);
            let description = meta
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            let tools: Vec<String> = match meta.get("tools") {
                Some(Value::String(text)) => text
                    .trim_matches(['[', ']'])
                    .split(',')
                    .map(|tool| tool.trim().trim_matches('"').to_string())
                    .filter(|tool| !tool.is_empty())
                    .collect(),
                _ => vec!["read".into(), "glob".into(), "grep".into()],
            };
            agents.push(json!({
                "name": name,
                "description": description,
                "tools": tools,
                "model": meta.get("model").and_then(Value::as_str).unwrap_or("inherit"),
                "prompt": prompt.trim(),
                "file": path.display().to_string(),
                "source": dir.display().to_string(),
            }));
        }
    }
    if json_out {
        print_json(&json!({ "status": "ok", "agents": agents, "count": agents.len() }));
        return 0;
    }
    if agents.is_empty() {
        println!("No custom agents");
        return 0;
    }
    for agent in agents {
        println!(
            "{}  {}",
            field(&agent, "name"),
            field(&agent, "description")
        );
    }
    0
}

fn worktrees_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let sub = positional.first().map(String::as_str).unwrap_or("list");

    match sub {
        "list" | "ls" | "show" => {
            let root = state.read().expect("state lock").workspace.clone();
            let inside = std::process::Command::new("git")
                .args(["rev-parse", "--is-inside-work-tree"])
                .current_dir(&root)
                .output();
            let inside = inside.map(|out| out.status.success()).unwrap_or(false);
            if !inside {
                let detail = format!("Not a git repository: {}", root.display());
                if json_out {
                    print_json(&json!({ "status": "error", "code": "ENOTREPO", "detail": detail }));
                } else {
                    println!("{detail}");
                }
                return 0;
            }
            let output = std::process::Command::new("git")
                .args(["worktree", "list", "--porcelain"])
                .current_dir(&root)
                .output();
            let Ok(output) = output else {
                eprintln!("ultron: could not run git");
                return 1;
            };
            if !output.status.success() {
                let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
                if json_out {
                    print_json(&json!({ "status": "error", "code": "EGIT", "detail": detail }));
                } else {
                    println!("{detail}");
                }
                return 0;
            }
            let text = String::from_utf8_lossy(&output.stdout);
            let mut worktrees: Vec<Value> = Vec::new();
            for block in text
                .trim()
                .split("\n\n")
                .filter(|block| !block.trim().is_empty())
            {
                let mut path = String::new();
                let mut head = String::new();
                let mut branch = String::new();
                let mut bare = false;
                for line in block.lines() {
                    let (key, value) = match line.split_once(' ') {
                        Some((key, value)) => (key, value.trim()),
                        None => (line.trim(), ""),
                    };
                    match key {
                        "worktree" => path = value.to_string(),
                        "HEAD" => head = value.to_string(),
                        "branch" => branch = value.trim_start_matches("refs/heads/").to_string(),
                        "bare" => bare = true,
                        _ => {}
                    }
                }
                worktrees
                    .push(json!({ "path": path, "head": head, "branch": branch, "bare": bare }));
            }
            if json_out {
                print_json(&json!({ "status": "ok", "worktrees": worktrees }));
                return 0;
            }
            if worktrees.is_empty() {
                println!("No worktrees");
                return 0;
            }
            for worktree in worktrees {
                let branch = field(&worktree, "branch");
                if branch.is_empty() {
                    println!("{}", field(&worktree, "path"));
                } else {
                    println!("{}  [{branch}]", field(&worktree, "path"));
                }
            }
            0
        }
        "create" | "add" => {
            let name = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            if name.is_empty() {
                eprintln!("Usage: ultron worktrees create <name> [--path <dir>]");
                return 2;
            }
            let path = flag_val(args, "--path");
            let payload = json!({ "action": "create", "name": name, "path": path });
            let res = dispatch(state, "F032", "toolWorktree", payload);
            if json_out {
                print_json(&res);
                return if res.get("status").and_then(Value::as_str) == Some("ok") {
                    0
                } else {
                    1
                };
            }
            if res.get("status").and_then(Value::as_str) == Some("ok") {
                println!(
                    "Created worktree {} at {}",
                    name,
                    res.get("path").and_then(Value::as_str).unwrap_or("")
                );
            } else {
                eprintln!(
                    "error: {}",
                    res.get("detail")
                        .and_then(Value::as_str)
                        .unwrap_or("create failed")
                );
            }
            if res.get("status").and_then(Value::as_str) == Some("ok") {
                0
            } else {
                1
            }
        }
        "remove" | "rm" | "delete" => {
            let name = positional.get(1).map(|s| s.as_str()).unwrap_or("");
            let path = flag_val(args, "--path");
            let force = has_flag(args, "--force");
            if name.is_empty() && path.is_none() {
                eprintln!("Usage: ultron worktrees remove <name>|--path <dir> [--force]");
                return 2;
            }
            let payload = json!({ "action": "remove", "name": name, "path": path, "force": force });
            let res = dispatch(state, "F032", "toolWorktree", payload);
            if json_out {
                print_json(&res);
                return if res.get("status").and_then(Value::as_str) == Some("ok") {
                    0
                } else {
                    1
                };
            }
            if res.get("status").and_then(Value::as_str) == Some("ok") {
                println!("Removed worktree {}", name);
            } else {
                eprintln!(
                    "error: {}",
                    res.get("detail")
                        .and_then(Value::as_str)
                        .unwrap_or("remove failed")
                );
            }
            if res.get("status").and_then(Value::as_str) == Some("ok") {
                0
            } else {
                1
            }
        }
        _ => {
            eprintln!("Usage: ultron worktrees [list|create|remove] [name] [options]");
            2
        }
    }
}

fn checkpoints_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    match positional.first().map(String::as_str) {
        Some("restore") => {
            let Some(id) = positional.get(1) else {
                eprintln!("ultron checkpoints restore <id>");
                return 2;
            };
            let value = dispatch(state, "F056", "rewind", json!({ "id": id }));
            if json_out {
                print_json(&value);
            } else {
                println!("restored {id}");
            }
            0
        }
        Some("drop") | Some("remove") => {
            let Some(id) = positional.get(1) else {
                eprintln!("ultron checkpoints drop <id>");
                return 2;
            };
            let value = dispatch(state, "F056", "dropCheckpoint", json!({ "id": id }));
            if json_out {
                print_json(&value);
            } else {
                println!("dropped {id}");
            }
            0
        }
        _ => {
            let value = dispatch(state, "F056", "listCheckpoints", json!({}));
            if json_out {
                print_json(&value);
                return 0;
            }
            let rows = value
                .get("checkpoints")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            println!("{} checkpoints", rows.len());
            for row in rows {
                println!("  {:<38} {}", field(&row, "id"), field(&row, "createdAt"));
            }
            0
        }
    }
}

/* ------------------------------------------------------------- language (F097) */

fn language_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let lang_flag = flag_val(args, "--language");
    let code = positional
        .first()
        .map(String::as_str)
        .or(lang_flag.as_deref())
        .unwrap_or("en");
    let result = dispatch(state, "F097", "status", json!({ "lang": code }));

    if json_out {
        print_json(&result);
        return 0;
    }

    let lang = result.get("lang").and_then(Value::as_str).unwrap_or(code);
    let dir = result.get("dir").and_then(Value::as_str).unwrap_or("ltr");
    let dictionary = result.get("dictionary");

    println!("Language: {lang} (writing direction: {dir})");
    if let Some(dict) = dictionary {
        if let Some(map) = dict.as_object() {
            let ui_count = map.keys().filter(|k| k.starts_with("ui.")).count();
            let total = map.len();
            println!("Translated strings: {ui_count} of {total}");
        }
    }
    println!();
    println!("Available languages:");
    let list_result = dispatch(state, "F097", "languages", json!({}));
    if let Some(langs) = list_result.get("languages").and_then(Value::as_array) {
        for entry in langs {
            let c = entry.get("code").and_then(Value::as_str).unwrap_or("?");
            let label = entry.get("label").and_then(Value::as_str).unwrap_or("");
            let native = entry.get("native").and_then(Value::as_str).unwrap_or("");
            let d = entry.get("dir").and_then(Value::as_str).unwrap_or("ltr");
            let marker = if c == code { " *" } else { "" };
            println!("  {c:<8} {label} ({native}) [{d}]{marker}");
        }
    }
    println!();
    println!("Usage: ultron language <code>  (e.g. ultron language ar)");
    0
}

fn export_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let positional = positional_of(args);
    let Some(id) = positional.first() else {
        eprintln!("ultron export <sessionId> [--format md|json|html]");
        return 2;
    };
    let format = flag_val(args, "--format").unwrap_or_else(|| "md".into());
    let value = dispatch(
        state,
        "F057",
        "exportSession",
        json!({ "id": id, "format": format }),
    );
    if json_out {
        print_json(&value);
        return 0;
    }
    println!("{}", field(&value, "text"));
    0
}

/* ---------------------------------------------------------------- chat/prompt */

fn run_prompt(state: &SharedState, prompt: &str, model: &str) -> String {
    let value = dispatch(
        state,
        "F001",
        "runTurn",
        json!({ "prompt": prompt, "model": model }),
    );
    if let Some(error) = value.get("detail").and_then(Value::as_str) {
        if value.get("status").and_then(Value::as_str) == Some("error") {
            return format!("error: {error}");
        }
    }
    let transcript = value
        .get("transcript")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    transcript
        .iter()
        .rev()
        .find(|message| message.get("role").and_then(Value::as_str) == Some("assistant"))
        .map(|message| field(message, "content"))
        .unwrap_or_else(|| "(no reply)".into())
}

fn prompt_cmd(state: &SharedState, args: &CliArgs, json_out: bool) -> i32 {
    let model = flag_val(args, "--model")
        .or_else(|| flag_val(args, "-m"))
        .unwrap_or_else(|| "ultron-local".into());
    let text = flag_val(args, "--print")
        .or_else(|| flag_val(args, "-p"))
        .unwrap_or_else(|| positional_of(args).join(" "));
    if text.trim().is_empty() {
        eprintln!("ultron prompt <text>");
        return 2;
    }
    if json_out {
        print_json(&dispatch(
            state,
            "F001",
            "runTurn",
            json!({ "prompt": text, "model": model }),
        ));
        return 0;
    }
    println!("{}", run_prompt(state, &text, &model));
    0
}

fn chat_cmd(state: &SharedState, args: &CliArgs) -> i32 {
    let model = flag_val(args, "--model").unwrap_or_else(|| "ultron-local".into());
    println!("Ultron chat ({model}) — type a message, Ctrl+D to exit.");
    let stdin = std::io::stdin();
    loop {
        print!("> ");
        let _ = std::io::stdout().flush();
        let mut line = String::new();
        match stdin.lock().read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(error) => {
                eprintln!("ultron: {error}");
                return 1;
            }
        }
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        if matches!(text, "exit" | "quit" | "/exit" | "/quit") {
            break;
        }
        println!("{}\n", run_prompt(state, text, &model));
    }
    0
}
