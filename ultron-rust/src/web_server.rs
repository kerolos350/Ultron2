//! Embedded HTTP server: the "inner browser capability".
//!
//! It serves the complete Ultron UI (`ui/`) and exposes the same JSON API the
//! JavaScript web build uses (`/api/invoke`, `/api/manifest`, `/api/health`,
//! `/api/memory`, `/api/file`, `/api/set-workspace`, `/api/events`). Any browser
//! on the machine can therefore drive the same Rust engine the desktop window uses.

use crate::features;
use crate::state::SharedState;
use actix_cors::Cors;
use actix_files::Files;
use actix_web::{get, post, web, HttpRequest, HttpResponse, Responder};
use futures_util::stream;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;

/// Context shared with every actix handler.
#[derive(Clone)]
pub struct ServerCtx {
    pub state: SharedState,
    pub app_root: PathBuf,
    pub token: String,
}

#[derive(Deserialize)]
pub struct InvokeBody {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub args: Value,
}

#[derive(Deserialize)]
pub struct SetWorkspaceBody {
    #[serde(default)]
    pub dir: String,
}

#[derive(Deserialize)]
pub struct MemoryBody {
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub args: Value,
}

fn authorized(req: &HttpRequest, ctx: &ServerCtx) -> bool {
    if let Some(header) = req.headers().get("x-ultron-token") {
        if let Ok(value) = header.to_str() {
            if value == ctx.token {
                return true;
            }
        }
    }
    for pair in req.query_string().split('&') {
        if let Some(token) = pair.strip_prefix("token=") {
            if token == ctx.token {
                return true;
            }
        }
    }
    false
}

fn mime_for(path: &std::path::Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

#[get("/api/health")]
async fn health(ctx: web::Data<ServerCtx>) -> impl Responder {
    let st = ctx.state.read().unwrap();
    HttpResponse::Ok().json(json!({
        "status": "ok",
        "web": true,
        "features": features::CATALOGUE.len(),
        "version": st.version,
    }))
}

#[get("/api/manifest")]
async fn manifest(ctx: web::Data<ServerCtx>) -> impl Responder {
    let mut value = features::manifest();
    if let Ok(st) = ctx.state.read() {
        value["root"] = json!(st.workspace.display().to_string());
        value["dataDir"] = json!(st.data_dir.display().to_string());
        value["version"] = json!(st.version);
    }
    HttpResponse::Ok().json(json!({ "ok": true, "value": value }))
}

#[post("/api/invoke")]
async fn invoke(
    req: HttpRequest,
    ctx: web::Data<ServerCtx>,
    body: web::Json<InvokeBody>,
) -> impl Responder {
    if !authorized(&req, &ctx) {
        return HttpResponse::Unauthorized().json(
            json!({ "ok": false, "error": "Session token missing or invalid — reload the page" }),
        );
    }
    let id = body.id.clone();
    let action = body.action.clone();
    if !id.to_ascii_uppercase().starts_with('F') || id.len() != 4 {
        return HttpResponse::BadRequest()
            .json(json!({ "ok": false, "error": "A feature id (F001) is required" }));
    }
    if action.is_empty() {
        return HttpResponse::BadRequest()
            .json(json!({ "ok": false, "error": "An action name is required" }));
    }
    let state = ctx.state.clone();
    let args = body.args.clone();
    let dispatch_id = id.clone();
    let dispatch_action = action.clone();
    let result =
        web::block(move || features::dispatch(&state, &dispatch_id, &dispatch_action, &args)).await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(json!({ "ok": true, "value": value })),
        Ok(Err(err)) => HttpResponse::Ok()
            .json(json!({ "ok": false, "error": err, "feature": id, "action": action })),
        Err(err) => HttpResponse::InternalServerError()
            .json(json!({ "ok": false, "error": err.to_string() })),
    }
}

#[get("/api/default-folder")]
async fn default_folder(ctx: web::Data<ServerCtx>) -> impl Responder {
    let st = ctx.state.read().unwrap();
    HttpResponse::Ok().json(json!({ "ok": true, "path": st.default_folder() }))
}

#[post("/api/set-workspace")]
async fn set_workspace(
    req: HttpRequest,
    ctx: web::Data<ServerCtx>,
    body: web::Json<SetWorkspaceBody>,
) -> impl Responder {
    if !authorized(&req, &ctx) {
        return HttpResponse::Unauthorized().json(json!({ "ok": false, "error": "unauthorized" }));
    }
    let mut write = ctx.state.write().unwrap();
    match write.set_workspace(&body.dir) {
        Ok(path) => {
            HttpResponse::Ok().json(json!({ "ok": true, "root": path.display().to_string() }))
        }
        Err(err) => HttpResponse::Ok().json(json!({ "ok": false, "error": err })),
    }
}

#[get("/api/memory")]
async fn memory_get(ctx: web::Data<ServerCtx>) -> impl Responder {
    let state = ctx.state.clone();
    let result =
        web::block(move || features::memory::handle_user_memory(&state, "get", &json!({}))).await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(value),
        Ok(Err(err)) => HttpResponse::Ok().json(json!({ "ok": false, "error": err })),
        Err(err) => HttpResponse::Ok().json(json!({ "ok": false, "error": err.to_string() })),
    }
}

#[post("/api/memory")]
async fn memory_post(
    req: HttpRequest,
    ctx: web::Data<ServerCtx>,
    body: web::Json<MemoryBody>,
) -> impl Responder {
    if !authorized(&req, &ctx) {
        return HttpResponse::Unauthorized().json(json!({ "ok": false, "error": "unauthorized" }));
    }
    let state = ctx.state.clone();
    let action = body.action.clone();
    let args = body.args.clone();
    let action = if action.is_empty() {
        "get".to_string()
    } else {
        action
    };
    let result =
        web::block(move || features::memory::handle_user_memory(&state, &action, &args)).await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(value),
        Ok(Err(err)) => HttpResponse::Ok().json(json!({ "ok": false, "error": err })),
        Err(err) => HttpResponse::Ok().json(json!({ "ok": false, "error": err.to_string() })),
    }
}

#[get("/api/file")]
async fn read_file(req: HttpRequest, ctx: web::Data<ServerCtx>) -> impl Responder {
    let mut requested = String::new();
    for pair in req.query_string().split('&') {
        if let Some(value) = pair.strip_prefix("path=") {
            requested = urldecode(value);
        }
    }
    if requested.is_empty() {
        return HttpResponse::BadRequest()
            .json(json!({ "ok": false, "error": "A path is required" }));
    }
    let resolved = {
        let st = ctx.state.read().unwrap();
        match st.resolve_in_root(&requested) {
            Ok(path) => path,
            Err(_) => match std::fs::canonicalize(&requested) {
                Ok(path) if path.starts_with(&st.app_root) => path,
                _ => return HttpResponse::Forbidden().json(
                    json!({ "ok": false, "error": "Only files inside the workspace can be read" }),
                ),
            },
        }
    };
    match std::fs::read(&resolved) {
        Ok(bytes) => HttpResponse::Ok()
            .content_type(mime_for(&resolved))
            .body(bytes),
        Err(_) => HttpResponse::NotFound().json(json!({ "ok": false, "error": "File not found" })),
    }
}

#[post("/api/provider-test")]
async fn provider_test(
    req: HttpRequest,
    ctx: web::Data<ServerCtx>,
    body: web::Json<Value>,
) -> impl Responder {
    provider_test_impl(req, ctx, body).await
}

#[post("/api/builtin-provider-test")]
async fn builtin_provider_test(
    req: HttpRequest,
    ctx: web::Data<ServerCtx>,
    body: web::Json<Value>,
) -> impl Responder {
    provider_test_impl(req, ctx, body).await
}

async fn provider_test_impl(
    req: HttpRequest,
    ctx: web::Data<ServerCtx>,
    body: web::Json<Value>,
) -> HttpResponse {
    if !authorized(&req, &ctx) {
        return HttpResponse::Unauthorized().json(json!({ "ok": false, "error": "unauthorized" }));
    }
    let state = ctx.state.clone();
    let args = body.into_inner();
    let result = web::block(move || features::agent::provider_chat(&state, "openai", &args)).await;
    match result {
        Ok(Ok(value)) => HttpResponse::Ok().json(value),
        Ok(Err(err)) => HttpResponse::Ok().json(json!({ "ok": false, "error": err })),
        Err(err) => HttpResponse::Ok().json(json!({ "ok": false, "error": err.to_string() })),
    }
}

#[get("/api/bridge")]
async fn bridge_info(ctx: web::Data<ServerCtx>) -> impl Responder {
    HttpResponse::Ok().json(crate::bridge::handle_action(&ctx.state, "info", &json!({})))
}

/// Server-sent events: keep the connection alive with periodic comments.
#[get("/api/events")]
async fn events(req: HttpRequest, ctx: web::Data<ServerCtx>) -> impl Responder {
    if !authorized(&req, &ctx) {
        return HttpResponse::Unauthorized().json(json!({ "ok": false, "error": "Invalid token" }));
    }
    let stream = stream::unfold(0u32, |n| async move {
        tokio::time::sleep(std::time::Duration::from_secs(25)).await;
        let chunk = format!(": ping {n}\n\n");
        Some((Ok::<_, actix_web::Error>(web::Bytes::from(chunk)), n + 1))
    });
    HttpResponse::Ok()
        .content_type("text/event-stream; charset=utf-8")
        .insert_header(("Cache-Control", "no-store"))
        .insert_header(("X-Accel-Buffering", "no"))
        .streaming(stream)
}

#[get("/")]
async fn index(ctx: web::Data<ServerCtx>) -> impl Responder {
    serve_index(ctx).await
}

#[get("/index.html")]
async fn index_html(ctx: web::Data<ServerCtx>) -> impl Responder {
    serve_index(ctx).await
}

async fn serve_index(ctx: web::Data<ServerCtx>) -> HttpResponse {
    let path = ctx.app_root.join("index.html");
    match std::fs::read_to_string(&path) {
        Ok(html) => {
            let script = format!(
                "<script>window.__ULTRON_WEB__={};</script>",
                json!({
                    "token": ctx.token,
                    "version": "0.1.0",
                    "platform": std::env::consts::OS,
                })
            );
            let injected = if html.contains("<head>") {
                html.replacen("<head>", &format!("<head>\n  {script}"), 1)
            } else {
                format!("{script}{html}")
            };
            HttpResponse::Ok()
                .content_type("text/html; charset=utf-8")
                .insert_header(("Cache-Control", "no-store"))
                .body(injected)
        }
        Err(_) => HttpResponse::NotFound().body("index.html not found"),
    }
}

fn urldecode(input: &str) -> String {
    let mut out = String::new();
    let bytes = input.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = &input[i + 1..i + 3];
                if let Ok(value) = u8::from_str_radix(hex, 16) {
                    out.push(value as char);
                    i += 3;
                    continue;
                }
                out.push('%');
                i += 1;
            }
            b'+' => {
                out.push(' ');
                i += 1;
            }
            other => {
                out.push(other as char);
                i += 1;
            }
        }
    }
    out
}

/// Run the server on a dedicated thread with its own actix `System`.
pub fn run(state: SharedState, app_root: PathBuf, port: u16, token: String) {
    std::thread::spawn(move || {
        let system = actix_web::rt::System::new();
        let files_root = app_root.clone();
        let result = system.block_on(async move {
            let ctx = web::Data::new(ServerCtx {
                state,
                app_root,
                token,
            });
            actix_web::HttpServer::new(move || {
                actix_web::App::new()
                    .app_data(ctx.clone())
                    .wrap(Cors::permissive())
                    .service(health)
                    .service(manifest)
                    .service(invoke)
                    .service(default_folder)
                    .service(set_workspace)
                    .service(memory_get)
                    .service(memory_post)
                    .service(read_file)
                    .service(provider_test)
                    .service(builtin_provider_test)
                    .service(bridge_info)
                    .service(events)
                    .service(index)
                    .service(index_html)
                    .service(Files::new("/", files_root.clone()).prefer_utf8(true))
            })
            .bind(("127.0.0.1", port))
            .map_err(|e| format!("bind failed: {e}"))?
            .run()
            .await
            .map_err(|e| format!("server error: {e}"))
        });
        if let Err(err) = result {
            eprintln!("[ultron:web] {err}");
        }
    });
}

/// Pick a free loopback port, preferring the requested one.
pub fn pick_port(preferred: u16) -> u16 {
    if std::net::TcpListener::bind(("127.0.0.1", preferred)).is_ok() {
        return preferred;
    }
    portpicker::pick_unused_port().unwrap_or(preferred)
}

/// Start the server and return the bound port and token.
pub fn start(state: SharedState, app_root: PathBuf, preferred_port: u16) -> (u16, String) {
    let port = pick_port(preferred_port);
    let token = uuid::Uuid::new_v4().to_string();
    if let Ok(mut st) = state.write() {
        st.web_port = Some(port);
    }
    run(state, app_root, port, token.clone());
    (port, token)
}

/// The URL a browser can open to load the app.
pub fn app_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/")
}
