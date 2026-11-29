# Features.md

Source list for agents. Order of work: by Part, then ID. Update State only after a check passes.

Scope: Claude Code desktop and CLI, Codex CLI, OpenCode, DeepSeek-style harness. Marks in SPEC.md show how sure each item is.

## Product goals

1. Complete Claude Code style harness: everything the engine does, same behavior.
2. The Code view of the desktop app around it.
3. At least 96% visual match: layout, panels, sizes, flow. Layout lives in one CSS file.
4. Runs on own Gemini, OpenRouter and NVIDIA keys from a Keys screen, any model. Can also run the real Claude Code. Can add any Model with it's name and API key.
    - Gemini key: https://aistudio.google.com/apikey
    - OpenRouter key: https://openrouter.ai/keys
    - NVIDIA key: https://build.nvidia.com (API keys under account settings)
    - Real Claude Code key: https://console.anthropic.com/settings/keys
    - Links are from memory, not checked here.
5. Fast: window opens under 2 s, reply words show on arrival.
6. Own name (Vision) and icon. No Claude or Anthropic name or logo.

## Features

States: Pending | Progress | Done

| ID   | Part | Feature                    | Functions                                  | State   |
| ---- | ---- | -------------------------- | ------------------------------------------ | ------- |
| F001 | 1    | Agent loop                 | runTurn, callModel, runTools, appendResult | Done    |
| F002 | 1    | Streaming output           | streamTokens, renderDelta                  | Done |
| F003 | 1    | Gemini adapter             | geminiChat, geminiModels                   | Done |
| F004 | 1    | OpenRouter adapter         | orChat, orModels                           | Done |
| F005 | 1    | NVIDIA adapter             | nvChat, nvModels                           | Done |
| F006 | 1    | Real Claude Code option    | spawnClaudeCode, bridgeEvents              | Done |
| F007 | 1    | Model picker               | listModels, setModel                       | Done |
| F008 | 1    | System prompt builder      | buildSystemPrompt                          | Done |
| F009 | 1    | Context management         | countTokens, compactHistory                | Done |
| F010 | 1    | Token and cost counter     | trackUsage                                 | Done |
| F011 | 1    | Retry and backoff          | withRetry                                  | Done |
| F012 | 1    | Cancel turn                | abortTurn                                  | Done |
| F013 | 1    | Read tool                  | toolRead                                   | Done |
| F014 | 1    | Write tool                 | toolWrite                                  | Done |
| F015 | 1    | Edit tool                  | toolEdit                                   | Done |
| F016 | 1    | MultiEdit tool             | toolMultiEdit                              | Done |
| F017 | 1    | Glob tool                  | toolGlob                                   | Done |
| F018 | 1    | Grep tool                  | toolGrep                                   | Done |
| F019 | 1    | Bash tool                  | toolBash                                   | Done |
| F020 | 1    | Background shell           | bashBg, bashOutput, bashKill               | Done |
| F021 | 1    | WebFetch tool              | toolWebFetch                               | Done |
| F022 | 1    | WebSearch tool             | toolWebSearch                              | Done |
| F023 | 1    | Todo tool                  | toolTodo                                   | Done |
| F024 | 1    | Subagent tool              | toolTask, runSubagent                      | Done |
| F025 | 1    | Notebook edit tool         | toolNotebookEdit                           | Done |
| F026 | 1    | Ask-question tool          | toolAsk                                    | Done |
| F027 | 1    | Plan-mode exit tool        | toolExitPlan                               | Done |
| F028 | 1    | Image read                 | readImage                                  | Done |
| F029 | 1    | PDF read                   | readPdf                                    | Done |
| F030 | 1    | MCP tools                  | mcpListTools, mcpCall                      | Done |
| F031 | 1    | Skill tool                 | toolSkill                                  | Done |
| F032 | 1    | Worktree tool              | toolWorktree                               | Done |
| F033 | 1    | Diagnostics tool           | toolDiagnostics                            | Done |
| F034 | 1    | CLI mode                   | cliMain, parseArgs                         | Done |
| F035 | 1    | Piped input                | readStdin                                  | Done |
| F036 | 1    | JSON output modes          | emitJson, emitStream                       | Done |
| F037 | 1    | Keys store                 | saveKey, loadKey, maskKey                  | Done |
| F038 | 1    | Basic window               | createWindow                               | Done |
| F039 | 2    | Permission modes           | setMode, checkPerm                         | Done |
| F040 | 2    | Allow and deny rules       | matchRule, saveRule                        | Done |
| F041 | 2    | Approval dialog            | askApproval                                | Done |
| F042 | 2    | Path sandbox               | resolveInRoot                              | Done |
| F043 | 2    | Slash commands built in    | runSlash                                   | Done |
| F044 | 2    | Custom slash commands      | loadCommands                               | Done |
| F045 | 2    | Skills                     | loadSkills, installSkillPreset, listSkillPresets, importSkills | Done |
| F046 | 2    | Subagent definitions       | loadAgents                                 | Done |
| F047 | 2    | Hooks                      | runHooks                                   | Done |
| F048 | 2    | MCP client setup           | addMcp, startMcp                           | Done |
| F049 | 2    | Plugins                    | loadPlugin, installPlugin, installPreset, listPresets, inspectPlugin | Done |
| F050 | 2    | Layered settings           | loadSettings                               | Done |
| F051 | 2    | Output styles              | setStyle                                   | Done |
| F052 | 2    | Status line                | renderStatus                               | Done |
| F053 | 2    | Keybindings                | loadKeys                                   | Done |
| F054 | 2    | Project memory             | loadMemory, editMemory                     | Done |
| F055 | 2    | Saved chats and resume     | saveSession, resumeSession                 | Done |
| F056 | 2    | Checkpoints and rewind     | snapshot, rewind                           | Done |
| F057 | 2    | Export chat                | exportSession                              | Done |
| F058 | 2    | Git integration            | gitStatus, gitDiff, gitCommit, gitBranch   | Done |
| F059 | 2    | Changes panel              | renderChanges                              | Done |
| F060 | 2    | Terminal panel             | openTerminal                               | Done |
| F061 | 2    | Notifications              | notify                                     | Done |
| F062 | 2    | Codex-style sandbox levels | setSandbox                                 | Done |
| F063 | 2    | Patch tool                 | toolPatch                                  | Done |
| F064 | 2    | Agents.md reading          | loadAgentsMd                               | Done |
| F065 | 2    | Build and Plan agents      | setAgent                                   | Done |
| F066 | 2    | Custom providers           | addProvider                                | Done |
| F067 | 2    | Reasoning display          | renderThinking                             | Done |
| F068 | 2    | Cache-friendly prompts     | stablePrefix                               | Done |
| F069 | 3    | Sidebar and sessions UI    | renderSidebar                              | Done |
| F070 | 3    | Chat pane markdown         | renderMarkdown                             | Done |
| F071 | 3    | Prompt box                 | renderPrompt                               | Done |
| F072 | 3    | File mentions              | mentionFiles                               | Done |
| F073 | 3    | Image paste                | pasteImage                                 | Done |
| F074 | 3    | Tool call cards            | renderToolCard                             | Done |
| F075 | 3    | Todo display               | renderTodos                                | Done |
| F076 | 3    | Slash autocomplete         | slashMenu                                  | Done |
| F077 | 3    | Preview panel              | openPreview                                | Done |
| F078 | 3    | Settings screen            | renderSettings                             | Done |
| F079 | 3    | Themes                     | setTheme                                   | Done |
| F080 | 3    | Layout CSS                 | layout.css                                 | Done |
| F081 | 3    | Fast start                 | lazyLoad                                   | Done |
| F082 | 3    | Parallel tools             | runParallel                                | Done |
| F083 | 3    | Self-check harness         | selfCheck                                  | Done |
| F084 | 3    | Name and icon              | brand                                      | Done |
| F085 | 3    | Installer and shortcut     | installApp                                 | Done |
| F086 | 3    | Visual comparison          | compareShots                               | Done |
| F087 | 3    | Version saves              | saveVersion                                | Done |
| F088 | 3    | Step log                   | logStep                                    | Done |
| F089 | 3    | End-to-end sweep           | runAllTests, writeChecklist                | Done |
| F090 | 3    | Agentic workflows          | listTaskModels, setTaskModel, planWorkflow, runWorkflow, delegate | Done |
| F091 | 3    | File viewer                | openFile, classifyFile                     | Done |
| F092 | 3    | Config file                | loadConfig, configPaths                    | Done |
| F093 | 3    | Artifact library           | recordArtifact, listArtifacts              | Done |
| F094 | 3    | View sessions and tool profiles | profileFor, toolsFor, promptFor      | Done |
| F095 | 3    | Local voice transcription  | status, transcribeLocal, prepare, setModel | Done |
| F096 | 3    | Cross-session messages     | send, pending, drain                       | Done |
| F097 | 3    | Interface languages        | status, dictionary, translate, languageInfo, commandDescriptions, commandNames | Done |
| F099 | 3    | Data reset                 | inventory, reset                           | Done |
| F100 | 3    | Chat auto-compaction       | status, configure, maybeCompact, estimate, resetStats | Done |
| F101 | 2    | Provider catalogue         | loadCatalog, listCatalogProviders, catalogProvider, addCatalogProvider | Done |
| F102 | 2    | Claude Code marketplace    | listMarketplaces, addMarketplace, browseMarketplace, installMarketplaceItem, removeMarketplace | Done |

CLI options follow Claude Code and opencode where they overlap: `-c/--continue`,
`-r/--resume [id]`, `--session-id`, `--fork-session`, `--add-dir`, `--allowed-tools`,
`--disallowed-tools`, `--system-prompt`, `--append-system-prompt`, `-f/--file`,
`--permission-mode`, `--dangerously-skip-permissions`, `--settings`, `--title`,
`--no-session-persistence`, `--verbose`. Commands document their own flags with
`ultron <command> --help`; `sessions` lists/shows/removes chats, `usage --reset`
clears counters and `test --feature FNNN` runs one self-test.

---

## Desktop shell (Claude Desktop parity)

Historical shell probe: **2026-11-17** · `node tools/verify.js` → `89 features passed, 0 failed ·
333/333 functions passed, 0 load errors`. Current verification: **104 features, 438 functions**. Every state above remains **Done**. The
interface pass below is shell code, not new feature modules. The registry derives its
expected count from the `js/features/FNNN-*.js` files it discovers, so adding or
removing a module needs no hard-coded total.

- **Reference match** — warm charcoal/alabaster workspace modelled on
  `claude-desktop-clone-v7.html`: window-nav sidebar (menu, collapse, back/forward,
  Chat ⇄ Code segmented control), New session / Routines / Customize, Projects,
  Groups, collapsible Pinned, searchable Recents, feature-coverage banner and profile
  footer. The active new chat appears in Recents before its first message is saved.
- **Two sidebar panels** — chat (main, default at start) and code bodies; the
  segmented control and Ctrl+1 / Ctrl+2 switch `data-sidebar`. Chat headers use
  trailing chevrons (`Pinned ›`, `Chats and tasks ⌄`). A chat with no title of its
  own lists as "Untitled chat · 14:32" (a short stamp from its last save), not as a
  raw session id, so untitled rows stay readable and distinguishable.
- **Chat actions** — hover `⋯` and right-click menus match the Claude reference:
  Open in new window, Pin (P), Rename (R), Add to project ›, Move to group › and
  Delete (D, danger). Project/group entries open flyout submenus with existing targets
  plus create-new entries. New windows boot into `index.html?session=<id>`.
- **Project actions** — Pin, Edit (rename + folder), Section › (flyout + new section),
  Open in File Manager, New chat in project, Archive chats and Remove project. Pinned
  projects sort first, archived projects dim, and a folder icon precedes each project
  name with the old directory subline removed.
- **Alerts** — bottom-right alert cards (severity icon, title, body, action buttons,
  dismiss `✕`) for startup module-count problems and self-check results.
- **Changes panel** — working tree vs a snapshot baseline, with Accept/Revert. The
  snapshot prunes generated trees (`node_modules`, `target`, `dist`, `build`, caches…)
  and skips files over 1 MiB, so a big checkout costs seconds not gigabytes; a
  self-check preserves the existing baseline, and a capped list says how many rows are
  hidden.
- **Per-tab windows** — Main menu → New window opens any tab (session, code, artifacts,
  changes, inbox, terminal, search, projects, routines, customize, settings, usage) as
  its own window via `?view=<name>` + `ultron:open-tool-window`.
- **System tray** — themed light/dark tray icons with a solid background and a
  Recent-chats submenu refreshed from the session index (an unnamed chat reads
  "Untitled chat" instead of its raw id); closing hides to the tray with a one-time
  "still running" notice, and a second launch raises the hidden window instead of
  starting a duplicate instance.
- **Fixes** — the Appearance settings tab now keeps the full tab strip (extra tabs no
  longer disappear), footer/row popovers flip above their anchor instead of clipping
  off-screen, every hover/active surface carries a border radius, and the top-bar
  Search magnifier is removed.
- **Top bar** — session heading with actions menu, Artifacts pill, agent/mode chips,
  model selector, terminal, panel, Features, Export, theme and settings buttons.
- **Composer** — floating rounded composer with a `+` menu (upload files,
  add to project, skills, connectors, design system, plugins, web-search and
  memory toggles) whose rows open hover/focus flyouts; `@` opens a Skills and
  Files menu, `!command` runs a shell command in the chat, and extended-thinking
  pill, permission/agent chips, Enter-to-send and streaming reply stay put.
  Voice input uses the browser speech service on the web and, in the desktop
  build, records a clip and transcribes it through the configured
  OpenAI-compatible or Gemini provider (mic again stops, Esc cancels).
- **Views** — Chat and Code share one transcript; Code adds the repository header.
  Routines and Customize are first-class subpages. Customize opens with every
  accordion (MCP, skills, plugins, commands, agents) collapsed, and design
  systems can be created there or marked from any chat's actions menu, then
  reused from the composer's Design system flyout. The editor covers identity,
  a six-colour palette, type pairing and scale, radius/borders/shadows, density
  and width, icon/imagery/motion/surface styles, voice and guidelines, with a
  live preview; a manager lists, searches, duplicates, deletes and clears the
  active system (also via “No design system” in the flyout and the composer
  chip), so a chat can run with no system at all. Routines support
  hourly/daily/weekdays/weekly/monthly/yearly repeats and a confirmed
  multi-select bulk delete; the scheduler ticks while the app is open and rolls
  missed runs forward instead of firing them at launch.
- **Right dock** — Artifacts file browser/reader, Changes, Preview and Inbox
  (notifications + session todos + quick actions).
- **Appearance tab** — a new settings tab after About: 5 color schemes
  (charcoal, alabaster, midnight, parchment, obsidian), 5 accents, 4 interface
  layouts (side tab, top tab, inbox, focus), density, font size, chat width, radius,
  serif replies, transitions and reduced motion. Values persist through
  `F078.saveSetting` and apply immediately as document CSS variables.
- **Startup loader** — animated Ultron emblem, phase text and progress bar with a
  hard failsafe so a dead bridge can never trap the user behind the splash.
- **Responsive** — 1280 / 1000 / 760 / 560 breakpoints; below 760 px the sidebar is
  a scrim-backed overlay and an explicit expand button, with no horizontal overflow.
- **Additional shell modules** — `js/searchable-select.js`, `js/usage.js`,
  `js/panel-resize.js`, `js/search.js`, `js/incognito.js`, `js/browser.js` and
  `js/settings-extra.js` add searchable selects, usage reporting, resizable panels,
  Ctrl+K search, transient incognito chat, browser dock controls and additional settings.
  They remain shell modules; the feature registry is count-agnostic.
- **Evidence** — Electron probes exercised the legacy shell and the new modules
  (`checks/ui-probe/`, 13 screenshots + `result.json`; latest focused probe in
  `/tmp/opencode/probe-out/` with `result.json` + screenshots), including appearance
  changes and the Appearance tab strip, layout modes, session pin/rename/project/
  group/search, the `⋯`/context chat menus, Open-in-new-window, resume, routines CRUD,
  customisation, autocomplete, shortcuts, export, terminal, inbox, artifact reading,
  usage/provider/settings tabs, browser controls, incognito entry/exit, panel resizing
  and searchable model filtering. The probe reports 0 renderer console errors. The
  latest focused probes (`/tmp/opencode/probe2.js`, `probe4.js`, `probe5.js`) verify the
  chat-default panels, the session menu with P/R/D shortcuts and project/group flyouts,
  the project options menu with its Section flyout, the New-window submenu, the
  self-check alert card (88/88), the `artifacts` tool window and the tray-chat bridge —
  again with 0 console errors.

## 2026-11-14 additions

- **Multi-protocol providers** — Advanced → Models & providers speaks
  OpenAI-compatible, Anthropic Messages and Google Gemini protocols; per-protocol
  hints and base-URL placeholders; custom models appear in the picker as
  `provider:model` and route through F066.
- **User memory** — Settings → User memory (add/edit/delete/clear) plus
  `/remember`, `/memory` and `/forget` composer commands; facts are stored in
  `~/.ultron/memory.json` and sent to every model as a system preamble
  (omitted in incognito).
- **Provider strictness** — non-local model errors now show as transcript errors
  instead of silently swapping in the simulated local reply; missing-key cases
  explain themselves ("NVIDIA API key is missing…").
- **Shortcut/palette fixes** — global shortcuts ignore keystrokes typed into
  inputs and auto-repeat; Escape closes the Ctrl+K palette from anywhere.
- **Small-window settings layout** — the settings nav collapses into a
  scrollable two-column grid under 760 px and never overlaps the content pane.
- **Evidence** — Electron probes (`/tmp/opencode/probe-out/`: `r01`–`r06` plus
  `01`–`15`) captured settings/memory/providers/shortcuts/search/chat, and a live
  NVIDIA turn with an attachment answered from both the document and the user
  memory (status bar 907 tok). `node tools/verify.js` 89/89; in-app self-check
  88/88 at the time (it now checks every exported function too).
- **In-app protocol verification (probe11)** — with local fake Anthropic/Gemini servers, the picker showed `provider:model` options and turns answered through the real protocol paths: Anthropic reply echoed the memory preamble and `x-api-key` header presence; Gemini reply echoed the model in `:generateContent` URL and `systemInstruction` parts. A closed OpenAI-style endpoint produced a strict red error bubble (`connect ECONNREFUSED`) instead of a simulated reply. Screenshots: `/tmp/opencode/probe-out/p11-*.png`.
- **Memory commands verified (probe12)** — `/remember`, `/memory` and `/forget <n>` work end-to-end in the composer; the user-memory preamble is provably injected on normal turns (system 551 chars at the fake Anthropic server) and provably omitted in incognito (system 0 chars). Screenshots: `/tmp/opencode/probe-out/p12-*.png`.
- **Palette fix** — Ctrl+K palette selections now actually dispatch their actions (a close-before-dispatch ordering bug in `js/search.js` made every pick a no-op).
- **Incognito privacy proven (probe14)** — incognito turns via the main composer are no longer persisted anywhere: after a marker-prompt turn, no new session file existed, prompt-history.json was byte-identical, and the marker text appeared in no file on disk. Screenshot: `/tmp/opencode/probe-out/p14-incognito-nosave.png`.
- **Project options + Claude-Desktop-style chat features (probe16)** —
  - *Project menu card*: the project ⋯ popover opens with a static header line
    ("1 chat · /home/dark/Documents/GitHub/Ultron2/sub") and the item was
    relabelled "Edit project"; a ✎ pencil button sits beside ⋯ on the project
    row (hover-visible) and opens the same edit dialog (name/folder + Choose…).
    Verified through the real `#u-add-project` create dialog. Screenshot:
    `/tmp/opencode/probe-out/p16r-project-menu-open.png`.
  - *Collapsible tool runs*: contiguous tool + artifact entries group into one
    `› 3 tool steps: glob, read · 2 files` summary; expanding it shows each
    tool card (`✓ glob {"pattern":"*.md"} 3ms`), the presented file cards with
    per-file ⬇ buttons and a `⬇ Download all` bar. Screenshots:
    `p16r-actions-visible.png`, `p16-tool-run-files.png`.
  - *Hover message actions*: every user/assistant message carries a hover
    action bar — relative timestamp ("just now"), copy ⧉ (with ✓ flash), read
    aloud 🔉 (toggles/cancels), 👍/👎 votes (mutually exclusive, per
    session+index), regenerate ⟳ on assistant and edit ✎ on user.
  - *Edit & resend*: ✎ swaps the bubble for an inline editor (Save & resend /
    Cancel, Ctrl+Enter / Escape shortcuts); resending truncates the timeline
    and state.messages back to the edited turn and starts a fresh turn —
    verified with the local simulator ("Ultron local model reply: edited prompt
    for resend check").
  - *Show more/less*: long messages (>1200 chars or >14 lines) clamp at 340 px
    with a gradient fade and a Show more / Show less toggle.
  - *Usage-limit pause*: provider 429/402/quota errors (detected in F001, which
    now surfaces the provider's own HTTP status and detail instead of the
    generic "unavailable" message) render as a pause card — "⏸ Paused when your
    usage ran out. Continue to pick up where Ultron stopped." — whose Continue
    button re-runs the exact prompt (screenshots `p16r-pause-card.png`,
    `p16r-continued.png`).
  - *Scroll to bottom*: a floating ↓ button appears when the transcript
    overflows (scrollcheck: shown:true at 618 px content / 291 px viewport) and
    smooth-scrolls back.
  - *File download*: per-file ⬇ / Download all route through a new
    `ultron:download-file` IPC (main.js) that refuses anything outside the
    workspace root (`/etc/hostname` → "Only files inside the workspace folder
    can be downloaded") and saves via the OS save dialog.
  - Implementation: `js/chat-extras.js` (shell module, `window.UltronChatExtras`)
    decorates `renderTimeline()` output; `startTurn` was extracted from the
    composer so edit-resend, regenerate and Continue share one turn path.
  - Historical evidence (2026-11-17): `node tools/verify.js` 89/89 features and 333/333 functions; screenshots
    under `/tmp/opencode/probe-out/p16*.png`. Current counts are maintained in `CHECKLIST.md`.

---

### Appendix: feature comparison — Claude Code Desktop, Codex CLI, OpenCode, DeepSeek Harness

### Claude Code Desktop (Anthropic)

#### Interface & Access
- **Graphical desktop application** with a dedicated Code tab in the Claude desktop app.
- Cloud session capability: sessions continue even when the app is closed or computer is off
- Environment selection: Local (default), Cloud, SSH, or WSL (Windows Subsystem for Linux)
- Universal builds for Intel and Apple Silicon on macOS; x64 and ARM64 on Windows

#### Permission & Control Modes (4 modes)
- **Auto**: Background AI classifier reviews actions in real-time and blocks risky operations automatically (e.g., file deletions, command execution without output). User is only prompted for ambiguous or high-impact actions.
- **Manual**: Claude proposes each individual change and waits for explicit user approval before applying any edits or running commands. User sees diffs and approval buttons for every action.
- **Accept edits**: Claude auto-accepts file edits for faster iteration loops. Changes are applied automatically with a `+N -M` indicator in the diff view for review.
- **Plan**: Claude proposes an approach and detailed plan without editing any files. Useful for large refactors, architecture changes, or when you want to review the full scope before any modifications.

#### Code Review & Diff View
- **Built-in diff view** accessible via `+N -M` indicator after Claude makes edits
- **Line-by-line review**: Users can comment on specific lines in the diff
- **Iterative revision**: Claude reads user comments and revises changes accordingly
- `/code-review` slash command to initiate self-code-review
- Diff view supports side-by-side comparison with syntax highlighting
- Real-time updates as Claude works through multi-file changes

#### Session & Workflow Management
- **Parallel sessions** from the sidebar: create multiple independent sessions for different tasks
- Sessions can run in **separate Git worktrees** for isolated branching
- **Tasks pane**: watch background tasks, subagent activity, and running commands within a session
- **Side chat**: ask follow-up questions or redirect Claude without derailing the main session
- **Scheduled tasks**: configure recurring work (daily code reviews every morning, weekly dependency audits, briefings pulling from connected tools like GitHub, Slack, Linear)
- **Pull request monitoring**: Claude Code monitors CI check results and can automatically fix failures
- **Interrupt and steer**: Click stop button to interrupt immediately, or type a correction and press Enter to send without stopping

#### Context & Contextualization
- **Model picker**: select from available models toward the right end of the prompt row; change models mid-session
- **File/context injection**: Type `@filename` in the prompt box to pull specific files into the conversation context
- **Skills and slash commands**: Type `/` or click `+` → Slash commands to browse:
  - Built-in skills: code review checklists, deployment steps, test generation, CLAUDE.md creation
  - Custom skills saved by the user
  - Plugin skills from installed plugins
- **Workspace arrangement**: drag chat, diff, terminal, file, and browser panes into custom layouts
- **Terminal** accessible via `Ctrl+`` (backtick) to run commands alongside your session
- **Preview app feature**: run your dev server in the desktop; Browser pane opens your app URL. Claude can view the running app, test endpoints, inspect logs, and iterate on what it sees
- **File browsing**: click file paths to open them in the file pane; navigate directory structure

#### Integration & Extensibility
- **Plugins**: Install plugins that add skills, agents, MCP servers, and more
- **External tool connectivity**: Connect GitHub, Slack, Linear, and other tools to bring workflow together
- **SSH sessions**: Connect to remote machines (cloud VMs, dev containers). Desktop installs Claude Code on the remote machine automatically the first time you connect
- **WSL support**: Run sessions inside a WSL 2 distribution; Claude Code, tools, and git execute on the Linux side with native paths
- **Cloud sessions**: Run sessions in the cloud that continue even if you close the app; connect external tools in cloud context
- **Parallel session scaling**: Open multiple sessions from the sidebar for multiple tasks at once

#### Enterprise Features
- Enterprise configuration options for team management
- Parallel session scaling for multiple users
- External tool connectivity at enterprise level
- Audit logging and compliance features
- Centralized model and permission management

---

### Codex CLI (OpenAI)

#### Interface & Access
- **Terminal-based coding agent** that runs locally in the user's repository directory
- Sign in with ChatGPT or other available authentication methods
- Part of broader Codex ecosystem: desktop app, web interface, IDE extension, and cloud services

#### Code Inspection & Editing
- **Code inspection**: Explorer-style view of repository files in the terminal
- **Edit files**: Claude/Codex makes direct edits to source files within the terminal
- **Run commands**: Execute local development commands (build, test, lint, etc.) within the Codex session
- **Non-interactive mode**: `codex exec` for repeatable workflows and CI pipelines; tasks run without interactive prompts
- **Checkpoint system**: Git checkpoints created before and after tasks for easy revert/rollback
- **Focused terminal loop**: One terminal loop per session for the active turn, with inspection of commands and diffs as they appear

#### Permissions & Safety
- **Sandbox policies**: Control what Codex can edit or run without asking. Configurable per-session
- **Active sandbox inspection**: View the active sandbox and writable roots before continuing
- **Permission modes**: Choose boundaries for each run (similar to Claude's Auto/Manual but with different granularity)
- **Code review functionality**: Run dedicated review against uncommitted changes, a specific commit, or base branch. Reports prioritized findings **without modifying** the working tree, so you can address risks before committing or opening a PR
- **Subagents**: Ask Codex to delegate focused work to specialized agents, then bring their findings back into the main terminal session
- **Authentication options**: Sign in with ChatGPT, or configure API keys and alternative auth methods

#### Context & Contextualization
- **Model selection** and reasoning effort configuration (e.g., `gpt-4o-mini`, `gpt-4.1`, etc.)
- **Image inputs**: Pass error screenshots, architecture diagrams, or design references with the first prompt, or paste an image into the interactive composer (`codex --image`)
- **Web search integration**: `codex --search` switches a run to live web search when a task depends on current releases, documentation, or external behavior. Search activity stays visible in the transcript
- **Personalization**: Personalize ChatGPT settings within Codex (custom instructions, preferences)
- **Session configuration**: `/status` shows current session configuration; `/model` chooses what model and reasoning effort to use

#### Extensibility & Integration
- **Skills and plugins**: Package repeatable instructions as skills, then add plugins to connect Codex to team tools and data without leaving the CLI
- **MCP servers**: Connect local or remote MCP servers, authenticate when needed, and inspect the tools available to the current session before Codex uses them
- **Cloud integration**: `codex cloud` launches a cloud chat and returns to the terminal later; browse active and completed chats, submit work to a configured environment, and apply results to local repository
- **Completion**: Generate completions for your shell, choose a syntax theme, open longer prompts in the editor configured by VISUAL or EDITOR (`codex completion`)
- **Subagent configuration**: Configure which specialized agents Codex can delegate work to

#### Other Codex Surfaces
- **Desktop app**: Coordinate projects and long-running tasks on desktop (separate from CLI; more GUI-focused)
- **Web interface**: Research, analyze, and create from browser (chatgpt.com/codex)

#### Quickstart & Navigation Commands
- `/init` - create an AGENTS.md file with instructions for Codex
- `/status` - show current session configuration
- `/permissions` - choose what Codex is allowed to do (edit files, run commands, etc.)
- `/model` - choose model and reasoning effort to use
- `/review` - review any changes and find issues (without modifying working tree)
- `codex resume` - return to a saved chat from the current repository, or search across local chats
- `codex --image` - bring visual context into the prompt (screenshots, diagrams)
- `subagents` - split up a larger investigation by delegating to specialized agents
- `codex --search` - search for current context (live web search)
- `codex cloud` - move work to Codex cloud environment
- `codex mcp` - connect external tools with MCP protocol

---

### OpenCode (anomalyco)

#### Model Support
- **200+ AI model providers** supported out of the box
- **Connect to models** via `/connect` command in the TUI (terminal UI)
- **Free models** available without creating an account (included with OpenCode)
- **Local model support**: Run your own local models (Ollama, LM Studio, etc.)
- **Popular provider connections**: OpenAI (GPT-4o, GPT-4o mini, etc.), Anthropic (Claude 3.5 Sonnet, Opus, Haiku), xAI (Grok), Google Gemini, Cohere, etc.
- **OpenCode Console**: Grants access to the best coding models with priority access
- **Existing subscription integration**: Use your ChatGPT Plus/Pro or GitHub Copilot subscriptions with OpenCode
- **Console models**: Tested and benchmarked coding models accessible via the console

#### Interface & Surfaces
- **Desktop app** (opencode.ai/desktop):
  - Sessions, tabs, diffs, built-in browser, and extensions
  - Available on macOS, Windows, and Linux
  - Native feel with responsive terminal layout; sidebar appears when enough space is available
  - Quick command summoning (list of ALL commands via Tab or shortcut)
  - Tab key to switch between two built-in agents
- **Terminal** (opencode.ai/terminal):
  - Fast terminal UI that works in any shell, editor, or remote server
  - Tab completion, syntax highlighting, cursor navigation
  - Works over SSH and in remote servers
  
#### Built-in Agents
- **Two built-in agents** switchable with the Tab key:
  - **Primary agent**: Main coding agent that handles file edits, command execution, and code generation
  - **General subagent**: For complex searches and multistep tasks; can be dispatched for focused work
- Tab key toggles focus between agents in the terminal interface
- Each agent maintains its own context and conversation history
- Agent switching enables parallel investigation of different aspects of a problem

#### Plugin & Extensibility System
- **Plugin system** to extend skills, agents, and the interface:
  - Load plugins via OpenCode configuration (`opencode config` or JSON config file)
  - Plugins can add custom commands, skills, agents, and UI extensions
  - MCP server integration through plugins
  - Community plugins discoverable via GitHub topic `opencode-plugin`
  - Creator mode: create plugins through chat conversation
- **Custom commands**: Create and save custom commands via the config or during a session
- **MCP server integration**: Connect local or remote MCP servers to add tools and data sources
- **Theme and keybinding customization**: Full control over terminal appearance and key mappings

#### Configuration & Customization
- **Config file** (`~/.config/opencode/config.json` or `~/.opencode/config/`):
  - Provider settings and connections
  - Plugin configurations
  - Theme settings (color schemes, font)
  - Keybinding mappings
  - Permission defaults
- **Theme customization**: Full control over terminal colors, syntax highlighting, cursor style
- **Keybindings**: Remap or add custom keybindings for any command or action
- **Provider configuration**: Connect and manage connections to 200+ AI model providers
- **Sandbox policy configuration**: Define what actions the agent can take automatically vs. requiring approval

#### Context & Workflow
- **Context management** and token usage tracking:
  - Real-time token count display
  - Estimated token usage per action
  - Token budget configuration per session
- **Estimated token usage tracking**: Predict how many tokens an action will consume before executing
- **Provider switching**: Seamlessly switch between different AI model providers during a session
- **Model selection**: Choose specific models for different tasks (fast vs. smart, cheap vs. expensive)
- **Session persistence**: Configuration and state preserved across restarts

#### Developer Experience
- **100% free to use** with a set of free models included (no API key required for basic functionality)
- **Open source** - full source code public on GitHub (anomalyco/opencode) under MIT License
- **Community-driven**: Anyone can file issues, submit pull requests, and extend functionality
- **Boot.dev course**: "AI Coding with OpenCode" course created in consultation with the OpenCode team (free to read/watch)
- **Extensive documentation**: Intro guide, CLI reference, providers guide, config reference, plugins guide
- **Changelog**: Release notes for every version with new features, improvements, and fixes across all surfaces (desktop, terminal)
- **Community plugins**: Extensions and integrations contributed by the community

#### Platform Support
- **Cross-platform compatibility**: 
  - Terminal UI works in any shell (bash, zsh, fish, PowerShell)
  - Same config and keybindings across platforms
- **Docker support**: Official Docker images for consistent deployment
- **Remote server support**: SSH and remote execution capabilities

---

### DeepSeek Harness (dsh)

#### Architecture & Philosophy
- **Developer preview** status: Iterating rapidly with potential compatibility-breaking changes

#### Interface & Access
- **Desktop app**: Native application for cross-platform use (download from deepseek.com/harness)
- **Web UI**: Launch with `npx @deepseek-ai/dsh web`; default at `http://127.0.0.1:3080`
- **SSH and remote launch**: Web UI can be accessed remotely via SSH port forwarding
- **No-open mode**: `--no-open` flag to run the server without opening a browser
- **Session management**: Create new sessions, resume previous sessions, manage workspace

#### Plugin Ecosystem
- **Install plugins**: Browse and install official plugins through the Web UI or CLI
- **Create plugins through chat**: "Creator mode" allows building plugins through natural language conversation with the agent
- **Official plugins**: Curated by DeepSeek for common use cases (coding, research, data analysis, automation)
- **Community plugins**: Discoverable via GitHub topic `dsh-plugin`; community-contributed extensions
- **Composable plugin architecture**: Plugins can be combined to create custom workflows; each plugin adds specific tools, skills, or interface elements
- **Plugin marketplace**: Browse and rate plugins within the Web UI

#### Capabilities & Use Cases
- **Everyday work**:
  - Organize files and directories
  - Analyze spreadsheets and CSV data
  - Draft documents and reports
  - Create presentations and slides
  - Schedule tasks and set reminders
- **Coding**:
  - Explore repositories and codebases
  - Fix bugs and add features
  - Run tests and check test coverage
  - Generate documentation from code
  - Refactor code with AI assistance
- **Research**:
  - Find information and verify facts
  - Cite sources and generate bibliographies
  - Compare across multiple documents
  - Synthesize information from diverse sources
- **Background tasks**:
  - Run scripts and batch-process files
  - Track progress on long-running operations
  - Schedule recurring tasks (daily, weekly, monthly)
  - Monitor task completion and inspect results

#### Developer Tools
- **Trajectory view**: Timeline showing the complete sequence of tool calls and execution details for a task
- **Execution trace inspection**: Detailed runtime information including tool call timestamps, parameters, outputs, and errors
- **Debug mode**: Step through plugin interactions and identify issues
- **Performance metrics**: Track tool call frequency, execution time, and resource usage
- **Logging system**: Comprehensive logs for troubleshooting and auditing

#### Modes & Presets
- **Four preset modes** (different plugin-packs on the same skeleton):
  - **Standard**: Full-featured coding agent with files, tools, web search, and code execution capabilities
  - **Research**: Optimized for information gathering, fact-checking, and document analysis
  - **Data analysis**: Focused on spreadsheet analysis, statistical operations, and data visualization
  - **Automation**: geared toward background tasks, scripting, and scheduled operations
  - Additional modes in development for specialized use cases (creative writing, agentspecific tasks, etc.)
- Each mode comes with a pre-configured set of plugins and default settings
- Users can mix and match plugins across modes

#### Quickstart
- **Developer docs**: https://deepseek-harness.github.io/deepseek-harness/en/guide/quickstart
- **Discord community**: Join for feedback, support, and plugin discussion

#### Community & Extensibility
- **Plugin ecosystem** with evolving core plugins and APIs
- **GitHub Discussions**: Submit feedback, bug reports, and feature requests
- **Add `dsh-plugin` topic** to your plugin repository for discoverability in the plugin browser
- **Community plugins**: Third-party extensions for niche use cases
- **Cordis paper**: Academic foundation paper available (arXiv:2608.25512) describing the "everything is a plugin" paradigm
- **WeChat community**: Official WeChat account for DeepSeek Harness updates

#### Safety
- **Safety notice** available before running the project (SAFETY.md in repository)
- Developer preview with known limitations and potential issues
- **Tool call inspection**: Detailed traces help identify problematic or unsafe operations
- **Sandbox-like behavior**: Individual plugin execution is isolated; dangerous operations require explicit confirmation
- **Data privacy**: Information about data handling in the privacy policy and terms of use

---

### Summary Comparison Table

| Feature Category | Claude Code Desktop | Codex CLI | OpenCode | DeepSeek Harness |
|---|---|---|---|---|
| **Interface Type** | Graphical desktop app with panes | Terminal-based CLI | Desktop + Terminal | Desktop app + Web UI |
| **Primary Interaction** | Chat-based with visual diffs | Chat-based in terminal | Chat-based with agent switching | Chat-based with plugin system |
| **Permission Modes** | Auto, Manual, Accept, Plan | Sandbox policies + permission modes | Configurable via config file | Plugin-dependent; mostly Manual with confirmation |
| **Diff View** | Built-in side-by-side diff | Via `/review` command | Built-in side-by-side diff | Via trajectory/execution view |
| **Plugin System** | Skills + slash commands + plugins | Skills + plugins + MCP | Plugin system + custom commands | Core: "everything is a plugin" |
| **Model Support** | Anthropic models + limited others | OpenAI models only | 200+ providers via connection | Default DeepSeek models + plugin-extensible |
| **Parallel Sessions** | Yes (sidebar + worktrees) | Via subagents | Via configuration | Via plugin system |
| **Built-in Browser** | Yes (Browser pane in desktop) | No (web search tool only) | Yes (Desktop built-in) | Plugin-dependent |
| **Scheduled Tasks** | Yes (built-in scheduler) | No (planned features) | No | Yes (background tasks mode) |
| **Open Source** | No (proprietary) | No (OpenAI product) | **Yes (MIT License)** | **Yes (MIT License core)** |
| **Built-in Agents** | Yes (session management) | Yes (subagents) | **Yes (Tab-switchable, 2 agents)** | Yes (preset modes as agent packs) |
| **Customization** | Permission modes, workspace layout | Sandbox policies, completion | Full: themes, keybindings, plugins | Plugin selection, mode switching |
| **Enterprise Features** | Yes (team config, scaling) | Limited | No (individual/focused) | Early stage |
| **Quickstart Commands** | Desktop GUI install | `codex`, then `/init`, `/status` | `curl | bash` or package manager | `npx @deepseek-ai/dsh web` |
| **Learning Curve** | Low (familiar GUI) | Low (terminal familiar) | Medium (config + concepts) | Medium (plugin architecture) |

---
