# SPEC.md

Written in own words. Marks: **seen** = known from public docs or normal use before this session (not re-verified, no network here); **guessed** = inferred; **unknown** = could not tell.

## 1. Feature list

1. **Agent loop** [seen]
   - Sees: Reply streams in, tools run, turn ends when model stops
   - Behind: Send history and tool schemas, run requested tools, feed results back, repeat until no tool calls
   - Test: Fake AI requests Read then answers; transcript holds both
2. **Streaming output** [seen]
   - Sees: Words appear the moment they arrive
   - Behind: Provider stream parsed chunk by chunk and pushed to UI at once
   - Test: Fake AI streams 50 chunks; first paint under 100 ms
3. **Gemini adapter** [seen]
   - Sees: Gemini models in picker
   - Behind: Map internal messages and tools to Gemini request format and back
   - Test: Fake server answers in Gemini shape; reply shown
4. **OpenRouter adapter** [seen]
   - Sees: OpenRouter models in picker
   - Behind: OpenAI-style chat endpoint with tool calls
   - Test: Fake server in OpenAI shape; reply shown
5. **NVIDIA adapter** [guessed]
   - Sees: NVIDIA models in picker
   - Behind: OpenAI-style endpoint at NVIDIA catalog
   - Test: Fake server; reply shown
6. **Real Claude Code option** [guessed]
   - Sees: Switch "Engine: Real Claude Code" in settings
   - Behind: Spawn the installed claude CLI in background, read its JSON event stream, show in same UI
   - Test: Fake CLI script emits events; UI renders them
7. **Model picker** [seen]
   - Sees: Dropdown of models per provider with search
   - Behind: Fetch model list per key, cache, remember choice
   - Test: Pick model B; next request carries B
8. **System prompt builder** [seen]
   - Sees: Not visible
   - Behind: One unified, model-agnostic rule set (thinking, coding, math, web search, answering, tools) plus project memory, date, cwd, mode, tool list; F001 injects it into every turn so the answer quality does not depend on the model
   - Test: Prompt contains cwd and memory text
9. **Context management** [seen]
   - Sees: Usage meter; /compact shortens chat
   - Behind: Estimate tokens, summarize old turns when near limit
   - Test: Long fake chat compacts below limit, last turns kept
10. **Token and cost counter** [seen]
   - Sees: Tokens and cost in footer
   - Behind: Sum usage from each response
   - Test: Fake usage 100/50 shows 150
11. **Retry and backoff** [seen]
   - Sees: Notice "retrying"
   - Behind: Retry on 429/5xx with growing delay
   - Test: Fake server fails twice then works
12. **Cancel turn** [seen]
   - Sees: Esc or Stop button stops at once
   - Behind: AbortController on stream and running tools
   - Test: Cancel mid-stream; no more words arrive
13. **Read tool** [seen]
   - Sees: Card shows file and line range
   - Behind: Read file with line numbers, offset, limit
   - Test: Read 3-line file, numbered output
14. **Write tool** [seen]
   - Sees: Card shows new file diff
   - Behind: Create or overwrite after read-before-write check
   - Test: Write file; disk content matches
15. **Edit tool** [seen]
   - Sees: Card shows diff
   - Behind: Exact unique string replace, error if not unique
   - Test: Edit one line; diff correct; ambiguous edit errors
16. **MultiEdit tool** [seen]
   - Sees: One card, many edits
   - Behind: Apply edits in order, all or nothing
   - Test: Two edits succeed; bad third rolls back
17. **Glob tool** [seen]
   - Sees: List of matching paths
   - Behind: Pattern match sorted by recent change
   - Test: **/*.js lists known files
18. **Grep tool** [seen]
   - Sees: Matches with lines
   - Behind: Regex search with context, type filter, count mode
   - Test: Find known word; line numbers right
19. **Bash tool** [seen]
   - Sees: Command and output in card and terminal panel
   - Behind: Run shell with timeout, capture output, never block UI
   - Test: echo hi returns hi; sleep over timeout is killed
20. **Background shell** [seen]
   - Sees: Running jobs list
   - Behind: Detached process, buffered output, read and kill by id
   - Test: Start loop job, read output, kill, confirm gone
21. **WebFetch tool** [seen]
   - Sees: Card with URL and summary
   - Behind: Fetch page, strip to text, return to model
   - Test: Fetch local test server page
22. **WebSearch tool** [guessed]
   - Sees: Card with results
   - Behind: Call a search provider chosen in settings
   - Test: Fake search backend returns 3 hits
23. **Todo tool** [seen]
   - Sees: Live checklist panel
   - Behind: Store list in session, push to UI
   - Test: Fake AI sets 3 todos; panel shows 3
24. **Subagent tool** [seen]
   - Sees: Nested card with own progress
   - Behind: Fresh context loop with limited tools, returns one summary
   - Test: Fake AI spawns agent; summary returns
25. **Notebook edit tool** [seen]
   - Sees: Cell diff card
   - Behind: Edit .ipynb JSON cells
   - Test: Edit cell 2; file valid JSON
26. **Ask-question tool** [seen]
   - Sees: Option dialog in chat
   - Behind: Pause loop, show choices, return answer
   - Test: Fake AI asks; click returns choice
27. **Plan-mode exit tool** [seen]
   - Sees: Plan card with Approve
   - Behind: Plan shown, loop waits for approval
   - Test: Plan then approve unlocks writes
28. **Image read** [seen]
   - Sees: Thumbnail in chat
   - Behind: Send image as model input if model supports it
   - Test: Read PNG; thumbnail shown
29. **PDF read** [guessed]
   - Sees: Page text in card
   - Behind: Extract text with built-in code, no compile
   - Test: Read tiny PDF; text matches
30. **MCP tools** [seen]
   - Sees: Tools from servers appear in cards
   - Behind: MCP client calls external tools
   - Test: Fake MCP server tool called
31. **Skill tool** [seen]
   - Sees: Skill card
   - Behind: Load named skill folder into context
   - Test: Skill text appears in prompt
32. **Worktree tool** [guessed]
   - Sees: Branch/worktree chip
   - Behind: Git worktree add and switch
   - Test: Create worktree; path exists
33. **Diagnostics tool** [unknown]
   - Sees: Problems list
   - Behind: Run configured checker, return errors
   - Test: Fake checker output parsed
34. **CLI mode** [seen]
   - Sees: Run vision -p "text" in terminal
   - Behind: Same engine without window; flags for model, mode, output format,
     plus Claude Code/opencode-style options (`-c`, `--session-id`,
     `--fork-session`, `--add-dir`, `--allowed-tools`, `--system-prompt`,
     `--file`, `--settings`, `--verbose`) and per-command `--help`
   - Test: vision -p with fake AI prints reply, exit 0
35. **Piped input** [seen]
   - Sees: cat file then vision -p
   - Behind: Stdin joined to prompt
   - Test: Pipe 3 lines; reply mentions them
36. **JSON output modes** [seen]
   - Sees: --output-format json/stream-json
   - Behind: Print result object or event lines
   - Test: Output parses as JSON
37. **Keys store** [seen]
   - Sees: Keys screen, masked values
   - Behind: Encrypt with OS-backed storage outside project, show first/last 4 only
   - Test: Save, restart, key works; full key never printed
38. **Basic window** [seen]
   - Sees: Window with chat, input, Keys, picker
   - Behind: Electron main plus plain HTML
   - Test: Opens; screenshot saved
39. **Permission modes** [seen]
   - Sees: Ask menu: Ask for approval, Approve for me, Accept edits, Full access, Plan mode
   - Behind: Gate every tool by mode
   - Test: Ask mode blocks Write until approved
40. **Allow and deny rules** [seen]
   - Sees: Rules in settings
   - Behind: Pattern rules by tool and argument
   - Test: Deny rule blocks rm; allow rule skips prompt
41. **Approval dialog** [seen]
   - Sees: Dialog: allow once, always, deny
   - Behind: Pause tool, wait for click
   - Test: Click Always; next call has no prompt
42. **Path sandbox** [guessed]
   - Sees: Error on outside paths
   - Behind: Reject paths outside project unless allowed
   - Test: Read ../x denied
43. **Slash commands built in** [seen]
   - Sees: Menu of commands
   - Behind: Session (help, new, clear, compact, resume, rename, fork, undo, redo, export, exit), model/agent (model, agents, plan, build, effort, output-style, permissions, sandbox), context (status, context, cost, statusline, version), workspace (diff, git, todos, mcp, skills, plugins, commands, hooks, terminal, keybindings, theme, cd, add-dir) and project (init, memory, config, review, doctor, bug); short aliases such as /quit, /models and /sessions resolve to the canonical command
   - Test: Run each; no error
44. **Custom slash commands** [seen]
   - Sees: User commands from .md files
   - Behind: Read command folder, template args
   - Test: Create file; /name runs it
45. **Skills** [seen]
   - Sees: Skills listed in settings, above a grid of real skill packs from the internet
   - Behind: Folders with description and body, plus a curated catalogue cloned with git; skills are de-duplicated by name
   - Test: Skill loads on name match; a preset clones and each of its skills is listed once
46. **Subagent definitions** [seen]
   - Sees: Agents list
   - Behind: Markdown files with tools and prompt
   - Test: Custom agent runs with limited tools
47. **Hooks** [seen]
   - Sees: Hooks editor in settings
   - Behind: Commands on events: before tool, after tool, prompt submit, stop, session start
   - Test: Before-tool hook blocks a call
48. **MCP client setup** [seen]
   - Sees: MCP list with status dot
   - Behind: Spawn stdio or connect http servers lazily
   - Test: Add fake server; status green
49. **Plugins** [guessed]
   - Sees: Plugin list, plus instalable presets drawn from real upstream repositories
   - Behind: Bundle of commands, agents, hooks, MCP and skills, imported from Ultron, Claude Code, Cursor, Codex, opencode and Agent Skills layouts; a plugin's skills are discovered by the skills registry
   - Test: Every supported format imports into one normalised plugin and its skills resolve
50. **Layered settings** [seen]
   - Sees: Settings screen
   - Behind: User, project, local files merged in order
   - Test: Local overrides project
51. **Output styles** [guessed]
   - Sees: Style picker
   - Behind: Extra prompt text swapped in
   - Test: Style changes reply tone in fake AI echo
52. **Status line** [seen]
   - Sees: Footer line
   - Behind: Command output or built-in fields
   - Test: Footer shows model and cost
53. **Keybindings** [guessed]
   - Sees: Shortcut list
   - Behind: JSON map to actions
   - Test: Rebind Stop; works
54. **Project memory** [seen]
   - Sees: Memory editor, # quick add
   - Behind: Read VISION.md from project and user folders into prompt
   - Test: Add line; next prompt includes it
55. **Saved chats and resume** [seen]
   - Sees: Sidebar list, continue last
   - Behind: JSONL file per session
   - Test: Restart; chat reloads identical
56. **Checkpoints and rewind** [seen]
   - Sees: Rewind button on messages
   - Behind: Copy changed files before edits
   - Test: Rewind restores file text
57. **Export chat** [seen]
   - Sees: Export to .md
   - Behind: Render transcript
   - Test: File exists with all turns
58. **Git integration** [seen]
   - Sees: Branch chip, commit button
   - Behind: Run git commands in background
   - Test: Commit via UI; log shows it
59. **Changes panel** [seen]
   - Sees: Right panel with diffs, accept/revert per file
   - Behind: Diff of work tree vs start
   - Test: Edit file; panel shows hunk
60. **Terminal panel** [seen]
   - Sees: Bottom terminal tabs
   - Behind: Pty-less process with streamed lines (no compile)
   - Test: Type echo; line appears
61. **Notifications** [seen]
   - Sees: Desktop notice when done
   - Behind: Electron Notification
   - Test: Turn end fires event
62. **Codex-style sandbox levels** [guessed]
   - Sees: Read-only, workspace, full
   - Behind: Tool gate by level
   - Test: Read-only blocks Write
63. **Patch tool** [guessed]
   - Sees: Multi-file diff card
   - Behind: Apply unified-style patch
   - Test: Patch two files; both change
64. **Agents.md reading** [seen]
   - Sees: Shown in context list
   - Behind: Read AGENTS.md from project into prompt
   - Test: Rule text in prompt
65. **Build and Plan agents** [guessed]
   - Sees: Agent toggle
   - Behind: Plan agent has no write tools
   - Test: Plan agent Write refused
66. **Custom providers** [seen]
   - Sees: Add endpoint and key in Keys
   - Behind: Any OpenAI-style URL
   - Test: Fake endpoint works
67. **Reasoning display** [guessed]
   - Sees: Collapsible thinking text
   - Behind: Parse reasoning field from stream
   - Test: Fake reasoning chunk shown
68. **Cache-friendly prompts** [unknown]
   - Sees: Not visible
   - Behind: Keep prefix stable between turns
   - Test: Prefix bytes equal across turns
69. **Sidebar and sessions UI** [seen]
   - Sees: Left list, search, new chat
   - Behind: Session index
   - Test: Search finds chat
70. **Chat pane markdown** [seen]
   - Sees: Formatted replies, code blocks, copy
   - Behind: Own small renderer
   - Test: Code block has copy button
71. **Prompt box** [seen]
   - Sees: Attach, mode, model, send
   - Behind: Multiline input, history keys
   - Test: Up arrow recalls last
72. **Mentions and shell** [seen]
   - Sees: @ opens Skills and Files; ! shows a shell hint
   - Behind: Skill list + fuzzy file search; F019 bash for `!command`
   - Test: @name inserts a skill or path; !echo runs in chat
73. **Image paste** [seen]
   - Sees: Paste shows thumbnail
   - Behind: Clipboard to base64
   - Test: Paste works
74. **Tool call cards** [seen]
   - Sees: Collapsible cards per tool
   - Behind: Status running, done, error
   - Test: Card turns done
75. **Todo display** [seen]
   - Sees: Checklist above prompt
   - Behind: Reads todo state
   - Test: 3 items shown
76. **Slash autocomplete** [seen]
   - Sees: Menu on /
   - Behind: Filter command list
   - Test: Type /co lists compact
77. **Preview panel** [guessed]
   - Sees: Right panel web view
   - Behind: Webview of local URL
   - Test: Open test page
78. **Settings screen** [seen]
   - Sees: Tabs for general, models, rules, MCP, hooks
   - Behind: Reads layered settings
   - Test: Change persists
79. **Themes** [seen]
   - Sees: Light, dark
   - Behind: CSS variables
   - Test: Toggle changes colors
80. **Layout CSS** [seen]
   - Sees: Same layout as Code view
   - Behind: All sizes in one CSS file
   - Test: Change width var; panel resizes
81. **Fast start** [seen]
   - Sees: Window under 2 s
   - Behind: Load panels and tools only when first used
   - Test: Self-check start time under 2000 ms
82. **Parallel tools** [seen]
   - Sees: Tools run together
   - Behind: Independent calls via Promise.all
   - Test: Two sleeps finish in one sleep time
83. **Self-check harness** [seen]
   - Sees: Runs, closes, writes folder
   - Behind: Fake AI drives real app; saves screenshot, errors, start time, memory use to checks
   - Test: Run it; files exist; zero errors
84. **Name and icon** [seen]
   - Sees: Vision name and icon
   - Behind: No Claude or Anthropic marks; own icon
   - Test: Text search finds none
85. **Installer and shortcut** [guessed]
   - Sees: Desktop shortcut
   - Behind: Install files, own icon, shortcut
   - Test: Shortcut file exists, launches
86. **Visual comparison** [guessed]
   - Sees: Report of differences
   - Behind: REA compares screenshots, fix biggest first
   - Test: Score at least 90 percent
87. **Version saves** [seen]
   - Sees: Not visible
   - Behind: Git commit and tag per working feature
   - Test: Tag exists after feature
88. **Step log** [seen]
   - Sees: Not visible
   - Behind: Append to LOG.md each step
   - Test: LOG.md grows
89. **End-to-end sweep** [seen]
   - Sees: CHECKLIST.md
   - Behind: Run every feature test, tick or cross
   - Test: No cross left
90. **Agentic workflows** [guessed]
   - Sees: Routines that plan, delegate and run multi-step work
   - Behind: Task-model selection, workflow planning and delegation helpers
   - Test: A planned workflow lists its steps and delegates to a task model
91. **File viewer** [seen]
   - Sees: Markdown, images, HTML, PDFs and text open in the dock
   - Behind: Classify the file, render markdown, sandbox HTML, extract PDF text
   - Test: Each file kind opens with the right mode; binary files are refused
92. **Config file** [seen]
   - Sees: Portable settings next to the app
   - Behind: Load and resolve config paths, merge file values into settings
   - Test: A config file overrides a default and reports its path
93. **Artifact library** [seen]
   - Sees: Per-chat list of files the agent created or changed
   - Behind: Record artifacts, search, filter by type, archive/restore, bulk delete
   - Test: Two artifacts are listed, archived and restored from one session
94. **View sessions and tool profiles** [seen]
   - Sees: Chat and Code never share a live transcript
   - Behind: Separate view-session maps plus per-surface tool allowlists and prompts
   - Test: Chat exposes 8 tools, Code exposes all tools, shared config stays common
95. **Local voice transcription** [seen]
   - Sees: The microphone writes text into the composer
   - Behind: MediaRecorder → ffmpeg decode → Whisper ONNX via transformers.js, cached under `~/.ultron/models`
   - Test: A spoken WAV/WebM clip transcribes on the machine with no provider key
96. **Cross-session messages** [seen]
   - Sees: `@session-name text` hands work to another Code session
   - Behind: Local queue drained into the target transcript when that session opens
   - Test: Two messages queue for a target, drain once, and self-sends are rejected
97. **Interface languages** [seen]
   - Sees: The shell switches language, and Arabic mirrors the whole layout right-to-left
   - Behind: F097 dictionaries for ten widely used languages with complete key coverage and an English fallback
   - Test: Every language resolves all keys, Arabic reports `dir=rtl`, and regional codes fall back to their base language
98. **Data reset** [seen]
   - Sees: Settings → General offers one “Delete all app data” action after a size/entry preview
   - Behind: F099 removes sessions, projects, artifacts, checkpoints, caches and settings under `~/.ultron`, keeping keys and models by default
   - Test: A reset previews, deletes content, keeps keys/models, and can optionally wipe them on a second pass

## 2. Build plan

### Part 1: Engine with tools, CLI mode, basic window with Keys screen and model picker
Features: F001, F002, F003, F004, F005, F006, F007, F008, F009, F010, F011, F012, F013, F014, F015, F016, F017, F018, F019, F020, F021, F022, F023, F024, F025, F026, F027, F028, F029, F030, F031, F032, F033, F034, F035, F036, F037, F038

### Part 2: Permissions, mods, saved chats, project memory, changes and terminal panels
Features: F039, F040, F041, F042, F043, F044, F045, F046, F047, F048, F049, F050, F051, F052, F053, F054, F055, F056, F057, F058, F059, F060, F061, F062, F063, F064, F065, F066, F067, F068

### Part 3: Everything else, Claude Code option, installed app with icon and desktop shortcut, screenshot comparison with REA, full test, CHECKLIST.md
Features: F069, F070, F071, F072, F073, F074, F075, F076, F077, F078, F079, F080, F081, F082, F083, F084, F085, F086, F087, F088, F089, F090, F091, F092, F093, F094, F095, F096, F097, F099

Part 3 order: finish features, Claude Code option, install app and shortcut, then compare screenshots (ours vs real app) with REA, fix biggest gaps until 90% or more, test every feature end to end, write CHECKLIST.md (tick or cross each), fix every cross.

### Part 4: Features, functions, states

States: Pending | Progress | Done

| ID | Feature | Functions | State |
|---|---|---|---|
| F001 | Agent loop | runTurn, callModel, runTools, appendResult | Done |
| F002 | Streaming output | streamTokens, renderDelta | Done |
| F003 | Gemini adapter | geminiChat, geminiModels | Done |
| F004 | OpenRouter adapter | orChat, orModels | Done |
| F005 | NVIDIA adapter | nvChat, nvModels | Done |
| F006 | Real Claude Code option | spawnClaudeCode, bridgeEvents | Done |
| F007 | Model picker | listModels, setModel | Done |
| F008 | System prompt builder | buildSystemPrompt | Done |
| F009 | Context management | countTokens, compactHistory | Done |
| F010 | Token and cost counter | trackUsage | Done |
| F011 | Retry and backoff | withRetry | Done |
| F012 | Cancel turn | abortTurn | Done |
| F013 | Read tool | toolRead | Done |
| F014 | Write tool | toolWrite | Done |
| F015 | Edit tool | toolEdit | Done |
| F016 | MultiEdit tool | toolMultiEdit | Done |
| F017 | Glob tool | toolGlob | Done |
| F018 | Grep tool | toolGrep | Done |
| F019 | Bash tool | toolBash | Done |
| F020 | Background shell | bashBg, bashOutput, bashKill | Done |
| F021 | WebFetch tool | toolWebFetch | Done |
| F022 | WebSearch tool | toolWebSearch | Done |
| F023 | Todo tool | toolTodo | Done |
| F024 | Subagent tool | toolTask, runSubagent | Done |
| F025 | Notebook edit tool | toolNotebookEdit | Done |
| F026 | Ask-question tool | toolAsk | Done |
| F027 | Plan-mode exit tool | toolExitPlan | Done |
| F028 | Image read | readImage | Done |
| F029 | PDF read | readPdf | Done |
| F030 | MCP tools | mcpListTools, mcpCall | Done |
| F031 | Skill tool | toolSkill | Done |
| F032 | Worktree tool | toolWorktree | Done |
| F033 | Diagnostics tool | toolDiagnostics | Done |
| F034 | CLI mode | cliMain, parseArgs | Done |
| F035 | Piped input | readStdin | Done |
| F036 | JSON output modes | emitJson, emitStream | Done |
| F037 | Keys store | saveKey, loadKey, maskKey | Done |
| F038 | Basic window | createWindow | Done |
| F039 | Permission modes | setMode, checkPerm | Done |
| F040 | Allow and deny rules | matchRule, saveRule | Done |
| F041 | Approval dialog | askApproval | Done |
| F042 | Path sandbox | resolveInRoot | Done |
| F043 | Slash commands built in | runSlash | Done |
| F044 | Custom slash commands | loadCommands | Done |
| F045 | Skills | loadSkills, installSkillPreset, listSkillPresets, importSkills | Done |
| F046 | Subagent definitions | loadAgents | Done |
| F047 | Hooks | runHooks | Done |
| F048 | MCP client setup | addMcp, startMcp | Done |
| F049 | Plugins | loadPlugin, installPlugin, installPreset, listPresets, inspectPlugin | Done |
| F050 | Layered settings | loadSettings | Done |
| F051 | Output styles | setStyle | Done |
| F052 | Status line | renderStatus | Done |
| F053 | Keybindings | loadKeys | Done |
| F054 | Project memory | loadMemory, editMemory | Done |
| F055 | Saved chats and resume | saveSession, resumeSession | Done |
| F056 | Checkpoints and rewind | snapshot, rewind | Done |
| F057 | Export chat | exportSession | Done |
| F058 | Git integration | gitStatus, gitDiff, gitCommit, gitBranch | Done |
| F059 | Changes panel | renderChanges | Done |
| F060 | Terminal panel | openTerminal | Done |
| F061 | Notifications | notify | Done |
| F062 | Codex-style sandbox levels | setSandbox | Done |
| F063 | Patch tool | toolPatch | Done |
| F064 | Agents.md reading | loadAgentsMd | Done |
| F065 | Build and Plan agents | setAgent | Done |
| F066 | Custom providers | addProvider | Done |
| F067 | Reasoning display | renderThinking | Done |
| F068 | Cache-friendly prompts | stablePrefix | Done |
| F069 | Sidebar and sessions UI | renderSidebar | Done |
| F070 | Chat pane markdown | renderMarkdown | Done |
| F071 | Prompt box | renderPrompt | Done |
| F072 | File mentions | mentionFiles | Done |
| F073 | Image paste | pasteImage | Done |
| F074 | Tool call cards | renderToolCard | Done |
| F075 | Todo display | renderTodos | Done |
| F076 | Slash autocomplete | slashMenu | Done |
| F077 | Preview panel | openPreview | Done |
| F078 | Settings screen | renderSettings | Done |
| F079 | Themes | setTheme | Done |
| F080 | Layout CSS | layout.css | Done |
| F081 | Fast start | lazyLoad | Done |
| F082 | Parallel tools | runParallel | Done |
| F083 | Self-check harness | selfCheck | Done |
| F084 | Name and icon | brand | Done |
| F085 | Installer and shortcut | installApp | Done |
| F086 | Visual comparison | compareShots | Done |
| F087 | Version saves | saveVersion | Done |
| F088 | Step log | logStep | Done |
| F089 | End-to-end sweep | runAllTests, writeChecklist | Done |
| F090 | Agentic workflows | listTaskModels, setTaskModel, planWorkflow, runWorkflow, delegate | Done |
| F091 | File viewer | openFile, classifyFile | Done |
| F092 | Config file | loadConfig, configPaths | Done |
| F093 | Artifact library | recordArtifact, listArtifacts | Done |
| F094 | View sessions and tool profiles | profileFor, toolsFor, promptFor | Done |
| F095 | Local voice transcription | status, transcribeLocal, prepare, setModel | Done |
| F096 | Cross-session messages | send, pending, drain | Done |
| F097 | Interface languages | status, dictionary, translate, languageInfo, commandDescriptions, commandNames | Done |
| F099 | Data reset | inventory, reset | Done |
| F100 | Chat auto-compaction | status, configure, maybeCompact, estimate, resetStats | Done |
| F101 | Provider catalogue | loadCatalog, listCatalogProviders, catalogProvider, addCatalogProvider | Done |
| F102 | Claude Code marketplace | listMarketplaces, addMarketplace, browseMarketplace, installMarketplaceItem, removeMarketplace | Done |
| F103 | Web search skill | searchWeb, defaultSkill | Done |
| F104 | Markdown attachments | renderAttachment, renderAttachments | Done |
| F105 | Live thinking | streamOpenAi, parseEvent | Done |

---

## Implementation status

All **104 features above are implemented and verified** (`F001`–`F105`; identifiers are
not reused, so F098 is intentionally absent).
Evidence from the last verification run: `104 features passed, 0 failed · 438/438 exported
functions passed, 0 load errors` (`checks/features-report.json`, `checks/selfcheck/functions.json`,
`CHECKLIST.md`). The self-check covers every exported function, not one row per feature. The desktop shell, CLI, feature
catalogue and known limitations are documented in `Capabilities.md` and
`Failures.md`. Every feature lives in its own `js/features/FNNN-*.js` module and exposes a
`selftest(ctx)` that the bot and the in-app self-check harness execute.

### Enterprise production readiness

The app ships production-grade infrastructure beyond the feature modules:

- **Auto-updater** (`js/app/auto-updater.js`) — checks a configurable HTTPS update feed, rejects redirects to non-HTTPS URLs, requires a valid SHA-256/SHA-512 checksum before accepting an artifact, limits feed/download sizes, and never installs silently. No placeholder feed is shipped; companies point it at an internal mirror via Settings → Updates.
- **Crash reporter** (`js/app/crash-reporter.js`) — captures unhandled exceptions and unhandled rejections, writes dated JSON reports under `~/.ultron/crashes`, keeps the last 50, never transmits automatically. Report IDs are validated before file access. Exposed via Settings → Crash reports.
- **Health check** (`js/app/health-check.js`) — optional HTTP `/health` and `/ready` endpoints on `127.0.0.1:4770` for fleet monitoring: feature load status, provider key state, verified workspace writability, version and uptime. Exposed via Settings → Health check; starts only when explicitly requested.
- **Circuit breaker** (`js/core/circuit-breaker.js`) — per-provider fail-fast after repeated failures, with half-open recovery. Wired into NVIDIA (F005) and custom provider (F066) chat calls.
- **Rate limiter** (`js/core/rate-limiter.js`) — per-provider token bucket (default 60 rpm, burst 10) protecting quotas and budgets. Wired into NVIDIA (F005) and custom provider (F066) chat calls.
- **Structured logger** (`js/core/logger.js`) — levelled JSON logging with daily + 10 MB log rotation under `~/.ultron/logs/`, integrated into `ctx.log()`.
- **Config validator** (`js/core/config-validator.js`) — schema-based settings validation (types, enums, min/max, patterns, custom validators). Rejects bad values in `setSetting` before they are written.

### Workspace default, provider keys, live search and live thinking

- **Default project folder** — a project or session without a folder of its own works in
  `~/Ultron` (Linux/macOS) or `C:\Users\<user>\AppData\Ultron` (Windows). The folder is
  created on demand; the app's private data stays in `~/.ultron`. Installs that inherited
  the old home-folder default are migrated once (a folder the user chose is kept).
  See `js/core/paths.js`.
- **Provider keys** — the key store reads the encrypted records *and* the plaintext
  records older builds wrote, so a stored key is never reported as missing while the
  provider list says it exists. NVIDIA accepts both key names (`nvidia` and
  `provider:nvidia`), and the provider probe tries each candidate.
- **Web search skill (F103)** — the default `web-search` skill runs a live search and
  opens the same search in the live browser in the side panel (`/search <query>`).
- **Markdown files in chat (F104)** — a markdown file attached to a message is rendered
  as markdown under the message instead of a raw text dump.
- **Live thinking (F105)** — OpenAI-compatible providers stream their reasoning and
  answer, and the chat shows both in the expandable thought chain while the model works.

## Desktop shell (UI parity pass)

The shipped interface is a Claude Code Desktop-style workspace built on top of the feature
catalogue. It is shell code (`index.html`, `css/layout.css`, `js/appearance.js`,
`js/ui/boot.js`, `js/ui/renderer.js`). The registry discovers whatever
`js/features/FNNN-*.js` modules are present — there is no fixed feature-count constant —
and the self-check validates the manifest contract of every exported function.

- **Visual reference** — warm charcoal (dark) and alabaster (light) surfaces matching
  `claude-desktop-clone-v7.html`: 288 px window-nav sidebar, 48 px top bar, floating
  rounded composer, serif reply type option, terracotta accent.
- **Sidebar** — menu, collapse/expand, back/forward, Chat ⇄ Code segmented control,
  New session, Routines, Customize, Projects (create, expand, per-project chats),
  Groups (create/choose, expand, per-group chats; hidden while empty), collapsible
  Pinned chats, searchable day-grouped Recents, feature-coverage banner and profile
  footer. The active chat appears in Recents (and any project/group it belongs to)
  from the moment a window opens, before its first message is persisted.
- **Two sidebar panels** — the sidebar carries a **chat** body (Pinned, Chats and
  tasks, Projects, Groups, Recents, search) and a **code** body (agent nav, Routines,
  Customize, feature banner). **Chat is the main panel and the default at start**; the
  segmented control and Ctrl+1 / Ctrl+2 switch between them. The `data-sidebar`
  attribute on the shell drives the swap. A chat with no title of its own is listed as
  "Untitled chat · 14:32" (a short, human stamp from its last save) rather than by its
  raw session id, so several untitled rows stay readable and distinguishable; the rename
  field starts empty with "Untitled chat" as its placeholder.
- **Chat actions** — every session row exposes a hover `⋯` button and a right-click
  context menu matching the Claude reference: Open in new window, Pin (P), Rename (R),
  Add to project ›, Move to group ›, and Delete (D, danger). The project and group
  entries open flyout submenus listing existing targets plus "+ New project…" and
  "+ New group…". "Open in new window" opens a second Electron window
  (`ultron:open-session-window`) that boots straight into that chat via `?session=<id>`.
  Export and Open changes remain reachable from the top bar and the right dock.
- **Project actions** — each project row exposes the same `⋯` menu with: Pin, Edit
  (rename + folder), Section › (flyout of sections plus "+ New section…"), Open in File
  Manager (`ultron:open-path`), New chat in project, Archive chats and Remove project.
  Projects group under their section label with pinned projects first; archived
  projects render dimmed until restored; a folder icon precedes every project name and
  the redundant directory line beneath it is gone.
- **Menus** — shell popovers flip above their trigger when there is not enough room
  below and clamp horizontally to the viewport, so footer menus (profile) and
  row menus stay on screen. The popover engine renders optional leading icons,
  right-aligned shortcut hints, danger styling, separators and nested flyout submenus.
- **Alerts** — warnings and outcomes surface as bottom-right alert cards with a
  severity icon, title, body, action buttons (for example View report / View features)
  and a dismiss `✕`. Startup module-count mismatches and self-check results raise one.
- **Per-tab windows** — any sidebar tab can open in its own Electron window through
  Main menu → New window (New session window, Code, Artifacts, Changes, Inbox,
  Terminal, Search, Projects, Routines, Customize, Settings, Usage). The renderer reads
  `?view=<name>` on boot and routes to the matching surface via `ultron:open-tool-window`.
- **Top bar** — session heading with actions menu, Artifacts pill with live file
  count, agent/mode chips, model selector, terminal, dock toggle, Features, Export,
  theme and Settings controls. The Search magnifier button is removed — search lives in
  the sidebar Recents search and the Ctrl+K palette.
- **Views** — Chat and Code are independent execution surfaces. Each keeps its own
  active session in `viewSessions`, so switching tabs never reuses the other side's
  live transcript: Chat restores the last Chat session and Code restores the last Code
  session (a missing/deleted target starts a fresh session in that surface). Session
  rows, Pinned entries and project/group members are filtered by the active surface.
  Code adds repository status/branch and the full toolset; Chat is conversational with
  a restricted read/search/memory tool profile (F094) and refuses write, edit and shell
  calls even if a model asks for them. Routines and Customize are first-class subpages
  with their own bodies. A routine
  can repeat hourly, daily, weekdays, weekly, monthly or yearly; the renderer
  scheduler checks due repeats every 15 s while the app is open, defers while a
  turn or modal is active, and rolls a missed run forward rather than spending
  tokens at launch. Routines can be multi-selected for one confirmed bulk delete.
- **Shared configuration and project context** — Chat and Code share custom skills,
  hooks, MCP servers, provider keys and model pickers; those stay global to the
  desktop/CLI install rather than being copied per view. Sessions inside a project
  share the project's folder and `ULTRON.md` / `AGENTS.md` memory: every turn injects
  the project instructions, and the `memory` tool can read or update them. Each
  session can also record its own folder override (`sessionFolders` and the session
  meta `folder` field), so two Code sessions are not forced to share a working tree
  when they need to diverge.
- **Project knowledge and instructions** — a project record carries custom
  instructions plus up to 24 attached knowledge files (text, Markdown, PDF and image
  paths picked through the native file dialog). `projectContextPreamble` injects the
  instructions and the first eight knowledge files (capped per document) into every
  turn, so a Chat project and a Code session opened on the same folder read the same
  brief without re-pasting it.
- **Cross-session messaging** — inside Code, `@session-name message` (or the `@`
  mention menu's **Code sessions** section) queues a note for another Code session
  through F096 instead of injecting it into the current transcript. The target
  session drains its queue when it is next opened, shows the message as a system note
  plus a notification, and persists it. Queues are bounded, self-sends are rejected,
  and Chat never messages Code directly; the shared bridge is a file or a spec such
  as `PLAN.md`.
- **Thinking process** — a compact `Process · N steps` pill sits under each
  thought/tool run and the live thinking bubble carries the same control. Its menu
  lists thinking, thought and each tool step (Read, Write, Edit, Shell, Search,
  Fetch, Todo, Subagent...) with a short argument summary, and can expand all or
  collapse all step cards. Choosing a step opens and flashes the matching card.
- **Composer** — a control row of anchorless dropdowns (`+` menu for files, image,
  project and MCP, then agent, permission and **provider / model** pickers showing
  `Build ⌄`, `Ask ⌄` and `provider / model ⌄`), on-device voice input (F095; the
  browser preview falls back to the Web Speech API or a provider only when local
  Whisper is unavailable) and settings shortcuts,
  a Queue / `CTRL ↵` hint with the send control, a disclaimer line with the
  extended-thinking toggle, attachments, slash/`@` autocomplete, Enter to send and
  Stop while running.
- **Project workspace root** — the file tools are sandboxed to the active chat's
  project folder: `syncWorkspaceRoot` calls `ultron:set-workspace`, which repoints
  the main-process sandbox (`ctx.setWorkspace`) and the default working directory.
  Chats without a project use the default folder, so model-written files land in the
  project itself rather than the application directory; `ctx.appRoot` keeps features
  that load their own assets (F038) working.
- **Right dock** — Artifacts (workspace file browser and file reader), Changes,
  Preview and Inbox (notifications, session todos, quick actions).
- **Changes panel** — the working tree is compared against a snapshot baseline.
  The snapshot only covers source: generated trees (`node_modules`, `target`,
  `dist`, `build`, `out`, `coverage`, caches, virtualenvs…) are pruned during the
  walk and files over 1 MiB are skipped, so opening the panel on a large checkout
  does not copy gigabytes into `~/.ultron` or list build output as edits. Running a
  self-check backs up and restores the user's baseline instead of replacing it, and
  the footer says how many rows are shown when the list is capped at 300.
- **Settings → Appearance** — five color schemes (charcoal, alabaster, midnight,
  parchment, obsidian), five accents (terracotta, blue, violet, green, amber), four
  interface layouts (side tab, top tab, inbox, focus), density, font size, chat width,
  corner radius, serif replies, transitions and reduced motion. Changes apply
  immediately as document CSS variables and persist through `F078.saveSetting`
  (`appearanceSkin`, `appearanceAccent`, `layoutMode`, `appearanceDensity`, …).
- **Settings layout** — panes are grouped by what they control: **General**
  (General, Profile, Notifications, Memory, Keyboard shortcuts), **Appearance**,
  **Models & keys** (Providers, Agent models, Voice input, Usage, Keys),
  **Permissions** (Rules, Hooks), **Apps & devices** (Mobile, Web app, Desktop app)
  and **About**. Voice input sits with models because it owns a model download;
  shortcuts sit with General because they change the app itself.
- **Keyboard shortcuts** — 24 shell actions (views, new chat, search, settings,
  sidebar/dock/terminal toggles, zoom, incognito, send/stop...) resolve through
  `state.keybindings` with a fallback to F053's defaults. Settings → General →
  Keyboard shortcuts lists every action with a capture field; a new chord is rejected
  when it is already bound elsewhere, individual rows reset to their default, and
  **Reset all** restores every default. Ctrl+/ opens the cheat sheet, which links to
  the editor.
- **Startup loader** — animated Ultron emblem, rotating phase labels, progress bar and
  a hard failsafe that removes the splash if the renderer bridge never reports ready.
- **Responsive** — layout breakpoints at 1280 / 1000 / 760 / 560 px. Below 760 px the
  sidebar becomes a scrim-backed overlay opened by an explicit button, the right dock
  closes on demand, and the document never scrolls horizontally.
- **Searchable selects** — model selector has a searchable, keyboard-operable menu
  rendered outside clipped top-bar containers and positioned against its trigger.
- **Usage dashboard** — session totals (requests, input, cached, output, estimated
  cost) with provider/model breakdown; renderer-side ledger stored in localStorage.
- **Built-in browser** — dock tabs, navigation/history/reload, URL entry, DevTools,
  floating BrowserWindow, split/fullscreen controls and embedded iframe. Some sites
  prevent iframe embedding; use the floating window for those sites.
- **Search palette** — Ctrl+K opens categories for sessions/chats/projects/artifacts,
  actions, filtering and keyboard navigation.
- **Incognito chat** — private transient transcript with its own composer and an
  **Exit incognito** button; the sidebar (and its grid track), topbar, right dock
  and shell composer are hidden so the incognito column sits centred, and the
  transcript is not persisted.
- **Resizable panels** — draggable sidebar, right dock and terminal separators with
  saved widths/heights.
- **Extended settings** — provider connectivity test/add/delete, usage, connectors,
  skills, plugins, account, billing, notifications, privacy and wellbeing surfaces.
- **Claude-style scrollbars** — narrow themed scrollbars across shell panels and menus.
- **System tray** — the tray carries a themed icon (a dark-plate and a light-plate
  variant with a solid background, swapped on `nativeTheme` change; macOS keeps the
  monochrome template), Show/Hide, New chat, a **Recent chats** submenu rebuilt from
  the session index so a freshly named chat appears immediately (an unnamed session
  reads "Untitled chat" rather than its raw id), Run self-check and Quit. Closing the
  window hides it to the tray instead of quitting, and the first such hide raises a
  one-time desktop notification so the tray stays discoverable. A second launch takes
  the single-instance lock and raises the existing (possibly hidden) window instead of
  spawning a duplicate app with its own tray icon. On Linux, close-to-tray only engages
  when a StatusNotifier host is registered; otherwise the window closes for real, so
  the app can never end up running with no visible way back.
- **Colour and contrast** — `tools/contrast.js` audits every themed text pair against
  WCAG 2.1 (4.5:1 for text, 3:1 for accent UI) across all five skins and reports 70/70
  passing pairs with a 60:30:10 neutral / secondary / accent split.

## Shell additions — provider protocols, user memory, provider strictness (2026-11-14)

These live in the shell (main/preload/renderer/settings-extra) and F066/F001;
the feature registry ships the same `js/features/FNNN-*.js` modules and is count-agnostic.

### Multi-protocol custom providers (F066)
- `addProvider` accepts `protocol`: `openai` (default), `anthropic` or `gemini`.
- `buildRequest` shapes the request per protocol:
  - **openai** — `POST {base}/chat/completions`, Bearer auth,
    `choices[].message.content`, `usage.prompt_tokens/completion_tokens`.
  - **anthropic** — `POST {base}/messages` (appends `/messages` if missing),
    `x-api-key` + `anthropic-version: 2023-06-01`, top-level `system`,
    `content[]` turns, `stop_reason`, `usage.input_tokens/output_tokens`.
  - **gemini** — `POST {base}/models/{model}:generateContent`,
    `x-goog-api-key`, `contents[].parts[]` with `user|model` roles,
    `systemInstruction`, `candidates[].content.parts[].text`,
    `usageMetadata.promptTokenCount/candidatesTokenCount`.
- `parseReply` normalises all three to `{content, finishReason, usage}`; F066's
  selftest exercises shaping/parsing for anthropic and gemini without a network.
- Model ids for custom providers are `providerId:model` (F007 catalogue);
  F001 `providerFor` routes them to `F066.chatWithProvider` before the generic
  slash rule, and passes `id`/`model`.
- Settings → Advanced → Models & providers has a **Protocol** select with a
  per-protocol hint and base-URL placeholder that switches on change.

### User memory
- Persistent facts stored in `~/.ultron/memory.json` (facts with `id`, `text`,
  `source`, `createdAt`; caps: 200 facts / 4000 chars; duplicate text ignored).
- Main process IPC `ultron:memory` (get/add/update/remove/clear) exposed through
  `window.ultron.memory`.
- Every gated turn prepends a system preamble ("facts about the user…") built
  from memory, so **all** providers/models answer consistently. Incognito turns
  deliberately omit the preamble.
- Settings → **User memory** pane: add, edit, delete, clear, count and the file
  path. Composer commands: `/remember <fact>`, `/memory`, `/forget <n|all>`.

### Provider strictness (F001)
- A non-`ultron-local` model no longer silently degrades to the local
  simulation: `strictProvider` makes adapter failures and missing keys surface
  as a red system error in the transcript.
- Missing NVIDIA key → "NVIDIA API key is missing…"; missing custom-provider
  key → "API key is missing for custom provider <id>".
- Live test against NVIDIA (`~/.ultron/keys.json`, model
  `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`): chat, attachment upload and
  error handling all verified end-to-end in the app.

### Keyboard / palette fixes
- Global shortcuts (Ctrl+, Ctrl+K, Ctrl+N, Ctrl+Shift+N) no longer fire while
  typing in inputs/textareas/selects and ignore auto-repeat.
- Escape closes the Ctrl+K search palette from anywhere.
- Settings nav no longer overlaps content on small windows: below 760 px the
  nav collapses into a scrollable two-column grid and pane wrappers never start
  a second two-column grid (`.settings-pane > .settings-screen { display:block }`).

## Mobile app (Android / iOS) — Capacitor + SQLite (2026-11-16)

The phone client lives in `mobile/` as its own npm project (Capacitor 8 + Vite,
`webDir: dist`) targeting Android and iOS. Its full workflow is documented in
`mobile/README.md`; the pieces that matter to the desktop spec:

- **Two transports.** A paired phone sends turns to the desktop over the LAN
  bridge (same models, memory, workspace and tools; SSE streaming). Unpaired it
  can call a provider directly with device-stored keys. `transport.js` picks the
  backend from `settings.mode`.
- **SQLite storage.** `mobile/src/core/storage.js` keeps a single key/value
  interface; on a device it is backed by `mobile/src/core/sqlite.js`
  (`@capacitor-community/sqlite`, `ultron.db`, tables `kv` and `meta`), with a
  one-time import from Capacitor Preferences, an in-memory adapter for tests and
  `localStorage` in the browser preview. `Settings → Data & storage` reports the
  backend, record count and size and offers **Compact database** (`VACUUM`).
- **Feature parity for the mobile scope.** Streaming chat, provider catalogue and
  keys, saved sessions, markdown, attachments, memory, themes/accent, incognito
  (normal top bar, composer and model picker; never persisted) and a model
  chooser throughout.
- **Tests.** `mobile/tools/verify.js` covers static integrity and units
  (including the SQLite adapter); `mobile/tools/smoke.js` boots the production
  build in Chromium with a stubbed bridge and drives a real streamed reply,
  markdown, history, the model picker and settings.
- **Builds.** Android is compiled on any OS: the toolchain is JDK 17–21 plus an
  Android SDK with platform 36 / build-tools 36, and
  `./gradlew assembleDebug assembleRelease bundleRelease` (with injected signing
  properties) produces the debug APK, a signed release APK and a Play `.aab`;
  copies land in `mobile/builds/`. The version name is read from
  `mobile/package.json` (Gradle also accepts `-PultronVersionName` and
  `-PultronVersionCode`); Vite injects the same value as `__APP_VERSION__` and
  Xcode uses `MARKETING_VERSION`. Both platforms also build in CI:
  `.github/workflows/mobile-android.yml` (ubuntu runner, JDK 21, Android SDK 36,
  `versionCode` = run number) and `.github/workflows/mobile-ios.yml` (macOS
  runner) — unsigned when no signing secrets are set, fully signed when they
  are. Both run `npm run verify` and `npm run smoke` before packaging.
  `mobile/README.md` lists the commands and secrets.

## Mobile LAN bridge (desktop side)

`js/remote-bridge.js` (shell code) runs the bridge inside the Electron process
and is managed from `Settings → Mobile`:

- Endpoints: `/api/health`, `/api/pair`, `/api/info`, `/api/models`,
  `/api/sessions`, `/api/chat` (SSE and JSON) and cancel.
- A short pairing code, per-device tokens and tool policy live in the desktop
  key store; devices can be listed, removed or revoked. The bridge binds to the
  LAN only while enabled, and every request carries the device token.
- The bridge and the web server are independent: the bridge feeds the phone app,
  the web server feeds a browser.

## Web app — the same desktop UI in a browser (2026-11-16)

The desktop app can be served to a normal browser without reimplementing
anything: `web/server.js` exports `createWebServer({ ctx })` and serves
`index.html` plus the shell assets, exposing the **same feature registry** (104 modules today)
over JSON and SSE. Every click runs the same `js/features/FNNN-*.js` module the Electron
build uses.

- **Browser adapter** (`js/web-adapter.js`, loaded in `<head>`) provides the
  narrow `window.ultron` surface the renderer expects over the server API, and
  no-ops when the preload bridge already exists (Electron).
- **API** — `GET /api/health`, `/api/manifest`, `/api/memory`,
  `/api/default-folder`, `/api/file`, `POST /api/invoke`,
  `/api/provider-test`, `/api/builtin-provider-test`, `/api/set-workspace`,
  `/api/memory`, and `GET /api/events` (server-sent events for usage,
  notifications and session saves).
- **Security** — binds `127.0.0.1:4790` by default; a non-loopback bind requires
  `allowRemote` **and** a password. The served `index.html` carries a per-run
  CSRF token required by every `/api` call (the SSE endpoint accepts it as
  `?token=`, because `EventSource` cannot set headers). Static serving is limited
  to the shell — `web/`, `js/core/`, `js/app/main.js`, `js/app/preload.js`,
  `js/remote-bridge.js` and `js/web-host.js` are never addressable — and
  `/api/file` only reads inside the active workspace or the app directory.
- **In-app controls** — `Settings → Web app` (`js/settings-extra.js`) drives
  `js/web-host.js` through `window.ultron.web` (`info/update/start/stop/
  restart`): enable on launch, port, LAN access, password (stored in the
  encrypted key store), copy/open the address, and start/stop/restart. The tab
  shows live status and the feature count. When the same page is the served web
  app, the adapter reports `served: true` and the tab explains that the lifecycle
  lives in the desktop app or the launching terminal.
- **Standalone** — `npm run web` (`node web/server.js [--port 4790]`) runs the
  server without Electron; `--workspace <dir>` (or `ULTRON_WORKSPACE`) points
  the file tools at a project folder while keeping the shell's own assets on
  `appRoot`. `npm run web:check` (`tools/web-check.js`) exercises start/stop,
  token gating, static serving, the registry bridge, port conflicts, the
  workspace override and the password gate against a loopback server (15
  checks). Packaging includes `web/**/*` so the server ships with the app.

## Desktop installers and website deployment (2026-11-16)

- **Packaging** — `electron` and `electron-builder` are devDependencies pinned
  through a committed `package-lock.json`, so `npm ci` is reproducible; the app
  itself has no production dependencies. `npm run dist` (or `dist:linux`,
  `dist:win`, `dist:mac`) writes to `release/`:
  - Linux x64: `.AppImage`, `.deb`, `.rpm` and `.tar.xz` (fpm metadata needs
    `homepage` and `linux.maintainer`; both are set).
  - Windows x64: NSIS `.exe` installer (assisted, changeable directory), an
    `.msi` installer and a portable `.zip`.
  - macOS x64 + arm64: `.dmg` and `.zip`.
  `buildResources` is `assets/` (`Ultron.png` 512×512, `Ultron.ico`,
  `Ultron.icns`), `appId` is `com.ultron.desktop`, and `desktopName` +
  `linux.syncDesktopName` keep the window and the `.desktop` entry associated.
  The packaged `app.asar` contains `index.html`, `css/`, `js/`, `assets/` and
  `web/`, so the desktop build also hosts the browser version.
- **Desktop workflows** — one workflow per platform:
  `.github/workflows/desktop-windows.yml` (`windows-latest`; NSIS `.exe`, `.msi`,
  `.zip`), `desktop-mac.yml` (`macos-latest`; `.dmg`, `.zip`) and
  `desktop-linux.yml` (`ubuntu-latest`; `.deb`, `.rpm`, `.AppImage`, `.tar.xz`).
  Each runs `npm ci`, `node tools/verify.js` (104/104 features, 438/438 functions),
  `node tools/web-check.js` (15/15), the matching `electron-builder` command,
  then uploads the installers. They sign only when
  `DESKTOP_CSC_LINK`/`DESKTOP_CSC_KEY_PASSWORD` are set (macOS notarization
  additionally needs `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and
  `APPLE_TEAM_ID`); otherwise the artifacts are unsigned. The Linux job installs
  `rpm` because `ubuntu-latest` omits it.
- **CLI builds** — `tools/cli-build.js` stages only the runtime tree and runs
  `@yao-pkg/pkg` per target (`node24-linux-x64`, `node24-win-x64`,
  `node24-macos-arm64`, `node24-macos-x64`), writing predictably named binaries
  to `release-cli/`. `packaging/cli/build-linux.sh` then assembles the Linux
  `.tar.xz`, `.deb` and `.rpm` (via `nfpm`), the `.AppImage` (via
  `appimagetool`) and `SHA256SUMS-linux`. `.github/workflows/cli.yml` runs the
  build on Linux, Windows and macOS, smoke-tests `--version`/`features`, and
  uploads the binaries and packages. macOS uses one runner per architecture
  (`macos-latest` arm64, `macos-15-intel` x64).
- **Website archive** — `npm run web:package` (`tools/web-package.js`) writes
  `release-web/ultron-web-<version>.tar.gz`, `.zip` and `SHA256SUMS`. It
  contains only `index.html`, `package.json`, `css/`, `assets/`, `js/` and
  `web/`; Node is the only runtime requirement. The workflow extracts the
  tarball, starts it on a spare port and asserts the served token, the shell
  (including `web-adapter.js`), a 401 without the token and a 200 with it.
- **Container** — `web/Dockerfile` (Node 22 Alpine, non-root `ultron` user,
  `/data` volume, `/workspace` mount point) bakes in
  `ULTRON_WEB_ALLOW_REMOTE=1` and `0.0.0.0`, so `ULTRON_WEB_PASSWORD` is
  mandatory and a passwordless container exits instead of exposing the host.
  `.github/workflows/web.yml` builds the image, asserts that refusal, smoke-tests
  `/` (token injection) plus `/api/health` (401 without password/token, 200 with
  both), uploads the archives, and on `v*` tags pushes
  `ghcr.io/<owner>/ultron-web:<tag>` and `:latest`. The root `.dockerignore`
  keeps `mobile/`, `node_modules/`, `release*/` and git metadata out of the
  build context. `web/README.md` documents both deployment paths.
- `package.json` `homepage` is `https://example.com/ultron`, a placeholder
  required by fpm (deb/rpm); replace it with the real project URL before
  publishing installers.

