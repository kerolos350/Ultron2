# Ultron

A Claude-Code-style agentic coding **desktop app and CLI** built with plain HTML/CSS/JavaScript and Electron. It runs on **your own provider keys** (Gemini, OpenRouter, NVIDIA, OpenCode Zen, Claude Code, custom OpenAI-compatible endpoints) and includes a local offline provider — there is no Ultron cloud or account backend. When you choose a remote provider, prompts and attached context are sent to that provider under its privacy and retention policies; only local-model turns stay on-device.

[![verify](https://img.shields.io/badge/verify-104%2F104%20features%2C%20438%2F438%20functions-brightgreen)](./checks/)
[![web-check](https://img.shields.io/badge/web--check-15%2F15-brightgreen)](./tools/web-check.js)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## What Ultron is

Two surfaces share one feature registry (`js/features/FNNN-*.js`, one module per feature):

- **Desktop app** (`npm start`) — Electron window with a sidebar of saved chats / projects / pinned / recents, markdown chat pane, prompt composer with `@` mentions and `/` commands, tool-call cards, todos, changes panel, artifacts library, preview, embedded terminal, settings, themes/skins, approval dialogs, and a Customize view.
- **CLI** (`npm run cli`) — `ultron` interactive TUI plus non-interactive `-p` prompts, JSON / stream-JSON output, and feature/model/session/doctor/test commands.

Every capability is a registered module with actions and a built-in self-test. The UI and CLI call those actions; they do not reimplement feature logic.

## Quick start

```bash
# Clone
git clone <this-repo>
cd Ultron

# Install (no production deps needed to run; dev tooling is in package.json)
npm install

# Desktop app
npm start                    # Electron, opens a window
# Optional: enable remote debugging
# setsid ./node_modules/electron/dist/electron --disable-gpu --remote-debugging-port=9222 . &

# CLI / TUI
npm run cli                  # interactive
npm run chat                 # interactive chat alias
ultron -p "read SPEC.md"     # one-shot prompt
ultron -p "..." --json       # JSON output

# Verify everything
npm run verify               # node tools/verify.js  → 104/104 features, 438/438 functions
npm run web:check            # node tools/web-check.js → 15/15
```

| Command | What it does |
|---------|--------------|
| `npm start` | Electron desktop app |
| `npm run cli` | Interactive CLI/TUI |
| `npm run verify` | Feature self-test harness |
| `npm run web:check` | Web build checks |
| `npm run web` | Browser build at http://127.0.0.1:4790 |
| `npm run install-app` | Linux `.desktop` launcher + icon |

## Features (104 modules)

Grouped areas include: agent loop, streaming, model adapters (Gemini/OpenRouter/NVIDIA/Claude Code/custom), system prompt builder, context compaction, token/cost counter, retry/backoff, cancel turn, file/read/write/edit/multi-edit/glob/grep/bash/background shell, web fetch/search, todos, subagents, notebook edit, ask-question, plan-mode exit, image/PDF read, MCP tools, skills, worktrees, diagnostics, CLI mode, piped input, JSON output, keys store, basic window, permission modes (ask / auto / accept-edits / bypass / plan), allow/deny rules, approval dialog, path sandbox, slash commands, custom commands, skills, agents, hooks, MCP client setup, plugins, layered settings, output styles, status line, keybindings, project memory, saved chats/resume, checkpoints/rewind, export, Git integration, changes panel, terminal panel, notifications, sandbox levels, patch tool, agents.md reading, themes/skins, layout CSS, fast start, parallel tools, self-check harness, installer/shortcut, visual comparison, version saves, step log, sweep, agentic workflows, file viewer, config file, artifact library, view sessions/tool profiles, local voice transcription (Whisper), cross-session messages, interface languages (i18n + RTL), data reset, auto-compaction, provider catalogue, Claude Code marketplace.

See `SPEC.md` for the full feature specification with test marks, `Features.md` for the work list with per-function state, `Capabilities.md` for what ships and where to reach it, and `Failures.md` for honest gaps.

## Architecture

```
index.html            desktop shell markup
css/layout.css        single stylesheet + shared control tokens
js/app/               Electron main, preload, registry, web host/adapter, bridge
js/core/              context, sandbox, stores, provider probes, utilities
js/features/          one FNNN-*.js module per feature (104 modules)
js/ui/                renderer and shell modules (chat, settings, search, ...)
lang/<code>/          per-language translation.json, language.css, language.html (+ RTL)
bin/ultron.js         interactive CLI/TUI
web/server.js         browser build of the same registry (/api/*)
tools/                verify, web checks, contrast, packaging helpers
checks/               generated verification evidence
```

## Internationalization

The shell supports interface-language i18n with per-language assets (`lang/<code>/{translation.json,language.css,language.html}`) and a `lang/languages.json` index. Right-to-left languages (e.g. Arabic) set `direction: rtl` and mirror button/icon placement. Command/option names are localized for display and accepted as typing aliases; option flags (e.g. `--lang`) stay literal. Language changes restart/re-create the UI.

## Rust build

`ultron-rust/` is a Rust implementation of the same app: a Tauri v2 window running the unchanged UI, a native engine for the tool-backed features, and an embedded Actix web server that serves the full UI and the same `/api/*` contract.

```bash
cd ultron-rust
cargo build                     # binary at target/debug/ultron
cargo run -- --web              # serve the UI over HTTP and open a browser
cargo run -- --self-check       # native engine self-test
cargo build --release           # target/release/ultron
```

`ui/` in `ultron-rust/` is a copy of the JavaScript shell; run `ultron-rust/scripts/sync-ui.sh` after changing `index.html`, `css/` or `js/`. See `ultron-rust/README.md` for dependencies, key names and known gaps.

## Mobile & web

- `mobile/` — Capacitor 8 + Vite client that reuses desktop models/chats/tools over the LAN bridge (`npm run dev | build | verify | smoke | sync`).
- `web/` — `web/server.js` serves the same `index.html` + features over `/api/*` (`npm run web`, packaged with `npm run web:package`).

## Builds (desktop installers)

```bash
npm run dist:linux   # .deb, .rpm, .AppImage, .tar.xz
npm run dist:win     # Windows installers
npm run dist:mac     # macOS installers
node tools/cli-build.js           # standalone CLI binaries in release-cli/
npm run cli:package:linux         # CLI deb, rpm, AppImage, tar.xz
npm run web:package               # website archive in release-web/
```

CI runs per-platform workflows (desktop Windows/macOS/Linux, CLI, mobile Android/iOS, web) and executes `node tools/verify.js` + `node tools/web-check.js` before packaging. Installers are unsigned unless signing secrets are configured.

## Documentation map

| File | Purpose |
|------|---------|
| `README.md` | This file — GitHub landing page |
| `PROJECT.md` | Single project overview |
| `SPEC.md` | Feature specification and test marks |
| `Features.md` | Work list + per-function state |
| `Capabilities.md` | What ships and where to reach it |
| `Failures.md` | Honest gaps and environment limits |
| `CHECKLIST.md` | Generated per-feature verification table |
| `LOG.md` | Generated step log |
| `AGENTS.md` | Rules for agents editing this repo |
| `mobile/README.md` | Mobile client |
| `web/README.md` | Web build |
| `ultron-rust/README.md` | Rust/Tauri build |

## Local-first data

Desktop settings, sessions, checkpoints, keys and exports live under `~/.ultron` (overridable with `ULTRON_DATA`). The CLI keeps its language, sessions, keys and other state separate under `~/.ultron-cli` (overridable with `ULTRON_CLI_DATA`). Provider keys are stored encrypted (safeStorage or AES-256-GCM) and exposed only as masked values — keys are never printed in full. There is no Ultron cloud/account backend; remote-provider requests still go to the selected provider under its own privacy and retention policies.

## Contributing

- Read `SPEC.md` before editing.
- Run `node tools/verify.js` after changes (`104/104 features, 438/438 functions` expected).
- Keep each feature in its own `js/features/fNNN-*.js` file.
- This project is not a git repository; changes are uncommitted locally.

## License

MIT — see `LICENSE` (if present) or the repository license.
