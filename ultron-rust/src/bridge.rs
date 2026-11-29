//! LAN bridge for the Ultron mobile app.
//!
//! The desktop shell (and only the desktop shell) exposes a small HTTP server
//! on the local network so a paired phone can list models and chats and run
//! agent turns with the desktop's tools. Pairing uses a six-digit code shown in
//! Settings → Mobile; the resulting bearer token is stored in
//! `~/.ultron/bridge.json`. The protocol mirrors the Electron build's
//! `js/app/remote-bridge.js` so the same mobile app works with either desktop.

use crate::features;
use crate::state::SharedState;
use actix_web::dev::ServerHandle;
use actix_web::{web, HttpRequest, HttpResponse};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::{Ipv4Addr, TcpListener};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const BRIDGE_VERSION: u64 = 1;
const DEFAULT_PORT: u16 = 4780;
const PAIR_TTL_MS: u64 = 5 * 60 * 1000;
const PAIR_ATTEMPT_WINDOW_MS: u64 = 60 * 1000;
const PAIR_ATTEMPT_LIMIT: u32 = 8;
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const POLICIES: [&str; 3] = ["off", "read-only", "full"];

/* ------------------------------------------------------------------ state */

#[derive(Clone)]
struct Config {
    enabled: bool,
    port: u16,
    tool_policy: String,
    token: String,
    created_at: String,
    devices: Vec<Value>,
}

#[derive(Clone)]
struct Pairing {
    code: String,
    expires_ms: u64,
}

struct Share {
    state: SharedState,
    data_dir: PathBuf,
    config: Mutex<Config>,
    pairing: Mutex<Option<Pairing>>,
    last_error: Mutex<Option<String>>,
    active_run: Mutex<Option<String>>,
    pair_attempts: Mutex<HashMap<String, (u32, u64)>>,
}

struct Global {
    share: Arc<Share>,
    handle: Option<ServerHandle>,
    port: u16,
}

static GLOBAL: OnceLock<Mutex<Option<Global>>> = OnceLock::new();

fn global() -> &'static Mutex<Option<Global>> {
    GLOBAL.get_or_init(|| Mutex::new(None))
}

/* ----------------------------------------------------------------- helpers */

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn new_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

fn new_pairing_code() -> String {
    let mut bytes = [0u8; 8];
    let uuid = uuid::Uuid::new_v4();
    bytes.copy_from_slice(&uuid.as_bytes()[..8]);
    let number = u64::from_le_bytes(bytes) % 900_000 + 100_000;
    number.to_string()
}

fn mask_token(token: &str) -> String {
    if token.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = token.chars().collect();
    if chars.len() <= 12 {
        return format!("{}…", chars.first().copied().unwrap_or('*'));
    }
    let head: String = chars.iter().take(6).collect();
    let tail: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{head}…{tail}")
}

fn hostname() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|name| !name.trim().is_empty())
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "ultron-desktop".to_string())
}

/// IPv4 addresses a phone on the same network can reach, excluding loopback
/// and interfaces that are down (a stopped docker bridge is not reachable).
fn lan_addresses() -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    if let Ok(output) = std::process::Command::new("ip")
        .args(["-4", "-o", "addr", "show"])
        .output()
    {
        if output.status.success() {
            for line in String::from_utf8_lossy(&output.stdout).lines() {
                let mut parts = line.split_whitespace();
                let _index = parts.next();
                let name = parts.next().unwrap_or("");
                if name.is_empty() || interface_is_down(name) {
                    continue;
                }
                while let Some(part) = parts.next() {
                    if part == "inet" {
                        if let Some(address) = parts.next() {
                            let address = address.split('/').next().unwrap_or("");
                            if let Ok(parsed) = address.parse::<Ipv4Addr>() {
                                if !parsed.is_loopback() && !parsed.is_link_local() {
                                    out.push((name.to_string(), parsed.to_string()));
                                }
                            }
                        }
                        break;
                    }
                }
            }
        }
    }
    if out.is_empty() {
        if let Ok(output) = std::process::Command::new("hostname").arg("-I").output() {
            if output.status.success() {
                for token in String::from_utf8_lossy(&output.stdout).split_whitespace() {
                    if let Ok(address) = token.parse::<Ipv4Addr>() {
                        if !address.is_loopback() && !address.is_link_local() {
                            out.push((String::new(), address.to_string()));
                        }
                    }
                }
            }
        }
    }
    out
}

/// `/sys/class/net/<name>/operstate` reports "down" for interfaces with no
/// carrier, which matches what the Electron build's `os.networkInterfaces()`
/// exposes on Linux.
fn interface_is_down(name: &str) -> bool {
    std::fs::read_to_string(format!("/sys/class/net/{name}/operstate"))
        .map(|state| state.trim() == "down")
        .unwrap_or(false)
}

fn urls(port: u16) -> Vec<String> {
    let mut list: Vec<String> = lan_addresses()
        .into_iter()
        .map(|(_, address)| format!("http://{address}:{port}"))
        .collect();
    list.push(format!("http://127.0.0.1:{port}"));
    list
}

fn bridge_file(data_dir: &PathBuf) -> PathBuf {
    data_dir.join("bridge.json")
}

fn read_config(data_dir: &PathBuf) -> Config {
    let mut config = Config {
        enabled: true,
        port: DEFAULT_PORT,
        tool_policy: "read-only".to_string(),
        token: String::new(),
        created_at: chrono::Utc::now().to_rfc3339(),
        devices: Vec::new(),
    };
    if let Ok(raw) = std::fs::read_to_string(bridge_file(data_dir)) {
        if let Ok(Value::Object(parsed)) = serde_json::from_str::<Value>(&raw) {
            if let Some(enabled) = parsed.get("enabled").and_then(Value::as_bool) {
                config.enabled = enabled;
            }
            if let Some(port) = parsed.get("port").and_then(Value::as_u64) {
                if port > 0 && port < 65536 {
                    config.port = port as u16;
                }
            }
            if let Some(policy) = parsed.get("toolPolicy").and_then(Value::as_str) {
                if POLICIES.contains(&policy) {
                    config.tool_policy = policy.to_string();
                }
            }
            if let Some(token) = parsed.get("token").and_then(Value::as_str) {
                config.token = token.to_string();
            }
            if let Some(created) = parsed.get("createdAt").and_then(Value::as_str) {
                config.created_at = created.to_string();
            }
            if let Some(devices) = parsed.get("devices").and_then(Value::as_array) {
                config.devices = devices.clone();
            }
        }
    }
    if config.token.is_empty() {
        config.token = new_token();
    }
    let config_for_disk = config.clone();
    write_config(data_dir, &config_for_disk);
    config
}

fn write_config(data_dir: &PathBuf, config: &Config) {
    let _ = std::fs::create_dir_all(data_dir);
    let value = json!({
        "enabled": config.enabled,
        "port": config.port,
        "toolPolicy": config.tool_policy,
        "token": config.token,
        "createdAt": config.created_at,
        "devices": config.devices,
    });
    if let Ok(raw) = serde_json::to_string_pretty(&value) {
        let _ = crate::state::write_private(&bridge_file(data_dir), &raw);
    }
}

fn rotate_pairing(share: &Share) {
    let mut pairing = share.pairing.lock().expect("pairing lock");
    *pairing = Some(Pairing {
        code: new_pairing_code(),
        expires_ms: now_ms() + PAIR_TTL_MS,
    });
}

fn ensure_pairing(share: &Share) -> String {
    let mut pairing = share.pairing.lock().expect("pairing lock");
    let stale = pairing
        .as_ref()
        .map(|current| current.expires_ms < now_ms())
        .unwrap_or(true);
    if stale {
        *pairing = Some(Pairing {
            code: new_pairing_code(),
            expires_ms: now_ms() + PAIR_TTL_MS,
        });
    }
    pairing
        .as_ref()
        .map(|current| current.code.clone())
        .unwrap_or_default()
}

fn config_json(share: &Share) -> Config {
    share.config.lock().expect("bridge config lock").clone()
}

fn store_config(share: &Share) {
    let config = config_json(share);
    write_config(&share.data_dir, &config);
}

/* -------------------------------------------------------------- lifecycle */

fn bind_listener(base: u16) -> Result<(TcpListener, u16), String> {
    let attempts = if base == 0 { 1 } else { 10 };
    let mut last = String::new();
    for attempt in 0..attempts {
        let candidate = if base == 0 {
            0
        } else {
            base.saturating_add(attempt)
        };
        match TcpListener::bind(("0.0.0.0", candidate)) {
            Ok(listener) => {
                let port = listener
                    .local_addr()
                    .map(|address| address.port())
                    .unwrap_or(candidate);
                return Ok((listener, port));
            }
            Err(error) => last = format!("port {candidate}: {error}"),
        }
    }
    Err(if last.is_empty() {
        "Could not start the mobile bridge.".to_string()
    } else {
        format!("Could not start the mobile bridge ({last}).")
    })
}

fn stop_handle(handle: ServerHandle) {
    if let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        let _ = runtime.block_on(async move {
            let _ = tokio::time::timeout(Duration::from_secs(5), handle.stop(true)).await;
        });
    }
}

fn spawn_server(share: Arc<Share>, listener: TcpListener) -> Option<ServerHandle> {
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let system = actix_web::rt::System::new();
        system.block_on(async move {
            let data = web::Data::new(share);
            let server = actix_web::HttpServer::new(move || {
                actix_web::App::new()
                    .wrap(actix_cors::Cors::permissive())
                    .app_data(data.clone())
                    .app_data(web::JsonConfig::default().limit(MAX_BODY_BYTES))
                    .configure(routes)
            })
            .listen(listener);
            let server = match server {
                Ok(server) => server.run(),
                Err(error) => {
                    eprintln!("[ultron:bridge] listen failed: {error}");
                    return;
                }
            };
            let handle = server.handle();
            let _ = sender.send(handle);
            let _ = server.await;
        });
    });
    receiver.recv_timeout(Duration::from_secs(5)).ok()
}

fn launch(share: &Arc<Share>, port: u16) -> (Option<ServerHandle>, u16) {
    match bind_listener(port) {
        Ok((listener, actual)) => {
            let handle = spawn_server(share.clone(), listener);
            if handle.is_none() {
                *share.last_error.lock().expect("error lock") =
                    Some("Could not start the mobile bridge.".into());
                return (None, port);
            }
            *share.last_error.lock().expect("error lock") = None;
            if actual != port {
                if let Ok(mut config) = share.config.lock() {
                    config.port = actual;
                }
                store_config(share);
            }
            (handle, actual)
        }
        Err(error) => {
            *share.last_error.lock().expect("error lock") = Some(error);
            (None, port)
        }
    }
}

/// Start the bridge if it is not running yet. Honors the persisted `enabled`.
pub fn start(shared: SharedState) {
    {
        let guard = global().lock().expect("bridge lock");
        if guard.is_some() {
            return;
        }
    }
    let data_dir = match shared.read() {
        Ok(state) => state.data_dir.clone(),
        Err(_) => return,
    };
    let config = read_config(&data_dir);
    let saved_port = config.port;
    let share = Arc::new(Share {
        state: shared,
        data_dir,
        config: Mutex::new(config.clone()),
        pairing: Mutex::new(None),
        last_error: Mutex::new(None),
        active_run: Mutex::new(None),
        pair_attempts: Mutex::new(HashMap::new()),
    });
    let mut guard = global().lock().expect("bridge lock");
    if guard.is_some() {
        return;
    }
    if !config.enabled {
        *guard = Some(Global {
            share,
            handle: None,
            port: saved_port,
        });
        return;
    }
    rotate_pairing(&share);
    let (handle, port) = launch(&share, config.port);
    *guard = Some(Global {
        share,
        handle,
        port,
    });
}

fn ensure_started(shared: &SharedState) {
    let running = global()
        .lock()
        .map(|guard| guard.is_some())
        .unwrap_or(false);
    if !running {
        start(shared.clone());
    }
}

fn running_port(guard: &Global) -> u16 {
    guard.port
}

fn info_for(guard: &Global) -> Value {
    let config = config_json(&guard.share);
    let running = guard.handle.is_some();
    let code = if config.enabled {
        ensure_pairing(&guard.share)
    } else {
        String::new()
    };
    let mut devices = config.devices.clone();
    devices.reverse();
    json!({
        "ok": true,
        "running": running,
        "enabled": config.enabled,
        "port": running_port(guard),
        "urls": urls(running_port(guard)),
        "lan": lan_addresses()
            .into_iter()
            .map(|(name, address)| json!({ "name": name, "address": address }))
            .collect::<Vec<Value>>(),
        "toolPolicy": config.tool_policy,
        "token": mask_token(&config.token),
        "pairingCode": if config.enabled { Value::String(code) } else { Value::Null },
        "pairingExpiresAt": guard
            .share
            .pairing
            .lock()
            .ok()
            .and_then(|pairing| pairing.as_ref().map(|current| current.expires_ms))
            .map(|ms| chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms as i64)
                .map(|time| time.to_rfc3339())
                .unwrap_or_default()),
        "devices": devices,
        "error": guard.share.last_error.lock().ok().and_then(|error| error.clone()),
        "version": env!("CARGO_PKG_VERSION"),
        "workspace": guard.share.state.read().map(|state| state.workspace.display().to_string()).unwrap_or_default(),
        "hostname": hostname(),
        "version_number": BRIDGE_VERSION,
    })
}

/* --------------------------------------------------------------- controls */

fn stop_locked(guard: &mut Global) {
    if let Some(handle) = guard.handle.take() {
        stop_handle(handle);
    }
    guard.port = config_json(&guard.share).port;
}

/// Apply a settings change from the Mobile pane (`enabled`, `port`,
/// `toolPolicy`, `rotateCode`, `rotateToken`).
pub fn update(shared: &SharedState, changes: &Value) -> Result<Value, String> {
    ensure_started(shared);
    let mut guard = global().lock().expect("bridge lock");
    let Some(global_state) = guard.as_mut() else {
        return Err("Mobile bridge is unavailable".into());
    };
    let share = global_state.share.clone();
    let (restart, disable) = {
        let mut config = config_json(&share);
        let before_enabled = config.enabled;
        let before_port = config.port;
        if let Some(enabled) = changes.get("enabled").and_then(Value::as_bool) {
            config.enabled = enabled;
        }
        if let Some(port) = changes.get("port").and_then(Value::as_u64) {
            if port > 0 && port < 65536 {
                config.port = port as u16;
            }
        }
        if let Some(policy) = changes.get("toolPolicy").and_then(Value::as_str) {
            if POLICIES.contains(&policy) {
                config.tool_policy = policy.to_string();
            }
        }
        if changes
            .get("rotateCode")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            drop(config);
            rotate_pairing(&share);
            config = config_json(&share);
        }
        if changes
            .get("rotateToken")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            config.token = new_token();
            config.devices.clear();
        }
        {
            let mut stored = share.config.lock().expect("bridge config lock");
            *stored = config.clone();
        }
        write_config(&share.data_dir, &config);
        (
            before_enabled != config.enabled || before_port != config.port,
            !config.enabled,
        )
    };
    if restart {
        stop_locked(global_state);
        if !disable {
            let port = config_json(&share).port;
            let (handle, actual) = launch(&share, port);
            let global_state = guard.as_mut().expect("bridge state");
            global_state.handle = handle;
            global_state.port = actual;
        }
    }
    let global_state = guard.as_ref().expect("bridge state");
    Ok(info_for(global_state))
}

/// Toggle one device off the paired list.
pub fn remove_device(shared: &SharedState, id: &str) -> Result<Value, String> {
    ensure_started(shared);
    let guard = global().lock().expect("bridge lock");
    let Some(global_state) = guard.as_ref() else {
        return Err("Mobile bridge is unavailable".into());
    };
    let share = &global_state.share;
    {
        let mut config = config_json(share);
        config
            .devices
            .retain(|device| device.get("id").and_then(Value::as_str) != Some(id));
        {
            let mut stored = share.config.lock().expect("bridge config lock");
            *stored = config.clone();
        }
        write_config(&share.data_dir, &config);
    }
    Ok(info_for(global_state))
}

/// Stop and immediately start the bridge again.
pub fn restart(shared: &SharedState) -> Result<Value, String> {
    ensure_started(shared);
    {
        let mut guard = global().lock().expect("bridge lock");
        if let Some(global_state) = guard.as_mut() {
            stop_locked(global_state);
            let share = global_state.share.clone();
            let config = config_json(&share);
            if config.enabled {
                let (handle, actual) = launch(&share, config.port);
                let global_state = guard.as_mut().expect("bridge state");
                global_state.handle = handle;
                global_state.port = actual;
            }
        }
    }
    let guard = global().lock().expect("bridge lock");
    let Some(global_state) = guard.as_ref() else {
        return Err("Mobile bridge is unavailable".into());
    };
    Ok(info_for(global_state))
}

/// Entry point used by the Tauri command (and the web host when wired).
pub fn handle_action(shared: &SharedState, action: &str, args: &Value) -> Value {
    let result = match action {
        "" | "info" => {
            ensure_started(shared);
            let guard = global().lock().expect("bridge lock");
            match guard.as_ref() {
                Some(global_state) => Ok(info_for(global_state)),
                None => Err("Mobile bridge is unavailable".into()),
            }
        }
        "update" => update(shared, args),
        "rotate-code" => update(shared, &json!({ "rotateCode": true })),
        "remove-device" => {
            remove_device(shared, args.get("id").and_then(Value::as_str).unwrap_or(""))
        }
        "revoke" => update(shared, &json!({ "rotateToken": true })),
        "restart" => restart(shared),
        other => Err(format!("Unknown bridge action: {other}")),
    };
    match result {
        Ok(value) => json!({ "ok": true, "value": value }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

/* ------------------------------------------------------------------ routes */

fn routes(config: &mut web::ServiceConfig) {
    config
        .route("/api/health", web::get().to(health))
        .route("/api/pair", web::post().to(pair))
        .route("/api/info", web::get().to(info_route))
        .route("/api/models", web::get().to(models))
        .route("/api/sessions", web::get().to(sessions))
        .route("/api/sessions/{id}", web::get().to(session_get))
        .route("/api/sessions/{id}", web::delete().to(session_delete))
        .route("/api/chat", web::post().to(chat))
        .route("/api/cancel", web::post().to(cancel))
        .default_service(web::to(not_found));
}

fn authorized(req: &HttpRequest, share: &Share) -> bool {
    let config = config_json(share);
    if config.token.is_empty() {
        return false;
    }
    if let Some(header) = req.headers().get("authorization") {
        if let Ok(value) = header.to_str() {
            let token = value
                .strip_prefix("Bearer ")
                .or_else(|| value.strip_prefix("bearer "))
                .unwrap_or(value)
                .trim();
            if token == config.token {
                return true;
            }
        }
    }
    if let Some(query) = req.uri().query() {
        for pair in query.split('&') {
            if let Some(token) = pair.strip_prefix("token=") {
                if token == config.token {
                    return true;
                }
            }
        }
    }
    false
}

fn dispatch(share: &Share, id: &str, action: &str, args: Value) -> Value {
    dispatch_state(&share.state, id, action, args)
}

fn dispatch_state(state: &SharedState, id: &str, action: &str, args: Value) -> Value {
    match features::dispatch(state, id, action, &args) {
        Ok(value) => value,
        Err(error) => json!({ "status": "error", "detail": error }),
    }
}

fn with_ok(mut value: Value) -> Value {
    if let Some(map) = value.as_object_mut() {
        map.insert("ok".to_string(), json!(true));
    }
    value
}

async fn health(share: web::Data<Arc<Share>>) -> HttpResponse {
    let version = share
        .state
        .read()
        .map(|state| state.version.clone())
        .unwrap_or_default();
    HttpResponse::Ok().json(json!({
        "ok": true,
        "app": "Ultron",
        "bridge": BRIDGE_VERSION,
        "version": version,
        "hostname": hostname(),
    }))
}

async fn pair(
    req: HttpRequest,
    share: web::Data<Arc<Share>>,
    body: web::Json<Value>,
) -> HttpResponse {
    let ip = req
        .peer_addr()
        .map(|address| address.ip().to_string())
        .unwrap_or_else(|| "unknown".into());
    {
        let mut attempts = share.pair_attempts.lock().expect("pair attempts");
        let entry = attempts.entry(ip.clone()).or_insert((0, now_ms()));
        if now_ms().saturating_sub(entry.1) > PAIR_ATTEMPT_WINDOW_MS {
            *entry = (0, now_ms());
        }
        entry.0 += 1;
        if entry.0 > PAIR_ATTEMPT_LIMIT {
            return HttpResponse::TooManyRequests().json(
                json!({ "ok": false, "error": "Too many pairing attempts. Wait a minute." }),
            );
        }
    }
    let code = body
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or("")
        .replace(|c: char| !c.is_ascii_digit(), "");
    let valid = share
        .pairing
        .lock()
        .ok()
        .and_then(|pairing| pairing.clone())
        .map(|pairing| pairing.expires_ms >= now_ms() && pairing.code == code)
        .unwrap_or(false);
    if !valid {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "That pairing code is wrong or has expired." }));
    }
    let name = body
        .get("device")
        .and_then(Value::as_str)
        .unwrap_or("Ultron mobile")
        .chars()
        .take(80)
        .collect::<String>();
    let config = {
        let mut config = config_json(&share);
        let existing = config.devices.iter_mut().find(|device| {
            device.get("name").and_then(Value::as_str) == Some(name.as_str())
                && device.get("ip").and_then(Value::as_str) == Some(ip.as_str())
        });
        let now = chrono::Utc::now().to_rfc3339();
        match existing {
            Some(device) => {
                if let Some(map) = device.as_object_mut() {
                    map.insert("lastSeen".into(), json!(now));
                }
            }
            None => config.devices.push(json!({
                "id": uuid::Uuid::new_v4().simple().to_string(),
                "name": name,
                "ip": ip,
                "createdAt": now,
                "lastSeen": now,
            })),
        }
        if config.devices.len() > 50 {
            let extra = config.devices.len() - 50;
            config.devices.drain(0..extra);
        }
        {
            let mut stored = share.config.lock().expect("bridge config lock");
            *stored = config.clone();
        }
        write_config(&share.data_dir, &config);
        config
    };
    let state = share.state.read().ok();
    HttpResponse::Ok().json(json!({
        "ok": true,
        "token": config.token,
        "desktop": {
            "name": hostname(),
            "version": state.as_ref().map(|state| state.version.clone()).unwrap_or_default(),
            "platform": std::env::consts::OS,
            "workspace": state.as_ref().map(|state| state.workspace.display().to_string()).unwrap_or_default(),
        },
    }))
}

async fn info_route(req: HttpRequest, share: web::Data<Arc<Share>>) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    let state = share.state.clone();
    let listed_state = state.clone();
    let listed = web::block(move || {
        dispatch_state(&listed_state, "F055", "listSessions", json!({}))
            .get("count")
            .and_then(Value::as_u64)
            .unwrap_or(0)
    })
    .await
    .unwrap_or(0);
    let config = config_json(&share);
    let settings = {
        let settings = dispatch(&share, "F050", "loadSettings", json!({}));
        settings
            .get("settings")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    };
    let state = share.state.read().ok();
    HttpResponse::Ok().json(json!({
        "ok": true,
        "app": "Ultron",
        "bridge": BRIDGE_VERSION,
        "version": state.as_ref().map(|state| state.version.clone()).unwrap_or_default(),
        "hostname": hostname(),
        "platform": std::env::consts::OS,
        "workspace": state.as_ref().map(|state| state.workspace.display().to_string()).unwrap_or_default(),
        "features": features::CATALOGUE.len(),
        "sessions": listed,
        "toolPolicy": config.tool_policy,
        "settings": {
            "model": settings.get("model").cloned().unwrap_or_else(|| json!("ultron-local")),
            "mode": settings.get("mode").cloned().unwrap_or_else(|| json!("ask")),
            "sandbox": settings.get("sandbox").cloned().unwrap_or_else(|| json!("workspace")),
            "agent": settings.get("agent").cloned().unwrap_or_else(|| json!("build")),
        },
    }))
}

async fn models(req: HttpRequest, share: web::Data<Arc<Share>>) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    let refresh = req
        .uri()
        .query()
        .map(|query| query.contains("refresh=1"))
        .unwrap_or(false);
    let state = share.state.clone();
    let result = web::block(move || {
        features::dispatch(&state, "F007", "listModels", &json!({ "refresh": refresh }))
    })
    .await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(with_ok(value)),
        Ok(Err(error)) => {
            HttpResponse::InternalServerError().json(json!({ "ok": false, "error": error }))
        }
        Err(error) => HttpResponse::InternalServerError()
            .json(json!({ "ok": false, "error": error.to_string() })),
    }
}

async fn sessions(req: HttpRequest, share: web::Data<Arc<Share>>) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    let state = share.state.clone();
    let result =
        web::block(move || features::dispatch(&state, "F055", "listSessions", &json!({}))).await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(with_ok(value)),
        Ok(Err(error)) => {
            HttpResponse::InternalServerError().json(json!({ "ok": false, "error": error }))
        }
        Err(error) => HttpResponse::InternalServerError()
            .json(json!({ "ok": false, "error": error.to_string() })),
    }
}

async fn session_get(
    req: HttpRequest,
    share: web::Data<Arc<Share>>,
    id: web::Path<String>,
) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    let state = share.state.clone();
    let id = id.into_inner();
    let result = web::block(move || {
        features::dispatch(&state, "F055", "resumeSession", &json!({ "id": id }))
    })
    .await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(with_ok(value)),
        Ok(Err(error)) => {
            HttpResponse::InternalServerError().json(json!({ "ok": false, "error": error }))
        }
        Err(error) => HttpResponse::InternalServerError()
            .json(json!({ "ok": false, "error": error.to_string() })),
    }
}

async fn session_delete(
    req: HttpRequest,
    share: web::Data<Arc<Share>>,
    id: web::Path<String>,
) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    let state = share.state.clone();
    let id = id.into_inner();
    let result = web::block(move || {
        features::dispatch(&state, "F055", "deleteSession", &json!({ "id": id }))
    })
    .await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(with_ok(value)),
        Ok(Err(error)) => {
            HttpResponse::InternalServerError().json(json!({ "ok": false, "error": error }))
        }
        Err(error) => HttpResponse::InternalServerError()
            .json(json!({ "ok": false, "error": error.to_string() })),
    }
}

fn last_user_content(payload: &Value) -> String {
    if let Some(prompt) = payload.get("prompt").and_then(Value::as_str) {
        if !prompt.trim().is_empty() {
            return prompt.to_string();
        }
    }
    payload
        .get("messages")
        .and_then(Value::as_array)
        .and_then(|messages| {
            messages
                .iter()
                .rev()
                .find(|message| message.get("role").and_then(Value::as_str) == Some("user"))
                .and_then(|message| message.get("content").and_then(Value::as_str))
                .map(ToString::to_string)
        })
        .unwrap_or_default()
}

fn run_bridge_turn(share: &Share, payload: &Value) -> Result<Value, String> {
    let prompt = last_user_content(payload);
    if prompt.trim().is_empty() {
        return Err("prompt is required".into());
    }
    let policy = payload
        .get("toolPolicy")
        .and_then(Value::as_str)
        .filter(|policy| POLICIES.contains(policy))
        .map(ToString::to_string)
        .unwrap_or_else(|| config_json(share).tool_policy);
    let model = payload
        .get("model")
        .and_then(Value::as_str)
        .filter(|model| !model.is_empty())
        .unwrap_or("ultron-local")
        .to_string();
    let max_turns = payload
        .get("maxTurns")
        .and_then(Value::as_u64)
        .unwrap_or(8)
        .clamp(1, 12);
    let messages: Vec<Value> = payload
        .get("messages")
        .and_then(Value::as_array)
        .map(|messages| {
            messages
                .iter()
                .filter(|message| {
                    message
                        .get("role")
                        .and_then(Value::as_str)
                        .map(|role| role != "system")
                        .unwrap_or(false)
                })
                .filter_map(|message| {
                    Some(json!({
                        "role": message.get("role").and_then(Value::as_str)?,
                        "content": message.get("content").and_then(Value::as_str).unwrap_or(""),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    let args = json!({
        "prompt": prompt,
        "messages": messages,
        "model": model,
        "maxTurns": max_turns,
        "toolPolicy": policy,
    });
    let mut result = features::dispatch(&share.state, "F001", "runTurn", &args)?;
    if result.get("status").and_then(Value::as_str) == Some("error") {
        return Err(result
            .get("detail")
            .and_then(Value::as_str)
            .unwrap_or("Agent turn failed")
            .to_string());
    }
    let transcript = result
        .get("transcript")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let content = transcript
        .iter()
        .rev()
        .find(|message| {
            message.get("role").and_then(Value::as_str) == Some("assistant")
                && message
                    .get("content")
                    .and_then(Value::as_str)
                    .map(|text| !text.is_empty())
                    .unwrap_or(false)
        })
        .and_then(|message| message.get("content").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();
    let usage_source = result.get("usage").cloned().unwrap_or_else(|| json!({}));
    let usage = json!({
        "inputTokens": usage_source.get("promptTokens").and_then(Value::as_u64).unwrap_or(0),
        "outputTokens": usage_source.get("completionTokens").and_then(Value::as_u64).unwrap_or(0),
        "cachedTokens": 0,
    });
    let mut saved = Value::Null;
    if payload
        .get("save")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        let saved_messages: Vec<Value> = transcript
            .iter()
            .filter(|message| {
                message
                    .get("role")
                    .and_then(Value::as_str)
                    .map(|role| role == "user" || role == "assistant")
                    .unwrap_or(false)
            })
            .map(|message| {
                json!({
                    "role": message.get("role").cloned().unwrap_or(Value::Null),
                    "content": message.get("content").cloned().unwrap_or(Value::Null),
                })
            })
            .collect();
        let stored = features::dispatch(
            &share.state,
            "F055",
            "saveSession",
            &json!({
                "id": payload.get("sessionId").cloned().unwrap_or(Value::Null),
                "title": payload.get("title").cloned().unwrap_or(Value::Null),
                "model": model,
                "messages": saved_messages,
            }),
        )?;
        saved = stored.get("id").cloned().unwrap_or(Value::Null);
    }
    if let Some(map) = result.as_object_mut() {
        map.insert("ok".into(), json!(true));
        map.insert("content".into(), json!(content));
        map.insert("usage".into(), usage);
        map.insert("saved".into(), saved);
    }
    Ok(result)
}

async fn chat(
    req: HttpRequest,
    share: web::Data<Arc<Share>>,
    body: web::Json<Value>,
) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    {
        let mut active = share.active_run.lock().expect("run lock");
        if active.is_some() {
            return HttpResponse::Conflict().json(
                json!({ "ok": false, "error": "A turn is already running on this desktop." }),
            );
        }
        *active = Some(uuid::Uuid::new_v4().simple().to_string());
    }
    let wants_stream = body.get("stream").and_then(Value::as_bool).unwrap_or(true)
        && req
            .headers()
            .get("accept")
            .and_then(|value| value.to_str().ok())
            .map(|value| value.contains("text/event-stream"))
            .unwrap_or(false);
    let payload = body.into_inner();
    let worker_share = share.clone();
    let result = web::block(move || run_bridge_turn(&worker_share, &payload)).await;
    {
        let mut active = share.active_run.lock().expect("run lock");
        *active = None;
    }
    match result {
        Ok(Ok(value)) => {
            if wants_stream {
                let run_id = json!({ "runId": uuid::Uuid::new_v4().simple().to_string() });
                let assistant = json!({
                    "content": value.get("content").cloned().unwrap_or(Value::Null),
                    "model": value.get("model").cloned().unwrap_or(Value::Null),
                });
                let body = format!(
                    "retry: 3000\n\nevent: run\ndata: {}\n\nevent: assistant\ndata: {}\n\nevent: done\ndata: {}\n\n",
                    run_id,
                    assistant,
                    value,
                );
                HttpResponse::Ok()
                    .content_type("text/event-stream; charset=utf-8")
                    .insert_header(("Cache-Control", "no-cache, no-transform"))
                    .insert_header(("X-Accel-Buffering", "no"))
                    .body(body)
            } else {
                HttpResponse::Ok().json(value)
            }
        }
        Ok(Err(error)) => {
            HttpResponse::InternalServerError().json(json!({ "ok": false, "error": error }))
        }
        Err(error) => HttpResponse::InternalServerError()
            .json(json!({ "ok": false, "error": error.to_string() })),
    }
}

async fn cancel(req: HttpRequest, share: web::Data<Arc<Share>>) -> HttpResponse {
    if !authorized(&req, &share) {
        return HttpResponse::Unauthorized()
            .json(json!({ "ok": false, "error": "Pair this device first." }));
    }
    // Agent turns run to completion on a blocking worker, so there is no
    // partial stream to abort; report the same shape the mobile app expects.
    HttpResponse::Ok().json(json!({ "ok": true, "cancelled": Value::Null }))
}

async fn not_found() -> HttpResponse {
    HttpResponse::NotFound().json(json!({ "ok": false, "error": "Not found" }))
}
