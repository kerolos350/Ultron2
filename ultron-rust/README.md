# Ultron — Rust build

A Rust implementation of Ultron: the same desktop shell, the same 104 feature
modules (matching the upstream JavaScript build), and the same engine contract
contract — running on a Rust core with a Tauri window and an embedded HTTP
server instead of Electron + Node.

## What is Rust here

| Layer | Implementation |
|---|---|
| Desktop window | [Tauri v2](https://tauri.app) (system WebKitGTK on Linux) |
| UI shell | The original `index.html`, `css/` and `js/` (97 feature modules) in `ui/` |
| Engine / tools | Rust: `src/features/*` (files, shell, web, memory, sessions, keys, agent) |
| Bridge | `ui/tauri-adapter.js` exposes `window.ultron` backed by Rust commands |
| Inner browser | `src/web_server.rs` serves the whole UI and the same `/api/*` contract |
| Mobile bridge | `src/bridge.rs` — LAN HTTP API for the paired Ultron Android/iOS app |

Every UI action still flows through `invoke(id, action, args)`. In the desktop
window the adapter calls the `ultron_invoke` Rust command; when the UI is opened
in a browser it calls `POST /api/invoke` on the embedded Actix server. Both reach
the same dispatcher and the same process state, so a browser tab and the desktop
window share one workspace, chat list, key store and memory.

## Requirements

- Rust stable (1.80+)
- Linux: `webkit2gtk4.1-devel`, `libsoup3-devel`, `gtk3-devel` (Fedora names;
  Debian/Ubuntu: `libwebkit2gtk-4.1-dev`, `libsoup-3.0-dev`, `libgtk-3-dev`)
- macOS / Windows: normal Tauri prerequisites

Fedora:

```bash
sudo dnf install webkit2gtk4.1-devel libsoup3-devel gtk3-devel
```

## Build

```bash
cd ultron-rust
cargo build            # debug
cargo build --release  # release binary at target/release/ultron
```

## Run

```bash
cargo run -- --web          # serve the UI over HTTP and open a browser
cargo run                   # desktop window (Tauri)
cargo run -- --self-check   # exercise the native engine and exit
cargo run -- --help
```

`--web` prefers port 4790 and falls back to a free loopback port. It prints the
URL and the session token; opening the printed URL in any browser is enough
because the page receives its token inline. Set `ULTRON_NO_BROWSER=1` to skip
launching a browser (useful on headless machines and in CI).

Environment:

| Variable | Purpose |
|---|---|
| `ULTRON_UI_DIR` | Directory containing `index.html` (defaults to `./ui`) |
| `ULTRON_DATA_DIR` | Keys, memory, sessions, checkpoints (defaults to `~/.ultron`) |
| `ULTRON_NO_BROWSER` | If set, `--web` does not open a browser |

## Engine coverage

The dispatcher in `src/features/mod.rs` implements the tool-backed features
natively:

- Files: read, write, edit, multiedit, glob, grep, notebook edit, patch,
  `AGENTS.md` loading, sandbox path checks
- Shell: `bash` with a real timeout, background jobs (`bashBg`/`bashOutput`/
  `bashKill`), git status/commit
- Web: `webFetch` (HTML → text) and `webSearch` (DuckDuckGo HTML)
- Memory: project memory file and user facts
- Sessions: JSONL save/resume, index, export (md/json/html), checkpoints/rewind
- Keys: persisted store with masked listing
- Agent: `runTurn` tool loop plus OpenAI, Anthropic and Gemini request mapping,
  model catalogue, and an offline `ultron-local` model so the app works without
  a key

Actions that only drive UI state (panels, themes, layout, visual comparison,
installer helpers, …) return a structured `{ status: "ok", rust: true }` result
instead of failing, so the renderer's 104 modules keep working. Features that
need a real model call return an explicit error when the matching key is absent.

## Keys

Add keys in **Settings → Keys**, or write `~/.ultron/keys.json` (mode `0600`).
The provider lookup checks these names:

| Provider | Key names checked |
|---|---|
| Gemini | `gemini`, `google`, `GEMINI_API_KEY` |
| Anthropic | `anthropic`, `claude`, `ANTHROPIC_API_KEY` |
| NVIDIA | `nvidia`, `NVIDIA_API_KEY` |
| OpenRouter | `openrouter`, `OPENROUTER_API_KEY` |
| OpenAI | `openai`, `OPENAI_API_KEY` |

Model IDs route by prefix (`gemini-…`, `nvidia/…`, `anthropic/…`, `gpt-…`,
`openrouter/…`); anything else is treated as an OpenAI-compatible custom model.

## Command line

The same binary is the CLI (see `--help`). Besides the engine commands
(`prompt`, `chat`, `sessions`, `models`, `keys`, `memory`, `usage`, `cache`,
`instructions`, `checkpoints`, `export`, `web`, `doctor`, `diagnose`,
`selfcheck`), the registry commands are read-only mirrors of the desktop data:

| Command | Shows |
|---|---|
| `projects` | Projects and the folders/chats grouped under them |
| `mcp` | Configured MCP servers |
| `skills` | Builtin and user skills with their bodies |
| `agents` | Agent definitions (name, model, prompt) |
| `plugins` | Plugin bundles (install, browse, remove, marketplace) |
| `worktrees` | Git worktrees of the workspace |
| `language` | Available interface languages and current language details (F097) |

Add `--json` for machine-readable output; text output matches the JavaScript
CLI.

## Mobile bridge

`src/bridge.rs` implements the LAN server the Ultron mobile app talks to. It is
a protocol-compatible port of `js/app/remote-bridge.js`:

- Starts with the desktop window when `~/.ultron/bridge.json` has
  `"enabled": true`; Settings → Mobile turns it on or off and can restart it.
- Binds `0.0.0.0` on the saved port (default 4780, then 4781…4789 if taken) and
  persists the port that was actually bound.
- Pairing uses a six-digit code valid for five minutes, rate-limited to eight
  attempts per minute per IP. The bearer token and paired devices live in
  `~/.ultron/bridge.json` (mode `0600`).
- `toolPolicy` is `off`, `read-only` (read/glob/grep/webfetch/websearch) or
  `full`; the agent loop filters both the tool schema and tool execution.
- Routes: `/api/health`, `/api/pair`, `/api/info`, `/api/models`,
  `/api/sessions`, `/api/sessions/{id}` (GET/DELETE), `/api/chat` (JSON or SSE)
  and `/api/cancel`. Every route except health and pair needs the token.

The Mobile settings pane reads the live state through the `ultron_bridge`
command (and `/api/bridge` on the embedded server), so it shows the same
Listening badge, LAN URLs and pairing code as the Electron build.

## Keeping the UI in sync

`ui/` is a copy of the JavaScript app's shell. After changing `index.html`,
`css/` or `js/` in the repository root, run:

```bash
./scripts/sync-ui.sh
```

It copies the UI and re-applies the `tauri-adapter.js` script tag (the adapter
itself lives at `ui/tauri-adapter.js`, outside the synced `ui/js/` tree).

Re-run it only when the upstream tree is quiet. The upstream build is at 90
features (F090) and is still being edited, so the copy in `ui/` intentionally
trails it; syncing mid-change would ship scripts whose Rust actions do not
exist yet. The Rust-only patches in `ui/js/ui/renderer.js` (the `|| 89`
manifest fallback) are small enough to re-apply by hand after a sync if the
upstream file loses them.

## Deliberate gaps

- The upstream build added an "Agent models" settings pane and `/workflow`
  slash commands on top of F090, plus a function-contract manifest
  (`js/core/contracts.js`) and smaller UI changes (tray chat labels, approval
  dismissal, change-count notes). Those land in `ui/` once the upstream work
  settles; until then the Rust CLI `chat` pane does not render the workflow tab.
- F095 Local voice transcription depends on transformers.js and ffmpeg for
  on-device Whisper transcription. The Rust build reports the engine as
  unavailable and returns the same `EENGINE` error the JavaScript build returns
  when the runtime is missing. Use the JavaScript build for local speech.
- PDF text extraction is stubbed (use the JavaScript build or an external tool).
- MCP client calls, subagents, hooks and plugins are not implemented natively;
  their UI actions return the structured stub.
- Bundling: `tauri.conf.json` uses `frontendDist: "ui"` so development runs use
  the repository copy. A packaged bundle must ship `ui/` next to the executable
  (or set `ULTRON_UI_DIR`); the resolver checks `ui/`, `resources/ui`,
  `../Resources/ui` and `../share/ultron/ui`.

## Verification

```bash
cargo run -- --self-check
cargo run -- --web    # then:
curl -s http://127.0.0.1:4790/api/health
curl -s http://127.0.0.1:4790/api/manifest
```

The self-check reads a file, runs a shell command, globs, proves the sandbox
rejects `../escape`, round-trips a key, and asserts the catalogue holds 97
features.

Mobile bridge smoke test (desktop build running):

```bash
curl -s http://127.0.0.1:4781/api/health
CODE=$(curl -s http://127.0.0.1:4790/api/bridge | jq -r '.value.pairingCode')
curl -s -X POST -H 'Content-Type: application/json' \
  -d "{\"code\":\"$CODE\",\"device\":\"Test phone\"}" http://127.0.0.1:4781/api/pair
# use the returned token:
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4781/api/info
```
