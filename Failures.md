# Failures.md

Honest record of what is **not** implemented, only partially implemented, or cannot be
proven in this environment.

## Specification features

**None of the SPEC.md features are unimplemented.** The verification bot loads every
discovered module, validates every manifest and every exported function contract, and
every module's self-test passes (`104 features passed, 0 failed · 438/438 functions
passed, 0 load errors`). The registry has no fixed feature-count limit. This file therefore records the remaining
gaps *around* those features and the parts that depend on hardware, keys or network.

## Partial implementations (feature passes, live use differs)

| Area | Gap |
|------|-----|
| F006 Real Claude Code option | The bridge spawns a local `claude`/`claude-desktop-unofficial` process and parses its JSON event stream. Tests use a fake CLI script; live behaviour depends on the installed CLI's version and event format. |
| F021 WebFetch / F022 WebSearch | Both perform real HTTP requests, but tests use local fixtures. WebSearch scrapes DuckDuckGo HTML, which can be rate-limited, CAPTCHA-blocked or changed without notice. No paid search API is bundled. |
| F028 Image read | Reads PNG/JPEG/GIF/WebP dimensions and metadata. It does not give the offline local model vision; image understanding needs a vision-capable provider. |
| F029 PDF read | Best-effort text extraction for simple PDFs. No OCR, no scanned-page support, no layout reconstruction. |
| F048 MCP client | Only stdio JSON-RPC servers are supported. HTTP/SSE MCP transports are not implemented. |
| F060 Terminal panel | Line-oriented child `bash` process with streamed output. There is no PTY, so full-screen curses/TUI programs, terminal resizing and interactive prompts are not supported. |
| F039 `auto` permission mode | A heuristic classifier flags obviously risky commands; it is not a trained/ML safety classifier and must not be treated as a security boundary. |
| F039 approval flow (headless CLI) | The desktop renderer gates every tool through `checkPerm` → approval dialog before execution. The non-interactive CLI prompt path uses `F001.runTurn`, which does not pause for approval dialogs; use the desktop app (or run with an allow/bypass mode deliberately) when you need interactive approve/deny. |
| F042/F062 Sandbox | Enforced for the built-in file/bash tools by path checks. A deliberately malicious plugin or arbitrary spawned process is outside that boundary. |
| F049 Plugins | Plugins are local JavaScript loaded by the app. They run with the app's privileges; there is no per-plugin sandbox. Only install plugins you trust. |
| F083 Self-check screenshot | Real PNG capture needs the Electron renderer. In a plain-Node/CLI run the harness writes `checks/selfcheck/screenshot.json` stating that capture was unavailable. |
| F085 Installer | Writes a Linux `.desktop` entry and copies the SVG icon. There are no macOS `.app`/`.dmg`, Windows `.exe`/MSI or code-signed/notarized installers. |
| F086 Visual comparison | Compares 8-bit non-interlaced PNGs (color types 0/2/4/6). It cannot verify the SPEC's "96% visual match" claim without reference screenshots of the target app; the tooling and scoring exist, the reference images do not. |
| F087 Version saves | Uses git commit + tag when the cwd is a worktree and a JSON manifest fallback otherwise. The project folder itself is not a git repository, so project-level runs use the manifest fallback. |
| F003/F004/F005/F066 providers | Real calls need the user's own API keys and network access. No keys are shipped; automated tests use local fake servers. Pricing/token accounting is approximate. |
| F002/F067 streaming | The offline model returns a full reply, so the desktop UI replays it in chunks. Token-by-token provider streaming is implemented in the adapters/parsers but depends on the provider's stream format. |
| F035 Piped input | Text stdin only. Binary stdin is not interpreted. |

## Desktop shell gaps

The shell parity pass is UI code, so these limits sit outside the feature
self-tests even though the Electron probes exercise them.

| Area | Gap |
|------|-----|
| Appearance tab | Rendered by `js/appearance.js` and appended to the F078 settings modal by the renderer. The F078 module itself is unchanged (its self-test pins seven tabs), so `node tools/verify.js` proves the seven feature tabs, not the shell Appearance tab. Probe evidence covers Appearance instead. |
| Visual match (F086) | The layout follows `claude-desktop-clone-v7.html` by inspection. There are still no reference PNGs of the target app, so F086 can score screenshots but cannot prove a numeric "96% match". |
| Streaming (F002/F067) | The offline local model returns a complete reply; the desktop UI reveals it in chunks. Real token streaming depends on provider support. |
| Layout checks | Verified on Linux X11/Wayland only. Wayland clamps the initial window to roughly 661 px wide, so wide-layout checks resize after launch; macOS/Windows window chrome and scaling are untested. |
| Session/project state | Pinned chats, projects, groups and routines are renderer-managed arrays persisted through `F078.saveSetting` (`pinnedSessions`, `projects`, `groups`, `routines`), not new feature modules. They survive restarts but are not part of the F055 session index format. |
| Open in new window | Spawns an independent Electron window that reloads `index.html?session=<id>`; it reuses the same on-disk state but the two windows do not live-sync a chat, so edits in one are not pushed to the other until reload. |
| Draft sidebar entry | A brand-new chat is shown in Recents as "New chat" and can be pinned/grouped/renamed before it is saved; it only becomes a real `.jsonl` session once a message is sent or it is renamed/deleted. |
| Terminal (F060) | Still a line-oriented pipe, not a PTY; full-screen TUI programs and terminal resizing remain unsupported. |
| Appearance contrast | Accent/background pairs are chosen for comfortable contrast but are not run through an automated WCAG audit beyond the F079 theme check. |
| Built-in Browser | Embedded browsing uses an iframe, so sites that set frame-ancestors/X-Frame-Options restrictions will not render; use the floating BrowserWindow. The browser is not a full browser profile manager and does not provide persisted cookies/download management. |
| Usage dashboard | Turn ledger is renderer-local `localStorage`, capped at 500 entries; it is not synced across devices or included in session exports. Cost is an estimate and cached-token counts depend on provider usage metadata. |
| Incognito | Transcript is transient and not saved by the shell, but provider requests still leave the machine if a remote model is selected; this is not a network-isolation or zero-retention guarantee. The privacy note is informational, not an enforcement or retention guarantee from the provider. |
| Provider connectivity test | Tests a provider's `/models` endpoint and may fail for compatible APIs that do not expose it, even if chat works. It requires network access and valid credentials. |
| Search palette | Tasks and Scheduled category filters currently have no populated task/scheduler index; their category surfaces show no results. |
| Mobile app (`mobile/`) | Capacitor 8 + Vite client in its own npm project (`npm run verify` 18/18, `npm run smoke` 7/7 in Chromium with a stubbed bridge). The version is single-sourced from `mobile/package.json` (`0.1.0`): Vite injects `__APP_VERSION__`, Gradle reads it with `-PultronVersionName`/`-PultronVersionCode` overrides, and Xcode uses `MARKETING_VERSION`. Android builds locally (JDK 17–21 + Android SDK 36): `mobile/builds/Ultron-<version>-{debug,release}.apk` and `Ultron-<version>-release.aab`, the release signed with a locally generated keystore (`~/.Android/keystores/ultron-mobile.jks`; use your own Play upload key for a store release). The iOS IPA cannot be produced on Linux because code signing needs Xcode, so `.github/workflows/mobile-ios.yml` builds it on a macOS runner (unsigned without Apple secrets, signed with them); `mobile/tools/verify.js` and `mobile/tools/smoke.js` are separate from the 104-feature bot. |
| Web app (`web/server.js`) | Serves the same shell and feature registry to a browser. `tools/web-check.js` (15/15) covers start/stop, tokens, static allowlist, registry invoke, port conflicts, workspace override and the LAN password gate; the in-app Web app tab drives `js/app/web-host.js`. Electron itself cannot be launched here, so its lifecycle was exercised through the factory. The browser shell was smoke-checked headlessly (top bar, composer, removed buttons, Web app tab). |
| Settings nav (Mobile / Web app) | `js/ui/renderer.js` `SETTINGS_GROUPS` now lists Mobile and Web app entries; `mobile`/`web` panes are provided by `js/ui/settings-extra.js`. The F078 self-test still pins the seven feature tabs, so the shell nav is covered by the browser probe, not the feature bot. |

## Not implemented (out of scope for the shipped feature catalogue)

- Cloud-hosted sessions, team sharing, account login or sync.
- SSH, WSL, dev-container or remote-workspace execution.
- A packaged standalone binary bundled with Electron (the app runs from source via
  the installed `electron` binary).
- Auto-update, crash reporting/telemetry, and code signing.
- A full terminal emulator (PTY, tabs, split panes, shell integration).
- Anthropic/Claude branding or assets — intentionally excluded (F084 enforces this).

## Environment caveats

- Linux + X11/Wayland is the only environment exercised here. Electron source is
  cross-platform, but the desktop-entry installer (F085) is Linux-specific.
- A graphical session is required for the Electron window. The CLI and verification
  bot run headless.
- REA visual inspection needs a running GUI and the REA provider; results depend on
  the provider being installed and healthy (`rea doctor`).
- Provider model catalogues are cached for 15 minutes; offline use falls back to the
  built-in catalogue.
- The in-app F083 self-check reports **88/88 inside Electron** (verified by
  `/tmp/opencode/probe4.js`, which raised the `Self-check passed: 88/88` alert).
  F061 previously expected a fallback `notification` event that a native Electron
  notification does not emit; the test now accepts the native path, so the self-check
  and `node tools/verify.js` (104/104 features, 438/438 functions) agree.
- The self-check runs tool calls that can trip the F041 approval gate; from a probe the
  run pauses on the "Approve tool call" modal until it is approved or denied. This is
  the intended safety flow, not a failure.
- A window opened with `?session=<id>` or `?view=<name>` restores the stored
  `lastView`; only a fresh data directory (`ULTRON_DATA`) opens on the chat default.
- `rea` is not installed on this machine, so REA-driven inspection cannot be re-run
  here. Visual parity was checked by Electron screenshots and manual comparison with
  `claude-desktop-clone-v7.html`.
## Gaps found during the 2026-11-14 provider/memory pass

- **Attachments are text-only context.** Image/document uploads are flattened
  into the prompt (`[Image attached: name (W×H) at path]` / fenced file text);
  binary image pixels are not sent to the model. The live NVIDIA turn proved the
  text path works; true multimodal image upload would need per-provider vision
  payloads (F066 `buildRequest` extension).
- **`ultron:provider-test` probes only OpenAI-style `/models`.** Anthropic and
  Gemini endpoints do not expose that path, so "Test" on those providers reports
  "no /models endpoint answered" even when the key is valid. Chat itself works.
- **Strict provider errors are new behaviour.** Previously any adapter failure
  silently fell back to `ultron-local` (which could look like the provider
  answered). Non-local turns now show a red error bubble — deliberate change,
  recorded so it is not mistaken for a regression.
- **NVIDIA entitlement**: only `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`
  is callable with this account key; other catalogue entries 404. The picker
  therefore lists only that model (F005/F007).
- **Model-picker cache lag (fixed 2026-11-14).** F007 caches its catalogue for
  15 minutes, so a newly added custom provider's `provider:model` options did
  not appear until the TTL expired or a restart. Fixed: the renderer's
  `providers:changed` handler now calls `refreshModels(true)` (cache-bypassing
  `refresh`), and `removeProvider` also emits the event. Found and fixed by
  probe11 before its fake providers would answer.
- **Ctrl+K palette picks did nothing (fixed 2026-11-14).** `js/search.js` `choose()` called `close()` — which nulls the module-level `onPick` — before reading it, so clicking or pressing Enter on any palette item silently closed the palette without running the action (new session, settings, incognito, …). Found by probe12 when the "Incognito chat" item failed to toggle incognito; fixed by capturing `onPick` before `close()`.
- **Incognito turns were persisted (fixed 2026-11-14).** The "nothing is saved"
  promise only held for the incognito welcome-screen composer. Turns typed into
  the main composer while incognito went through the normal pipeline and were
  written to disk twice: `persistSession` → `F055.saveSession` into the real
  session file, and `F071.pushPrompt` into prompt-history.json (confirmed by a
  marker prompt appearing in `/tmp/opencode/probe-data/sessions/*.jsonl`).
  Fixed by guarding both calls with `state.incognito`; probe14 proves a marker
  prompt leaves no trace in sessions or prompt history. Note: aggregate token
  usage totals (F010) still include incognito turns — they contain no message
  content, which matches the on-screen promise (history/memory/search).

## Shell navigation fixes (2026-11-19)

- **Routines sometimes opened Customize instead (fixed 2026-11-19).** The
  Customize overlay is an independent `#u-customize-view` panel with per-view
  open state, but `currentMainView()` maps the Routines view to `'chat'`, so
  `syncCustomizePanel()` restored *Chat's* overlay while Routines was active.
  Whether clicking Routines showed Routines or Customize depended on hidden
  per-view state (it only misbehaved when Chat's Customize had been left open),
  which read as random. `syncCustomizePanel()` now only shows the overlay when
  the active view is Chat or Code; per-view open/scroll state is preserved, so
  returning to Code restores Code's overlay and Chat keeps its own.
- **Customize button toggled an invisible panel (fixed 2026-11-19).** From
  Routines the nav button called `customizeOpenFor()`, which reports Chat's
  hidden flag, so a click could silently clear it without opening anything. The
  handler now toggles on `customizeVisible()` (panel actually on screen) and
  otherwise opens Customize, switching to Chat first.
- **Customize nav highlight was Code-only.** The sidebar item highlighted only
  when Customize was open in Code; the same overlay opened from Chat left the
  item unhighlighted. The highlight now follows the visible overlay.

- **Routines cleared the Code segment (fixed 2026-11-19).** `switchView()` set
  the Chat/Code segmented control with `view === 'chat'` / `view === 'code'`
  only, so opening Routines removed the highlight from *both* buttons and the
  view indicator vanished. Routines opens from the code sidebar
  (`data-sidebar="code"`), so the Code segment now stays active while Routines
  (or any code-side subpage) is shown; Chat still activates only for chat.

## Routine scheduling and bulk delete (2026-11-19)

- **Routines could only run on demand.** The Routines page stored a prompt and a
  free-text date but nothing executed it. It now has a `repeat` cadence
  (`none | hourly | daily | weekdays | weekly | monthly | yearly`) plus `time`,
  `weekday`, `monthday`, `month` and a computed `nextRun`; the renderer's
  scheduler checks every 15 s while the app is open.
- **A missed cadence would have fired at launch.** Normalizing overdue routines
  at boot would have started every backlogged run and spent tokens in the
  background. `normalizeRoutines()` now rolls `nextRun` forward to the next
  occurrence (recording a `missed` count) instead of firing immediately; only
  cadences that come due after boot run.
- **Scheduled runs collided with the user.** A run switches to a fresh session,
  so it must not start over an in-flight turn, an open modal (including the
  routine editor) or an unsent draft. `tickRoutines()` returns early in those
  cases; for a draft it shows one alert per routine per day and retries after
  the composer clears. Metrics use the bottom alert stack, not toasts.
- **One-off and recurring fields could disagree.** Editing a one-off into a
  cadence used to leave `scheduledAt`/`nextRun` behind, and a cadence switched
  back to "On demand" kept a stale next run. The dialog clears the unused
  fields on save; paused routines resume with a fresh `nextRun` instead of
  replaying the time they were paused.
- **Bulk delete needed state, not DOM.** Re-rendering the row list after each
  checkbox replaces the inputs, so holding element references (or relying on
  `checked`) drops selections. Selection lives in
  `state.routineSelection` (in-memory, pruned against current ids on every
  render) and the delete-selected action always confirms with a dialog naming
  the routines. Deleting one row clears its id so the count cannot go stale.
- **Row meta duplicated AM/PM.** `toLocaleString` with 2-digit hours used the
  locale's 12-hour default, producing "08:30 AM" beside the cadence's own
  "08:30". `routineWhenLabel()` now requests `hour12: false`.

## Ask menu labels (2026-11-19)

- **The permission menu exposed internal ids.** The ask chip listed `ask`,
  `accept-edits`, `plan`, `bypass`, `auto`; the labels now read *Ask for
  approval*, *Approve for me*, *Accept edits*, *Full access* and *Plan mode
  (read-only)*. Stored values are unchanged, so `F039` validation, rules and
  `F078` settings keep working; the Settings → Rules dropdown uses the same
  labels, and the compact chips show Ask / Approve / Accept edits / Full access
  / Plan.

## Agentic workflow gaps (2026-11-19)

- **Per-task models need a stored key.** Settings → Agent models filters the
  picker to providers that still have a key, and F090 downgrades a step whose
  provider lost its key (`falls back from …` in `/workflow run`). With no key at
  all a workflow still runs on `ultron-local`, whose replies are deterministic
  and labelled as local — they are not real model output.
- **Retired model ids used to dead-end a whole run.** The Gemini catalogue was a
  hardcoded list (`gemini-2.5-pro`, `2.0-pro`, `1.5-*`), and Google now answers
  `404 … no longer available to new users` for several of them. F003 now lists
  `generateContent` models with the stored key and retries a 404/410 once on a
  live model (`fallbackFrom` records the swap); F007's catalogue version is
  bumped so the old cached list is discarded.
- **Workflow steps are read-only only when the task is.** `coding`, `testing`
  and `docs` steps grant write/bash tools by design, so `/workflow run` can edit
  the working tree. Use `/workflow run --steps=planning,review` to preview a
  plan without touching files.
- **No live progress stream in the transcript.** `/workflow run` is one blocking
  call (the window stays responsive) and prints the per-step summary when it
  finishes; `workflow:step` events are emitted for other surfaces but the chat
  timeline does not render them yet.
- **Sub-agent model failures still degrade silently.** F024 falls back to its
  deterministic summary when its model call throws, so one broken step never
  aborts a workflow. The chat-level `/workflow run` output shows the error for
  steps executed by F090 itself.

## Known limitations of the chat extras (2026-11-16)

- **Attachments are dropped on Continue / edit-resend.** The pause card's
  Continue and the ✎ edit-resend path re-run the prompt text only; any files
  attached to the original message are not re-attached (startTurn is called
  with `[]`).
- **Old sessions have no message timestamps.** Action bars (time, copy, votes)
  only appear on messages created after this change; sessions restored from
  disk have no `at` field, so their entries render without action bars until
  they are re-rendered from a new turn.
- **Votes and clamps are not persisted.** 👍/👎 state and Show more/less state
  live in memory (keyed per app run); reloading the window resets them.
- **Read aloud uses the OS/browser speech engine** (window.speechSynthesis);
  there is no offline voice model and playback cannot be seeked, only cancelled.
- **Aggregate usage totals still count incognito turns** (unchanged from
  probe14 note): the F010 aggregate includes tokens spent on turns whose
  content is never persisted.
- **Injected `<style>`/inline-style screenshots are probe-only.** The probe
  review shots force `.msg-actions` visible via JS-set inline styles because
  hover-only affordances do not show in headless captures; the app itself
  never injects styles at runtime.

## Known limitations of packaging and the website version (2026-11-16)

- **Only Linux artifacts were built locally.** `release/` contains the four
  Linux targets (AppImage, deb, rpm, tar.xz) verified on this Fedora host;
  Windows (NSIS `.exe`, `.msi`, `.zip`) and macOS (dmg + zip, x64/arm64) are
  produced by `.github/workflows/desktop-windows.yml` and
  `.github/workflows/desktop-mac.yml` on `windows-latest`/`macos-latest`,
  because building those locally would need wine/WiX/NSIS and Xcode.
- **The standalone CLI is large.** Each `@yao-pkg/pkg` binary embeds a Node 24
  runtime (about 74 MB Linux, 92 MB Windows before packaging); the deb, rpm,
  AppImage and tar.xz compress it to 20–30 MB. macOS binaries are only built in
  CI (one runner per architecture) because bytecode cross-compilation is not
  reliable.
- **Artifacts are unsigned.** Signing happens only when
  `DESKTOP_CSC_LINK`/`DESKTOP_CSC_KEY_PASSWORD` (and Apple notarization secrets)
  are configured; without them Windows SmartScreen and macOS Gatekeeper warn.
- **`package.json` `homepage` is a placeholder.** fpm refuses to build deb/rpm
  without one, so `https://example.com/ultron` is set; replace it with the real
  project URL before publishing installers. `linux.maintainer` uses the same
  placeholder address.
- **The container's default workspace is `/app`.** The image exposes
  `/workspace` but the user must select it in `Settings → Workspace`; without a
  mounted volume, `/data` (keys, sessions, memory) is lost when the container is
  removed. The image must be given `ULTRON_WEB_PASSWORD` or it exits.
