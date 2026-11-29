# Ultron mobile

Android and iOS client for Ultron desktop. It is a Capacitor 8 + Vite app that
reuses the desktop's models, chats and tools over the LAN bridge, and can also
talk to providers directly from the phone with its own keys.

```
mobile/
  index.html            shell markup (boot screen, top bar, transcript, tab bar)
  src/
    main.js             bootstrap + controller (screens, actions, native glue)
    core/               transport, storage, sessions, keys, providers, agent
    ui/                 transcript, composer, chats, settings, theme, dom helpers
    assets/             logo
  android/ ios/         generated Capacitor native projects
  tools/                verify.js (static + unit), smoke.js (Playwright browser)
```

## Develop

```bash
cd mobile
npm install

npm run dev        # Vite dev server in a browser (localStorage backend)
npm run build      # production bundle in dist/
npm run verify     # static integrity + unit tests (npm run build included)
npm run smoke      # Playwright smoke against dist (needs a fresh build)
npm run sync       # build + cap sync (copies dist into android/ and ios/)
```

Open the native projects after a sync:

```bash
npm run open:android
npm run open:ios
```

Building an installable APK or iOS archive needs the Android SDK or Xcode; the
native projects can be generated and synced from any machine, but the final
compile runs in Android Studio / Xcode.

## Build the apps

### Android APK / AAB (any OS, including Linux)

Needs a JDK 21 (Gradle 8.14/AGP 8.13 reject newer JDKs) and an Android SDK with
platform 36 and build-tools 36.0.0. With `sdk.dir` in
`android/local.properties` or `ANDROID_HOME` set:

```bash
export JAVA_HOME=/usr/lib/jvm/temurin-21-jdk     # or any JDK 17-21
export ANDROID_HOME="$HOME/Android/Sdk"

npm run build && npx cap sync android
cd android

# debug (debug key, installable as-is)
./gradlew --no-daemon assembleDebug

# signed release APK + Play bundle
./gradlew --no-daemon assembleRelease bundleRelease \
  -Pandroid.injected.signing.store.file="$HOME/Android/keystores/ultron-mobile.jks" \
  -Pandroid.injected.signing.store.password="$(cat $HOME/Android/keystores/ultron-mobile.pass)" \
  -Pandroid.injected.signing.key.alias=ultron \
  -Pandroid.injected.signing.key.password="$(cat $HOME/Android/keystores/ultron-mobile.pass)"
```

Outputs (also copied to `mobile/builds/`):

| File | Notes |
|---|---|
| `app/build/outputs/apk/debug/app-debug.apk` | debug-signed, `com.ultron.mobile` |
| `app/build/outputs/apk/release/app-release.apk` | signed with the keystore you pass in |
| `app/build/outputs/bundle/release/app-release.aab` | upload to Google Play |

The version name comes from `mobile/package.json` (Vite injects
`__APP_VERSION__`, Gradle reads the same file, and Xcode's `MARKETING_VERSION`
matches it). Override it for a single build:

```bash
./gradlew assembleRelease \
  -PultronVersionName=0.2.0 -PultronVersionCode=42
```

`versionCode` must increase with every upload; CI uses `github.run_number`.

CI: **`.github/workflows/mobile-android.yml`** runs the same commands on
`ubuntu-latest` with JDK 21 and the Android SDK (`platform-tools`,
`platforms;android-36`, `build-tools;36.0.0`). It runs `npm run verify` and
`npm run smoke` first, always uploads the debug APK, and uploads a signed
release APK + `.aab` when these secrets are set (otherwise an unsigned release):
`ANDROID_KEYSTORE_BASE64` (base64 of the `.jks`), `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`. A `v*` tag overrides the version
name and `github.run_number` supplies `versionCode`.

```bash
base64 -w0 ultron-mobile.jks | pbcopy   # ANDROID_KEYSTORE_BASE64
```

Release builds must be signed with the same key forever: keep the keystore and
password safe, or create your own with `keytool -genkeypair` and an upload key
in Play Console. `local.properties`, `.gradle/` and `build/` are ignored.

### iOS IPA

Xcode's iOS SDK and code signing only exist on macOS, so the IPA is built on a
macOS runner by **`.github/workflows/mobile-ios.yml`**:

- Trigger it from Actions → *Mobile iOS* → Run workflow (or push to `main`).
- With **no** signing secrets it produces `Ultron-<version>-unsigned.ipa`.
  Re-sign it before installing (Sideloadly, AltStore, Xcode).
- With the signing secrets it archives, signs and exports a real IPA and
  uploads both the IPA and the `.xcarchive`.
- `MARKETING_VERSION` comes from `mobile/package.json` (a `v*` tag wins) and
  `CURRENT_PROJECT_VERSION` is the workflow run number.

### Standalone backend (no desktop needed)

The mobile app can pair with either the Ultron desktop app or a standalone
web server. Start the web server on any machine:

\`\`\`bash
node web/server.js --host 0.0.0.0 --allow-remote --password secret
\`\`\`

Then in the mobile app's Settings → Connection, enter the server's address
(e.g. `http://192.168.1.20:4790`) and the six-digit pairing code shown on
the server. The mobile app gets full tool access through the web server's
feature registry — no desktop app required.

Required repository secrets for a signed build:

| Secret | Value |
|---|---|
| `IOS_CERTIFICATE_P12` | base64 of the `.p12` signing certificate |
| `IOS_CERTIFICATE_PASSWORD` | password for that `.p12` |
| `IOS_PROVISIONING_PROFILE` | base64 of the `.mobileprovision` |
| `IOS_PROVISIONING_PROFILE_SPECIFIER` | the profile's exact name |
| `IOS_TEAM_ID` | Apple Developer team id |
| `IOS_KEYCHAIN_PASSWORD` | any throwaway password for the CI keychain |

Optional: `IOS_EXPORT_METHOD` (`development` default, or `ad-hoc`/`app-store`/
`enterprise`), `IOS_CODE_SIGN_IDENTITY`, `IOS_BUNDLE_ID`.

```bash
base64 -i cert.p12 | pbcopy            # IOS_CERTIFICATE_P12
base64 -i Ultron.mobileprovision | pbcopy   # IOS_PROVISIONING_PROFILE
```

On a Mac with Xcode the same build is two commands (the shared scheme
`App.xcscheme` is committed, so no need to open Xcode first):

```bash
npm run build && npx cap sync ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath /tmp/App.xcarchive archive
xcodebuild -exportArchive -archivePath /tmp/App.xcarchive \
  -exportOptionsPlist ExportOptions.plist -exportPath /tmp/export
```

Bundle id `com.ultron.mobile`, deployment target iOS 15. Dependencies use Swift
Package Manager (no CocoaPods), so `npm ci` must run before an Xcode build —
`CapApp-SPM/Package.swift` points at `node_modules`.


## Two ways to talk to a model

- **Remote (default for a paired phone)** — every turn goes to the Ultron
  desktop over the LAN bridge (`Settings → Connection`): the same models,
  memory, workspace and tools the desktop has. Streaming arrives as server-sent
  events.
- **Direct** — the phone calls a provider itself using keys stored on the device
  (secure storage where available, otherwise Preferences). No workspace or shell
  tools; memory facts are sent only with direct requests.

Pairing uses a short code from Ultron desktop → `Settings → Mobile`. The bridge
runs inside the desktop process and can be toggled, re-keyed or revoked there.

## Storage

Chats, the session index, settings and the key store live behind one small
key/value interface (`src/core/storage.js`). On a device that interface is
backed by **SQLite** (`src/core/sqlite.js`, `@capacitor-community/sqlite`,
database `ultron.db`, tables `kv` and `meta`); in a browser preview it falls
back to `localStorage`, and tests use an in-memory adapter.

The first launch after upgrading imports any values written by older builds to
Capacitor Preferences exactly once (marker row in `meta`), so existing chats are
kept. `Settings → Data & storage` shows the active backend, record count and
size, and offers **Compact database** (`VACUUM`).

## Theming and incognito

Five skins (charcoal/alabaster/…), accent colours, serif replies and compact
mode live in `Settings → Appearance`. Incognito chats use the normal top bar,
composer and model picker; they are simply never persisted or listed.

## Tests

- `npm run verify` — required files, module resolution, HTML ids, no remote
  code, the SQLite adapter (schema, upsert, migration, stats, vacuum), plus unit
  tests for markdown, providers, SSE parsing, settings, sessions and keys.
- `npm run smoke` — boots the production build in Chromium with a stubbed
  bridge and drives a real streamed reply, markdown rendering, chat history,
  the model picker and the settings screen. Screenshots land in
  `/tmp/opencode/mobile-*.png`.
