//! Full-screen terminal chat UI for the Rust CLI.
//!
//! This is a native port of the opencode-style REPL in `bin/ultron.js`: the same
//! near-black canvas (232), panel (234), tan accent (216), boxed `┃` composer,
//! `╹▀▀▀` corner, braille spinner, `+ Thought · Nms` / `→ Read` transcript rows,
//! bordered alerts, slash completion menu, footer/status chrome and key map.
//!
//! Terminal writes are repainted every frame with absolute cursor addressing so
//! the spinner, caret blink and slash menu can update while a turn runs on a
//! worker thread.

use crate::features;
use crate::state::SharedState;
use serde_json::{json, Value};
use std::io::{self, BufRead, IsTerminal, Read, Write};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

const RESET: &str = "\x1b[0m";
const NOBOLD: &str = "\x1b[22m";
const NOBG: &str = "\x1b[49m";
const BOLD: &str = "\x1b[1m";
const BG: &str = "\x1b[48;5;232m";
const PANEL: &str = "\x1b[48;5;234m";
const EDGE: &str = "\x1b[38;5;238m";
const ACCENT: &str = "\x1b[38;5;216m";
const DIM: &str = "\x1b[38;5;242m";
const FAINT: &str = "\x1b[38;5;240m";
const TEXT: &str = "\x1b[38;5;252m";
const BRIGHT: &str = "\x1b[38;5;255m";
const WARN: &str = "\x1b[38;5;214m";
const QUOTE: &str = "\x1b[38;5;245m";
const QUOTE_BG: &str = "\x1b[48;5;233m";
const PRESS: &str = "\x1b[38;5;232m\x1b[48;5;216m";
const BRAILLE: [&str; 10] = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const LOGO: [&str; 5] = [
    " ▄▄▄▄▄▄▄▄▄ ",
    "█▀▀▀▀▀▀▀▀▀█",
    "█  ▀▀ ▀▀  █",
    "█   ▀▀▀   █",
    " ▀▀▀▀▀▀▀▀▀ ",
];

const CHROME: usize = 7; // pad ┃, input ┃, pad ┃, footer ┃, corner, hint, status
const INPUT_ROW: usize = 1; // 0-based row of the input inside the chrome block
const MENU_VISIBLE: usize = 8;
const HELP_PAD: usize = 15;

const ALIASES: &[(&str, &str)] = &[
    ("quit", "exit"),
    ("q", "exit"),
    ("provider", "providers"),
    ("mcps", "mcp"),
    ("agent", "agents"),
    ("sessions", "resume"),
    ("continue", "resume"),
    ("rewind", "undo"),
    ("keys", "keybindings"),
    ("style", "output-style"),
    ("variant", "effort"),
    ("variants", "effort"),
    ("thinking", "effort"),
    ("themes", "theme"),
    ("share", "export"),
    ("ctx", "context"),
    ("workspaces", "worktrees"),
];

const COMMANDS: &[(&str, &str)] = &[
    ("help", "Show help and available commands"),
    ("new", "Start a new session with empty context"),
    ("clear", "Clear the current session transcript"),
    ("compact", "Free up context by summarizing the conversation"),
    ("resume", "List saved sessions or resume one"),
    ("rename", "Rename the current session"),
    ("fork", "Copy this conversation into a new session"),
    (
        "undo",
        "Undo the previous message by restoring a checkpoint",
    ),
    ("redo", "Redo the most recent undo"),
    (
        "export",
        "Export the conversation as markdown, JSON or HTML",
    ),
    (
        "checkpoints",
        "List file checkpoints, or restore/delete one",
    ),
    ("diagnose", "Check the project for syntax and JSON problems"),
    ("instructions", "Show the AGENTS.md instructions in effect"),
    ("cache", "Show or clear the stable prompt cache"),
    ("model", "Show or set the active model"),
    ("providers", "List, add, edit or remove custom providers"),
    (
        "models",
        "List, add, edit, default or remove a custom provider model",
    ),
    ("agents", "List or switch the active agent"),
    ("plan", "Switch to read-only plan mode"),
    ("build", "Switch to the build agent"),
    (
        "workflow",
        "Plan or run a multi-agent workflow (list, set, plan, run)",
    ),
    ("effort", "Show or set the reasoning effort"),
    ("output-style", "List or set the output style"),
    ("permissions", "Show permission mode and rules"),
    ("sandbox", "Show or set the sandbox level"),
    ("status", "Show model, mode, agent, usage and git status"),
    ("context", "Show context window usage"),
    ("cost", "Show token and cost totals"),
    ("statusline", "Show the status line"),
    ("version", "Show the CLI version"),
    ("diff", "Show the current working tree diff"),
    ("git", "Show git status and branch"),
    ("todos", "Show the session todo list"),
    ("mcp", "List MCP servers and tools"),
    ("skills", "List available skills"),
    ("plugins", "List installed plugins"),
    ("commands", "List custom slash commands"),
    ("hooks", "View hook configurations"),
    ("terminal", "List terminal panel sessions"),
    ("files", "List workspace files or open the in-app viewer"),
    (
        "view",
        "View a file (markdown, HTML, text, image) in the app",
    ),
    ("keybindings", "Show keyboard shortcuts"),
    ("theme", "Show or switch the interface theme"),
    ("language", "Show or change the interface language"),
    ("cd", "Change the working directory"),
    ("add-dir", "Add a working directory to this session"),
    ("init", "Create AGENTS.md with project instructions"),
    ("memory", "Show or add project memory"),
    ("config", "Show layered settings"),
    (
        "review",
        "Review changes, or run diagnostics on the project",
    ),
    ("doctor", "Environment health check"),
    ("bug", "Report a bug or share your conversation"),
    ("open", "Open a session or project"),
    ("connect", "Connect an integration"),
    ("web", "Pair this device with the web app"),
    ("pair", "Pair a device with a code"),
    ("settings", "Open the settings file"),
    ("stats", "Show usage statistics"),
    ("usage", "Show token and cost usage"),
    ("worktrees", "Manage workspaces and git worktrees"),
    ("editor", "Open the project in an editor"),
    ("debug", "Show debug information"),
    ("reload", "Reload configuration"),
    (
        "refresh",
        "Refresh commands, skills, plugins and MCP servers",
    ),
    ("restart", "Restart the background service"),
    ("btw", "Ask a one-off question without touching the session"),
    ("goal", "Keep working until an objective is met"),
    ("highlights", "Show release highlights"),
    ("update", "Update Ultron to the latest version"),
    ("projects", "List known projects"),
    ("project", "Show the current project"),
    ("exit", "Exit the CLI"),
];

const PROVIDER_SUBS: &[(&str, &str)] = &[
    ("list", "List custom providers"),
    ("add", "Add a provider and check its key"),
    (
        "edit",
        "Edit a provider name, endpoint, protocol, key or models",
    ),
    ("remove", "Remove a provider and its stored key"),
];

const MODEL_SUBS: &[(&str, &str)] = &[
    ("list", "List models across providers"),
    ("add", "Add a model to a custom provider"),
    ("default", "Set a custom provider default model"),
    ("edit", "Rename a model on a custom provider"),
    ("remove", "Remove a model from a custom provider"),
];

const PROVIDER_OPTIONS: &[(&str, &str)] = &[
    ("--name", "Display name"),
    ("--id", "Provider id (defaults to the name)"),
    ("--base-url", "Endpoint, e.g. https://api.example.com/v1"),
    ("--key", "API key (stored encrypted)"),
    ("--protocol", "openai | anthropic | gemini"),
    ("--models", "Explicit model ids, comma separated"),
    ("--model", "Default model id"),
];

const VALUE_OPTIONS: &[&str] = &[
    "--name",
    "--id",
    "--base-url",
    "--key",
    "--models",
    "--model",
    "--default-model",
    "--protocol",
    "--provider",
    "--to",
];

fn call(state: &SharedState, feature: &str, action: &str, args: Value) -> Value {
    features::dispatch(state, feature, action, &args)
        .unwrap_or_else(|error| json!({ "status": "error", "detail": error }))
}

fn field<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("")
}

/// Colour one span and clear the colour again, leaving the background alone so
/// the row's canvas colour survives every span drawn on it.
fn paint(code: &str, text: &str) -> String {
    format!("{code}{text}{RESET}{NOBOLD}")
}

fn chars(s: &str) -> usize {
    s.chars().count()
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::new();
    let mut iter = text.chars().peekable();
    while let Some(ch) = iter.next() {
        if ch == '\x1b' {
            if iter.peek() == Some(&'[') {
                iter.next();
                for seq in iter.by_ref() {
                    if seq.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(ch);
    }
    out
}

fn vlen(text: &str) -> usize {
    chars(&strip_ansi(text))
}

/// Copy the first `max` visible characters of a coloured string, keeping escape
/// sequences intact so truncation can never cut an SGR code in half.
fn truncate_ansi(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut seen = 0usize;
    let mut iter = text.chars().peekable();
    while let Some(ch) = iter.next() {
        if seen >= max {
            break;
        }
        if ch == '\x1b' {
            out.push(ch);
            if iter.peek() == Some(&'[') {
                out.push(iter.next().unwrap_or('['));
                for seq in iter.by_ref() {
                    out.push(seq);
                    if seq.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(ch);
        seen += 1;
    }
    out
}

/// Make a coloured row exactly `width` visible columns: pad when short, cut with
/// an ellipsis when long.
fn clip_row(colored: &str, width: usize) -> String {
    let visible = vlen(colored);
    if visible == width {
        return colored.to_string();
    }
    if visible < width {
        return format!("{colored}{BG}{}{RESET}", " ".repeat(width - visible));
    }
    format!(
        "{}{NOBG}…{RESET}",
        truncate_ansi(colored, width.saturating_sub(1))
    )
}

fn truncate_chars(text: &str, max: usize) -> String {
    if chars(text) <= max {
        return text.to_string();
    }
    if max == 0 {
        return String::new();
    }
    let mut out: String = text.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn pad_chars(text: &str, width: usize) -> String {
    let have = chars(text);
    if have >= width {
        return text.to_string();
    }
    format!("{text}{}", " ".repeat(width - have))
}

fn terminal_size() -> (usize, usize) {
    #[cfg(unix)]
    {
        let mut size = std::mem::MaybeUninit::<libc::winsize>::zeroed();
        if unsafe { libc::ioctl(libc::STDOUT_FILENO, libc::TIOCGWINSZ, size.as_mut_ptr()) } == 0 {
            let size = unsafe { size.assume_init() };
            return (
                usize::from(size.ws_col).max(44) - 1,
                usize::from(size.ws_row).max(10),
            );
        }
    }
    (79, 24)
}

fn spinner_frame(i: usize) -> &'static str {
    BRAILLE[i % BRAILLE.len()]
}

fn format_tokens(n: usize) -> String {
    if n >= 1_000_000 {
        format!("{:.1}M", n as f64 / 1_000_000.0)
    } else if n >= 1000 {
        format!("{:.1}K", n as f64 / 1000.0)
    } else {
        n.to_string()
    }
}

fn format_percent(pct: f64) -> String {
    if !(pct > 0.0) {
        "0%".into()
    } else if pct < 1.0 {
        "<1%".into()
    } else {
        format!("{pct:.0}%")
    }
}

fn cap(text: &str) -> String {
    let mut iter = text.chars();
    match iter.next() {
        Some(first) => first.to_uppercase().collect::<String>() + iter.as_str(),
        None => String::new(),
    }
}

/// Flip a row's outer margin from one side to the other so LTR-designed
/// strings keep their spacing when the layout is mirrored for RTL.
fn flip_margin(text: &str) -> String {
    let lead = text.len() - text.trim_start_matches(' ').len();
    let trail = text.len() - text.trim_end_matches(' ').len();
    if lead > 0 && trail == 0 {
        format!("{}{}", &text[lead..], " ".repeat(lead))
    } else if trail > 0 && lead == 0 {
        format!("{}{}", " ".repeat(trail), &text[..text.len() - trail])
    } else {
        text.to_string()
    }
}

/// True when the string contains Arabic-script characters that a
/// non-bidirectional terminal would otherwise draw left to right.
fn has_arabic(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(
            c as u32,
            0x0600..=0x06FF
                | 0x0750..=0x077F
                | 0x08A0..=0x08FF
                | 0xFB50..=0xFDFF
                | 0xFE70..=0xFEFF
        )
    })
}

/// Prepare logical Arabic text for a terminal that shapes letters but does not
/// run the Unicode bidi algorithm. Arabic is reshaped into its joined
/// presentation forms and then reordered into visual order with an RTL
/// paragraph base, so words read right to left instead of mirrored.
fn rtl_display(text: &str, rtl: bool) -> String {
    if !rtl || !has_arabic(text) {
        return text.to_string();
    }
    text.split('\n')
        .map(|line| {
            if !has_arabic(line) {
                return line.to_string();
            }
            let shaped = arabic_reshaper::arabic_reshape(line);
            let info = unicode_bidi::BidiInfo::new(&shaped, Some(unicode_bidi::Level::rtl()));
            match info.paragraphs.first() {
                Some(para) => info.reorder_line(para, para.range.clone()).into_owned(),
                None => shaped,
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn wrap_text(text: &str, indent: usize, width: usize, rtl: bool) -> Vec<String> {
    let width = width.max(2);
    let words: Vec<&str> = text.split_whitespace().collect();
    let mut rows: Vec<String> = Vec::new();
    let finish = |content: &str| -> String {
        let shown = rtl_display(content, rtl);
        if rtl {
            format!("{shown}{}", " ".repeat(indent))
        } else {
            format!("{}{shown}", " ".repeat(indent))
        }
    };
    let mut cur = String::new();
    for word in words {
        let cur_len = chars(&cur);
        let word_len = chars(word);
        if !cur.is_empty() && indent + cur_len + 1 + word_len > width.saturating_sub(1) {
            rows.push(finish(&cur));
            cur.clear();
        }
        if !cur.is_empty() {
            cur.push(' ');
        }
        cur.push_str(word);
    }
    if !cur.is_empty() {
        rows.push(finish(&cur));
    }
    rows
}

/* ── interface language ───────────────────────────────────────────────────── */

fn load_dictionary(state: &SharedState, lang: &str) -> Value {
    call(state, "F097", "dictionary", json!({ "code": lang }))
}

fn lang_dir_from(languages: &[Value], lang: &str) -> String {
    languages
        .iter()
        .find(|l| field(l, "code") == lang)
        .map(|l| field(l, "dir").to_string())
        .filter(|d| !d.is_empty())
        .unwrap_or_else(|| "ltr".to_string())
}

fn tr_dict(dict: &Value, en_dict: &Value, key: &str) -> Option<String> {
    dict.get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| en_dict.get(key).and_then(Value::as_str).map(str::to_string))
        .filter(|s| !s.is_empty() && s != key)
}

fn language_rows(state: &SharedState) -> Vec<Value> {
    let res = call(state, "F097", "languages", json!({}));
    res.get("languages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

#[derive(Clone)]
struct Chrome {
    placeholder: String,
    complete: String,
    run: String,
    agents: String,
    agent: String,
    mode: String,
    model: String,
    working: String,
    interrupt: String,
    features: String,
}

impl Chrome {
    fn load(dict: &Value, en_dict: &Value, rtl: bool) -> Self {
        let get = |key: &str, fallback: &str| {
            let text = tr_dict(dict, en_dict, &format!("cli.{key}"))
                .unwrap_or_else(|| fallback.to_string());
            rtl_display(&text, rtl)
        };
        Self {
            placeholder: get("placeholder", "Ask anything..."),
            complete: get("complete", "complete"),
            run: get("run", "run"),
            agents: get("agents", "shift+tab agents"),
            agent: get("agent", "agent"),
            mode: get("mode", "mode"),
            model: get("model", "model"),
            working: get("working", "working"),
            interrupt: get("interrupt", "esc interrupt"),
            features: get("features", "features"),
        }
    }
}

#[derive(Clone)]
struct Command {
    name: String,
    display: String,
    description: String,
}

fn load_catalogue(dict: &Value, en_dict: &Value) -> Vec<Command> {
    COMMANDS
        .iter()
        .map(|(name, description)| {
            let key = name.replace('-', "_");
            let display = tr_dict(dict, en_dict, &format!("cmdName.{key}"))
                .unwrap_or_else(|| (*name).to_string());
            let desc = tr_dict(dict, en_dict, &format!("cmd.{key}"))
                .unwrap_or_else(|| (*description).to_string());
            Command {
                name: (*name).to_string(),
                display,
                description: desc,
            }
        })
        .collect()
}

/* ── transcript blocks ────────────────────────────────────────────────────── */

#[derive(Clone)]
enum Block {
    Blank,
    Banner,
    User(String),
    Alert { title: String, body: String },
    Out(Vec<String>),
    Turn { turn: Value, ms: u64 },
}

#[derive(Clone)]
struct MenuItem {
    label: String,
    insert: String,
    description: String,
    kind: Option<&'static str>,
}

#[derive(Default, Clone, Copy)]
struct Layout {
    body_h: usize,
    menu_len: usize,
    menu_start: usize,
    max_scroll: usize,
}

/* ── UI state ─────────────────────────────────────────────────────────────── */

struct Ui {
    state: SharedState,
    version: String,
    lang: String,
    rtl: bool,
    chrome: Chrome,
    catalogue: Vec<Command>,
    dict: Value,
    en_dict: Value,
    languages: Vec<Value>,
    provider_rows: Vec<Value>,
    model: String,
    mode: String,
    agent: String,
    messages: Vec<Value>,
    blocks: Vec<Block>,
    line: String,
    cursor: usize,
    hist: Vec<String>,
    hist_idx: usize,
    menu_sel: usize,
    scroll: usize,
    busy: bool,
    spin: usize,
    caret_on: bool,
    flash: Option<(String, Instant)>,
    last_interrupt: Option<Instant>,
    layout: Layout,
    session_id: String,
    no_persist: bool,
    closed: bool,
    width: usize,
    height: usize,
    busy_rx: Option<Receiver<(Value, u64)>>,
}

fn setting_value(state: &SharedState, key: &str) -> Option<Value> {
    let res = call(state, "F078", "readSetting", json!({ "key": key }));
    if res.get("exists").and_then(Value::as_bool).unwrap_or(false) {
        res.get("value").cloned()
    } else {
        None
    }
}

fn setting_string(state: &SharedState, key: &str, fallback: &str) -> String {
    setting_value(state, key)
        .and_then(|v| v.as_str().map(str::to_string))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

fn save_setting(state: &SharedState, key: &str, value: &str) {
    let _ = call(
        state,
        "F078",
        "saveSetting",
        json!({ "key": key, "value": value }),
    );
}

impl Ui {
    fn new(state: &SharedState, args: &crate::cli::CliArgs) -> Self {
        let version = state
            .read()
            .map(|s| s.version.clone())
            .unwrap_or_else(|_| env!("CARGO_PKG_VERSION").to_string());
        let lang = args
            .flags
            .get("--language")
            .and_then(|v| v.last())
            .cloned()
            .or_else(|| {
                setting_value(state, "language").and_then(|v| v.as_str().map(str::to_string))
            })
            .unwrap_or_else(|| std::env::var("ULTRON_LANG").unwrap_or_else(|_| "en".into()))
            .to_lowercase();
        let model = args
            .flags
            .get("--model")
            .and_then(|v| v.last())
            .cloned()
            .unwrap_or_else(|| setting_string(state, "model", "ultron-local"));
        let mut agent = args
            .flags
            .get("--agent")
            .and_then(|v| v.last())
            .cloned()
            .unwrap_or_else(|| setting_string(state, "agent", "build"));
        let mode = args
            .flags
            .get("--permission-mode")
            .and_then(|v| v.last())
            .cloned()
            .unwrap_or_else(|| setting_string(state, "mode", "ask"));
        if args.flags.contains_key("--offline") {
            agent = "build".into();
        }
        let session_id = args
            .session_id
            .clone()
            .or_else(|| args.resume_session.clone())
            .unwrap_or_else(|| "cli-session".into());
        let languages = language_rows(state);
        let rtl = lang_dir_from(&languages, &lang) == "rtl";
        let en_dict = load_dictionary(state, "en");
        let dict = if lang == "en" {
            en_dict.clone()
        } else {
            load_dictionary(state, &lang)
        };
        let mut ui = Self {
            state: state.clone(),
            version,
            lang: lang.clone(),
            rtl,
            chrome: Chrome::load(&dict, &en_dict, rtl),
            catalogue: load_catalogue(&dict, &en_dict),
            dict,
            en_dict,
            languages,
            provider_rows: features::providers::provider_list(state),
            model,
            mode,
            agent,
            messages: Vec::new(),
            blocks: vec![Block::Banner, Block::Blank, Block::Blank],
            line: String::new(),
            cursor: 0,
            hist: Vec::new(),
            hist_idx: 0,
            menu_sel: 0,
            scroll: 0,
            busy: false,
            spin: 0,
            caret_on: true,
            flash: None,
            last_interrupt: None,
            layout: Layout::default(),
            session_id,
            no_persist: args.flags.contains_key("--no-session-persistence"),
            closed: false,
            width: 79,
            height: 24,
            busy_rx: None,
        };
        if let Some(resume) = &args.resume_session {
            let resumed = call(state, "F055", "resumeSession", json!({ "id": resume }));
            if field(&resumed, "status") == "ok" {
                ui.session_id = field(&resumed, "id").to_string();
                ui.messages = resumed
                    .get("messages")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                if let Some(model) = resumed
                    .get("model")
                    .and_then(Value::as_str)
                    .filter(|m| !m.is_empty())
                {
                    ui.model = model.to_string();
                }
            } else if resume != "latest" || field(&resumed, "detail") != "No saved sessions" {
                eprintln!(
                    "ultron: could not resume {resume}: {}",
                    field(&resumed, "detail")
                );
                ui.closed = true;
            }
        }
        ui.replay_messages();
        ui
    }

    fn refresh_lang(&mut self, code: &str) {
        self.lang = code.to_lowercase();
        self.languages = language_rows(&self.state);
        self.rtl = lang_dir_from(&self.languages, &self.lang) == "rtl";
        self.en_dict = load_dictionary(&self.state, "en");
        self.dict = if self.lang == "en" {
            self.en_dict.clone()
        } else {
            load_dictionary(&self.state, &self.lang)
        };
        self.chrome = Chrome::load(&self.dict, &self.en_dict, self.rtl);
        self.catalogue = load_catalogue(&self.dict, &self.en_dict);
    }

    fn replay_messages(&mut self) {
        let messages = self.messages.clone();
        for message in &messages {
            let text = message
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_string();
            if text.is_empty() {
                continue;
            }
            match message.get("role").and_then(Value::as_str).unwrap_or("") {
                "user" => {
                    self.blocks.push(Block::User(text));
                }
                "assistant" => {
                    let lines = wrap_text(&text, 2, self.width, self.rtl)
                        .iter()
                        .map(|r| paint(TEXT, r))
                        .collect();
                    self.blocks.push(Block::Out(lines));
                }
                _ => continue,
            }
            self.blocks.push(Block::Blank);
        }
    }

    fn dim_tokens(&self) -> usize {
        self.messages
            .iter()
            .map(|m| {
                let len = m
                    .get("content")
                    .and_then(Value::as_str)
                    .map(chars)
                    .unwrap_or(0);
                len.div_ceil(4)
            })
            .sum()
    }

    fn context_limit(&self) -> usize {
        setting_value(&self.state, "contextLimit")
            .and_then(|v| v.as_u64())
            .filter(|n| *n > 0)
            .unwrap_or(200_000) as usize
    }

    fn push_blank(&mut self) {
        self.blocks.push(Block::Blank);
    }

    fn push_alert(&mut self, title: &str, body: &str) {
        self.blocks.push(Block::Alert {
            title: title.to_string(),
            body: body.to_string(),
        });
        self.blocks.push(Block::Blank);
    }

    fn push_text(&mut self, text: &str) {
        let mut rows = Vec::new();
        for source in text.split('\n') {
            if source.trim().is_empty() {
                rows.push(String::new());
                continue;
            }
            for row in wrap_text(source, 2, self.width, self.rtl) {
                rows.push(paint(TEXT, &row));
            }
        }
        self.blocks.push(Block::Out(rows));
        self.blocks.push(Block::Blank);
    }

    fn banner_lines(&self, width: usize) -> Vec<String> {
        let centre = |text: &str| -> String { " ".repeat(width.saturating_sub(chars(text)) / 2) };
        let mut lines = vec![String::new(), String::new()];
        for row in LOGO {
            lines.push(clip_row(
                &format!("{BG}{}{}", centre(row), paint(ACCENT, row)),
                width,
            ));
        }
        let plain = format!("Ultron CLI v{}", self.version);
        let title = format!(
            "{}{BOLD}Ultron{RESET}{NOBOLD} {} {}{}",
            centre(&plain),
            paint(ACCENT, "CLI"),
            paint(FAINT, &format!("v{}", self.version)),
            RESET,
        );
        lines.push(clip_row(&format!("{BG}{title}"), width));
        lines.push(String::new());
        let hint = format!(
            "{} · {} {}",
            self.model,
            features::CATALOGUE.len(),
            self.chrome.features
        );
        lines.push(clip_row(
            &format!("{BG}{}{}", centre(&hint), paint(FAINT, &hint)),
            width,
        ));
        lines.push(String::new());
        lines
    }

    fn block_lines(&self, block: &Block, width: usize) -> Vec<String> {
        match block {
            Block::Blank => vec![String::new()],
            Block::Banner => self.banner_lines(width),
            Block::User(text) => user_echo(text, width, self.rtl),
            Block::Alert { title, body } => alert_box(title, body, width, self.rtl),
            Block::Out(lines) => lines.clone(),
            Block::Turn { turn, ms } => {
                let head = format!(
                    "  {} {}{}",
                    paint(FAINT, "+"),
                    paint(DIM, &format!("Thought · {}ms", ms)),
                    RESET
                );
                let body = self.render_turn(turn);
                if body.is_empty() {
                    vec![
                        head,
                        format!("  {}{RESET}", paint(DIM, "no answer returned")),
                    ]
                } else {
                    let mut lines = vec![head];
                    lines.extend(body);
                    lines
                }
            }
        }
    }
}

/* ── transcript drawing helpers ───────────────────────────────────────────── */

/// opencode echoes a submitted message as a `┃`-edged quote block on bg 233.
fn user_echo(text: &str, width: usize, rtl: bool) -> Vec<String> {
    let shown = if chars(text) > width.saturating_sub(6) {
        format!(
            "{}...",
            text.chars()
                .take(width.saturating_sub(9))
                .collect::<String>()
        )
    } else {
        text.to_string()
    };
    let shown = rtl_display(&shown, rtl);
    let rows = [String::new(), shown.clone(), String::new()];
    rows.iter()
        .map(|shown| {
            let gutter = if shown.is_empty() { "" } else { "  " };
            let visible = 1 + chars(shown) + chars(gutter);
            let fill = " ".repeat(width.saturating_sub(visible));
            let edge = paint(QUOTE, "┃");
            if rtl {
                let content = format!("{shown}{gutter}");
                let body = format!("{QUOTE_BG}{fill}{content}{edge}");
                if visible < width {
                    format!("{body}{RESET}")
                } else {
                    format!("{}{NOBG}{RESET}", truncate_ansi(&body, width))
                }
            } else {
                let content = format!("{gutter}{shown}");
                let body = format!("{QUOTE_BG}{edge}{content}");
                if visible < width {
                    format!("{body}{QUOTE_BG}{fill}{RESET}")
                } else {
                    format!("{}{NOBG}{RESET}", truncate_ansi(&body, width))
                }
            }
        })
        .collect()
}

/// Alert callout: an opencode-style bordered notice with a warm warning edge.
fn alert_box(title: &str, body: &str, width: usize, rtl: bool) -> Vec<String> {
    let colour = WARN;
    let body_lines: Vec<&str> = body
        .split('\n')
        .filter(|line| !line.trim().is_empty())
        .collect();
    let mut plain = vec![format!("⚠ {}", rtl_display(title, rtl))];
    for line in &body_lines {
        let line = rtl_display(line, rtl);
        plain.push(if rtl { line } else { format!("  {line}") });
    }
    let room = width.saturating_sub(6).min(76).saturating_sub(2).max(8);
    let longest = plain.iter().map(|l| chars(l)).max().unwrap_or(8);
    let content_w = room.min(longest.max(8));
    let border_top = format!("╭{}╮", "─".repeat(content_w + 2));
    let border_bot = format!("╰{}╯", "─".repeat(content_w + 2));
    let top = if rtl {
        format!("{}  ", paint(colour, &border_top))
    } else {
        format!("  {}", paint(colour, &border_top))
    };
    let bot = if rtl {
        format!("{}  ", paint(colour, &border_bot))
    } else {
        format!("  {}", paint(colour, &border_bot))
    };
    let mut lines = vec![top];
    for (i, line) in plain.iter().enumerate() {
        let text = if chars(line) > content_w {
            format!(
                "{}…",
                line.chars()
                    .take(content_w.saturating_sub(1))
                    .collect::<String>()
            )
        } else {
            line.clone()
        };
        let visible = chars(&text);
        let styled = if i == 0 {
            paint(BRIGHT, &text)
        } else {
            paint(DIM, &text)
        };
        let pad = " ".repeat(content_w.saturating_sub(visible));
        if rtl {
            lines.push(format!(
                "{} {pad}{styled} {}  ",
                paint(colour, "│"),
                paint(colour, "│"),
            ));
        } else {
            lines.push(format!(
                "  {} {styled}{pad} {}",
                paint(colour, "│"),
                paint(colour, "│"),
            ));
        }
    }
    lines.push(bot);
    lines
        .iter()
        .map(|line| {
            if rtl && vlen(line) < width {
                clip_row(&format!("{}{line}", " ".repeat(width - vlen(line))), width)
            } else {
                clip_row(line, width)
            }
        })
        .collect()
}

fn first_arg_string(args: &Value) -> String {
    let Some(map) = args.as_object() else {
        return String::new();
    };
    for value in map.values() {
        if let Some(text) = value.as_str().filter(|s| !s.is_empty()) {
            return text.to_string();
        }
    }
    String::new()
}

fn tool_row(call: &Value, width: usize, rtl: bool) -> String {
    let name = call.get("name").and_then(Value::as_str).unwrap_or("tool");
    let lower = name.to_lowercase();
    let first = first_arg_string(call.get("args").unwrap_or(&Value::Null));
    let shown = truncate_chars(&first, 56);
    let arrow = paint(DIM, "→");
    let plain = if lower == "read" {
        format!("Read: {shown}")
    } else if lower == "grep" || lower == "glob" {
        format!("Explored: {shown}")
    } else if shown.is_empty() {
        name.to_string()
    } else {
        format!("{name}: {shown}")
    };
    let core = format!("{arrow} {}", paint(TEXT, &rtl_display(&plain, rtl)));
    let body = if rtl {
        format!("{core}  ")
    } else {
        format!("  {core}")
    };
    if rtl {
        let visible = vlen(&body);
        let pad = " ".repeat(width.saturating_sub(visible));
        clip_row(&format!("{pad}{body}"), width)
    } else {
        clip_row(&body, width)
    }
}

fn short_text(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if chars(&flat) > max {
        format!(
            "{}...",
            flat.chars().take(max.saturating_sub(3)).collect::<String>()
        )
    } else {
        flat
    }
}

fn first_string(values: &[&Value]) -> String {
    for value in values {
        if let Some(text) = value.as_str() {
            if !text.trim().is_empty() {
                return text.trim().to_string();
            }
        }
    }
    String::new()
}

fn tool_samples(list: &[Value]) -> Vec<String> {
    list.iter()
        .take(4)
        .filter_map(|item| {
            if let Some(text) = item.as_str() {
                if text.is_empty() {
                    None
                } else {
                    Some(text.to_string())
                }
            } else {
                ["file", "path", "name"]
                    .iter()
                    .find_map(|key| item.get(*key).and_then(Value::as_str))
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            }
        })
        .collect()
}

fn summarize_tool(name: &str, content: &Value) -> String {
    let tool = name.to_lowercase();
    let raw = match content {
        Value::String(text) => text.clone(),
        other => serde_json::to_string(other).unwrap_or_default(),
    };
    let data: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);

    if let Some(array) = data.as_array() {
        let samples = tool_samples(array);
        return if samples.is_empty() {
            format!("{} items", array.len())
        } else {
            format!("{} items — {}", array.len(), samples.join(", "))
        };
    }

    if let Some(map) = data.as_object() {
        let failed = map
            .get("error")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| {
                let status = map
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_lowercase();
                if status.contains("error") || status.contains("fail") {
                    map.get("detail")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                } else {
                    None
                }
            });
        if let Some(failed) = failed {
            return format!("error: {}", short_text(&failed, 100));
        }
        if tool == "glob" || tool == "grep" {
            let matched = ["totalMatches", "count", "matches"]
                .iter()
                .find_map(|key| map.get(*key).and_then(Value::as_f64));
            let list = map
                .get("files")
                .and_then(Value::as_array)
                .or_else(|| map.get("results").and_then(Value::as_array));
            let count = matched
                .map(|n| n as usize)
                .unwrap_or_else(|| list.map(Vec::len).unwrap_or(0));
            let samples = list.map(|l| tool_samples(l)).unwrap_or_default();
            let label = format!("{count} {}", if count == 1 { "match" } else { "matches" });
            return if samples.is_empty() {
                label
            } else {
                format!("{label} — {}", samples.join(", "))
            };
        }
        if tool == "bash" {
            let body = first_string(&[
                map.get("output").unwrap_or(&Value::Null),
                map.get("stdout").unwrap_or(&Value::Null),
                map.get("content").unwrap_or(&Value::Null),
            ]);
            return if body.is_empty() {
                format!(
                    "exit {}",
                    map.get("code")
                        .or_else(|| map.get("status"))
                        .and_then(Value::as_u64)
                        .unwrap_or(0)
                )
            } else {
                short_text(&body, 110)
            };
        }
        if tool == "read" {
            let body = first_string(&[
                map.get("content").unwrap_or(&Value::Null),
                map.get("output").unwrap_or(&Value::Null),
                map.get("text").unwrap_or(&Value::Null),
            ]);
            return if body.is_empty() {
                let path = ["path", "file"]
                    .iter()
                    .find_map(|key| map.get(*key).and_then(Value::as_str))
                    .unwrap_or("file");
                format!("read {path}")
            } else {
                short_text(&body, 110)
            };
        }
        if matches!(tool.as_str(), "write" | "edit" | "multiedit" | "patch") {
            let status = map.get("status").and_then(Value::as_str).unwrap_or("ok");
            let path = ["path", "file"]
                .iter()
                .find_map(|key| map.get(*key).and_then(Value::as_str))
                .unwrap_or("");
            return format!(
                "{status}{}",
                if path.is_empty() {
                    String::new()
                } else {
                    format!(" {path}")
                }
            )
            .trim()
            .to_string();
        }
        let pick = first_string(&[
            map.get("detail").unwrap_or(&Value::Null),
            map.get("output").unwrap_or(&Value::Null),
            map.get("content").unwrap_or(&Value::Null),
            map.get("text").unwrap_or(&Value::Null),
            map.get("summary").unwrap_or(&Value::Null),
            map.get("message").unwrap_or(&Value::Null),
        ]);
        if !pick.is_empty() {
            return short_text(&pick, 110);
        }
        let scalars: Vec<String> = map
            .iter()
            .filter(|(_, v)| v.is_string() || v.is_number() || v.is_boolean())
            .take(4)
            .map(|(k, v)| {
                format!(
                    "{k}={}",
                    v.as_str()
                        .map(str::to_string)
                        .unwrap_or_else(|| v.to_string())
                )
            })
            .collect();
        return if scalars.is_empty() {
            short_text(&raw, 110)
        } else {
            short_text(&scalars.join(" "), 110)
        };
    }
    short_text(&raw, 110)
}

impl Ui {
    fn render_turn(&self, turn: &Value) -> Vec<String> {
        let mut lines = Vec::new();
        let transcript = turn
            .get("transcript")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let mut tool_count = 0usize;
        for entry in &transcript {
            match entry.get("role").and_then(Value::as_str).unwrap_or("") {
                "assistant" => {
                    if let Some(content) = entry
                        .get("content")
                        .and_then(Value::as_str)
                        .filter(|c| !c.is_empty())
                    {
                        for row in wrap_text(content, 2, self.width, self.rtl) {
                            lines.push(paint(TEXT, &row));
                        }
                    }
                    if let Some(calls) = entry.get("toolCalls").and_then(Value::as_array) {
                        for call in calls {
                            lines.push(tool_row(call, self.width, self.rtl));
                        }
                    }
                }
                "tool" => {
                    tool_count += 1;
                    if let Some(call) = entry
                        .get("toolCalls")
                        .and_then(Value::as_array)
                        .and_then(|a| a.first())
                    {
                        lines.push(tool_row(call, self.width, self.rtl));
                    }
                    let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
                    let content = entry.get("content").cloned().unwrap_or(Value::Null);
                    let preview = summarize_tool(name, &content);
                    if !preview.is_empty() {
                        for row in wrap_text(&preview, 4, self.width, self.rtl) {
                            lines.push(paint(FAINT, &row));
                        }
                    }
                }
                _ => {}
            }
        }
        if tool_count > 0 {
            lines.push(format!(
                "  {DIM}→ Explored: {tool_count} {}{RESET}",
                if tool_count == 1 { "call" } else { "calls" }
            ));
        }
        lines
    }
}

/* ── slash completion menu ────────────────────────────────────────────────── */

fn command_items(catalogue: &[Command], prefix: &str) -> Vec<MenuItem> {
    let needle = prefix.to_lowercase();
    catalogue
        .iter()
        .filter(|c| {
            c.display.to_lowercase().starts_with(&needle)
                || c.name.to_lowercase().starts_with(&needle)
        })
        .map(|c| MenuItem {
            label: format!("/{}", c.display),
            insert: format!("/{} ", c.display),
            description: c.description.clone(),
            kind: Some("command"),
        })
        .collect()
}

fn sub_items(entries: &[(&str, &str)], prefix: &str) -> Vec<MenuItem> {
    entries
        .iter()
        .filter(|(name, _)| name.starts_with(prefix))
        .map(|(name, description)| MenuItem {
            label: (*name).to_string(),
            insert: format!("{name} "),
            description: (*description).to_string(),
            kind: None,
        })
        .collect()
}

fn option_items(entries: &[(&str, &str)], prefix: &str) -> Vec<MenuItem> {
    entries
        .iter()
        .filter(|(flag, _)| flag.starts_with(prefix))
        .map(|(flag, description)| MenuItem {
            label: (*flag).to_string(),
            insert: format!("{flag} "),
            description: (*description).to_string(),
            kind: None,
        })
        .collect()
}

impl Ui {
    fn provider_items(&self, prefix: &str) -> Vec<MenuItem> {
        self.provider_rows
            .iter()
            .filter(|p| {
                p.get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .starts_with(prefix)
            })
            .map(|p| {
                let id = field(p, "id").to_string();
                let name = p.get("name").and_then(Value::as_str).unwrap_or(&id);
                let models = p
                    .get("models")
                    .and_then(Value::as_array)
                    .map(Vec::len)
                    .unwrap_or(0);
                MenuItem {
                    label: id.clone(),
                    insert: format!("{id} "),
                    description: format!("{name} · {models} model(s)"),
                    kind: None,
                }
            })
            .collect()
    }

    fn model_items(&self, provider_id: &str, prefix: &str) -> Vec<MenuItem> {
        let Some(provider) = self.provider_rows.iter().find(|p| {
            p.get("id").and_then(Value::as_str) == Some(provider_id)
                || p.get("name").and_then(Value::as_str) == Some(provider_id)
        }) else {
            return Vec::new();
        };
        let id = field(provider, "id").to_string();
        provider
            .get("models")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|model| model.starts_with(prefix))
            .map(|model| MenuItem {
                label: model.to_string(),
                insert: format!("{model} "),
                description: format!("{id} model"),
                kind: None,
            })
            .collect()
    }

    fn language_items(&self, prefix: &str) -> Vec<MenuItem> {
        let needle = prefix.to_lowercase();
        self.languages
            .iter()
            .filter(|l| {
                field(l, "code").to_lowercase().starts_with(&needle)
                    || field(l, "native").to_lowercase().starts_with(&needle)
            })
            .map(|l| {
                let code = field(l, "code").to_string();
                let label = field(l, "label");
                let label = if label.is_empty() {
                    code.clone()
                } else {
                    label.to_string()
                };
                let dir = field(l, "dir");
                MenuItem {
                    label: code.clone(),
                    insert: format!("{code} "),
                    description: format!("{label}{}", if dir == "rtl" { " · rtl" } else { "" }),
                    kind: None,
                }
            })
            .collect()
    }

    fn menu_matches(&self) -> Vec<MenuItem> {
        if !self.line.starts_with('/') {
            return Vec::new();
        }
        let body = &self.line[1..];
        if !body.contains(' ') {
            return command_items(&self.catalogue, body);
        }

        let ends_space = self.line.ends_with(char::is_whitespace);
        let tokens: Vec<&str> = body.split_whitespace().collect();
        let cmd = tokens.first().copied().unwrap_or("");
        let current = if ends_space {
            ""
        } else {
            tokens.last().copied().unwrap_or("")
        };
        let prior: &[&str] = if ends_space {
            &tokens
        } else {
            &tokens[..tokens.len().saturating_sub(1)]
        };
        let last = prior.last().copied().unwrap_or("");

        if cmd == "language" {
            if current.starts_with('-') {
                return Vec::new();
            }
            return self.language_items(current);
        }
        if cmd != "providers" && cmd != "models" {
            return Vec::new();
        }

        if last == "--protocol" {
            return ["openai", "anthropic", "gemini"]
                .iter()
                .filter(|value| value.starts_with(current))
                .map(|value| MenuItem {
                    label: (*value).to_string(),
                    insert: format!("{value} "),
                    description: format!("{last} value"),
                    kind: None,
                })
                .collect();
        }
        if last == "--provider" {
            return self.provider_items(current);
        }
        if VALUE_OPTIONS.contains(&last) && !current.starts_with('-') {
            return Vec::new();
        }

        let mut positionals: Vec<&str> = Vec::new();
        let mut i = 2usize;
        while i < prior.len() {
            let token = prior[i];
            if token.starts_with('-') {
                if VALUE_OPTIONS.contains(&token) {
                    i += 1;
                }
                i += 1;
                continue;
            }
            positionals.push(token);
            i += 1;
        }

        if cmd == "providers" {
            let sub = prior.get(1).copied().unwrap_or("");
            if sub.is_empty() {
                if current.starts_with('-') {
                    return Vec::new();
                }
                return sub_items(PROVIDER_SUBS, current);
            }
            if sub == "add" {
                return option_items(PROVIDER_OPTIONS, current);
            }
            if sub == "edit" {
                if positionals.is_empty() {
                    return self.provider_items(current);
                }
                return option_items(PROVIDER_OPTIONS, current);
            }
            if sub == "remove" {
                return if positionals.is_empty() {
                    self.provider_items(current)
                } else {
                    Vec::new()
                };
            }
            return Vec::new();
        }

        let sub = prior.get(1).copied().unwrap_or("");
        if sub.is_empty() {
            if current.starts_with('-') {
                return option_items(
                    &[
                        ("--provider", "Limit the list to one provider"),
                        ("--refresh", "Bypass the cached catalogue"),
                    ],
                    current,
                );
            }
            return sub_items(MODEL_SUBS, current);
        }
        if sub == "list" {
            if current.starts_with('-') {
                return option_items(
                    &[
                        ("--provider", "Limit the list to one provider"),
                        ("--refresh", "Bypass the cached catalogue"),
                    ],
                    current,
                );
            }
            return self.provider_items(current);
        }
        if sub == "add" {
            if current.starts_with('-') {
                return option_items(
                    &[("--default", "Make the added model the default")],
                    current,
                );
            }
            return if positionals.is_empty() {
                self.provider_items(current)
            } else {
                Vec::new()
            };
        }
        if sub == "edit" {
            if current.starts_with('-') {
                return option_items(&[("--to", "New model id for edit")], current);
            }
            if positionals.is_empty() {
                return self.provider_items(current);
            }
            if positionals.len() == 1 {
                return self.model_items(positionals[0], current);
            }
            return Vec::new();
        }
        if sub == "default" || sub == "remove" {
            if positionals.is_empty() {
                return self.provider_items(current);
            }
            if positionals.len() == 1 {
                return self.model_items(positionals[0], current);
            }
        }
        Vec::new()
    }

    fn menu_open(&self) -> bool {
        self.line.starts_with('/') && !self.menu_matches().is_empty()
    }
}

/* ── composer chrome ──────────────────────────────────────────────────────── */

impl Ui {
    fn two_col(&self, left: &str, right: &str, width: usize, bg: &str) -> String {
        let gap = width.saturating_sub(vlen(left) + vlen(right)).max(1);
        let body = if self.rtl {
            format!(
                "{}{}{}",
                flip_margin(right),
                " ".repeat(gap),
                flip_margin(left)
            )
        } else {
            format!("{left}{}{right}", " ".repeat(gap))
        };
        clip_row(&format!("{bg}{body}"), width)
    }

    fn panel_row(&self, content: &str, width: usize) -> String {
        let visible = vlen(content);
        let fill = " ".repeat(width.saturating_sub(1 + visible));
        let edge = paint(EDGE, "┃");
        let body = if self.rtl {
            format!("{fill}{PANEL}{content}{PANEL}{edge}")
        } else {
            format!("{edge}{PANEL}{content}{PANEL}{fill}")
        };
        clip_row(&format!("{PANEL}{body}{RESET}"), width)
    }

    fn input_row(&self, width: usize) -> (String, usize) {
        let avail = width.saturating_sub(3).max(4);
        let line_len = chars(&self.line);
        let mut offset = 0usize;
        if self.cursor > avail {
            offset = (self.cursor - avail).min(line_len.saturating_sub(avail));
        }
        let raw_shown: String = self.line.chars().skip(offset).take(avail).collect();
        let shown = rtl_display(&raw_shown, self.rtl);
        let placeholder: String = self
            .chrome
            .placeholder
            .chars()
            .take(avail.saturating_sub(1))
            .collect();
        let caret = if self.caret_on {
            paint(ACCENT, "▏")
        } else {
            " ".to_string()
        };
        let shown_len = chars(&shown);
        let visible = if self.line.is_empty() {
            1 + chars(&placeholder)
        } else {
            shown_len
        };
        let styled = if self.line.is_empty() {
            if self.rtl {
                format!("{DIM}{placeholder}{caret}")
            } else {
                format!("{caret}{DIM}{placeholder}")
            }
        } else {
            shown
        };
        let tail_len = avail.saturating_sub(visible);
        let tail = " ".repeat(tail_len);
        let edge = paint(EDGE, "┃");
        let row = if self.rtl {
            format!("{PANEL}{tail}{PANEL}{styled}  {PANEL}{edge}{RESET}")
        } else {
            format!("{PANEL}{edge}{PANEL}  {styled}{PANEL}{tail}{RESET}")
        };
        let rel = self.cursor.saturating_sub(offset);
        let col = if self.rtl {
            tail_len.saturating_add(shown_len.saturating_sub(rel))
        } else {
            3 + rel
        };
        (clip_row(&row, width), col)
    }

    fn chip(&self, name: &str, label: &str) -> String {
        if self.flash.as_ref().map(|(n, _)| n == name).unwrap_or(false) {
            format!("{PRESS}{label}{RESET}{BG}")
        } else {
            paint(FAINT, label)
        }
    }

    fn hint_row(&self, width: usize) -> String {
        let root = self
            .state
            .read()
            .map(|s| s.workspace.display().to_string())
            .unwrap_or_default();
        let shorten = |path: &str| -> String {
            let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
            if parts.len() > 2 {
                format!("…/{}", parts[parts.len() - 2..].join("/"))
            } else {
                path.to_string()
            }
        };
        let shown_root = if width < 80 { shorten(&root) } else { root };
        let left = format!("  {}", paint(FAINT, &shown_root));
        let mut pieces = if self.rtl {
            vec![
                format!(
                    "{} {}",
                    paint(FAINT, &self.chrome.complete),
                    self.chip("tab", " tab ")
                ),
                format!(
                    "{} {}",
                    paint(FAINT, &self.chrome.run),
                    self.chip("enter", " ⏎ ")
                ),
            ]
        } else {
            vec![
                format!(
                    "{} {}",
                    self.chip("tab", " tab "),
                    paint(FAINT, &self.chrome.complete)
                ),
                format!(
                    "{} {}",
                    self.chip("enter", " ⏎ "),
                    paint(FAINT, &self.chrome.run)
                ),
            ]
        };
        if width >= 72 {
            pieces.push(paint(FAINT, &self.chrome.agents));
        }
        self.two_col(&left, &pieces.join("   "), width, BG)
    }

    fn footer_row(&self, width: usize) -> String {
        let left = if self.rtl {
            format!(
                "  {} {}   {} {}",
                paint(TEXT, &self.mode),
                paint(FAINT, &self.chrome.mode),
                paint(TEXT, &cap(&self.agent)),
                paint(FAINT, &self.chrome.agent),
            )
        } else {
            format!(
                "  {} {}   {} {}",
                paint(FAINT, &self.chrome.agent),
                paint(TEXT, &cap(&self.agent)),
                paint(FAINT, &self.chrome.mode),
                paint(TEXT, &self.mode),
            )
        };
        let right = if self.rtl {
            format!(
                "{} {}  ",
                paint(TEXT, &self.model),
                paint(FAINT, &self.chrome.model)
            )
        } else {
            format!(
                "{} {}  ",
                paint(FAINT, &self.chrome.model),
                paint(TEXT, &self.model)
            )
        };
        self.two_col(&left, &right, width, PANEL)
    }

    fn status_row(&self, width: usize) -> String {
        let limit = self.context_limit();
        let tokens = self.dim_tokens();
        let pct = ((tokens as f64 / limit as f64) * 100.0).min(100.0);
        let left = if self.busy {
            if self.rtl {
                format!(
                    "  {} {} {}",
                    paint(DIM, &format!("· {}", self.chrome.interrupt)),
                    paint(FAINT, &self.chrome.working),
                    paint(ACCENT, spinner_frame(self.spin)),
                )
            } else {
                format!(
                    "  {} {} {}",
                    paint(ACCENT, spinner_frame(self.spin)),
                    paint(FAINT, &self.chrome.working),
                    paint(DIM, &format!("· {}", self.chrome.interrupt)),
                )
            }
        } else if self.rtl {
            format!("  {} {}", paint(FAINT, &self.mode), paint(DIM, "⊙"))
        } else {
            format!("  {} {}", paint(DIM, "⊙"), paint(FAINT, &self.mode))
        };
        let right = format!(
            "{}  {}",
            paint(
                DIM,
                &format!("{} ({})", format_tokens(tokens), format_percent(pct))
            ),
            paint(FAINT, &format!("v{}", self.version)),
        );
        self.two_col(&left, &right, width, BG)
    }

    fn menu_row(&self, item: &MenuItem, selected: bool, width: usize) -> String {
        let room = width.saturating_sub(22).max(8);
        let desc = rtl_display(&item.description, self.rtl);
        let short = truncate_chars(&desc, room);
        let display_label = rtl_display(&item.label, self.rtl);
        let label = if self.rtl {
            format!(
                "{}{}",
                " ".repeat(16usize.saturating_sub(chars(&display_label))),
                display_label
            )
        } else {
            pad_chars(&display_label, 16)
        };
        let marker = if selected {
            paint(ACCENT, "❯")
        } else {
            " ".to_string()
        };
        let label_text = if selected {
            paint(TEXT, &label)
        } else {
            paint(FAINT, &label)
        };
        let edge = paint(EDGE, "┃");
        let body = if self.rtl {
            format!("{} {label_text} {marker} {edge}", paint(DIM, &short))
        } else {
            format!("{edge} {marker} {label_text} {}", paint(DIM, &short))
        };
        if self.rtl {
            let visible = vlen(&body);
            clip_row(
                &format!("{BG}{}{body}", " ".repeat(width.saturating_sub(visible))),
                width,
            )
        } else {
            clip_row(&format!("{BG}{body}"), width)
        }
    }

    fn body_row(&self, line: &str, width: usize) -> String {
        let visible = vlen(line);
        if self.rtl && visible > 0 && visible < width {
            clip_row(&format!("{BG}{}{line}", " ".repeat(width - visible)), width)
        } else {
            clip_row(&format!("{BG}{line}"), width)
        }
    }
}

/* ── frame painter ────────────────────────────────────────────────────────── */

impl Ui {
    fn render(&mut self) {
        if self.closed {
            return;
        }
        let (width, height) = terminal_size();
        self.width = width;
        self.height = height;
        let body_h = height.saturating_sub(CHROME).max(1);

        let mut all: Vec<String> = Vec::new();
        let blocks = self.blocks.clone();
        for block in &blocks {
            all.extend(self.block_lines(block, width));
        }
        let max_scroll = all.len().saturating_sub(body_h);
        if self.scroll > max_scroll {
            self.scroll = max_scroll;
        }
        let start = if all.len() <= body_h {
            0
        } else {
            all.len() - body_h - self.scroll
        };
        let mut view: Vec<String> = all.iter().skip(start).take(body_h).cloned().collect();
        while view.len() < body_h {
            view.push(String::new());
        }

        let items = self.menu_matches();
        let menu_len = if items.is_empty() {
            0
        } else {
            MENU_VISIBLE.min(items.len()).min(body_h)
        };
        let mut menu_start = 0usize;
        if menu_len > 0 {
            if self.menu_sel >= items.len() {
                self.menu_sel = items.len() - 1;
            }
            menu_start = self
                .menu_sel
                .saturating_sub(menu_len / 2)
                .min(items.len() - menu_len);
            for i in 0..menu_len {
                view[body_h - menu_len + i] = self.menu_row(
                    &items[menu_start + i],
                    menu_start + i == self.menu_sel,
                    width,
                );
            }
        }
        self.layout = Layout {
            body_h,
            menu_len,
            menu_start,
            max_scroll,
        };

        let (input_row, col) = self.input_row(width);
        let blank = self.panel_row(&" ".repeat(width.saturating_sub(1)), width);
        let corner = if self.rtl {
            clip_row(
                &format!(
                    "{}{}",
                    paint(EDGE, &"▀".repeat(width.saturating_sub(1).max(1))),
                    paint(EDGE, "╹")
                ),
                width,
            )
        } else {
            clip_row(
                &format!(
                    "{}{}",
                    paint(EDGE, "╹"),
                    paint(EDGE, &"▀".repeat(width.saturating_sub(1).max(1)))
                ),
                width,
            )
        };

        let mut rows: Vec<(String, &str)> = view
            .iter()
            .map(|line| (self.body_row(line, width), BG))
            .collect();
        rows.push((blank.clone(), PANEL));
        rows.push((input_row, PANEL));
        rows.push((blank, PANEL));
        rows.push((self.footer_row(width), PANEL));
        rows.push((corner, BG));
        rows.push((self.hint_row(width), BG));
        rows.push((self.status_row(width), BG));

        // frame no longer used; write directly to avoid large blocking writes
        let mut out = io::stdout();
        let _ = out.write_all(b"\x1b[H");
        let _ = out.flush();
        for (i, (row, bg)) in rows.iter().enumerate() {
            let chunk = format!("\x1b[{};1H{bg}{row}{bg}\x1b[K", i + 1);
            let _ = out.write_all(chunk.as_bytes());
            let _ = out.flush();
        }
        let caret = if self.line.is_empty() {
            "\x1b[?25l".to_string()
        } else {
            format!(
                "\x1b[?25h\x1b[{};{}H",
                body_h + INPUT_ROW + 1,
                (col + 1).min(width)
            )
        };
        let _ = out.write_all(caret.as_bytes());
        let _ = out.flush();
    }

    fn flash_key(&mut self, name: &str) {
        self.flash = Some((name.to_string(), Instant::now()));
        self.render();
    }

    fn start_busy(&mut self) {
        self.busy = true;
        self.spin = 0;
        self.render();
    }

    /* ── line editing ─────────────────────────────────────────────────────── */

    fn byte_at(&self, char_index: usize) -> usize {
        self.line
            .char_indices()
            .nth(char_index)
            .map(|(i, _)| i)
            .unwrap_or(self.line.len())
    }

    fn insert(&mut self, text: &str) {
        let at = self.byte_at(self.cursor);
        self.line.insert_str(at, text);
        self.cursor += chars(text);
        self.menu_sel = 0;
    }

    fn backspace(&mut self) {
        if self.cursor == 0 {
            return;
        }
        let start = self.byte_at(self.cursor - 1);
        let end = self.byte_at(self.cursor);
        self.line.replace_range(start..end, "");
        self.cursor -= 1;
        self.menu_sel = 0;
    }

    fn delete_at(&mut self) {
        if self.cursor >= chars(&self.line) {
            return;
        }
        let start = self.byte_at(self.cursor);
        let end = self.byte_at(self.cursor + 1);
        self.line.replace_range(start..end, "");
        self.menu_sel = 0;
    }

    fn word_left(&mut self) {
        let chars: Vec<char> = self.line.chars().collect();
        while self.cursor > 0 && chars[self.cursor - 1] == ' ' {
            self.cursor -= 1;
        }
        while self.cursor > 0 && chars[self.cursor - 1] != ' ' {
            self.cursor -= 1;
        }
    }

    fn word_right(&mut self) {
        let chars: Vec<char> = self.line.chars().collect();
        while self.cursor < chars.len() && chars[self.cursor] != ' ' {
            self.cursor += 1;
        }
        while self.cursor < chars.len() && chars[self.cursor] == ' ' {
            self.cursor += 1;
        }
    }

    fn kill_word_back(&mut self) {
        let end = self.cursor;
        self.word_left();
        if self.cursor != end {
            let start = self.byte_at(self.cursor);
            let end = self.byte_at(end);
            self.line.replace_range(start..end, "");
            self.menu_sel = 0;
        }
    }

    fn kill_word_forward(&mut self) {
        let start = self.cursor;
        let chars: Vec<char> = self.line.chars().collect();
        while self.cursor < chars.len() && chars[self.cursor] == ' ' {
            self.cursor += 1;
        }
        while self.cursor < chars.len() && chars[self.cursor] != ' ' {
            self.cursor += 1;
        }
        if self.cursor != start {
            let from = self.byte_at(start);
            let to = self.byte_at(self.cursor);
            self.line.replace_range(from..to, "");
            self.cursor = start;
            self.menu_sel = 0;
        }
    }

    fn hist_prev(&mut self) {
        if self.hist.is_empty() {
            return;
        }
        self.hist_idx = self.hist_idx.saturating_sub(1);
        self.line = self.hist.get(self.hist_idx).cloned().unwrap_or_default();
        self.cursor = chars(&self.line);
        self.menu_sel = 0;
    }

    fn hist_next(&mut self) {
        if self.hist.is_empty() {
            return;
        }
        self.hist_idx = (self.hist_idx + 1).min(self.hist.len());
        self.line = self.hist.get(self.hist_idx).cloned().unwrap_or_default();
        self.cursor = chars(&self.line);
        self.menu_sel = 0;
    }

    fn scroll_by(&mut self, n: isize) {
        let max = self.layout.max_scroll;
        let next = (self.scroll as isize + n).max(0) as usize;
        self.scroll = next.min(max);
    }

    fn accept_menu(&mut self) -> Option<MenuItem> {
        let items = self.menu_matches();
        if items.is_empty() {
            return None;
        }
        let pick = items.get(self.menu_sel.min(items.len() - 1)).cloned();
        if let Some(pick) = &pick {
            let start = self.line.rfind(' ').map(|i| i + 1).unwrap_or(0);
            let head = self.line[..start].to_string();
            self.line = format!("{head}{}", pick.insert);
            self.cursor = chars(&self.line);
            self.menu_sel = 0;
        }
        pick
    }

    fn cycle_agent(&mut self) {
        self.agent = if self.agent == "build" {
            "plan".into()
        } else {
            "build".into()
        };
        save_setting(&self.state, "agent", &self.agent);
    }
}

/* ── work ─────────────────────────────────────────────────────────────────── */

impl Ui {
    fn interrupt(&mut self) {
        if self.busy {
            // The native turn cannot be aborted mid-request; the Electron build
            // calls F012 here. Keep the spinner honest instead of lying.
            return;
        }
        if !self.line.is_empty() {
            self.line.clear();
            self.cursor = 0;
            self.menu_sel = 0;
            self.render();
            return;
        }
        let now = Instant::now();
        if let Some(last) = self.last_interrupt {
            if now.duration_since(last) < Duration::from_millis(1200) {
                self.closed = true;
                return;
            }
        }
        self.last_interrupt = Some(now);
        self.push_alert("press ctrl+c again to quit", "");
        self.scroll = 0;
        self.render();
    }

    fn submit(&mut self) {
        if self.busy {
            return;
        }
        let text = self.line.trim().to_string();
        self.flash_key("enter");
        self.line.clear();
        self.cursor = 0;
        self.menu_sel = 0;
        if !text.is_empty() {
            self.hist.push(text.clone());
        }
        self.hist_idx = self.hist.len();
        if text.is_empty() {
            self.render();
            return;
        }
        self.blocks.push(Block::User(text.clone()));
        self.push_blank();
        self.scroll = 0;
        self.render();
        self.run_line(&text);
        self.scroll = 0;
        self.render();
    }

    fn run_line(&mut self, text: &str) {
        if text.starts_with('/') {
            self.execute_slash(text);
            return;
        }
        self.start_prompt(text);
    }

    fn start_prompt(&mut self, prompt: &str) {
        self.start_busy();
        let state = self.state.clone();
        let messages = self.messages.clone();
        let model = self.model.clone();
        let prompt = prompt.to_string();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let started = Instant::now();
            let turn = call(
                &state,
                "F001",
                "runTurn",
                json!({ "prompt": prompt, "messages": messages, "model": model }),
            );
            let _ = tx.send((turn, started.elapsed().as_millis() as u64));
        });
        self.busy_rx = Some(rx);
    }

    /// Drain a completed worker turn without blocking the input loop.
    fn poll_turn(&mut self) {
        let Some(rx) = &self.busy_rx else { return };
        match rx.try_recv() {
            Ok((turn, ms)) => {
                let prompt = self
                    .blocks
                    .iter()
                    .rev()
                    .find_map(|block| match block {
                        Block::User(text) => Some(text.clone()),
                        _ => None,
                    })
                    .unwrap_or_default();
                self.busy = false;
                self.busy_rx = None;
                self.absorb_turn(turn, ms, &prompt);
                self.render();
            }
            Err(TryRecvError::Disconnected) => {
                self.busy = false;
                self.busy_rx = None;
                self.push_alert("error: turn aborted", "");
                self.render();
            }
            Err(TryRecvError::Empty) => {}
        }
    }

    fn absorb_turn(&mut self, turn: Value, ms: u64, prompt: &str) {
        if field(&turn, "status") == "error" {
            self.push_alert(&format!("error: {}", field(&turn, "detail")), "");
            return;
        }
        if let Some(transcript) = turn.get("transcript").and_then(Value::as_array) {
            let entries: Vec<Value> = transcript
                .iter()
                .filter(|entry| entry.get("role").and_then(Value::as_str) != Some("system"))
                .cloned()
                .collect();
            self.messages.extend(entries);
        }
        self.blocks.push(Block::Turn { turn, ms });
        self.push_blank();
        if !self.no_persist {
            self.save_session(prompt);
        }
    }

    fn save_session(&mut self, title: &str) {
        let saved = call(
            &self.state,
            "F055",
            "saveSession",
            json!({
                "id": self.session_id,
                "title": title,
                "model": self.model,
                "messages": self.messages,
                "view": "chat",
            }),
        );
        if field(&saved, "status") == "ok" && !field(&saved, "id").is_empty() {
            self.session_id = field(&saved, "id").to_string();
        }
    }

    /// Blocking turn used by the pipe/line-oriented fallback.
    fn sync_turn(&mut self, prompt: &str) -> (Value, u64) {
        let started = Instant::now();
        let turn = call(
            &self.state,
            "F001",
            "runTurn",
            json!({ "prompt": prompt, "messages": self.messages, "model": self.model }),
        );
        let ms = started.elapsed().as_millis() as u64;
        self.absorb_turn(turn.clone(), ms, prompt);
        (turn, ms)
    }
}

fn final_answer(turn: &Value) -> String {
    turn.get("transcript")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|entry| entry.get("role").and_then(Value::as_str) == Some("assistant"))
        .filter_map(|entry| entry.get("content").and_then(Value::as_str))
        .filter(|content| !content.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/* ── slash commands ───────────────────────────────────────────────────────── */

fn shell_tokens(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut quoted = false;
    for ch in input.chars() {
        match quote {
            Some(q) => {
                if ch == q {
                    quote = None;
                } else {
                    cur.push(ch);
                }
            }
            None => {
                if ch == '"' || ch == '\'' {
                    quote = Some(ch);
                    quoted = true;
                } else if ch.is_whitespace() {
                    if !cur.is_empty() || quoted {
                        out.push(cur.clone());
                        cur.clear();
                        quoted = false;
                    }
                } else {
                    cur.push(ch);
                }
            }
        }
    }
    if !cur.is_empty() || quoted {
        out.push(cur);
    }
    out
}

impl Ui {
    fn resolve_command(&self, raw: &str) -> Option<Command> {
        let lower = raw.to_lowercase();
        let canonical = ALIASES
            .iter()
            .find(|(alias, _)| *alias == lower)
            .map(|(_, name)| *name)
            .unwrap_or(lower.as_str());
        self.catalogue
            .iter()
            .find(|c| c.name == canonical || c.display.to_lowercase() == lower)
            .cloned()
    }

    fn execute_slash(&mut self, raw: &str) {
        let cleaned = raw.trim().trim_start_matches('/').trim();
        let mut split = cleaned.split_whitespace();
        let raw_name = split.next().unwrap_or("");
        let arg_text = split.collect::<Vec<_>>().join(" ");
        if raw_name.is_empty() {
            return;
        }
        let Some(command) = self.resolve_command(raw_name) else {
            self.push_alert(&format!("unknown command /{raw_name}"), "");
            return;
        };
        let tokens = shell_tokens(&arg_text);
        match command.name.as_str() {
            "exit" => {
                self.closed = true;
            }
            "help" => {
                let mut rows = Vec::new();
                for entry in &self.catalogue {
                    let label = format!("/{}", entry.display);
                    rows.push(format!(
                        "{label}{}{}",
                        " ".repeat((HELP_PAD + 1).saturating_sub(chars(&label)).max(1)),
                        entry.description
                    ));
                }
                let alias_line = format!(
                    "aliases: {}",
                    ALIASES
                        .iter()
                        .map(|(alias, name)| format!("/{alias}->/{name}"))
                        .collect::<Vec<_>>()
                        .join("  ")
                );
                self.push_text(&format!("{}\n\n{alias_line}", rows.join("\n")));
            }
            "new" | "clear" => {
                self.messages.clear();
                self.push_text(if command.name == "new" {
                    "Started a new session"
                } else {
                    "Session cleared"
                });
            }
            "compact" => {
                let res = call(
                    &self.state,
                    "F100",
                    "maybeCompact",
                    json!({ "messages": self.messages, "model": self.model }),
                );
                let before = res.get("before").and_then(Value::as_u64).unwrap_or(0);
                let after = res.get("after").and_then(Value::as_u64).unwrap_or(0);
                if res
                    .get("compacted")
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
                {
                    self.messages = res
                        .get("messages")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default();
                    self.push_text(&format!("Compacted {before} -> {after} tokens"));
                } else {
                    self.push_text(&format!("Nothing to compact ({before} tokens)"));
                }
            }
            "resume" => {
                if arg_text.trim().is_empty() {
                    let res = call(&self.state, "F055", "listSessions", json!({}));
                    let rows: Vec<String> = res
                        .get("sessions")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .map(|s| {
                            let id = field(s, "id");
                            let title = field(s, "title");
                            format!("  {id}  {title}")
                        })
                        .collect();
                    let text = if rows.is_empty() {
                        "No sessions".to_string()
                    } else {
                        rows.join("\n")
                    };
                    self.push_text(&text);
                } else {
                    let res = call(
                        &self.state,
                        "F055",
                        "resumeSession",
                        json!({ "id": arg_text.trim() }),
                    );
                    if field(&res, "status") == "ok" {
                        self.session_id = field(&res, "id").to_string();
                        self.messages = res
                            .get("messages")
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        if let Some(model) = res
                            .get("model")
                            .and_then(Value::as_str)
                            .filter(|m| !m.is_empty())
                        {
                            self.model = model.to_string();
                        }
                        self.push_text(&format!("Resumed {}", arg_text.trim()));
                    } else {
                        self.push_alert(
                            &format!("could not resume {}", arg_text.trim()),
                            field(&res, "detail"),
                        );
                    }
                }
            }
            "rename" => {
                let title = arg_text.trim();
                if title.is_empty() {
                    self.push_text("Usage: /rename <title>");
                } else {
                    let res = call(
                        &self.state,
                        "F055",
                        "saveSession",
                        json!({ "id": self.session_id, "title": title, "model": self.model, "messages": self.messages }),
                    );
                    if field(&res, "status") == "ok" {
                        self.push_text(&format!("Renamed to {title}"));
                    } else {
                        self.push_alert("could not rename", field(&res, "detail"));
                    }
                }
            }
            "fork" => {
                let id = format!("cli-{}", chrono::Utc::now().timestamp_millis());
                let title = self
                    .messages
                    .iter()
                    .find(|m| m.get("role").and_then(Value::as_str) == Some("user"))
                    .and_then(|m| m.get("content").and_then(Value::as_str))
                    .unwrap_or("Forked session");
                let res = call(
                    &self.state,
                    "F055",
                    "saveSession",
                    json!({ "id": id, "title": title.chars().take(60).collect::<String>(), "model": self.model, "messages": self.messages }),
                );
                if field(&res, "status") == "ok" {
                    self.push_text(&format!("Forked to {id}"));
                } else {
                    self.push_alert("could not fork", field(&res, "detail"));
                }
            }
            "undo" => {
                if arg_text.trim().is_empty() {
                    let res = call(&self.state, "F056", "listCheckpoints", json!({}));
                    let first = res
                        .get("checkpoints")
                        .and_then(Value::as_array)
                        .and_then(|a| a.first())
                        .cloned();
                    match first {
                        Some(cp) => {
                            let id = field(&cp, "id").to_string();
                            let files = cp
                                .get("files")
                                .and_then(Value::as_array)
                                .map(Vec::len)
                                .unwrap_or(0);
                            self.push_text(&format!("Latest checkpoint: {id} ({files} files). Use /undo {id} to restore."));
                        }
                        None => self.push_text("No checkpoints to undo"),
                    }
                } else {
                    let res = call(
                        &self.state,
                        "F056",
                        "rewind",
                        json!({ "id": arg_text.trim() }),
                    );
                    if field(&res, "status") == "ok" {
                        let count = res.get("count").and_then(Value::as_u64).unwrap_or(0);
                        self.push_text(&format!(
                            "Restored {count} file(s) from {}",
                            arg_text.trim()
                        ));
                    } else {
                        self.push_alert("rewind failed", field(&res, "detail"));
                    }
                }
            }
            "redo" => self.push_text("No redo available"),
            "checkpoints" => {
                let res = call(&self.state, "F056", "listCheckpoints", json!({}));
                let rows: Vec<String> = res
                    .get("checkpoints")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .take(20)
                    .map(|cp| {
                        let files = cp
                            .get("files")
                            .and_then(Value::as_array)
                            .map(Vec::len)
                            .unwrap_or(0);
                        format!("  {} ({files} files)", field(cp, "id"))
                    })
                    .collect();
                let text = if rows.is_empty() {
                    "No checkpoints yet".to_string()
                } else {
                    rows.join("\n")
                };
                self.push_text(&text);
            }
            "model" => {
                let wanted = arg_text.trim();
                if wanted.is_empty() {
                    self.push_text(&format!("Model: {}", self.model));
                } else {
                    self.model = wanted.to_string();
                    save_setting(&self.state, "model", wanted);
                    self.push_text(&format!("Model set to {wanted}"));
                }
            }
            "models" => {
                let res = call(&self.state, "F007", "listModels", json!({}));
                let mut rows: Vec<String> = res
                    .get("models")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|m| {
                        let provider = field(m, "provider");
                        format!("  {}  ({provider})", field(m, "id"))
                    })
                    .collect();
                if rows.is_empty() {
                    rows.push("  (no models)".into());
                }
                self.provider_rows = features::providers::provider_list(&self.state);
                self.push_text(&rows.join("\n"));
            }
            "providers" => {
                self.provider_rows = features::providers::provider_list(&self.state);
                let rows: Vec<String> = self
                    .provider_rows
                    .iter()
                    .map(|p| {
                        let models = p
                            .get("models")
                            .and_then(Value::as_array)
                            .map(Vec::len)
                            .unwrap_or(0);
                        format!(
                            "  {}  {}  ({models} models)",
                            field(p, "id"),
                            field(p, "name")
                        )
                    })
                    .collect();
                let text = if rows.is_empty() {
                    "No custom providers. Run `ultron providers add` to add one.".to_string()
                } else {
                    rows.join("\n")
                };
                self.push_text(&text);
            }
            "agents" => {
                if let Some(next) = tokens.first() {
                    self.set_agent(next);
                } else {
                    let active = cap(&self.agent);
                    self.push_text(&format!(
                        "active: {}\n  build\n  plan",
                        active.to_lowercase()
                    ));
                }
            }
            "plan" => self.set_agent("plan"),
            "build" => self.set_agent("build"),
            "workflow" => self.slash_workflow(&tokens),
            "effort" => {
                let current = setting_string(&self.state, "effort", "medium");
                if let Some(next) = tokens.first() {
                    save_setting(&self.state, "effort", next);
                    self.push_text(&format!("Effort set to {next}"));
                } else {
                    self.push_text(&format!("Effort: {current} (low, medium, high)"));
                }
            }
            "output-style" => {
                let current = setting_string(&self.state, "outputStyle", "concise");
                if let Some(next) = tokens.first() {
                    save_setting(&self.state, "outputStyle", next);
                    self.push_text(&format!("Style set to {next}"));
                } else {
                    self.push_text(&format!("Style: {current}"));
                }
            }
            "permissions" => {
                let rules = call(&self.state, "F040", "listRules", json!({}));
                let count = rules
                    .get("rules")
                    .and_then(Value::as_array)
                    .map(Vec::len)
                    .unwrap_or(0);
                self.push_text(&format!("mode={} rules={count}", self.mode));
            }
            "mode" => {
                if let Some(next) = tokens.first() {
                    self.mode = next.clone();
                    save_setting(&self.state, "mode", next);
                    self.push_text(&format!("Permission mode set to {next}"));
                } else {
                    self.push_text(&format!("Permission mode: {}", self.mode));
                }
            }
            "sandbox" => {
                let current = setting_string(&self.state, "sandbox", "workspace");
                if let Some(next) = tokens.first() {
                    save_setting(&self.state, "sandbox", next);
                    self.push_text(&format!("Sandbox set to {next}"));
                } else {
                    self.push_text(&format!("Sandbox: {current}"));
                }
            }
            "status" => {
                let sandbox = setting_string(&self.state, "sandbox", "workspace");
                let git = call(&self.state, "F058", "gitStatus", json!({}));
                let branch = if field(&git, "status") == "ok" {
                    field(&git, "branch").to_string()
                } else {
                    "n/a".into()
                };
                self.push_text(&format!(
                    "model={} mode={} agent={} sandbox={sandbox} git={branch}",
                    self.model, self.mode, self.agent
                ));
            }
            "context" => {
                let limit = self.context_limit();
                let tokens = self.dim_tokens();
                let pct = ((tokens as f64 / limit as f64) * 100.0).min(100.0);
                let cells = 20usize;
                let filled = ((pct / 100.0) * cells as f64).round() as usize;
                self.push_text(&format!(
                    "{}{} {}/{} ({:.1}%)",
                    "█".repeat(filled.min(cells)),
                    "░".repeat(cells - filled.min(cells)),
                    tokens,
                    limit,
                    pct
                ));
            }
            "cost" => {
                let res = call(&self.state, "F010", "formatCost", json!({}));
                let text = field(&res, "text");
                self.push_text(if text.is_empty() { "0 tokens" } else { text });
            }
            "statusline" => {
                let limit = self.context_limit();
                let tokens = self.dim_tokens();
                self.push_text(&format!(
                    "{} · {} · {} · {} / {} tokens",
                    self.model, self.agent, self.mode, tokens, limit
                ));
            }
            "version" => self.push_text(&format!("ultron v{} (rust)", self.version)),
            "diff" => {
                let res = call(&self.state, "F058", "gitDiff", json!({}));
                if field(&res, "status") != "ok" {
                    self.push_text(&format!("No diff: {}", field(&res, "detail")));
                } else {
                    let stat = field(&res, "stat");
                    self.push_text(if stat.trim().is_empty() {
                        "Working tree clean"
                    } else {
                        stat
                    });
                }
            }
            "git" => {
                let res = call(&self.state, "F058", "gitStatus", json!({}));
                if field(&res, "status") != "ok" {
                    self.push_text(&format!("Not a git repository: {}", field(&res, "detail")));
                } else {
                    let branch = field(&res, "branch");
                    let changes: Vec<String> = res
                        .get("changes")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .map(|c| format!("  {} {}", field(c, "code"), field(c, "path")))
                        .collect();
                    self.push_text(&format!("{branch}\n{}", changes.join("\n")));
                }
            }
            "theme" => {
                let current = setting_string(&self.state, "theme", "dark");
                if let Some(next) = tokens.first() {
                    save_setting(&self.state, "theme", next);
                    self.push_text(&format!("Theme set to {next}"));
                } else {
                    self.push_text(&format!("Theme: {current}\nThemes: dark, light, opencode"));
                }
            }
            "language" => self.slash_language(&arg_text),
            "cd" => self.slash_cd(&arg_text),
            "add-dir" => {
                let root = self
                    .state
                    .read()
                    .map(|s| s.workspace.display().to_string())
                    .unwrap_or_default();
                self.push_text(&format!("working directories:\n  {root}"));
            }
            "init" => self.slash_init(),
            "instructions" => {
                let path = self
                    .state
                    .read()
                    .map(|s| s.workspace.join("AGENTS.md"))
                    .ok();
                match path.and_then(|p| std::fs::read_to_string(p).ok()) {
                    Some(text) if !text.trim().is_empty() => self.push_text(&text),
                    _ => self.push_text("No AGENTS.md in this workspace"),
                }
            }
            "files" => {
                let root = self.state.read().map(|s| s.workspace.clone()).ok();
                let mut rows: Vec<String> = root
                    .and_then(|p| std::fs::read_dir(p).ok())
                    .into_iter()
                    .flatten()
                    .flatten()
                    .take(40)
                    .map(|entry| {
                        let name = entry.file_name().to_string_lossy().to_string();
                        let dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
                        format!("  {name}{}", if dir { "/" } else { "" })
                    })
                    .collect();
                if rows.is_empty() {
                    rows.push("  (empty)".into());
                }
                self.push_text(&rows.join("\n"));
            }
            "plugins" | "skills" => {
                let res = call(&self.state, "F102", "listMarketplaces", json!({}));
                let rows: Vec<String> = res
                    .get("marketplaces")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|m| {
                        format!(
                            "  {} {} {}",
                            if m.get("cached").and_then(Value::as_bool).unwrap_or(false) {
                                "*"
                            } else {
                                " "
                            },
                            field(m, "id"),
                            field(m, "description")
                        )
                    })
                    .collect();
                let text = if rows.is_empty() {
                    "No marketplaces. Add one with `ultron plugins marketplace add <url>`."
                        .to_string()
                } else {
                    rows.join("\n")
                };
                self.push_text(&text);
            }
            "keybindings" => self.push_text(
                "enter run · tab complete · shift+tab agents · esc clear/interrupt · ctrl+c quit\n\
                 ctrl+a home · ctrl+e end · ctrl+b/f char · alt+b/f word · ctrl+u/k kill\n\
                 ctrl+p/n history · ctrl+d delete/exit · ctrl+l redraw · PgUp/PgDn scroll",
            ),
            "export" => self.slash_export(),
            "btw" => {
                let question = arg_text.trim().to_string();
                if question.is_empty() {
                    self.push_text("Usage: /btw <question>");
                } else {
                    let res = call(
                        &self.state,
                        "F001",
                        "runTurn",
                        json!({ "prompt": question, "messages": [], "model": self.model }),
                    );
                    if field(&res, "status") == "error" {
                        self.push_alert(&format!("error: {}", field(&res, "detail")), "");
                    } else {
                        let answer = final_answer(&res);
                        self.push_text(if answer.is_empty() {
                            "(no answer returned)"
                        } else {
                            &answer
                        });
                    }
                }
            }
            "project" => {
                let root = self
                    .state
                    .read()
                    .map(|s| s.workspace.display().to_string())
                    .unwrap_or_default();
                self.push_text(&root);
            }
            "settings" => {
                let dir = self
                    .state
                    .read()
                    .map(|s| s.data_dir.display().to_string())
                    .unwrap_or_default();
                self.push_text(&format!("{dir}/settings.json"));
            }
            "debug" => {
                let dir = self
                    .state
                    .read()
                    .map(|s| s.data_dir.display().to_string())
                    .unwrap_or_default();
                self.push_text(&format!(
                    "ultron {} (rust)\nfeatures: {}\ndata: {dir}\nlanguage: {}\nmodel: {}",
                    self.version,
                    features::CATALOGUE.len(),
                    self.lang,
                    self.model
                ));
            }
            "usage" | "stats" => {
                let res = call(&self.state, "F010", "formatCost", json!({}));
                let text = field(&res, "text");
                self.push_text(if text.is_empty() { "0 tokens" } else { text });
            }
            "reload" | "refresh" => {
                self.refresh_lang(&self.lang.clone());
                self.provider_rows = features::providers::provider_list(&self.state);
                self.push_text("Reloaded configuration");
            }
            _ => {
                self.push_text(&format!("/{}: {}", command.name, command.description));
            }
        }
    }

    fn set_agent(&mut self, name: &str) {
        let lower = name.to_lowercase();
        if lower != "build" && lower != "plan" {
            self.push_alert(&format!("unknown agent {name}"), "Available: build, plan");
            return;
        }
        self.agent = lower.clone();
        save_setting(&self.state, "agent", &lower);
        self.push_text(if lower == "plan" {
            "Plan mode: read-only until a plan is approved"
        } else {
            "Build mode: edits and commands allowed"
        });
    }
}

/* ── compound slash commands ──────────────────────────────────────────────── */

impl Ui {
    fn slash_workflow(&mut self, tokens: &[String]) {
        let sub = tokens
            .first()
            .map(|s| s.to_lowercase())
            .unwrap_or_else(|| "status".into());
        let rest: Vec<String> = tokens.iter().skip(1).cloned().collect();
        let parallel = rest.iter().any(|t| t == "--parallel" || t == "-p");
        let steps_flag = rest.iter().find(|t| t.starts_with("--steps=")).cloned();
        let steps: Option<Vec<String>> = steps_flag.as_ref().map(|flag| {
            flag["--steps=".len()..]
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        });
        let words: Vec<String> = rest
            .iter()
            .filter(|t| *t != "--parallel" && *t != "-p" && !t.starts_with("--steps="))
            .cloned()
            .collect();

        match sub.as_str() {
            "list" => {
                let res = call(&self.state, "F090", "listWorkflows", json!({}));
                let rows: Vec<String> = res
                    .get("workflows")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|w| {
                        let steps: Vec<String> = w
                            .get("steps")
                            .and_then(Value::as_array)
                            .into_iter()
                            .flatten()
                            .map(|s| field(s, "task").to_string())
                            .collect();
                        format!("  {}  [{}]", field(w, "name"), steps.join(" → "))
                    })
                    .collect();
                let text = if rows.is_empty() {
                    "No saved workflows yet".to_string()
                } else {
                    rows.join("\n")
                };
                self.push_text(&text);
            }
            "set" | "unset" => {
                let Some(task) = words.first() else {
                    self.push_text("Usage: /workflow set <task> <model>");
                    return;
                };
                let model = if sub == "unset" {
                    String::new()
                } else {
                    words.iter().skip(1).cloned().collect::<Vec<_>>().join(" ")
                };
                let res = call(
                    &self.state,
                    "F090",
                    "setTaskModel",
                    json!({ "task": task, "model": model }),
                );
                if field(&res, "status") != "ok" {
                    self.push_alert(field(&res, "detail"), "");
                    return;
                }
                let got = field(&res, "model").to_string();
                if got.is_empty() {
                    self.push_text(&format!("{task} → conversation model"));
                } else {
                    self.push_text(&format!("{task} → {got}"));
                }
            }
            "plan" => {
                let goal = words.join(" ").trim().to_string();
                if goal.is_empty() {
                    self.push_text("Usage: /workflow plan <goal>");
                    return;
                }
                let res = call(
                    &self.state,
                    "F090",
                    "planWorkflow",
                    json!({ "goal": goal, "parallel": parallel, "steps": steps }),
                );
                if field(&res, "status") != "ok" {
                    self.push_alert(field(&res, "detail"), "");
                    return;
                }
                let rows: Vec<String> = res
                    .get("workflow")
                    .and_then(|w| w.get("steps"))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .enumerate()
                    .map(|(i, s)| {
                        format!(
                            "  {}. {} · {} · {}",
                            i + 1,
                            field(s, "task"),
                            field(s, "agent"),
                            field(s, "model")
                        )
                    })
                    .collect();
                self.push_text(&format!("Plan for “{goal}”\n{}", rows.join("\n")));
            }
            "run" => {
                let goal = words.join(" ").trim().to_string();
                if goal.is_empty() {
                    self.push_text(
                        "Usage: /workflow run [--parallel] [--steps=planning,review] <goal>",
                    );
                    return;
                }
                let res = call(
                    &self.state,
                    "F090",
                    "runWorkflow",
                    json!({ "goal": goal, "parallel": parallel, "steps": steps }),
                );
                if field(&res, "status") == "error" {
                    self.push_alert(field(&res, "detail"), "");
                    return;
                }
                let duration = res.get("durationMs").and_then(Value::as_u64).unwrap_or(0);
                let rows: Vec<String> = res
                    .get("steps")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|s| {
                        let mut line = format!(
                            "  {} ({}): {}",
                            field(s, "task"),
                            field(s, "model"),
                            field(s, "status")
                        );
                        let summary = field(s, "summary");
                        let error = field(s, "error");
                        if !summary.is_empty() {
                            line.push_str(&format!(
                                " — {}",
                                summary.chars().take(160).collect::<String>()
                            ));
                        } else if !error.is_empty() {
                            line.push_str(&format!(" — {error}"));
                        }
                        line
                    })
                    .collect();
                self.push_text(&format!(
                    "Workflow {} in {duration}ms\n{}",
                    field(&res, "status"),
                    rows.join("\n")
                ));
            }
            _ => {
                let res = call(&self.state, "F090", "listTaskModels", json!({}));
                let saved = call(&self.state, "F090", "listWorkflows", json!({}));
                let rows: Vec<String> = res
                    .get("tasks")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|t| {
                        format!(
                            "  {}: {}{}",
                            field(t, "label"),
                            field(t, "model"),
                            if field(t, "source") == "task" {
                                " (custom)"
                            } else {
                                ""
                            }
                        )
                    })
                    .collect();
                let names: Vec<String> = saved
                    .get("workflows")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .map(|w| format!("  {}", field(w, "name")))
                    .collect();
                let mut text = format!(
                    "Task models (default {})\n{}",
                    field(&res, "defaultModel"),
                    rows.join("\n")
                );
                if !names.is_empty() {
                    text.push_str(&format!("\n\nSaved workflows\n{}", names.join("\n")));
                }
                text.push_str("\n\n/workflow set coding <model> · /workflow plan <goal> · /workflow run <goal>");
                self.push_text(&text);
            }
        }
    }

    fn slash_language(&mut self, arg_text: &str) {
        let requested = arg_text
            .trim()
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_lowercase();
        if requested.is_empty() {
            let rows: Vec<String> = self
                .languages
                .iter()
                .map(|l| {
                    let code = field(l, "code");
                    let label = field(l, "label");
                    let native = field(l, "native");
                    let dir = field(l, "dir");
                    let name = if native.is_empty() || native == label {
                        label.to_string()
                    } else {
                        format!("{label} ({native})")
                    };
                    format!(
                        "  {} {code} {name}{}",
                        if code == self.lang { "*" } else { " " },
                        if dir == "rtl" { " · rtl" } else { "" },
                    )
                })
                .collect();
            self.push_text(&format!(
                "Interface language: {}\n{}\n\nUse /language <code> to switch, e.g. /language ar",
                self.lang,
                rows.join("\n")
            ));
            return;
        }
        let found = self
            .languages
            .iter()
            .find(|l| {
                field(l, "code").to_lowercase() == requested
                    || field(l, "native").to_lowercase() == requested
                    || field(l, "label").to_lowercase() == requested
            })
            .cloned();
        let Some(info) = found else {
            let available = self
                .languages
                .iter()
                .map(|l| field(l, "code"))
                .collect::<Vec<_>>()
                .join(", ");
            self.push_alert(
                &format!("Unknown language \"{requested}\""),
                &format!("Available: {available}"),
            );
            return;
        };
        let code = field(&info, "code").to_string();
        let label = field(&info, "label").to_string();
        let dir = field(&info, "dir").to_string();
        save_setting(&self.state, "language", &code);
        self.refresh_lang(&code);
        self.push_text(&format!(
            "Interface language set to {}{}.",
            if label.is_empty() {
                code.clone()
            } else {
                label
            },
            if dir == "rtl" { " (right to left)" } else { "" }
        ));
    }

    fn slash_cd(&mut self, arg_text: &str) {
        let target = arg_text.trim();
        if target.is_empty() {
            let root = self
                .state
                .read()
                .map(|s| s.workspace.display().to_string())
                .unwrap_or_default();
            self.push_text(&format!("cwd: {root}"));
            return;
        }
        let expanded = if target == "~" {
            dirs::home_dir()
                .map(|h| h.display().to_string())
                .unwrap_or_else(|| target.to_string())
        } else if let Some(rest) = target.strip_prefix("~/") {
            dirs::home_dir()
                .map(|h| h.join(rest).display().to_string())
                .unwrap_or_else(|| target.to_string())
        } else {
            target.to_string()
        };
        let outcome: Result<String, String> = match self.state.write() {
            Ok(mut guard) => match guard.set_workspace(&expanded) {
                Ok(path) => Ok(path.display().to_string()),
                Err(error) => Err(error),
            },
            Err(error) => Err(error.to_string()),
        };
        match outcome {
            Ok(path) => self.push_text(&format!("cwd: {path}")),
            Err(error) => self.push_alert(&format!("No such directory: {target}"), &error),
        }
    }

    fn slash_init(&mut self) {
        let root = match self.state.read() {
            Ok(guard) => guard.workspace.clone(),
            Err(_) => return,
        };
        let path = root.join("AGENTS.md");
        if path.exists() {
            self.push_text("AGENTS.md already exists");
            return;
        }
        let body = "# AGENTS.md\n\n- Read SPEC.md before editing.\n- Run the project checks after changes.\n- Keep each feature in its own module.\n";
        match std::fs::write(&path, body) {
            Ok(_) => self.push_text(&format!("Created {}", path.display())),
            Err(error) => self.push_alert("could not create AGENTS.md", &error.to_string()),
        }
    }

    fn slash_export(&mut self) {
        let root = match self.state.read() {
            Ok(guard) => guard.workspace.clone(),
            Err(_) => return,
        };
        let mut body = String::from("# Ultron conversation\n\n");
        for message in &self.messages {
            let role = message.get("role").and_then(Value::as_str).unwrap_or("");
            let content = message.get("content").and_then(Value::as_str).unwrap_or("");
            if content.is_empty() {
                continue;
            }
            let label = match role {
                "user" => "User",
                "assistant" => "Ultron",
                _ => continue,
            };
            body.push_str(&format!("**{label}**\n\n{content}\n\n"));
        }
        let name = format!("ultron-export-{}.md", chrono::Utc::now().timestamp());
        let path = root.join(name);
        match std::fs::write(&path, body) {
            Ok(_) => self.push_text(&format!("Exported to {}", path.display())),
            Err(error) => self.push_alert("export failed", &error.to_string()),
        }
    }
}

/* ── key decoding ─────────────────────────────────────────────────────────── */

enum Key {
    Char(char),
    Ctrl(u8),
    Alt(char),
    Esc,
    Enter,
    Tab,
    Backspace,
    Csi(String, char),
    Mouse {
        button: u8,
        x: u16,
        y: u16,
        press: bool,
    },
}

fn take_char(bytes: &[u8]) -> Option<(char, usize)> {
    if bytes.is_empty() {
        return None;
    }
    let len = match bytes[0] {
        0x00..=0x7f => 1,
        0xc0..=0xdf => 2,
        0xe0..=0xef => 3,
        0xf0..=0xf7 => 4,
        _ => return Some(('\u{fffd}', 1)),
    };
    if bytes.len() < len {
        return None;
    }
    match std::str::from_utf8(&bytes[..len]) {
        Ok(text) => text.chars().next().map(|ch| (ch, len)),
        Err(_) => Some(('\u{fffd}', 1)),
    }
}

fn decode_keys(
    buf: &mut Vec<u8>,
    esc_since: &mut Option<Instant>,
    seq_since: &mut Option<Instant>,
    keys: &mut Vec<Key>,
) {
    loop {
        if buf.is_empty() {
            return;
        }
        if buf[0] != 0x1b {
            *esc_since = None;
            *seq_since = None;
            if buf[0] == 0x7f {
                // DEL is what most terminals send for Backspace. It is >= 0x20
                // so it never reaches the ctrl-char branch below; handle it here
                // so it deletes the character before the cursor instead of being
                // inserted as a visible character.
                buf.drain(..1);
                keys.push(Key::Backspace);
            } else if buf[0] < 0x20 {
                let byte = buf[0];
                buf.drain(..1);
                match byte {
                    b'\r' | b'\n' => keys.push(Key::Enter),
                    b'\t' => keys.push(Key::Tab),
                    0x08 => keys.push(Key::Backspace),
                    other => keys.push(Key::Ctrl(other)),
                }
            } else {
                match take_char(buf) {
                    Some((ch, used)) => {
                        keys.push(Key::Char(ch));
                        buf.drain(..used);
                    }
                    None => return,
                }
            }
            continue;
        }

        if buf.len() == 1 {
            let now = Instant::now();
            if esc_since.is_none() {
                *esc_since = Some(now);
            }
            if now.duration_since(esc_since.unwrap()) >= Duration::from_millis(25) {
                buf.clear();
                *esc_since = None;
                keys.push(Key::Esc);
                continue;
            }
            return;
        }
        *esc_since = None;

        match buf[1] {
            b'[' => {
                let final_pos = (2..buf.len()).find(|&i| (0x40..=0x7e).contains(&buf[i]));
                let Some(pos) = final_pos else {
                    let now = Instant::now();
                    if seq_since.is_none() {
                        *seq_since = Some(now);
                    }
                    if now.duration_since(seq_since.unwrap()) > Duration::from_millis(120)
                        || buf.len() > 64
                    {
                        buf.clear();
                        *seq_since = None;
                    }
                    return;
                };
                *seq_since = None;
                let params = String::from_utf8_lossy(&buf[2..pos]).to_string();
                let final_ch = buf[pos] as char;
                if params.starts_with('<') {
                    let nums: Vec<u64> = params[1..]
                        .split(';')
                        .filter_map(|n| n.parse::<u64>().ok())
                        .collect();
                    if nums.len() >= 3 {
                        keys.push(Key::Mouse {
                            button: nums[0] as u8,
                            x: nums[1] as u16,
                            y: nums[2] as u16,
                            press: final_ch == 'M',
                        });
                    }
                } else {
                    keys.push(Key::Csi(params, final_ch));
                }
                buf.drain(..=pos);
            }
            b'O' => {
                if buf.len() < 3 {
                    return;
                }
                let final_ch = buf[2] as char;
                buf.drain(..3);
                keys.push(Key::Csi(String::new(), final_ch));
            }
            _ => match take_char(&buf[1..]) {
                Some((ch, used)) => {
                    keys.push(Key::Alt(ch));
                    buf.drain(..=used);
                }
                None => return,
            },
        }
    }
}

#[cfg(unix)]
fn poll_stdin(timeout_ms: i32) -> bool {
    let mut fd = libc::pollfd {
        fd: libc::STDIN_FILENO,
        events: libc::POLLIN,
        revents: 0,
    };
    unsafe { libc::poll(&mut fd, 1, timeout_ms) > 0 }
}

#[cfg(unix)]
struct RawMode(libc::termios);

#[cfg(unix)]
impl RawMode {
    fn enter() -> io::Result<Self> {
        use std::mem::MaybeUninit;
        let fd = libc::STDIN_FILENO;
        let mut original = MaybeUninit::<libc::termios>::uninit();
        if unsafe { libc::tcgetattr(fd, original.as_mut_ptr()) } != 0 {
            return Err(io::Error::last_os_error());
        }
        let original = unsafe { original.assume_init() };
        let mut raw = original;
        raw.c_iflag &= !(libc::BRKINT | libc::ICRNL | libc::INPCK | libc::ISTRIP | libc::IXON);
        raw.c_oflag &= !libc::OPOST;
        raw.c_cflag |= libc::CS8;
        raw.c_lflag &= !(libc::ECHO | libc::ICANON | libc::IEXTEN | libc::ISIG);
        raw.c_cc[libc::VMIN] = 1;
        raw.c_cc[libc::VTIME] = 0;
        if unsafe { libc::tcsetattr(fd, libc::TCSAFLUSH, &raw) } != 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(original))
    }
}

#[cfg(unix)]
impl Drop for RawMode {
    fn drop(&mut self) {
        unsafe {
            libc::tcsetattr(libc::STDIN_FILENO, libc::TCSAFLUSH, &self.0);
        }
    }
}

impl Ui {
    fn handle_key(&mut self, key: Key) {
        match key {
            Key::Enter => self.submit(),
            Key::Tab => {
                if !self.menu_matches().is_empty() {
                    self.accept_menu();
                }
                self.flash_key("tab");
            }
            Key::Backspace => self.backspace(),
            Key::Esc => self.on_esc(),
            Key::Char(ch) => {
                if (ch as u32) >= 32 {
                    self.insert(&ch.to_string());
                }
            }
            Key::Ctrl(code) => self.on_ctrl(code),
            Key::Alt(ch) => self.on_alt(ch),
            Key::Csi(params, final_ch) => self.on_csi(&params, final_ch),
            Key::Mouse {
                button,
                x,
                y,
                press,
            } => self.on_mouse(button, x, y, press),
        }
    }

    fn on_esc(&mut self) {
        if self.menu_open() {
            self.line.clear();
            self.cursor = 0;
            self.menu_sel = 0;
            return;
        }
        if self.busy {
            return;
        }
        if !self.line.is_empty() {
            self.line.clear();
            self.cursor = 0;
        }
    }

    fn on_alt(&mut self, ch: char) {
        match ch {
            '\x1b' => self.on_esc(),
            '\x7f' => self.kill_word_back(),
            'b' | 'B' => self.word_left(),
            'f' | 'F' => self.word_right(),
            'd' | 'D' => self.kill_word_forward(),
            'u' | 'U' => {
                self.line = self.line.chars().skip(self.cursor).collect();
                self.cursor = 0;
                self.menu_sel = 0;
            }
            'k' | 'K' => {
                let cut = self.byte_at(self.cursor);
                self.line.truncate(cut);
                self.menu_sel = 0;
            }
            _ => {}
        }
    }

    fn on_ctrl(&mut self, code: u8) {
        match code {
            1 => self.cursor = 0,
            2 => self.cursor = self.cursor.saturating_sub(1),
            3 => self.interrupt(),
            4 => {
                if self.line.is_empty() {
                    self.closed = true;
                } else {
                    self.delete_at();
                }
            }
            5 => self.cursor = chars(&self.line),
            6 => self.cursor = (self.cursor + 1).min(chars(&self.line)),
            11 => {
                let cut = self.byte_at(self.cursor);
                self.line.truncate(cut);
                self.menu_sel = 0;
            }
            12 => {
                let mut out = io::stdout();
                let _ = out.write_all(b"\x1b[2J");
                let _ = out.flush();
            }
            14 => self.hist_next(),
            16 => self.hist_prev(),
            21 => {
                self.line.clear();
                self.cursor = 0;
                self.menu_sel = 0;
            }
            23 => {
                let head: Vec<char> = self.line.chars().take(self.cursor).collect();
                let mut keep = head.len();
                while keep > 0 && head[keep - 1] == ' ' {
                    keep -= 1;
                }
                while keep > 0 && head[keep - 1] != ' ' {
                    keep -= 1;
                }
                let tail: String = self.line.chars().skip(self.cursor).collect();
                self.line = head[..keep].iter().collect::<String>() + &tail;
                self.cursor = keep;
                self.menu_sel = 0;
            }
            _ => {}
        }
    }

    fn on_csi(&mut self, params: &str, final_ch: char) {
        let parts: Vec<usize> = params
            .split(';')
            .map(|n| n.parse::<usize>().unwrap_or(0))
            .collect();
        let modifier = parts.get(1).copied().unwrap_or(0);
        match final_ch {
            'A' | 'B' => {
                let items = self.menu_matches();
                if !items.is_empty() {
                    let len = items.len() as isize;
                    let delta = if final_ch == 'B' { 1 } else { -1 };
                    self.menu_sel = (((self.menu_sel as isize + delta) % len + len) % len) as usize;
                } else if final_ch == 'A' {
                    self.hist_prev();
                } else {
                    self.hist_next();
                }
            }
            'C' => {
                if modifier == 3 || modifier == 5 {
                    self.word_right();
                } else {
                    self.cursor = (self.cursor + 1).min(chars(&self.line));
                }
            }
            'D' => {
                if modifier == 3 || modifier == 5 {
                    self.word_left();
                } else {
                    self.cursor = self.cursor.saturating_sub(1);
                }
            }
            'H' => self.cursor = 0,
            'F' => self.cursor = chars(&self.line),
            'Z' => self.cycle_agent(),
            '~' => {
                let first = parts.first().copied().unwrap_or(0);
                match first {
                    3 => self.delete_at(),
                    5 => self.scroll_by(5),
                    6 => self.scroll_by(-5),
                    1 | 7 => self.cursor = 0,
                    4 | 8 => self.cursor = chars(&self.line),
                    _ => {}
                }
            }
            _ => {}
        }
    }

    fn on_mouse(&mut self, button: u8, _x: u16, y: u16, press: bool) {
        if button & 64 != 0 {
            self.scroll_by(if button & 1 != 0 { -3 } else { 3 });
            return;
        }
        if !press || button != 0 {
            return;
        }
        let row = y.saturating_sub(1) as usize;
        let (body_h, menu_len, menu_start) = (
            self.layout.body_h,
            self.layout.menu_len,
            self.layout.menu_start,
        );
        if menu_len == 0 || row < body_h.saturating_sub(menu_len) || row >= body_h {
            return;
        }
        let idx = menu_start + (row - (body_h - menu_len));
        let items = self.menu_matches();
        if idx >= items.len() {
            return;
        }
        self.menu_sel = idx;
        if let Some(pick) = self.accept_menu() {
            if pick.kind == Some("command") {
                self.submit();
            }
        }
    }
}

/* ── entry points ─────────────────────────────────────────────────────────── */

#[cfg(unix)]
impl Ui {
    fn run_terminal(mut self) -> i32 {
        let _raw = match RawMode::enter() {
            Ok(raw) => raw,
            Err(error) => {
                eprintln!("ultron: could not enter terminal mode: {error}");
                return 1;
            }
        };
        let mut out = io::stdout();
        let _ = out.write_all(b"\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h");
        let _ = out.flush();
        self.render();

        let mut buf: Vec<u8> = Vec::new();
        let mut esc_since: Option<Instant> = None;
        let mut seq_since: Option<Instant> = None;
        let mut last_spin = Instant::now();
        let mut last_caret = Instant::now();

        while !self.closed {
            self.poll_turn();

            let now = Instant::now();
            let mut dirty = false;
            if self.busy && now.duration_since(last_spin) >= Duration::from_millis(90) {
                self.spin = self.spin.wrapping_add(1);
                last_spin = now;
                dirty = true;
            }
            if now.duration_since(last_caret) >= Duration::from_millis(530) {
                self.caret_on = !self.caret_on;
                last_caret = now;
                dirty = true;
            }
            let flash_expired = self
                .flash
                .as_ref()
                .map(|(_, at)| now.duration_since(*at) >= Duration::from_millis(160))
                .unwrap_or(false);
            if flash_expired {
                self.flash = None;
                dirty = true;
            }
            if dirty {
                self.render();
            }

            if !poll_stdin(16) {
                continue;
            }
            let mut chunk = [0u8; 1024];
            let read = match io::stdin().read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => n,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            };
            buf.extend_from_slice(&chunk[..read]);
            let mut keys = Vec::new();
            decode_keys(&mut buf, &mut esc_since, &mut seq_since, &mut keys);
            let had_keys = !keys.is_empty();
            for key in keys {
                if self.closed {
                    break;
                }
                self.handle_key(key);
            }
            if self.closed {
                break;
            }
            if had_keys {
                self.render();
            }
        }

        let _ = out.write_all(b"\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l");
        let _ = out.write_all(
            format!(
                "{} {BOLD}ultron --resume {}{NOBOLD}\n",
                paint(FAINT, "Continue"),
                self.session_id
            )
            .as_bytes(),
        );
        let _ = out.flush();
        0
    }
}

fn print_new_blocks(blocks: &[Block]) {
    for block in blocks {
        match block {
            Block::Out(lines) => {
                for line in lines {
                    println!("{}", strip_ansi(line));
                }
            }
            Block::Alert { title, body } => {
                println!("warning: {title}");
                if !body.trim().is_empty() {
                    println!("{body}");
                }
            }
            Block::Turn { turn, .. } => {
                let answer = final_answer(turn);
                if !answer.is_empty() {
                    println!("{answer}");
                }
            }
            _ => {}
        }
    }
}

fn run_pipe(state: &SharedState, args: &crate::cli::CliArgs) -> i32 {
    let mut ui = Ui::new(state, args);
    if ui.closed {
        return 1;
    }
    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { return 1 };
        let text = line.trim().to_string();
        if text.is_empty() {
            continue;
        }
        if text.starts_with('/') {
            let before = ui.blocks.len();
            ui.execute_slash(&text);
            print_new_blocks(&ui.blocks[before..]);
            if ui.closed {
                break;
            }
        } else {
            let (turn, _) = ui.sync_turn(&text);
            if field(&turn, "status") == "error" {
                eprintln!("error: {}", field(&turn, "detail"));
            } else {
                println!("{}", final_answer(&turn));
            }
        }
    }
    0
}

/// Launch the interactive TUI. If stdin is not a terminal, safely degrade to a
/// line-oriented conversation rather than sending full-screen ANSI to a pipe.
pub(crate) fn run(state: &SharedState, args: &crate::cli::CliArgs) -> i32 {
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        return run_pipe(state, args);
    }
    #[cfg(unix)]
    {
        let ui = Ui::new(state, args);
        if ui.closed {
            return 1;
        }
        ui.run_terminal()
    }
    #[cfg(not(unix))]
    {
        run_pipe(state, args)
    }
}

#[cfg(test)]
mod rtl_tests {
    use super::*;

    #[test]
    fn arabic_is_reshaped_and_reordered_for_display() {
        // Rendered left-to-right in a terminal without bidi this reads right to
        // left as "ميزات" with joined forms.
        assert_eq!(rtl_display("ميزات", true), "ﺕﺍﺰﻴﻣ");
        // The model label moves to the right of its Latin value.
        assert_eq!(rtl_display("الطراز nvidia:x", true), "nvidia:x ﺯﺍﺮﻄﻟﺍ");
    }

    #[test]
    fn ltr_text_is_left_alone() {
        assert_eq!(rtl_display("hello world", true), "hello world");
        assert_eq!(rtl_display("ميزات", false), "ميزات");
        assert!(!has_arabic("hello"));
        assert!(has_arabic("ميزات"));
    }

    #[test]
    fn wrap_text_mirrors_indent_and_words() {
        assert_eq!(wrap_text("ميزات", 2, 40, true), vec!["ﺕﺍﺰﻴﻣ  "]);
        assert_eq!(wrap_text("hello", 2, 40, false), vec!["  hello"]);
    }

    #[test]
    fn flip_margin_moves_outer_spaces() {
        assert_eq!(flip_margin("  path"), "path  ");
        assert_eq!(flip_margin("model  "), "  model");
        assert_eq!(flip_margin("plain"), "plain");
    }
}
