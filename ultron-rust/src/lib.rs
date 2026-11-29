//! Ultron — Rust desktop shell and embedded web app.
//!
//! The Tauri window runs the original Ultron UI (89 feature modules) unchanged;
//! every action the UI performs is routed through [`ultron_invoke`] into the
//! native Rust dispatcher. The same process also serves the whole UI over HTTP
//! (see [`web_server`]) so any browser on the machine can drive the same engine
//! — the "inner browser capability".

pub mod bridge;
pub mod cli;
pub mod cli_tui;
pub mod features;
pub mod state;
pub mod tray;
pub mod web_server;

use crate::state::{AppState, SharedState};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;

/// Information about the running process, shared with commands.
#[derive(Clone)]
pub struct AppInfo {
    pub version: String,
    pub app_root: PathBuf,
    pub data_dir: PathBuf,
    pub port: u16,
    pub token: String,
}

impl AppInfo {
    pub(crate) fn url(&self) -> String {
        web_server::app_url(self.port)
    }
}

#[derive(Debug, Deserialize)]
pub struct InvokePayload {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub args: Value,
}

/* ------------------------------------------------------------- bootstrap */

/// Resolve the directory that contains `index.html`.
///
/// Order: explicit env override, files next to the executable (bundled app),
/// the crate's `ui/` directory (development), then the working directory.
pub fn resolve_app_root() -> PathBuf {
    if let Ok(dir) = std::env::var("ULTRON_UI_DIR") {
        let path = PathBuf::from(dir);
        if path.join("index.html").is_file() {
            return path;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for candidate in [
                dir.join("ui"),
                dir.join("resources").join("ui"),
                dir.join("..").join("Resources").join("ui"),
                dir.join("..").join("share").join("ultron").join("ui"),
            ] {
                if candidate.join("index.html").is_file() {
                    return candidate;
                }
            }
        }
    }
    let manifest_ui = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("ui");
    if manifest_ui.join("index.html").is_file() {
        return manifest_ui;
    }
    let cwd_ui = std::env::current_dir().unwrap_or_default().join("ui");
    if cwd_ui.join("index.html").is_file() {
        return cwd_ui;
    }
    manifest_ui
}

/// Resolve the data directory (`~/.ultron`, or `ULTRON_DATA_DIR`).
pub fn resolve_data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("ULTRON_DATA_DIR") {
        return PathBuf::from(dir);
    }
    dirs::home_dir()
        .map(|home| home.join(".ultron"))
        .unwrap_or_else(|| std::env::temp_dir().join("ultron"))
}

/// Build the shared state from the standard locations (used by the CLI).
pub fn build_state() -> SharedState {
    build_state_at(resolve_app_root(), resolve_data_dir())
}

fn build_state_at(app_root: PathBuf, data_dir: PathBuf) -> SharedState {
    let mut store = AppState::new(app_root, data_dir, env!("CARGO_PKG_VERSION").to_string());
    // A desktop launcher often starts in `/`; fall back to the user's home so
    // file tools start somewhere sensible. The renderer repoints this at the
    // active project folder during boot anyway.
    if store.workspace == PathBuf::from("/") || !store.workspace.is_dir() {
        store.workspace = PathBuf::from(store.default_folder());
    }
    Arc::new(RwLock::new(store))
}

/* --------------------------------------------------------------- commands */

#[tauri::command]
async fn ultron_invoke(
    state: tauri::State<'_, SharedState>,
    payload: InvokePayload,
) -> Result<Value, String> {
    let shared = state.inner().clone();
    let id = payload.id.clone();
    let action = payload.action.clone();
    let args = payload.args.clone();
    let dispatch_id = id.clone();
    let dispatch_action = action.clone();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        features::dispatch(&shared, &dispatch_id, &dispatch_action, &args)
    })
    .await
    .map_err(|err| format!("task failed: {err}"))?;

    Ok(match joined {
        Ok(value) => json!({ "ok": true, "value": value }),
        Err(err) => json!({ "ok": false, "error": err, "feature": id, "action": action }),
    })
}

#[tauri::command]
async fn ultron_manifest(
    state: tauri::State<'_, SharedState>,
    info: tauri::State<'_, AppInfo>,
) -> Result<Value, String> {
    let mut value = features::manifest();
    {
        let st = state.read().map_err(|err| err.to_string())?;
        value["root"] = json!(st.workspace.display().to_string());
        value["dataDir"] = json!(st.data_dir.display().to_string());
    }
    value["version"] = json!(info.version);
    value["web"] = json!({ "port": info.port, "url": info.url() });
    Ok(json!({ "ok": true, "value": value }))
}

#[tauri::command]
async fn ultron_app_info(info: tauri::State<'_, AppInfo>) -> Result<Value, String> {
    Ok(json!({
        "version": info.version,
        "platform": std::env::consts::OS,
        "appRoot": info.app_root.display().to_string(),
        "dataDir": info.data_dir.display().to_string(),
        "web": { "port": info.port, "url": info.url(), "token": info.token },
    }))
}

#[tauri::command]
async fn ultron_open_external(payload: Value) -> Result<Value, String> {
    let url = payload
        .get("url")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    if !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("mailto:")) {
        return Ok(json!({ "ok": false, "error": "Only http(s) links can be opened" }));
    }
    match open::that_detached(&url) {
        Ok(_) => Ok(json!({ "ok": true, "url": url })),
        Err(err) => Ok(json!({ "ok": false, "error": err.to_string() })),
    }
}

#[tauri::command]
async fn ultron_window(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
    let action = payload
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let Some(window) = app.get_webview_window("main") else {
        return Ok(json!({ "ok": false, "error": "main window is unavailable" }));
    };
    let result = match action.as_str() {
        "minimize" => window.minimize().map(|_| ()),
        "maximize" => window.maximize().map(|_| ()),
        "unmaximize" => window.unmaximize().map(|_| ()),
        "fullscreen" => window
            .is_fullscreen()
            .and_then(|on| window.set_fullscreen(!on)),
        "close" => window.close().map(|_| ()),
        "hide" => window.hide().map(|_| ()),
        "show" => window.show().map(|_| ()),
        other => {
            return Ok(json!({ "ok": false, "error": format!("unknown window action: {other}") }))
        }
    };
    Ok(match result {
        Ok(()) => json!({ "ok": true, "action": action }),
        Err(err) => json!({ "ok": false, "error": err.to_string() }),
    })
}

#[tauri::command]
async fn ultron_notify(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let title = args
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Ultron");
    let body = args.get("body").and_then(Value::as_str).unwrap_or("");
    match app.notification().builder().title(title).body(body).show() {
        Ok(()) => Ok(json!({ "ok": true })),
        Err(err) => Ok(json!({ "ok": false, "error": err.to_string() })),
    }
}

/// Floating browser windows, DevTools and cleanup (F077 style).
#[tauri::command]
async fn ultron_browser(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
    let action = payload
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let args = payload.get("args").cloned().unwrap_or(Value::Null);

    match action.as_str() {
        "float" => {
            let url = args
                .get("url")
                .and_then(Value::as_str)
                .unwrap_or("https://example.com")
                .to_string();
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Ok(json!({ "ok": false, "error": "Only http(s) URLs are allowed" }));
            }
            let parsed = url
                .parse::<tauri::Url>()
                .map_err(|err| format!("invalid URL: {err}"))?;
            let label = format!("browser-{}", uuid::Uuid::new_v4());
            let title = args
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Ultron Browser");
            let built =
                tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::External(parsed))
                    .title(title)
                    .inner_size(1100.0, 780.0)
                    .build();
            match built {
                Ok(_) => Ok(json!({ "ok": true, "id": label, "url": url })),
                Err(err) => Ok(json!({ "ok": false, "error": err.to_string() })),
            }
        }
        "inspect" => {
            let mut labels: Vec<String> = app
                .webview_windows()
                .keys()
                .filter(|label| label.starts_with("browser-"))
                .cloned()
                .collect();
            labels.sort();
            let target = labels
                .last()
                .and_then(|label| app.get_webview_window(label))
                .or_else(|| app.get_webview_window("main"));
            match target {
                Some(window) => {
                    window.open_devtools();
                    Ok(json!({ "ok": true, "inspected": true }))
                }
                None => Ok(json!({ "ok": false, "error": "No window to inspect" })),
            }
        }
        "close-all" => {
            let labels: Vec<String> = app
                .webview_windows()
                .keys()
                .filter(|label| label.starts_with("browser-"))
                .cloned()
                .collect();
            let mut closed = 0;
            for label in labels {
                if let Some(window) = app.get_webview_window(&label) {
                    if window.close().is_ok() {
                        closed += 1;
                    }
                }
            }
            Ok(json!({ "ok": true, "closed": closed }))
        }
        other => Ok(json!({ "ok": false, "error": format!("unknown browser action: {other}") })),
    }
}

#[tauri::command]
async fn ultron_provider_test(
    state: tauri::State<'_, SharedState>,
    payload: Value,
) -> Result<Value, String> {
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let id = args
        .get("id")
        .or_else(|| args.get("provider"))
        .and_then(Value::as_str)
        .unwrap_or("custom")
        .to_string();
    let stored = {
        let st = state.read().map_err(|err| err.to_string())?;
        let key = st
            .keys
            .get(&id)
            .map(|entry| !entry.value.is_empty())
            .unwrap_or(false)
            || st
                .keys
                .values()
                .any(|entry| entry.provider == id && !entry.value.is_empty());
        key
    };
    Ok(if stored {
        json!({ "ok": true, "detail": "key present" })
    } else {
        json!({ "ok": false, "detail": "no key stored for this provider" })
    })
}

#[tauri::command]
async fn ultron_memory(
    state: tauri::State<'_, SharedState>,
    payload: Value,
) -> Result<Value, String> {
    let action = payload
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("get")
        .to_string();
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let shared = state.inner().clone();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        features::memory::handle_user_memory(&shared, &action, &args)
    })
    .await
    .map_err(|err| format!("task failed: {err}"))?;
    match joined {
        Ok(value) => Ok(value),
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

#[tauri::command]
async fn ultron_default_folder(state: tauri::State<'_, SharedState>) -> Result<Value, String> {
    let st = state.read().map_err(|err| err.to_string())?;
    Ok(json!({ "ok": true, "path": st.default_folder() }))
}

#[tauri::command]
async fn ultron_set_workspace(
    state: tauri::State<'_, SharedState>,
    payload: Value,
) -> Result<Value, String> {
    let dir = payload
        .get("dir")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let mut st = state.write().map_err(|err| err.to_string())?;
    match st.set_workspace(&dir) {
        Ok(path) => Ok(json!({ "ok": true, "root": path.display().to_string() })),
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

#[tauri::command]
async fn ultron_choose_directory(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let start = args
        .get("default")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = args
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Choose a project folder")
        .to_string();

    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut builder = app.dialog().file().set_title(title);
    if !start.is_empty() {
        builder = builder.set_directory(start.clone());
    }
    builder.pick_folder(move |picked| {
        let _ = tx.send(picked);
    });

    match rx.await.map_err(|err| err.to_string())? {
        Some(path) => match path.into_path() {
            Ok(path) => Ok(json!({ "ok": true, "path": path.display().to_string() })),
            Err(err) => Ok(json!({ "ok": false, "error": err.to_string(), "path": start })),
        },
        None => Ok(json!({ "ok": false, "canceled": true, "path": start })),
    }
}

#[tauri::command]
async fn ultron_open_path(payload: Value) -> Result<Value, String> {
    let target = payload
        .get("target")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    if target.is_empty() {
        return Ok(json!({ "ok": false, "error": "A path is required" }));
    }
    match open::that_detached(&target) {
        Ok(_) => Ok(json!({ "ok": true, "path": target })),
        Err(err) => Ok(json!({ "ok": false, "error": err.to_string() })),
    }
}

#[tauri::command]
async fn ultron_download_file(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedState>,
    payload: Value,
) -> Result<Value, String> {
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let requested = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if requested.is_empty() {
        return Ok(json!({ "ok": false, "error": "A file path is required" }));
    }

    // Only files inside the workspace or the user's home may be copied out.
    let resolved = {
        let st = state.read().map_err(|err| err.to_string())?;
        let in_workspace = st.resolve_in_root(&requested).ok();
        in_workspace.or_else(|| {
            let path = std::fs::canonicalize(&requested).ok()?;
            let home = dirs::home_dir().and_then(|home| std::fs::canonicalize(home).ok());
            match home {
                Some(home) if path.starts_with(&home) => Some(path),
                _ => None,
            }
        })
    };
    let Some(source) = resolved else {
        return Ok(
            json!({ "ok": false, "error": "Only files inside the workspace folder can be downloaded" }),
        );
    };
    if !source.is_file() {
        return Ok(json!({ "ok": false, "error": "Not a file" }));
    }

    let suggested = source
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("download")
        .to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Download file")
        .set_file_name(suggested)
        .save_file(move |target| {
            let _ = tx.send(target);
        });

    let Some(target) = rx.await.map_err(|err| err.to_string())? else {
        return Ok(json!({ "ok": true, "canceled": true }));
    };
    let target = target.into_path().map_err(|err| err.to_string())?;
    match std::fs::copy(&source, &target) {
        Ok(_) => Ok(json!({ "ok": true, "savedTo": target.display().to_string() })),
        Err(err) => Ok(json!({ "ok": false, "error": err.to_string() })),
    }
}

fn open_shell_window(
    app: &tauri::AppHandle,
    label: &str,
    title: &str,
    query: String,
) -> Result<String, String> {
    let info = app.state::<AppInfo>();
    let url = format!("{}{}", info.url(), query);
    let parsed = url
        .parse::<tauri::Url>()
        .map_err(|err| format!("invalid URL: {err}"))?;
    let window = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::External(parsed))
        .title(title)
        .inner_size(1200.0, 820.0)
        .build()
        .map_err(|err| err.to_string())?;
    Ok(window.label().to_string())
}

#[tauri::command]
async fn ultron_open_session_window(
    app: tauri::AppHandle,
    payload: Value,
) -> Result<Value, String> {
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let id = args
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string();
    if id.is_empty() {
        return Ok(json!({ "ok": false, "error": "session id is required" }));
    }
    let label = format!("session-{}", uuid::Uuid::new_v4());
    let query = format!("?session={id}");
    match open_shell_window(&app, &label, "Ultron — Chat", query) {
        Ok(label) => Ok(json!({ "ok": true, "id": label })),
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

#[tauri::command]
async fn ultron_open_tool_window(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    let raw = args
        .get("view")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    const VIEWS: &[(&str, &str)] = &[
        ("chat", "Chat"),
        ("code", "Code"),
        ("routines", "Routines"),
        ("customize", "Customize"),
        ("projects", "Projects"),
        ("artifacts", "Artifacts"),
        ("changes", "Changes"),
        ("terminal", "Terminal"),
        ("search", "Search"),
        ("settings", "Settings"),
        ("usage", "Usage"),
    ];
    let Some((view, title)) = VIEWS.iter().find(|(name, _)| *name == raw) else {
        return Ok(json!({ "ok": false, "error": format!("Unknown view: {raw}") }));
    };
    let mut query = format!("?view={view}");
    if let Some(session) = args.get("session").and_then(Value::as_str) {
        query.push_str(&format!("&session={session}"));
    }
    let label = format!("tool-{}", uuid::Uuid::new_v4());
    let title = format!("Ultron — {title}");
    match open_shell_window(&app, &label, &title, query) {
        Ok(label) => Ok(json!({ "ok": true, "id": label })),
        Err(err) => Ok(json!({ "ok": false, "error": err })),
    }
}

#[tauri::command]
async fn ultron_set_tray_chats(app: tauri::AppHandle, payload: Value) -> Result<Value, String> {
    let chats: Vec<(String, String)> = payload
        .get("chats")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|chat| {
                    let id = chat.get("id").and_then(Value::as_str)?.to_string();
                    let title = chat
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("Untitled chat")
                        .to_string();
                    Some((id, title))
                })
                .collect()
        })
        .unwrap_or_default();
    let count = chats.len();
    tray::set_chats(&app, chats);
    Ok(json!({ "ok": true, "count": count }))
}

#[tauri::command]
async fn ultron_bridge(
    state: tauri::State<'_, SharedState>,
    payload: Value,
) -> Result<Value, String> {
    let shared = state.inner().clone();
    let action = payload
        .get("action")
        .and_then(Value::as_str)
        .unwrap_or("info")
        .to_string();
    let args = payload.get("args").cloned().unwrap_or_else(|| json!({}));
    let result = tauri::async_runtime::spawn_blocking(move || {
        bridge::handle_action(&shared, &action, &args)
    })
    .await
    .map_err(|error| format!("task failed: {error}"))?;
    Ok(result)
}

#[tauri::command]
async fn open_app_browser(info: tauri::State<'_, AppInfo>) -> Result<Value, String> {
    let url = info.url();
    match open::that_detached(&url) {
        Ok(_) => Ok(json!({ "ok": true, "url": url })),
        Err(err) => Ok(json!({ "ok": false, "error": err.to_string() })),
    }
}

/* ------------------------------------------------------------------ entry */

/// Launch the desktop app: native window + embedded web server.
pub fn run() {
    let app_root = resolve_app_root();
    let data_dir = resolve_data_dir();
    let state = build_state_at(app_root.clone(), data_dir.clone());
    let (port, token) = web_server::start(state.clone(), app_root.clone(), 4790);
    println!(
        "[ultron] UI: {}  web: {}  data: {}",
        app_root.display(),
        web_server::app_url(port),
        data_dir.display()
    );
    let info = AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        app_root,
        data_dir,
        port,
        token,
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .manage(info)
        .setup(|app| {
            // System tray: Show/Hide, New chat, Recent chats, self-check, Quit.
            tray::setup(app.handle());
            // LAN bridge for the mobile app (Settings → Mobile), exactly like
            // the Electron build: starts with the app when enabled.
            if let Some(shared) = app.try_state::<SharedState>() {
                bridge::start(shared.inner().clone());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window hides it to the tray, exactly like the
            // Electron build; Quit from the tray menu really exits.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if tray::available() && !tray::is_quitting() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            ultron_invoke,
            ultron_manifest,
            ultron_app_info,
            ultron_open_external,
            ultron_window,
            ultron_notify,
            ultron_browser,
            ultron_provider_test,
            ultron_memory,
            ultron_default_folder,
            ultron_set_workspace,
            ultron_choose_directory,
            ultron_open_path,
            ultron_download_file,
            ultron_open_session_window,
            ultron_open_tool_window,
            ultron_bridge,
            ultron_set_tray_chats,
            open_app_browser,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ultron");
}

/// `ultron --web`: serve the UI over HTTP and open the default browser.
pub fn run_web_only() {
    let app_root = resolve_app_root();
    let data_dir = resolve_data_dir();
    let state = build_state_at(app_root.clone(), data_dir);
    let (port, token) = web_server::start(state, app_root, 4790);
    let url = web_server::app_url(port);
    println!("Ultron (Rust) web app: {url}");
    println!("Token: {token}");
    println!("Press Ctrl+C to stop.");
    if std::env::var_os("ULTRON_NO_BROWSER").is_none() {
        let _ = open::that_detached(&url);
    }
    loop {
        std::thread::sleep(std::time::Duration::from_secs(3600));
    }
}

/// `ultron --self-check`: exercise the native engine and print the report.
pub fn run_self_check() -> i32 {
    let app_root = resolve_app_root();
    let data_dir = resolve_data_dir();
    let state = build_state_at(app_root, data_dir);
    match features::dispatch(&state, "F083", "selfCheck", &json!({})) {
        Ok(value) => {
            println!(
                "{}",
                serde_json::to_string_pretty(&value).unwrap_or_else(|_| value.to_string())
            );
            let failed = value.get("failed").and_then(Value::as_u64).unwrap_or(1);
            if failed == 0 {
                0
            } else {
                1
            }
        }
        Err(err) => {
            eprintln!("self-check failed: {err}");
            1
        }
    }
}
