# PROJECT.md

Single project overview for Ultron. Feature-level detail lives in `SPEC.md`,
`Features.md`, `Capabilities.md` and `Failures.md`; generated run evidence lives
in `CHECKLIST.md` and `LOG.md`.

## What Ultron is

Ultron is a Claude-Code-style agentic coding **desktop app and CLI** built with
plain HTML/CSS/JavaScript and Electron. It uses your own provider keys (Gemini,
OpenRouter, NVIDIA, OpenCode Zen, 9Router, custom OpenAI-compatible endpoints)
and also offers a local offline provider.

The product surface has two halves:

- **Desktop app** — sidebar with projects, pinned chats and recents; markdown
  chat with tool cards, todos, changes, artifacts, preview, terminal, settings
  and Customize views.
- **CLI/TUI** — `ultron` opens a full-window terminal UI; the same commands work
  non-interactively with `-p`, `--json` and exit codes.

## Architecture

```
index.html            desktop shell markup
css/layout.css        single stylesheet + shared control tokens
js/app/               Electron main, preload, registry, web host/adapter, bridge
js/core/              context, sandbox, stores, provider probes, utilities
js/features/          one FNNN-*.js module per feature (104 modules)
js/ui/                renderer and shell modules (chat, settings, search, ...)
bin/ultron.js         interactive CLI/TUI
web/server.js         browser build of the same registry
tools/                verify, web checks, contrast, packaging helpers
checks/               generated verification evidence
```

Every capability is a registered module with actions and a self-test. The UI and
CLI call those actions; they do not reimplement feature logic.

## Run

```bash
npm install
npm start                 # Electron desktop app
npm run cli               # interactive CLI/TUI
npm run verify            # feature verification (104/104 expected)
npm run web               # browser build at http://127.0.0.1:4790
```

The package entry point is `js/app/main.js`. Linux desktop launcher:
`npm run install-app` (or `node bin/ultron.js install`).

## Rust build

`ultron-rust/` is a Rust implementation of the same app: a Tauri v2 window
running the unchanged UI, a native engine for the tool-backed features, and an
embedded Actix web server that serves the full UI and the same `/api/*` contract.
That server is the inner browser capability: a normal browser can drive the same
workspace, keys, chats and tools as the desktop window.

```bash
cd ultron-rust
cargo build                     # binary at target/debug/ultron
cargo run -- --web              # serve the UI over HTTP and open a browser
cargo run -- --self-check       # native engine self-test
cargo build --release           # target/release/ultron
```

`ui/` in `ultron-rust/` is a copy of the JavaScript shell; run
`ultron-rust/scripts/sync-ui.sh` after changing `index.html`, `css/` or `js/`.
See `ultron-rust/README.md` for dependencies, key names and known gaps.

## Builds

```bash
npm run dist:linux|dist:win|dist:mac   # desktop installers in release/
node tools/cli-build.js                # standalone CLI binaries in release-cli/
npm run cli:package:linux              # CLI deb, rpm, AppImage, tar.xz
npm run web:package                    # website archive in release-web/
```

The standalone CLI is built with `@yao-pkg/pkg` against Node 24 targets. It
embeds only the runtime tree (`bin/`, `js/`, `assets/`, `css/`, `index.html`,
`tools/fixtures`), so no Node install is needed to run it. `release-cli/`
receives `ultron-linux-x64`, `ultron-win-x64.exe` and `ultron-macos-{arm64,x64}`
plus the Linux packages and checksums.

## CI workflows

Each target has its own workflow, so a failure in one platform does not hide
the others:

| Workflow | Runner | Artifacts |
|---|---|---|
| `.github/workflows/desktop-windows.yml` | `windows-latest` | NSIS `.exe`, `.msi`, portable `.zip` |
| `.github/workflows/desktop-mac.yml` | `macos-latest` | `.dmg`, `.zip` (x64 + arm64) |
| `.github/workflows/desktop-linux.yml` | `ubuntu-latest` | `.deb`, `.rpm`, `.AppImage`, `.tar.xz` |
| `.github/workflows/cli.yml` | Linux/Windows/macOS | CLI binaries + Linux `.deb`/`.rpm`/`.AppImage`/`.tar.xz` |
| `.github/workflows/mobile-android.yml` | `ubuntu-latest` | debug/release `.apk`, `.aab` |
| `.github/workflows/mobile-ios.yml` | `macos-15` | signed or unsigned `.ipa` |
| `.github/workflows/web.yml` | `ubuntu-latest` | website `.tar.gz`/`.zip`, GHCR image |

Desktop and mobile workflows run `node tools/verify.js`, `node tools/web-check.js`
(desktop) or the mobile `verify`/`smoke` scripts before packaging. Installers are
unsigned unless the signing secrets documented in `SPEC.md` are set.

## Verification status

- Registry: **104/104 feature modules loaded**
- Feature self-tests: **104 passed, 0 failed, 0 load errors**
- Web build checks: **15/15 passed**
- Mobile checks: **18/18 unit + 7/7 smoke passed**
- Contrast checks: **70/70 pairs pass**

Run `node tools/verify.js` after any change. `CHECKLIST.md` is rewritten by the
F089 end-to-end sweep; `LOG.md` receives step entries from F088.

## CLI commands

Interactive TUI plus non-interactive dispatch:

```
prompt, chat, features, capabilities, models, sessions, config, doctor, test,
mcp, skills, agents, checkpoints, export, diagnose, worktrees, projects,
memory, instructions, cache, usage, install, selfcheck, version
```

Common options: `-p/--print`, `-m/--model`, `--output-format text|json|stream-json`,
`--json`, `--cwd`, `--resume`, `--agent`, `--sandbox`, `--format`, `--output`,
`--path`, `--max-files`, `--repo`, `--force`, `--scope`.

In the TUI, `/` opens the same built-in command catalogue. `/checkpoints`,
`/export`, `/diagnose`, `/instructions` and `/cache` mirror the desktop surfaces.

## REA setup

REA (Reverse Engineer Anything) is installed and aligned with OpenCode. Doctor
checks pass for Node, Ghidra installation/version/headless/native decompiler/Java
and OpenCode registration. OpenCode timeouts are compliant. No commercial
engines were installed. REA is optional for normal Ultron development.

## Removed UI (intentional)

The shell no longer contains non-functional or fake controls. Notable removals:

- Legacy duplicate sidebar/chat/model-picker shell (`#app`), now replaced by the
  feature-driven `#ultron-shell`.
- Top-bar search button (Ctrl+K and the sidebar Search remain).
- Decorative project chevron and redundant folder subline.
- Fake model entries for providers without a stored key.
- Seeded example browser tab.
- Duplicate toast layer; alerts and toasts share one notice stack.
- Silent provider fallback for non-local models; failures now show an error.

## Documentation map

| File | Purpose |
|---|---|
| `SPEC.md` | Feature specification and marks |
| `Features.md` | Work list plus reference comparison appendix |
| `Capabilities.md` | What ships and where to reach it |
| `Failures.md` | Honest gaps and environment limits |
| `CHECKLIST.md` | Generated per-feature verification table |
| `LOG.md` | Generated step log |
| `AGENTS.md` | Rules for agents editing this repository |
