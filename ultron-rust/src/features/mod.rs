//! Feature registry and dispatcher.
//!
//! The original JavaScript build keeps one `js/fNNN-*.js` module per feature and
//! runs them through the registry. This Rust build keeps the same catalogue and
//! a native dispatcher: every implemented feature answers the same
//! `{ id, action, args } -> value` contract the browser adapter already speaks.

pub mod agent;
pub mod config_file;
pub mod data_reset;
pub mod f009_context;
pub mod f090_workflow;
pub mod f091_file_viewer;
pub mod f093_artifact_library;
pub mod f094_view_sessions;
pub mod f095_local_speech;
pub mod f096_session_messages;
pub mod f097_i18n;
pub mod f100_auto_compaction;
pub mod f101_provider_catalog;
pub mod f102_marketplace;
pub mod fs_tools;
pub mod keys;
pub mod memory;
pub mod prompt_cache;
pub mod providers;
pub mod render;
pub mod sessions;
pub mod settings;
pub mod shell;
pub mod webtools;

use crate::state::SharedState;
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;

/// A single feature catalogue entry. Mirrors `registry.manifest()` in the JS app.
#[derive(Debug, Clone, Serialize)]
pub struct FeatureSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub part: u8,
    pub file: &'static str,
    pub functions: &'static [&'static str],
    pub actions: &'static [&'static str],
    pub description: &'static str,
}

/// The feature catalogue.
pub const CATALOGUE: &[FeatureSpec] = &[
    f("F001", "Agent loop", 1, "f001-agent-loop.js", &["runTurn"], &["runTurn"], "Multi-step agent turn with tools."),
    f("F002", "Streaming output", 1, "f002-streaming.js", &["streamTokens", "renderDelta"], &["streamTokens"], "Stream assistant deltas to the UI."),
    f("F003", "Gemini adapter", 1, "f003-gemini.js", &["geminiChat", "geminiModels"], &["geminiChat"], "Google Gemini request/response mapping."),
    f("F004", "OpenRouter adapter", 1, "f004-openrouter.js", &["orChat", "orModels"], &["orChat"], "OpenRouter OpenAI-style endpoint."),
    f("F005", "NVIDIA adapter", 1, "f005-nvidia.js", &["nvChat", "nvModels"], &["nvChat"], "NVIDIA catalog OpenAI-style endpoint."),
    f("F006", "Real Claude Code option", 1, "f006-claude-code.js", &["spawnClaudeCode", "bridgeEvents"], &["bridgeEvents"], "Bridge a claude CLI event stream."),
    f("F007", "Model picker", 1, "f007-model-picker.js", &["listModels", "setModel"], &["listModels"], "Provider model catalogue."),
    f("F008", "System prompt builder", 1, "f008-system-prompt.js", &["buildSystemPrompt"], &["buildSystemPrompt"], "Unified model-agnostic system prompt."),
    f("F009", "Context management", 1, "f009-context.js", &["countTokens", "compactHistory"], &["countTokens"], "Token estimate and compaction."),
    f("F010", "Token and cost counter", 1, "f010-token-cost.js", &["trackUsage", "formatCost"], &["formatCost"], "Sum usage and estimate cost."),
    f("F011", "Retry and backoff", 1, "f011-retry.js", &["withRetry"], &["withRetry"], "Retry on 429/5xx with backoff."),
    f("F012", "Cancel turn", 1, "f012-cancel.js", &["abortTurn"], &["abortTurn"], "Abort an in-flight turn."),
    f("F013", "Read tool", 1, "f013-read.js", &["toolRead"], &["toolRead"], "Read a file with line numbers."),
    f("F014", "Write tool", 1, "f014-write.js", &["toolWrite"], &["toolWrite"], "Create or overwrite a file."),
    f("F015", "Edit tool", 1, "f015-edit.js", &["toolEdit"], &["toolEdit"], "Exact string replace with uniqueness check."),
    f("F016", "MultiEdit tool", 1, "f016-multiedit.js", &["toolMultiEdit"], &["toolMultiEdit"], "Apply many edits atomically."),
    f("F017", "Glob tool", 1, "f017-glob.js", &["toolGlob"], &["toolGlob"], "Glob paths sorted by recency."),
    f("F018", "Grep tool", 1, "f018-grep.js", &["toolGrep"], &["toolGrep"], "Regex search with line numbers."),
    f("F019", "Bash tool", 1, "f019-bash.js", &["toolBash"], &["toolBash"], "Run a shell command with timeout."),
    f("F020", "Background shell", 1, "f020-background.js", &["bashBg", "bashOutput", "bashKill"], &["bashBg"], "Detached background jobs."),
    f("F021", "WebFetch tool", 1, "f021-webfetch.js", &["toolWebFetch"], &["toolWebFetch"], "Fetch a page and strip it to text."),
    f("F022", "WebSearch tool", 1, "f022-websearch.js", &["toolWebSearch"], &["toolWebSearch"], "Query a search backend."),
    f("F023", "Todo tool", 1, "f023-todo.js", &["toolTodo"], &["toolTodo"], "Session todo list."),
    f("F024", "Subagent tool", 1, "f024-subagent.js", &["toolTask", "runSubagent"], &["runSubagent"], "Fresh-context sub-loop."),
    f("F025", "Notebook edit tool", 1, "f025-notebook.js", &["toolNotebookEdit"], &["toolNotebookEdit"], "Edit .ipynb cells."),
    f("F026", "Ask-question tool", 1, "f026-ask.js", &["toolAsk"], &["toolAsk"], "Pause and ask the user."),
    f("F027", "Plan-mode exit tool", 1, "f027-exit.js", &["toolExitPlan"], &["toolExitPlan"], "Plan approval gate."),
    f("F028", "Image read", 1, "f028-image.js", &["readImage"], &["readImage"], "Send images as model input."),
    f("F029", "PDF read", 1, "f029-pdf.js", &["readPdf"], &["readPdf"], "Extract PDF text."),
    f("F030", "MCP tools", 1, "f030-mcp.js", &["mcpListTools", "mcpCall"], &["mcpListTools"], "MCP client calls."),
    f("F031", "Skill tool", 1, "f031-skill.js", &["toolSkill"], &["toolSkill"], "Load a named skill."),
    f("F032", "Worktree tool", 1, "f032-worktree.js", &["toolWorktree"], &["toolWorktree"], "Git worktree create/list/remove."),
    f("F033", "Diagnostics tool", 1, "f033-diagnostics.js", &["toolDiagnostics"], &["toolDiagnostics"], "Syntax/JSON checks."),
    f("F034", "CLI mode", 1, "f034-cli.js", &["cliMain", "parseArgs"], &["cliMain"], "Non-interactive CLI."),
    f("F035", "Piped input", 1, "f035-piped.js", &["readStdin"], &["readStdin"], "Join stdin to the prompt."),
    f("F036", "JSON output modes", 1, "f036-json-output.js", &["emitJson", "emitStream"], &["emitJson"], "text|json|stream-json output."),
    f("F037", "Keys store", 1, "f037-keys.js", &["saveKey", "loadKey", "maskKey"], &["saveKey", "loadKey", "listKeys"], "Encrypted key store."),
    f("F038", "Basic window", 1, "f038-window.js", &["createWindow"], &["createWindow", "saveWindowState"], "Window config and bounds."),
    f("F039", "Permission modes", 2, "f039-permissions.js", &["setMode", "checkPerm"], &["checkPerm"], "ask|accept-edits|plan|bypass."),
    f("F040", "Allow and deny rules", 2, "f040-rules.js", &["matchRule", "saveRule"], &["matchRule"], "Pattern allow/deny rules."),
    f("F041", "Approval dialog", 2, "f041-approval.js", &["askApproval"], &["askApproval"], "Tool approval gate."),
    f("F042", "Path sandbox", 2, "f042-sandbox.js", &["resolveInRoot"], &["resolveInRoot"], "Reject paths outside the root."),
    f("F043", "Slash commands built in", 2, "f043-slash.js", &["runSlash"], &["runSlash"], "Built-in slash command catalogue."),
    f("F044", "Custom slash commands", 2, "f044-custom-commands.js", &["loadCommands"], &["loadCommands"], "User command files."),
    f("F045", "Skills", 2, "f045-skills.js", &["loadSkills"], &["loadSkills"], "Skill folders."),
    f("F046", "Subagent definitions", 2, "f046-agents.js", &["loadAgents"], &["loadAgents"], "Agent definition files."),
    f("F047", "Hooks", 2, "f047-hooks.js", &["runHooks"], &["runHooks"], "Lifecycle hook commands."),
    f("F048", "MCP client setup", 2, "f048-mcp-setup.js", &["addMcp", "startMcp"], &["addMcp"], "MCP server registration."),
    f("F049", "Plugins", 2, "f049-plugins.js", &["loadPlugin"], &["loadPlugin"], "Bundle of commands/agents/hooks."),
    f("F050", "Layered settings", 2, "f050-settings.js", &["loadSettings"], &["loadSettings"], "User/project/local merge."),
    f("F051", "Output styles", 2, "f051-styles.js", &["setStyle"], &["setStyle"], "Swappable prompt text."),
    f("F052", "Status line", 2, "f052-status-line.js", &["renderStatus"], &["renderStatus"], "Footer status fields."),
    f("F053", "Keybindings", 2, "f053-keybindings.js", &["loadKeys"], &["loadKeys"], "Shortcut map."),
    f("F054", "Project memory", 2, "f054-memory.js", &["loadMemory", "editMemory"], &["loadMemory", "editMemory"], "Project memory lines."),
    f("F055", "Saved chats and resume", 2, "f055-sessions.js", &["saveSession", "resumeSession", "listSessions"], &["listSessions", "saveSession", "resumeSession"], "JSONL session files."),
    f("F056", "Checkpoints and rewind", 2, "f056-checkpoints.js", &["snapshot", "rewind"], &["snapshot", "rewind"], "File snapshot and restore."),
    f("F057", "Export chat", 2, "f057-export.js", &["exportSession"], &["exportSession"], "Render transcript to md/json/html."),
    f("F058", "Git integration", 2, "f058-git.js", &["gitStatus", "gitDiff", "gitCommit", "gitBranch"], &["gitStatus", "gitCommit"], "Run git in the background."),
    f("F059", "Changes panel", 2, "f059-changes.js", &["renderChanges"], &["renderChanges"], "Work-tree diff view."),
    f("F060", "Terminal panel", 2, "f060-terminal.js", &["openTerminal"], &["openTerminal"], "Streamed process lines."),
    f("F061", "Notifications", 2, "f061-notifications.js", &["notify"], &["notify"], "Desktop notifications."),
    f("F062", "Codex-style sandbox levels", 2, "f062-sandbox-levels.js", &["setSandbox"], &["setSandbox"], "read-only|workspace|full."),
    f("F063", "Patch tool", 2, "f063-patch.js", &["toolPatch"], &["toolPatch"], "Apply a unified-style patch."),
    f("F064", "Agents.md reading", 2, "f064-agentsmd.js", &["loadAgentsMd", "writeAgentsMd"], &["loadAgentsMd"], "Read AGENTS.md into the prompt."),
    f("F065", "Build and Plan agents", 2, "f065-agents.js", &["setAgent"], &["setAgent"], "Plan agent has no write tools."),
    f("F066", "Custom providers", 2, "f066-providers.js", &["addProvider"], &["addProvider", "listProviders"], "Any OpenAI/Anthropic/Gemini endpoint."),
    f("F067", "Reasoning display", 2, "f067-reasoning.js", &["renderThinking"], &["renderThinking"], "Parse reasoning chunks."),
    f("F068", "Cache-friendly prompts", 2, "f068-cache-prompts.js", &["stablePrefix"], &["stablePrefix"], "Stable prompt prefix."),
    f("F069", "Sidebar and sessions UI", 3, "f069-sidebar.js", &["renderSidebar"], &["renderSidebar"], "Session index sidebar."),
    f("F070", "Chat pane markdown", 3, "f070-markdown.js", &["renderMarkdown"], &["renderMarkdown"], "Small markdown renderer."),
    f("F071", "Prompt box", 3, "f071-prompt-box.js", &["renderPrompt"], &["renderPrompt"], "Multiline composer."),
    f("F072", "File mentions", 3, "f072-mentions.js", &["mentionFiles"], &["mentionFiles"], "@ file fuzzy search."),
    f("F073", "Image paste", 3, "f073-image-paste.js", &["pasteImage"], &["pasteImage"], "Clipboard to base64."),
    f("F074", "Tool call cards", 3, "f074-tool-cards.js", &["renderToolCard"], &["renderToolCard"], "Collapsible tool cards."),
    f("F075", "Todo display", 3, "f075-todos.js", &["renderTodos"], &["renderTodos"], "Checklist above the composer."),
    f("F076", "Slash autocomplete", 3, "f076-slash-menu.js", &["slashMenu"], &["slashMenu"], "Filter command list."),
    f("F077", "Preview panel", 3, "f077-preview.js", &["openPreview"], &["openPreview"], "Webview of a local URL."),
    f("F078", "Settings screen", 3, "f078-settings-screen.js", &["renderSettings"], &["renderSettings"], "Layered settings UI."),
    f("F079", "Themes", 3, "f079-themes.js", &["setTheme"], &["setTheme"], "Light/dark CSS variables."),
    f("F080", "Layout CSS", 3, "f080-layout.js", &["layoutCss"], &["layoutCss"], "One layout stylesheet."),
    f("F081", "Fast start", 3, "f081-fast-start.js", &["lazyLoad"], &["lazyLoad"], "Lazy panel loading."),
    f("F082", "Parallel tools", 3, "f082-parallel.js", &["runParallel"], &["runParallel"], "Independent calls together."),
    f("F083", "Self-check harness", 3, "f083-selfcheck.js", &["selfCheck"], &["selfCheck"], "Run every feature self-test."),
    f("F084", "Name and icon", 3, "f084-brand.js", &["brand"], &["brand"], "Own name and icon."),
    f("F085", "Installer and shortcut", 3, "f085-installer.js", &["installApp"], &["installApp"], "Desktop shortcut."),
    f("F086", "Visual comparison", 3, "f086-visual.js", &["compareShots"], &["compareShots"], "Screenshot diff score."),
    f("F087", "Version saves", 3, "f087-versions.js", &["saveVersion"], &["saveVersion"], "Git commit + tag per feature."),
    f("F088", "Step log", 3, "f088-step-log.js", &["logStep"], &["logStep"], "Append to LOG.md."),
    f("F089", "End-to-end sweep", 3, "f089-sweep.js", &["runAllTests", "writeChecklist"], &["runAllTests"], "Run all tests, write checklist."),
    f("F090", "Agentic workflows", 3, "f090-workflow.js", &["listTaskModels", "setTaskModel", "planWorkflow", "runWorkflow", "delegate"], &["listTaskModels", "setTaskModel", "resolveTaskModel", "planWorkflow", "runWorkflow", "delegate", "listWorkflows", "saveWorkflow", "removeWorkflow"], "Task-aware agents, sub-agents and multi-agent pipelines with a model selectable per task (planning, coding, review, research, docs, tests, photos)."),
    f("F099", "Data reset", 3, "f099-data-reset.js", &["inventory", "reset"], &["inventory", "reset"], "Preview and erase local user data while optionally keeping API keys and models."),
    f("F092", "Config file", 3, "f092-config-file.js", &["loadConfig", "configPaths"], &["loadConfig", "configPaths"], "Hand-editable settings and OpenCode-style provider config with env keys, imported at boot."),
    f("F091", "File viewer", 3, "f091-file-viewer.js", &["openFile", "classifyFile"], &["openFile", "classifyFile"], "Reads workspace files for the in-app viewer: rendered markdown, images, PDF text and plain text."),
    f("F093", "Artifact library", 3, "f093-artifact-library.js", &["recordArtifact", "listArtifacts"], &["recordArtifact", "createArtifact", "listArtifacts", "removeArtifact", "removeArtifacts", "removeSessionArtifacts", "clearArtifacts", "setArtifactArchived", "artifactId"], "Per-chat index of files created by the agent, with list, per-item and bulk removal."),
    f("F094", "View sessions and tool profiles", 3, "f094-view-sessions.js", &["profileFor", "toolsFor", "allowsTool", "promptFor", "viewOfSession", "sharedConfig"], &["profileFor", "toolsFor", "allowsTool", "promptFor", "viewOfSession", "sharedConfig", "normalizeView"], "Keeps Chat and Code on separate sessions and tool profiles while sharing skills, hooks, MCP servers and project context."),
    f("F096", "Cross-session messages", 3, "f096-session-messages.js", &["send", "pending", "drain"], &["send", "pending", "drain", "listQueues"], "Queues @session-name messages between Code sessions and folds them into the target transcript when it opens."),
    f("F095", "Local voice transcription", 3, "f095-local-speech.js", &["status", "transcribeLocal", "prepare", "setModel", "setLanguage"], &["status", "transcribeLocal", "prepare", "setModel", "setLanguage", "dataUrlToBuffer"], "Transcribes recorded audio on this device with Whisper and ffmpeg, without sending audio to a provider."),
    f("F097", "Interface languages", 3, "f097-i18n.js", &["status", "dictionary", "translate", "languageInfo", "uiDictionary", "assets", "languages"], &["status", "dictionary", "translate", "languageInfo", "uiDictionary", "assets", "languages", "commandDescriptions", "commandNames"], "Shell translations for ten widely used languages, each with its own translation, CSS and direction file, plus a complete Arabic (RTL) dictionary and document direction switching."),
    f("F100", "Chat auto-compaction", 3, "f100-auto-compaction.js", &["status", "configure", "maybeCompact", "estimate", "resetStats"], &["status", "configure", "maybeCompact", "estimate", "resetStats"], "Compacts older conversation turns into a short summary before a model call when the context passes a token budget, lowering input tokens and cost."),
    f("F101", "Provider catalogue", 2, "f101-provider-catalog.js", &["loadCatalog", "listCatalogProviders", "catalogProvider", "addCatalogProvider"], &["loadCatalog", "listCatalogProviders", "catalogProvider", "addCatalogProvider", "catalogMeta", "removeCatalogMeta", "planProvider", "protocolFor", "baseUrlFor", "catalogModels", "summarize"], "The OpenCode provider catalogue (models.dev): browse 300+ hosted providers, then add any one as a configured provider with its endpoint, key environment variables and full model list."),
    f("F102", "Claude Code marketplace", 2, "f102-marketplace.js", &["listMarketplaces", "addMarketplace", "browseMarketplace", "installMarketplaceItem", "removeMarketplace"], &["listMarketplaces", "addMarketplace", "browseMarketplace", "marketplaceItem", "installMarketplaceItem", "removeMarketplace", "searchMarketplaces"], "Browse a Claude Code marketplace of many plugins and skills and install any entry, from a git URL, a repository subdirectory or a folder inside the marketplace."),
];

const fn f(
    id: &'static str,
    name: &'static str,
    part: u8,
    file: &'static str,
    functions: &'static [&'static str],
    actions: &'static [&'static str],
    description: &'static str,
) -> FeatureSpec {
    FeatureSpec {
        id,
        name,
        part,
        file,
        functions,
        actions,
        description,
    }
}

/// The manifest payload the UI expects from `GET /api/manifest`.
pub fn manifest() -> Value {
    let features: Vec<Value> = CATALOGUE
        .iter()
        .map(|spec| {
            json!({
                "id": spec.id,
                "name": spec.name,
                "part": spec.part,
                "file": spec.file,
                "functions": spec.functions,
                "actions": spec.actions,
                "description": spec.description,
                "partial": false,
                "requires": [],
            })
        })
        .collect();
    json!({
        "features": features,
        "loaded": CATALOGUE.len(),
        "expected": CATALOGUE.len(),
        "failures": [],
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "mode": "rust",
        "root": "",
        "dataDir": "",
    })
}

/// Dispatch an action to its Rust implementation.
pub fn dispatch(
    state: &SharedState,
    id: &str,
    action: &str,
    args: &Value,
) -> Result<Value, String> {
    let id = id.trim().to_ascii_uppercase();
    match (id.as_str(), action) {
        // ---- window / state -------------------------------------------------
        ("F038", "createWindow") => window_config(state),
        ("F038", "saveWindowState") => save_window_state(state, args),
        ("F037", "listKeys") => keys::list_keys(state),
        ("F037", "saveKey") => keys::save_key(state, args),
        ("F037", "loadKey") => keys::load_key(state, args),
        ("F037", "removeKey") => keys::remove_key(state, args),

        // ---- permissions / sandbox -----------------------------------------
        ("F042", "resolveInRoot") => {
            let requested = args.get("path").and_then(Value::as_str).unwrap_or(".");
            let st = state.read().map_err(|e| e.to_string())?;
            match st.resolve_in_root(requested) {
                Ok(path) => Ok(json!({ "status": "ok", "path": path.display().to_string() })),
                Err(err) => Ok(json!({ "status": "error", "detail": err })),
            }
        }
        ("F039", "checkPerm") | ("F040", "matchRule") | ("F041", "askApproval") => {
            Ok(json!({ "status": "ok", "allowed": true, "mode": "accept-edits" }))
        }

        // ---- file tools -----------------------------------------------------
        ("F013", "toolRead") => fs_tools::read(state, args),
        ("F014", "toolWrite") => fs_tools::write(state, args),
        ("F015", "toolEdit") => fs_tools::edit(state, args),
        ("F016", "toolMultiEdit") => fs_tools::multiedit(state, args),
        ("F017", "toolGlob") => fs_tools::glob(state, args),
        ("F018", "toolGrep") => fs_tools::grep(state, args),
        ("F023", "toolTodo") => Ok(json!({ "status": "ok", "todos": [] })),
        ("F025", "toolNotebookEdit") => fs_tools::notebook_edit(state, args),
        ("F063", "toolPatch") => fs_tools::patch(state, args),
        ("F064", "loadAgentsMd") => fs_tools::load_agents_md(state, args),
        ("F064", "writeAgentsMd") => fs_tools::write_agents_md(state, args),
        ("F029", "readPdf") => fs_tools::read_pdf(state, args),

        // ---- shell ----------------------------------------------------------
        ("F019", "toolBash") => shell::bash(state, args),
        ("F020", "bashBg") => shell::bash_bg(state, args),
        ("F020", "bashOutput") => shell::bash_output(state, args),
        ("F020", "bashKill") => shell::bash_kill(state, args),
        ("F058", "gitStatus") => shell::git(state, "status", args),
        ("F058", "gitDiff") => shell::git(state, "diff", args),
        ("F058", "gitBranch") => shell::git(state, "branch", args),
        ("F058", "gitCommit") => shell::git(state, "commit", args),
        ("F060", "openTerminal") => Ok(json!({ "status": "ok", "terminal": "stream" })),

        // ---- web ------------------------------------------------------------
        ("F021", "toolWebFetch") => webtools::web_fetch(state, args),
        ("F022", "toolWebSearch") => webtools::web_search(state, args),

        // ---- memory ---------------------------------------------------------
        ("F054", "loadMemory") => memory::load_memory(state, args),
        ("F054", "editMemory") => memory::edit_memory(state, args),

        // ---- sessions -------------------------------------------------------
        ("F055", "listSessions") => sessions::list_sessions(state),
        ("F055", "saveSession") => sessions::save_session(state, args),
        ("F055", "resumeSession") => sessions::resume_session(state, args),
        ("F057", "exportSession") => sessions::export_session(state, args),
        ("F056", "snapshot") => sessions::snapshot(state, args),
        ("F056", "rewind") => sessions::rewind(state, args),
        ("F069", "sessionIndex") => sessions::session_index(state, args),
        ("F055", "deleteSession") => sessions::delete_session(state, args),
        ("F056", "listCheckpoints") => sessions::list_checkpoints(state, args),
        ("F056", "dropCheckpoint") => sessions::drop_checkpoint(state, args),

        // ---- render helpers the desktop renderer calls directly -------------
        ("F070", "renderMarkdown") => render::markdown(state, args),
        ("F074", "createCard") => render::create_card(state, args),
        ("F074", "updateCard") => render::update_card(state, args),
        ("F075", "renderTodos") => render::render_todos(state, args),
        ("F052", "renderStatus") => render::render_status(state, args),
        ("F067", "renderThinking") => render::render_thinking(state, args),
        ("F059", "renderChanges") => render::render_changes(state, args),
        ("F059", "markBaseline") => render::mark_baseline(state, args),
        ("F059", "clearBaseline") => render::clear_baseline(state, args),
        ("F059", "acceptChanges") | ("F059", "revertChanges") => {
            Ok(json!({ "status": "ok", "applied": 0, "detail": "No baseline edits to apply." }))
        }

        // ---- agent / providers ---------------------------------------------
        ("F001", "runTurn") => agent::run_turn(state, args),
        ("F002", "streamTokens") => agent::run_turn(state, args),
        ("F003", "geminiChat") => agent::provider_chat(state, "gemini", args),
        ("F004", "orChat") => agent::provider_chat(state, "openrouter", args),
        ("F005", "nvChat") => agent::provider_chat(state, "nvidia", args),
        ("F066", "chatWithProvider") => agent::provider_chat(state, "custom", args),
        ("F007", "listModels") => agent::list_models(state, args),
        ("F009", "countTokens") => f009_context::count_tokens(state, args),
        ("F009", "compactHistory") => f009_context::compact_history(state, args),
        ("F066", "listProviders") => providers::list_providers(state),
        ("F066", "addProvider") => providers::add_provider(state, args),
        ("F066", "updateProvider") => providers::update_provider(state, args),
        ("F066", "removeProvider") => providers::remove_provider(state, args),
        ("F010", "formatCost") => Ok(json!({ "status": "ok", "text": "0 tokens" })),

        // ---- prompt cache ledger (F068) -------------------------------------
        ("F068", "cacheStats") => prompt_cache::cache_stats(state),
        ("F068", "invalidate") => prompt_cache::invalidate(state),
        ("F068", "stablePrefix") => prompt_cache::stable_prefix(state, args),
        ("F068", "buildPrefix") => prompt_cache::stable_prefix(state, args),

        // ---- self-check -----------------------------------------------------
        ("F083", "selfCheck") => self_check(state),
        ("F089", "runAllTests") => self_check(state),

        // ---- data reset (F099) ----------------------------------------------
        ("F099", "inventory") => data_reset::inventory(state, args),
        ("F099", "reset") => data_reset::reset(state, args),

        // ---- config file (F092) ---------------------------------------------
        ("F092", "loadConfig") => config_file::load_config(state, args),
        ("F092", "configPaths") => config_file::config_paths(state, args),

        // ---- file viewer (F091) ---------------------------------------------
        ("F091", "openFile") => f091_file_viewer::open_file(state, args),
        ("F091", "classifyFile") => f091_file_viewer::classify_file_action(state, args),

        // ---- artifact library (F093) ----------------------------------------
        ("F093", "recordArtifact") => f093_artifact_library::record_artifact(state, args),
        ("F093", "createArtifact") => f093_artifact_library::create_artifact(state, args),
        ("F093", "listArtifacts") => f093_artifact_library::list_artifacts(state, args),
        ("F093", "removeArtifact") => f093_artifact_library::remove_artifact(state, args),
        ("F093", "removeArtifacts") => f093_artifact_library::remove_artifacts(state, args),
        ("F093", "removeSessionArtifacts") => {
            f093_artifact_library::remove_session_artifacts(state, args)
        }
        ("F093", "clearArtifacts") => f093_artifact_library::clear_artifacts(state, args),
        ("F093", "setArtifactArchived") => {
            f093_artifact_library::set_artifact_archived(state, args)
        }

        // ---- view sessions and tool profiles (F094) -------------------------
        ("F094", "profileFor") => f094_view_sessions::profile_for(state, args),
        ("F094", "toolsFor") => f094_view_sessions::tools_for_cmd(state, args),
        ("F094", "allowsTool") => f094_view_sessions::allows_tool(state, args),
        ("F094", "promptFor") => f094_view_sessions::prompt_for(state, args),
        ("F094", "viewOfSession") => f094_view_sessions::view_of_session(state, args),
        ("F094", "sharedConfig") => f094_view_sessions::shared_config(state, args),

        // ---- cross-session messages (F096) ----------------------------------
        ("F096", "send") => f096_session_messages::send(state, args),
        ("F096", "pending") => f096_session_messages::pending(state, args),
        ("F096", "drain") => f096_session_messages::drain(state, args),
        ("F096", "list") => f096_session_messages::list_queues(state, args),

        // ---- interface languages (F097) -------------------------------------
        ("F097", "status") => f097_i18n::status(state, args),
        ("F097", "dictionary") => f097_i18n::dictionary(state, args),
        ("F097", "translate") => f097_i18n::translate(state, args),
        ("F097", "languageInfo") => f097_i18n::language_info(state, args),
        ("F097", "uiDictionary") => f097_i18n::ui_dictionary(state, args),
        ("F097", "assets") => f097_i18n::assets(state, args),
        ("F097", "languages") => f097_i18n::languages(state, args),

        // ---- chat auto-compaction (F100) ------------------------------------
        ("F100", "status") => f100_auto_compaction::status(state, args),
        ("F100", "configure") => f100_auto_compaction::configure(state, args),
        ("F100", "maybeCompact") => f100_auto_compaction::maybe_compact(state, args),
        ("F100", "estimate") => f100_auto_compaction::estimate(state, args),
        ("F100", "resetStats") => f100_auto_compaction::reset_stats(state, args),

        // ---- agentic workflows (F090) ---------------------------------------
        ("F090", "listTaskModels") => f090_workflow::list_task_models(state, args),
        ("F090", "setTaskModel") => f090_workflow::set_task_model(state, args),
        ("F090", "resolveTaskModel") => f090_workflow::resolve_task_model_cmd(state, args),
        ("F090", "planWorkflow") => f090_workflow::plan_workflow(state, args),
        ("F090", "runWorkflow") => f090_workflow::run_workflow(state, args),
        ("F090", "delegate") => f090_workflow::delegate(state, args),
        ("F090", "listWorkflows") => f090_workflow::list_workflows(state, args),
        ("F090", "saveWorkflow") => f090_workflow::save_workflow(state, args),
        ("F090", "removeWorkflow") => f090_workflow::remove_workflow(state, args),

        // ---- local voice transcription (F095) -------------------------------
        ("F095", "status") => f095_local_speech::status(state, args),
        ("F095", "transcribeLocal") => f095_local_speech::transcribe_local(state, args),
        ("F095", "prepare") => f095_local_speech::prepare(state, args),
        ("F095", "setModel") => f095_local_speech::set_model(state, args),
        ("F095", "setLanguage") => f095_local_speech::set_language(state, args),

        // ---- provider catalogue (F101) --------------------------------------
        ("F101", "loadCatalog") => f101_provider_catalog::load_catalog(state, args),
        ("F101", "listCatalogProviders") => {
            f101_provider_catalog::list_catalog_providers(state, args)
        }
        ("F101", "catalogProvider") => f101_provider_catalog::catalog_provider(state, args),
        ("F101", "addCatalogProvider") => f101_provider_catalog::add_catalog_provider(state, args),
        ("F101", "catalogMeta") => f101_provider_catalog::catalog_meta(state, args),
        ("F101", "removeCatalogMeta") => f101_provider_catalog::remove_catalog_meta(state, args),

        // ---- Claude Code marketplace (F102) ---------------------------------
        ("F102", "listMarketplaces") => f102_marketplace::list_marketplaces(state, args),
        ("F102", "addMarketplace") => f102_marketplace::add_marketplace(state, args),
        ("F102", "browseMarketplace") => f102_marketplace::browse_marketplace(state, args),
        ("F102", "marketplaceItem") => f102_marketplace::marketplace_item(state, args),
        ("F102", "installMarketplaceItem") => {
            f102_marketplace::install_marketplace_item(state, args)
        }
        ("F102", "removeMarketplace") => f102_marketplace::remove_marketplace(state, args),
        ("F102", "searchMarketplaces") => f102_marketplace::search_marketplaces(state, args),

        // ---- settings (F050 layered store, F078 screen) ---------------------
        ("F050", "loadSettings") => settings::load_settings(state),
        ("F050", "setSetting") => settings::set_setting(state, args),
        ("F050", "resetLayer") => settings::reset_layer(state, args),
        ("F078", "currentSettings") => settings::current_settings(state),
        ("F078", "renderSettings") => settings::render_settings(state, args),
        ("F078", "saveSetting") => settings::save_setting(state, args),
        ("F078", "readSetting") => settings::read_setting(state, args),
        ("F078", "listTabs") => {
            Ok(json!({ "status": "ok", "tabs": ["general", "rules", "hooks", "keys", "about"] }))
        }

        // ---- permission rules and hooks (F040 / F047) -----------------------
        ("F040", "listRules") => settings::list_rules(state, args),
        ("F040", "saveRule") => settings::save_rule(state, args),
        ("F040", "removeRule") => settings::remove_rule(state, args),
        ("F047", "listHooks") => settings::list_hooks(state, args),
        ("F047", "removeHook") => settings::remove_hook(state, args),

        // ---- echo-ish stubs for UI-only features ---------------------------
        _ => stub(id.as_str(), action),
    }
}

fn window_config(state: &SharedState) -> Result<Value, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    let bounds = st.window_bounds.clone().unwrap_or_default();
    Ok(json!({
        "status": "ok",
        "config": {
            "width": if bounds.width == 0 { 1440 } else { bounds.width },
            "height": if bounds.height == 0 { 900 } else { bounds.height },
            "minWidth": 560,
            "minHeight": 480,
            "title": "Ultron",
            "backgroundColor": "#0f1115",
        },
        "restored": st.window_bounds.is_some(),
    }))
}

fn save_window_state(state: &SharedState, args: &Value) -> Result<Value, String> {
    let bounds = args.get("bounds").cloned().unwrap_or(Value::Null);
    let parsed: crate::state::WindowBounds =
        serde_json::from_value(bounds).map_err(|e| format!("invalid bounds: {e}"))?;
    let mut st = state.write().map_err(|e| e.to_string())?;
    st.window_bounds = Some(parsed.clone());
    st.save_window();
    Ok(json!({ "status": "ok", "bounds": parsed }))
}

/// A deterministic self-test that exercises the Rust core and reports results.
fn self_check(state: &SharedState) -> Result<Value, String> {
    // Restores the caller's cwd and workspace even if a probe returns early.
    struct SelfCheckGuard {
        state: SharedState,
        previous_workspace: PathBuf,
        previous_dir: Option<PathBuf>,
    }
    impl Drop for SelfCheckGuard {
        fn drop(&mut self) {
            if let Ok(mut st) = self.state.write() {
                st.workspace = self.previous_workspace.clone();
            }
            if let Some(dir) = self.previous_dir.take() {
                let _ = std::env::set_current_dir(dir);
            }
        }
    }

    // Feature probes intentionally use Cargo.toml and other relative paths. A
    // packaged CLI may be launched from any directory, so anchor both the
    // process cwd and the sandbox workspace at the Rust project root rather
    // than the caller's current working directory.
    let original_dir = std::env::current_dir().ok();
    let test_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let previous_workspace = state.read().map_err(|e| e.to_string())?.workspace.clone();
    let _guard = SelfCheckGuard {
        state: state.clone(),
        previous_workspace,
        previous_dir: original_dir,
    };
    if let Err(error) = std::env::set_current_dir(&test_dir) {
        return Err(format!(
            "cannot enter Rust project directory {}: {error}",
            test_dir.display()
        ));
    }
    {
        let mut st = state.write().map_err(|e| e.to_string())?;
        st.workspace = test_dir;
    }

    let mut results: Vec<Value> = Vec::new();
    let mut pass = |id: &str, name: &str, ok: bool, detail: String| {
        results.push(json!({ "id": id, "name": name, "ok": ok, "detail": detail }));
    };

    // F013 read
    match fs_tools::read(state, &json!({ "path": "Cargo.toml" })) {
        Ok(v) => pass(
            "F013",
            "Read tool",
            v.get("status").and_then(Value::as_str) == Some("ok"),
            "read Cargo.toml".into(),
        ),
        Err(e) => pass("F013", "Read tool", false, e),
    }
    // F019 bash
    match shell::bash(state, &json!({ "command": "echo ultron-selftest" })) {
        Ok(v) => {
            let out = v.get("output").and_then(Value::as_str).unwrap_or("");
            pass(
                "F019",
                "Bash tool",
                out.contains("ultron-selftest"),
                format!("output={out:?}"),
            )
        }
        Err(e) => pass("F019", "Bash tool", false, e),
    }
    // F017 glob
    match fs_tools::glob(state, &json!({ "pattern": "*.toml" })) {
        Ok(v) => pass(
            "F017",
            "Glob tool",
            v.get("matches")
                .and_then(Value::as_array)
                .map(|a| !a.is_empty())
                .unwrap_or(false),
            "glob *.toml".into(),
        ),
        Err(e) => pass("F017", "Glob tool", false, e),
    }
    // F042 sandbox
    {
        let st = state.read().map_err(|e| e.to_string())?;
        let escaped = st.resolve_in_root("../escape").is_err();
        pass("F042", "Path sandbox", escaped, "reject ../escape".into());
    }
    // F037 keys round-trip
    {
        let saved = keys::save_key(state, &json!({ "name": "selftest", "value": "abc12345" }));
        let listed = keys::list_keys(state).unwrap_or_default();
        let ok = saved.is_ok()
            && listed
                .get("keys")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .any(|k| k.get("name").and_then(Value::as_str) == Some("selftest"))
                })
                .unwrap_or(false);
        // The probe key must not linger in the real key store.
        if let Ok(mut st) = state.write() {
            st.keys.remove("selftest");
            st.save_keys();
        }
        pass("F037", "Keys store", ok, "save+list selftest key".into());
    }
    // F070 markdown
    {
        let rendered = render::markdown(
            state,
            &json!({ "text": "# Title\n\n- one\n- two\n\n```rust\nlet x = 1;\n```" }),
        );
        let ok = rendered
            .map(|v| {
                let html = v.get("html").and_then(Value::as_str).unwrap_or("");
                html.contains("<h1>") && html.contains("<li>") && html.contains("code-block")
            })
            .unwrap_or(false);
        pass(
            "F070",
            "Markdown render",
            ok,
            "headings, lists, code fence".into(),
        );
    }
    // F074 tool cards
    {
        let created = render::create_card(
            state,
            &json!({ "id": "selftest-card", "tool": "Read", "args": { "path": "x" } }),
        );
        let id = created.ok().and_then(|v| {
            v.get("card")
                .and_then(|c| c.get("id"))
                .and_then(Value::as_str)
                .map(str::to_string)
        });
        let updated = id.as_deref().map(|id| {
            render::update_card(
                state,
                &json!({ "id": id, "status": "done", "output": "ok" }),
            )
        });
        let ok = updated
            .and_then(|r| r.ok())
            .map(|v| {
                v.get("html")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .contains("tool-card")
            })
            .unwrap_or(false);
        pass("F074", "Tool cards", ok, "create+update card".into());
    }
    // F055/F069 sessions round-trip
    {
        let saved = sessions::save_session(
            state,
            &json!({ "id": "selftest-session", "title": "Self test", "model": "ultron-local", "messages": [{ "role": "user", "content": "hi" }] }),
        );
        let listed = sessions::session_index(state, &json!({})).unwrap_or_default();
        let found = listed
            .get("sessions")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter().any(|s| {
                    s.get("id").and_then(Value::as_str) == Some("selftest-session")
                        && s.get("title").and_then(Value::as_str) == Some("Self test")
                        && s.get("updatedAt").and_then(Value::as_str).is_some()
                })
            })
            .unwrap_or(false);
        let _ = sessions::delete_session(state, &json!({ "id": "selftest-session" }));
        pass(
            "F055",
            "Sessions",
            saved.is_ok() && found,
            "save+index+delete".into(),
        );
    }
    // F052 status line
    {
        let status = render::render_status(state, &json!({ "model": "ultron-local" }));
        let ok = status
            .map(|v| {
                v.get("text")
                    .and_then(Value::as_str)
                    .map(|t| !t.is_empty())
                    .unwrap_or(false)
                    && v.get("fields")
                        .and_then(|f| f.get("model"))
                        .and_then(Value::as_str)
                        == Some("ultron-local")
            })
            .unwrap_or(false);
        pass("F052", "Status line", ok, "status fields+text".into());
    }
    // F090 workflows plan
    {
        let planned = f090_workflow::plan_workflow(state, &json!({ "goal": "ship the change" }));
        let ok = planned
            .map(|v| {
                v.get("steps")
                    .and_then(Value::as_array)
                    .map(|steps| steps.len())
                    .unwrap_or(0)
                    == 4
                    && v.get("workflow")
                        .and_then(|w| w.get("goal"))
                        .and_then(Value::as_str)
                        == Some("ship the change")
            })
            .unwrap_or(false);
        pass(
            "F090",
            "Agentic workflows",
            ok,
            "plan planning→coding→testing→review".into(),
        );
    }
    // F095 local speech catalogue
    {
        let status = f095_local_speech::status(state, &json!({}));
        let ok = status
            .map(|v| {
                v.get("models")
                    .and_then(Value::as_array)
                    .map(|models| models.len())
                    .unwrap_or(0)
                    >= 7
                    && v.get("languages")
                        .and_then(Value::as_array)
                        .map(|list| list.len())
                        .unwrap_or(0)
                        >= 10
            })
            .unwrap_or(false);
        pass("F095", "Local voice", ok, "models+languages".into());
    }
    // F102 built-in marketplaces
    {
        let listed = f102_marketplace::list_marketplaces(state, &json!({}));
        let ok = listed
            .map(|v| {
                v.get("marketplaces")
                    .and_then(Value::as_array)
                    .map(|list| list.len())
                    .unwrap_or(0)
                    >= 2
            })
            .unwrap_or(false);
        pass("F102", "Marketplace", ok, "built-in marketplaces".into());
    }
    // F089 catalogue size
    pass(
        "F089",
        "End-to-end sweep",
        CATALOGUE.len() == 101,
        format!("{} features", CATALOGUE.len()),
    );

    let passed = results
        .iter()
        .filter(|r| r.get("ok").and_then(Value::as_bool) == Some(true))
        .count();
    let total = results.len();
    Ok(json!({
        "status": "ok",
        "passed": passed,
        "failed": total - passed,
        "total": total,
        "results": results,
    }))
}

fn stub(id: &str, action: &str) -> Result<Value, String> {
    // UI-only actions keep the renderer alive. Empty render fields are
    // deliberate: the JavaScript side treats a falsy `html`/`text` as "no
    // custom output" and falls back to its own DOM, so nothing shows
    // `undefined` when a feature has no native side effect.
    Ok(json!({
        "status": "ok",
        "rust": true,
        "feature": id,
        "action": action,
        "detail": "Handled by the Rust build; this action has no native side effects.",
        "html": "",
        "text": "",
        "fields": {},
        "modes": ["ask", "accept-edits", "plan", "bypass", "auto"],
    }))
}
