# Capabilities.md

Ultron is a Claude Code-style agentic coding **desktop app and CLI** built on plain
HTML/CSS/JavaScript and Electron. Every capability lives in its own module under
`js/features/FNNN-*.js` and is reachable from the UI, the CLI, and the verification bot.

Registry status: **104/104 feature modules loaded · 438/438 exported functions passed**. The
count is discovered from disk, not hard-coded.

## What ships

- **Desktop app** (`npm start`) — sidebar of saved chats, markdown chat pane, prompt
  composer with @mentions and /commands, tool-call cards, todo panel, changes panel,
  sandboxed preview, embedded terminal, settings, themes, approval/question/plan dialogs.
- **CLI** (`ultron` / `node bin/ultron.js`) — interactive REPL plus non-interactive
  `-p` prompts, JSON and stream-JSON output, feature/model/session/doctor/test/self-check commands.
- **Verification bot** (`node tools/verify.js`) — loads every module, validates each
  manifest, runs every built-in self-test, and writes machine-readable evidence.
- **Local-first data** — settings, sessions, checkpoints, keys and exports live under
  `~/.ultron` (override with `ULTRON_DATA`). Provider keys are never printed in full.

## Feature catalogue

| ID | Capability | What it does | Primary functions |
|----|------------|--------------|-------------------|
| F001 | Agent loop | Runs model turns, executes requested tools and loops until the model stops asking. | `runTurn`, `callModel`, `runTools`, `appendResult` |
| F002 | Streaming output | Chunked token streaming with first-paint latency measurement. | `streamTokens`, `renderDelta` |
| F003 | Gemini adapter | Gemini request/response mapping with degrade-to-simulation when no key is stored. | `geminiChat`, `geminiModels` |
| F004 | OpenRouter adapter | OpenAI-compatible OpenRouter chat with tool calls, plus custom provider models. | `orChat`, `orModels` |
| F005 | NVIDIA adapter | NVIDIA build.nvidia.com chat completions adapter. | `nvChat`, `nvModels` |
| F006 | Real Claude Code option | Spawns the installed claude CLI and renders its JSONL event stream in the same UI. | `spawnClaudeCode`, `bridgeEvents` |
| F007 | Model picker | Provider catalogue, search, cache and persisted model selection. | `listModels`, `setModel` |
| F008 | System prompt builder | Builds the stable system prompt from cwd, date, tools, memory, agents rules and style. | `buildSystemPrompt` |
| F009 | Context management | Token estimation and deterministic history compaction that keeps recent turns. | `countTokens`, `compactHistory` |
| F010 | Token and cost counter | Per-model token accounting and cost estimate shown in the footer. | `trackUsage` |
| F011 | Retry and backoff | Exponential backoff with jitter for HTTP 429/5xx and transient task failures. | `withRetry` |
| F012 | Cancel turn | AbortController-backed cancellation for streaming and tool execution. | `abortTurn` |
| F013 | Read tool | Reads files inside the sandbox with line numbers, offsets and size guards. | `toolRead` |
| F014 | Write tool | Writes or creates files, emits a diff and enforces read-before-write. | `toolWrite` |
| F015 | Edit tool | Exact unique-string replace with ambiguity errors, replaceAll and unified diff output. | `toolEdit` |
| F016 | MultiEdit tool | Applies an ordered list of edits in one atomic write and rolls back on any failure. | `toolMultiEdit` |
| F017 | Glob tool | Recursive glob with ** support and recent-change ordering. | `toolGlob` |
| F018 | Grep tool | Regex content search with context lines, type filters and count mode. | `toolGrep` |
| F019 | Bash tool | Shell execution with timeout, output capture and non-blocking IPC. | `toolBash` |
| F020 | Background shell | Detached shell jobs with incremental output reads and process-group kill. | `bashBg`, `bashOutput`, `bashKill` |
| F021 | WebFetch tool | Fetches pages, strips HTML to text and returns a summary to the model. | `toolWebFetch` |
| F022 | WebSearch tool | Live DuckDuckGo HTML search with graceful offline simulation. | `toolWebSearch` |
| F023 | Todo tool | Session todo list with set/add/toggle/remove and UI events. | `toolTodo` |
| F024 | Subagent tool | Fresh context loop with a restricted tool set that returns a single summary. | `toolTask`, `runSubagent` |
| F025 | Notebook edit tool | Edits, inserts and deletes .ipynb cells and re-validates the JSON. | `toolNotebookEdit` |
| F026 | Ask-question tool | Emits an option dialog and pauses the agent loop until the user answers. | `toolAsk` |
| F027 | Plan-mode exit tool | Shows a plan card, waits for approval and switches permission mode on approval. | `toolExitPlan` |
| F028 | Image read | Validates images, parses dimensions and returns thumbnails as data URLs. | `readImage` |
| F029 | PDF read | Extracts PDF text without native modules, including FlateDecode streams. | `readPdf` |
| F030 | MCP tools | Real JSON-RPC MCP stdio client: initialize, tools/list and tools/call. | `mcpListTools`, `mcpCall` |
| F031 | Skill tool | Loads skill markdown (front matter + body) from project or user skill folders. | `toolSkill` |
| F032 | Worktree tool | Git worktree create/list/remove for isolated parallel sessions. | `toolWorktree` |
| F033 | Diagnostics tool | Syntax/JSON checking and configurable external checker with normalised problem output. | `toolDiagnostics` |
| F034 | CLI mode | Claude-Code-style CLI flags, per-command options, JSON output and exit codes. | `cliMain`, `parseArgs` |
| F035 | Piped input | Reads stdin and joins it to the prompt for `cat file \| ultron -p ...` workflows. | `readStdin` |
| F036 | JSON output modes | --output-format json/stream-json encoders plus a tolerant stream parser. | `emitJson`, `emitStream` |
| F037 | Keys store | Encrypted key storage (safeStorage or AES-256-GCM) exposed only as masked values. | `saveKey`, `loadKey`, `maskKey` |
| F038 | Basic window | Electron main-window options, restored bounds and shell asset checks. | `createWindow` |
| F039 | Permission modes | Gates tools by ask/accept-edits/plan/bypass/auto and the active sandbox level. | `setMode`, `checkPerm` |
| F040 | Allow and deny rules | Tool/argument regex rules with deny-precedence and persisted settings. | `matchRule`, `saveRule` |
| F041 | Approval dialog | Approve-once / always / deny dialog that pauses tool execution and can persist rules. | `askApproval` |
| F042 | Path sandbox | Resolves paths inside the workspace allowlist and blocks traversal escapes. | `resolveInRoot` |
| F043 | Slash commands built in | Full built-in command set wired to real feature actions. | `runSlash` |
| F044 | Custom slash commands | Reads markdown command files and expands $ARGUMENTS / $1..$9 placeholders. | `loadCommands` |
| F045 | Skills | Skill folders with front matter, on-demand loading and install from a curated catalogue of real upstream packs (Claude Code, Codex, Cursor, opencode, Agent Skills). | `loadSkills` |
| F046 | Subagent definitions | Markdown agent definitions with tool sets, models and prompts. | `loadAgents` |
| F047 | Hooks | Lifecycle shell hooks with matchers, JSON context and block-on-exit-2. | `runHooks` |
| F048 | MCP client setup | Adds, starts, lists and removes MCP servers with live status. | `addMcp`, `startMcp` |
| F049 | Plugins | Install and inspect plugin bundles (commands, agents, hooks, skills, MCP) from a curated catalogue of real upstream packs, importing Ultron, Claude Code, Cursor, Codex, opencode and Agent Skills formats. | `loadPlugin` |
| F050 | Layered settings | Merges defaults, user, project and local settings with provenance. | `loadSettings` |
| F051 | Output styles | Named prompt snippets that change response tone, with custom styles. | `setStyle` |
| F052 | Status line | Built-in or command-driven footer with model, mode, tokens, cost and git branch. | `renderStatus` |
| F053 | Keybindings | Rebindable action map with conflict detection and defaults. | `loadKeys` |
| F054 | Project memory | Reads and edits ULTRON.md/AGENTS.md memory that is injected into the system prompt. | `loadMemory`, `editMemory` |
| F055 | Saved chats and resume | JSONL session persistence with list, search, resume, clear and delete. | `saveSession`, `resumeSession` |
| F056 | Checkpoints and rewind | Copies files before edits and restores them from a checkpoint. | `snapshot`, `rewind` |
| F057 | Export chat | Exports transcripts as markdown, JSON or HTML. | `exportSession` |
| F058 | Git integration | Status, diff, branch and commit via background git commands. | `gitStatus`, `gitDiff`, `gitCommit`, `gitBranch` |
| F059 | Changes panel | Baseline snapshots, per-file diff hunks and accept/revert actions. | `renderChanges` |
| F060 | Terminal panel | Persistent shell tabs with write/read/close and streamed output. | `openTerminal` |
| F061 | Notifications | Desktop turn-complete notifications with history and an event fallback. | `notify` |
| F062 | Codex-style sandbox levels | read-only / workspace / full policies gating writes, shell, network and paths. | `setSandbox` |
| F063 | Patch tool | Applies unified diff sections to one or many files and reports per-file hunks. | `toolPatch` |
| F064 | Agents.md reading | Reads AGENTS.md/CLAUDE.md instructions from project, ancestor and user scopes into the prompt. | `loadAgentsMd` |
| F065 | Build and Plan agents | Switchable build/plan agent presets where plan mode refuses every mutating tool. | `setAgent` |
| F066 | Custom providers | Adds any OpenAI-compatible endpoint with its own encrypted key, models, chat call and desktop voice transcription. | `addProvider`, `chatWithProvider`, `transcribeAudio` |
| F067 | Reasoning display | Separates reasoning_content/thinking deltas from answer text and renders a collapsible block. | `renderThinking` |
| F068 | Cache-friendly prompts | Splits prompts into a stable hashed prefix and a volatile tail so provider prompt caches stay warm. | `stablePrefix`, `buildTurn` |
| F069 | Sidebar and sessions UI | Session index rendered as a searchable, day-grouped sidebar with active and new-chat states. | `renderSidebar` |
| F070 | Chat pane markdown | Own markdown renderer: headings, lists, quotes, inline styles and fenced code blocks with copy buttons. | `renderMarkdown` |
| F071 | Prompt box | Multiline composer with attach/mode/model/send controls and arrow-key prompt history recall. | `renderPrompt` |
| F072 | File mentions | Fuzzy @-mention search over the workspace file index with insertion and trigger detection. | `mentionFiles` |
| F073 | Image paste | Stores clipboard images as attachments with dimensions, thumbnails and cleanup. | `pasteImage` |
| F074 | Tool call cards | Collapsible tool cards with running/done/error status, args summary, duration and output. | `renderToolCard` |
| F075 | Todo display | Checklist panel with progress bar, per-item toggles and live todo state. | `renderTodos` |
| F076 | Slash autocomplete | Filtered /command menu merging built-ins with custom commands, plus completion insertion. | `slashMenu` |
| F077 | Preview panel | Sandboxed iframe preview for local pages and URLs with reload, external open and close. | `openPreview` |
| F078 | Settings screen | Tabbed settings (general, models, rules, MCP, hooks, keys, about) with persisted edits. | `renderSettings` |
| F079 | Themes | Dark and light themes as CSS variable sets with toggle and contrast checks. | `setTheme` |
| F080 | Layout CSS | One stylesheet contract: tokens, grid regions, responsive collapse and variable-driven resizing. | `layoutCss` |
| F081 | Fast start | Critical-first bootstrap with lazily registered panels and a 2 s first-paint budget. | `lazyLoad`, `startApp` |
| F082 | Parallel tools | Promise-based concurrent tool execution with a concurrency cap, timing and speedup stats. | `runParallel` |
| F083 | Self-check harness | Runs feature self-tests, writes report/errors/timing/memory/screenshot evidence under checks/. | `selfCheck` |
| F084 | Name and icon | Ultron product identity with its own SVG icon and a guard against Anthropic/Claude marks. | `brand` |
| F085 | Installer and shortcut | Installs a launcher desktop entry, copies the icon and verifies the shortcut. | `installApp` |
| F086 | Visual comparison | Decodes PNG screenshots, scores pixel similarity and reports diff regions for REA-driven visual fixes. | `compareShots` |
| F087 | Version saves | Commits and tags the repo after a feature passes, with a manifest fallback outside git. | `saveVersion` |
| F088 | Step log | Append-only LOG.md trail with feature tags, status, timestamps, tail and search. | `logStep` |
| F089 | End-to-end sweep | Runs every feature self-test, writes CHECKLIST.md with ticks/crosses and lists any failures. | `runAllTests`, `writeChecklist` |
| F090 | Agentic workflows | Task-aware team of agents and sub-agents with a model per task (planning, research, coding, testing, review, docs, photos), sequential or parallel runs, saved workflows. | `listTaskModels`, `setTaskModel`, `planWorkflow`, `runWorkflow`, `delegate` |
| F091 | File viewer | Opens workspace files with Markdown/HTML rendering, text preview, image bytes, binary and path guards. | `openFile`, `classifyFile` |
| F092 | Config file | Loads `ultron.config.json` / `opencode.json` / `.ultron/config.json`, deep-merges them, supports JSONC and `{env:VAR}` and imports configured providers. | `loadConfig`, `configPaths` |
| F093 | Artifact library | Per-chat index of files the agent created or changed, with search, type filters, archive/restore, bulk deletion and new-file creation. | `recordArtifact`, `listArtifacts` |
| F094 | View sessions and tool profiles | Keeps Chat and Code on separate live sessions and gives each surface its own tool allowlist and system prompt guidance. | `profileFor`, `toolsFor`, `promptFor` |
| F095 | Local voice transcription | Records with MediaRecorder, decodes through ffmpeg to 16 kHz mono and transcribes with Whisper (transformers.js ONNX) on the machine; models cache under `~/.ultron/models` and audio is never uploaded. | `status`, `transcribeLocal`, `prepare`, `setModel` |
| F096 | Cross-session messages | Queues `@session-name` notes between Code sessions, rejects self-sends, keeps queues bounded and drains each target inbox when that session opens. | `send`, `pending`, `drain` |
| F097 | Interface languages | Ships an audited shell dictionary for English, Arabic, Spanish, French, German, Portuguese, Russian, Hindi, Chinese and Japanese, including localized slash-command names that double as aliases; Arabic flips the document to RTL and every language falls back to English for missing strings. | `status`, `dictionary`, `translate`, `languageInfo`, `commandDescriptions`, `commandNames` |
| F099 | Data reset | Previews and erases chats, projects, artifacts, checkpoints, caches and settings under `~/.ultron`, keeping API keys and downloaded models by default while never touching the project workspace. | `inventory`, `reset` |
| F100 | Chat auto-compaction | Replaces older turns with a short summary when the context passes a token budget, keeping the visible conversation and the saved session complete while cutting per-turn cost. | `status`, `configure`, `maybeCompact`, `estimate`, `resetStats` |
| F101 | Provider catalogue | Reads the OpenCode provider catalogue (`models.dev`) — 300+ hosted providers — and adds any one as a configured provider with its endpoint, key environment variables and full model list, mapping each entry to a supported protocol. | `loadCatalog`, `listCatalogProviders`, `catalogProvider`, `addCatalogProvider` |
| F102 | Claude Code marketplace | Browses a Claude Code marketplace manifest (`marketplace.json`) of many plugins and skills and installs any entry from a git URL, a repository subdirectory or a folder inside the marketplace, as a plugin bundle or as loose skills. | `listMarketplaces`, `addMarketplace`, `browseMarketplace`, `installMarketplaceItem`, `removeMarketplace` |

## Desktop UI surfaces

| Surface | What you can do |
|---------|-----------------|
| Sidebar | New chat, day-grouped session list, live search, active-chat highlight, settings entry |
| Top bar | Toggle sidebar, branch chip, feature count, agent chip (build/plan), permission mode chip (Ask / Approve / Accept edits / Full access / Plan), model picker, panel toggle, terminal toggle, export, theme toggle, settings, feature coverage |
| Chat pane | Streaming-style assistant bubbles, own markdown renderer (headings, lists, quotes, inline styles, fenced code with copy buttons), tool cards, todo checklist, system notes and errors |
| Composer | Multiline prompt, Enter to send / Shift+Enter newline, history recall with ↑, file attach, image paste/drop, attachment chips, Send/Stop |
| Autocomplete | `/` command menu (built-ins + custom commands), `@` fuzzy file mentions; arrow keys + Enter/Tab/Escape |
| Changes panel | Baseline snapshot, per-file added/removed counts, reset baseline, refresh, accept, revert |
| Preview panel | Local file or http(s) URL in a sandboxed iframe, reload, external open, close |
| Terminal | Persistent bash session, streamed output, clear, close (`Ctrl+``) |
| Settings | General, models, **Agent models**, rules, MCP, hooks, keys, about and **Appearance** (color scheme, accent, interface layout, density, font size, chat width, radius, serif replies, transitions, reduced motion); key add/delete; custom OpenAI-compatible provider add |
| Agent models | One model per task — planning, research, coding, testing, review, docs, photos — with the agent and tool grant each task gets; unset tasks inherit the conversation model; saved workflows listed below |
| Dialogs | Tool approval (allow once / always / deny), ask-question with choices, plan approval, feature coverage + self-check runner |
| Themes | Dark and light palettes applied as CSS variables; persisted between launches |
| Routines | Create, edit, pause, run and delete prompt routines stored in layered settings; repeat hourly, daily, weekdays, weekly, monthly or yearly (a renderer scheduler checks every 15 s while the app is open and rolls missed runs forward); select several rows and bulk-delete them with a confirmation |
| Customize | Cards that jump to Appearance, models, rules, MCP, hooks and keys |
| Startup | Animated Ultron splash with phase text, progress and a failsafe timeout |

## Desktop shell (Claude Desktop parity)

The window is a warm, Claude Code Desktop-style workspace modelled on
`claude-desktop-clone-v7.html`.

- **Sidebar** — window menu, collapse, back/forward, Chat ⇄ Code segmented control,
  New session, Routines, Customize, Projects, Groups (create/choose, expand; hidden
  while empty), collapsible Pinned chats, searchable day-grouped Recents,
  feature-coverage banner and profile footer. The active chat shows in Recents
  immediately, even before it is persisted.
- **Two sidebar panels** — a chat body and a code body; chat is the main panel and the
  default at start. The segmented control and Ctrl+1 / Ctrl+2 switch `data-sidebar`.
- **Chat actions** — a hover `⋯` button and a right-click menu on every chat row:
  Open in new window, Pin (P), Rename (R), Add to project ›, Move to group › and
  Delete (D, danger). The project/group entries open flyout submenus with existing
  targets plus "+ New project…" / "+ New group…".
- **Project actions** — a `⋯` menu on every project row: Pin, Edit (rename + folder),
  Section › (flyout plus "+ New section…"), Open in File Manager, New chat in project,
  Archive chats and Remove project. Pinned projects sort first, archived projects dim,
  and a folder icon precedes the project name (the old directory subline is removed).
- **Open in new window** — `ultron:open-session-window` opens a second window that
  loads `index.html?session=<id>` and resumes that chat.
- **Per-tab windows** — `ultron:open-tool-window` opens any tab (chat, code, artifacts,
  changes, inbox, terminal, search, projects, routines, customize, settings, usage) in
  its own window by loading `index.html?view=<name>`.
- **Alerts** — bottom-right alert cards with a severity icon, title, body, action
  buttons and dismiss `✕`; raised by startup module-count checks and self-check runs.
- **Menus** — popovers flip above their anchor when space below is short and clamp to
  the viewport, keeping footer/row menus visible. Items support icons, shortcut hints,
  danger styling, separators and nested flyout submenus.
- **Top bar** — session heading with actions, Artifacts pill (live workspace file
  count), agent/permission chips, model picker, terminal, dock toggle, Features,
  Export, theme and Settings. The Search magnifier is removed (search lives in the
  sidebar and the Ctrl+K palette).
- **Composer** — `+` menu, extended thinking, attachments, slash/mention
  autocomplete and Stop; replies stream into the transcript before tool cards and
  artifact cards for the turn.
- **Right dock** — Artifacts browser/reader, Changes, Preview and Inbox.
- **Appearance** — five skins (charcoal default, alabaster, midnight, parchment,
  obsidian), five accents, four layouts (sidebar, topbar, inbox, focus), density,
  font size, chat width, radius, serif replies, transitions and reduced motion.
  Applied as CSS variables on `documentElement` and persisted via `F078.saveSetting`
  under `appearance*`/`layoutMode` keys.
- **Responsive** — 1280 / 1000 / 760 / 560 px breakpoints; the sidebar is an overlay
  below 760 px, opened from an explicit button and closed by a scrim click.
- **Searchable model menu** — type-to-filter model picker with keyboard navigation;
  the menu is viewport-positioned outside clipped top-bar containers.
- **Usage dashboard** — request/token/cached-token/output/estimated-cost totals and
  per-provider/per-model breakdown; renderer-local data persists in localStorage.
- **Browser dock** — tabs, back/forward/reload, URL entry, inspect, float, split and
  fullscreen controls. The embedded iframe cannot display sites that block framing.
- **Ctrl+K search palette** — searchable actions, sessions, projects and workspace
  artifacts with category filters and keyboard selection.
- **Incognito chat** — separate ephemeral composer/transcript, omitted from session
  persistence and search; the regular welcome and composer are hidden while active.
- **Resizable panels** — drag handles for sidebar, right dock and terminal with saved
  dimensions.
- **Extended settings** — provider test/add/delete, Usage, Connectors, Skills, Plugins,
  privacy, notifications, wellbeing and related product settings tabs.
- **Theming details** — narrow Claude-style scrollbars across shell panels and menus;
  every hover/active surface carries a matching border radius.
- **System tray** — themed tray icon (dark-plate and light-plate variants with a solid
  background, swapped on `nativeTheme` change; macOS keeps the template), Show/Hide,
  New chat, a Recent-chats submenu driven by `ultron:tray-chats`, Run self-check and
  Quit.
- **Contrast tooling** — `node tools/contrast.js` audits all themed pairs; 70/70 pass
  at WCAG 2.1 targets with a 60:30:10 neutral/secondary/accent split.

Keyboard shortcuts: `Ctrl+B` sidebar, `Ctrl+Shift+B` right panel, `Ctrl+,` settings, `Ctrl+K` search,
`Ctrl+``` terminal, `Esc` closes menus/dialogs, `Enter` sends, `Shift+Enter` newline.

## CLI

```bash
npm start                          # desktop app
node bin/ultron.js                 # interactive REPL (TTY)
node bin/ultron.js chat            # interactive REPL
node bin/ultron.js -p "question"   # one-shot prompt
node bin/ultron.js -p "q" --output-format json
node bin/ultron.js -p "q" --output-format stream-json
node bin/ultron.js features        # list every discovered feature module
node bin/ultron.js models          # provider/model catalogue
node bin/ultron.js sessions        # saved chats (list, show <id>, remove <id>)
node bin/ultron.js -c -p "go on"   # continue the most recent chat
node bin/ultron.js -p "q" --session-id review-1 --title "Review"
node bin/ultron.js doctor          # environment health check (JSON with --output-format json)
node bin/ultron.js test --feature F066  # run one feature self-test
node bin/ultron.js sessions --help # per-command options
node bin/ultron.js selfcheck       # self-check harness with checks/ artifacts
node bin/ultron.js install         # Linux desktop shortcut + icon
node bin/ultron.js --help
echo "prompt" | node bin/ultron.js # piped stdin
```

Prompt flags follow Claude Code and opencode where they overlap: `-m/--model`,
`-c/--continue`, `-r/--resume [id]`, `--session-id`, `--fork-session`,
`--permission-mode`, `--dangerously-skip-permissions`, `--add-dir` (repeatable),
`--allowed-tools`, `--disallowed-tools`, `--system-prompt`,
`--append-system-prompt`, `-f/--file` (repeatable), `--agent`, `--style`,
`--skill`, `--sandbox`, `--cwd`, `--max-turns`, `-n/--title`, `--settings`,
`--no-session-persistence`, `--offline`, `--verbose`, `--output-format`.

Every command documents its own options: `ultron <command> --help` or
`ultron help <command>`. `sessions` gained `list | show | remove` with
`--limit`/`--id`; `usage` gained `--reset`; `test` gained `--feature`.

Slash commands in both UI and CLI: `/help`, `/clear`, `/compact`, `/model`, `/cost`,
`/init`, `/resume`, `/review`, `/config`, `/permissions`, `/memory`, `/mcp`, `/agents`,
`/hooks`, `/doctor`, `/status`, `/export` (plus any file in the custom commands folder).

## Models and providers

Built-in adapters: Gemini, OpenRouter, NVIDIA, a real Claude Code CLI bridge, and an
offline local model used by tests. Any OpenAI-compatible endpoint can be added in
Settings → Models (base URL, model id, API key); keys are stored per provider and
masked in every list. Provider keys can also be stored in Settings → Keys for
Gemini, OpenRouter and NVIDIA.

## Permission and sandbox model

- Modes: `ask` (Ask for approval), `auto` (Approve for me), `accept-edits`
  (Accept edits), `bypass` (Full access), `plan` (Plan mode, read-only).
- Allow/deny pattern rules are checked before the mode; deny wins.
- Sandbox levels: `read-only`, `workspace`, `full`; paths outside the project are
  rejected unless the sandbox allows them.
- Plan mode blocks every mutating tool until a plan is approved.
- Approval requests pause the call and resolve through the dialog.

## Data

| Path | Contents |
|------|----------|
| `~/.ultron/sessions/*.jsonl` | saved chats |
| `~/.ultron/keys.json` + `.keysalt` | encrypted provider keys (0600) |
| `~/.ultron/checkpoints/` | rewind snapshots |
| `~/.ultron/exports/` | markdown/JSON/HTML chat exports |
| `~/.ultron/pasted/` | pasted images |
| `~/.ultron/changes-baseline/` | changes-panel baseline |
| `checks/features-report.json` | verification-bot output |
| `checks/selfcheck/` | report, errors, timing, memory and screenshot evidence |
| `checks/ui-probe/` | Electron shell probe screenshots and `result.json` evidence |
| `CHECKLIST.md` | generated feature + function pass/fail checklist |
| `LOG.md` | append-only build/verification log |

## Verification

```bash
node tools/verify.js                 # full run, writes checks/features-report.json
node tools/verify.js --feature F001  # one feature
node tools/verify.js --json          # machine-readable summary
node bin/ultron.js test              # the same feature self-tests from the CLI
npm run selfcheck                    # F083 harness, writes checks/selfcheck/*
```

Evidence produced by the last run is summarized in `CHECKLIST.md` and
`checks/features-report.json`. Known gaps and honest limitations are listed in
`Failures.md`.

## Shell data (updated 2026-11-14)

| File | Purpose |
|---|---|
| `~/.ultron/memory.json` | long-term user facts injected as a system preamble for every model |
| `~/.ultron/providers.json` (store) | custom provider endpoints: id, name, **protocol** (openai / anthropic / gemini), base URL, models, key name |
| `~/.ultron/keys.json` + `.keysalt` | encrypted keys incl. `nvidia` and `provider:<id>` entries |

## Provider protocol coverage (F066)

| Protocol | Endpoint | Auth | Notes |
|---|---|---|---|
| openai | `{base}/chat/completions` | Bearer | OpenAI, NVIDIA NIM, Groq, Together, Mistral, DeepSeek, xAI, Ollama, vLLM |
| anthropic | `{base}/messages` | `x-api-key` + `anthropic-version` | top-level system, content blocks, stop_reason |
| gemini | `{base}/models/{model}:generateContent` | `x-goog-api-key` | contents[].parts[], systemInstruction, usageMetadata |

Model ids: `providerId:model`; F001 routes them to F066 which applies the stored
protocol. Failures are strict: a broken provider/key surfaces as an error bubble
instead of a simulated local reply.

## Live NVIDIA verification (this machine)

- Key stored in `~/.ultron/keys.json` (masked `nvap...RhMu`-style).
- Model: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (the only entitled one;
  others return HTTP 404).
- In-app turn with a dropped text attachment: reply read the document and the
  user-memory preamble (907 tok, status bar shows real usage).
- Bogus model → clean `NVIDIA HTTP 404` error (no fake fallback).

## Mobile app and web app (2026-11-16)

Two extra shells run the same models and tools without reimplementing features:

- **Mobile (`mobile/`)** — Capacitor 8 + Vite app for Android and iOS. Paired, it
  streams turns from the desktop over the LAN bridge (same models, memory,
  workspace and tools); unpaired, it can call providers directly with device
  keys. Chats, the session index, settings and keys are stored in SQLite
  (`ultron.db`) on device, with a one-time import from Preferences and a browser
  `localStorage` fallback. The display version is single-sourced from
  `mobile/package.json` (Vite injects `__APP_VERSION__`; Gradle reads it and
  accepts `-PultronVersionName`/`-PultronVersionCode`; Xcode uses
  `MARKETING_VERSION`). Tests: `npm run verify` (18/18) and `npm run smoke`
  (7/7). Android APK/AAB build locally; the iOS IPA is produced by
  `.github/workflows/mobile-ios.yml` on a macOS runner. See `mobile/README.md`.
- **Web app (`web/server.js`)** — serves `index.html` plus the shell assets to a
  browser and exposes the same **feature registry** (104 modules today) over JSON and SSE
  (`js/web-adapter.js` supplies `window.ultron`). `Settings → Web app` starts,
  stops and configures it in-process via `js/web-host.js` (enable on launch,
  port, LAN access with a password, copy/open the address); `npm run web` runs it
  standalone. Loopback-only by default, per-run CSRF token, static allowlist, and
  passwords in the encrypted key store. Test: `npm run web:check` (15/15).
- **CLI builds** — `node tools/cli-build.js` compiles standalone `ultron`
  executables with `@yao-pkg/pkg` (Node 24 targets) for Linux x64, Windows x64
  and macOS arm64/x64. The staging build embeds only the runtime tree, so the
  binaries need no Node install. `npm run cli:package:linux`
  (`packaging/cli/build-linux.sh`) turns the Linux binary into
  `.deb`/`.rpm`/`.AppImage`/`.tar.xz` plus `SHA256SUMS-linux`. CI:
  `.github/workflows/cli.yml`.
- **Desktop installers** — `npm run dist:linux|win|mac` (electron-builder) writes
  to `release/`: Linux AppImage/deb/rpm/tar.xz, Windows NSIS `.exe` + `.msi` +
  zip, macOS dmg + zip for x64 and arm64. Separate workflows
  (`.github/workflows/desktop-{windows,mac,linux}.yml`) build each platform on
  GitHub runners (unsigned unless signing secrets are set).
- **Website version** — `npm run web:package` produces
  `release-web/ultron-web-<version>.tar.gz|.zip` with the shell and
  `web/server.js` only, and `web/Dockerfile` packages the same tree for
  `docker run` (password mandatory; `/data` volume for keys and chats;
  `/workspace` defaults the project folder). `.github/workflows/web.yml`
  smoke-tests both and pushes `ghcr.io/<owner>/ultron-web` on `v*` tags.
  Deployment notes: `web/README.md`.
- **Desktop controls** — `Settings → Mobile` manages the LAN bridge (pairing
  code, devices, policy); `Settings → Web app` manages the browser server.

