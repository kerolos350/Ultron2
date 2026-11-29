//! System tray integration (F038 / tray surfaces).
//!
//! Mirrors the Electron build's tray: Show/Hide, New chat, Recent chats and
//! Quit, plus the renderer's `setTrayChats` list. On Linux the menu is the
//! supported interaction (libayatana appindicators do not deliver click
//! events), so the window toggle also lives in the menu.
//!
//! Closing the window hides it to the tray while the tray exists — exactly what
//! the Electron app does; Quit is then the way out.

use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const TRAY_ID: &str = "ultron-tray";

static AVAILABLE: AtomicBool = AtomicBool::new(false);
static QUITTING: AtomicBool = AtomicBool::new(false);
static CHATS: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

/// Whether a tray icon was created (so closing can hide instead of exit).
pub fn available() -> bool {
    AVAILABLE.load(Ordering::SeqCst)
}

/// Whether the user asked to quit from the tray.
pub fn is_quitting() -> bool {
    QUITTING.load(Ordering::SeqCst)
}

fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::WebviewWindow<R>> {
    app.get_webview_window("main")
}

fn show_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn hide_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = main_window(app) {
        let _ = window.hide();
    }
}

fn toggle_main<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = main_window(app) else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        let _ = window.hide();
    } else {
        show_main(app);
    }
}

/// Show the window and forward a renderer event (the same `ultron:event`
/// channel the Electron preload used).
fn emit_main<R: Runtime>(app: &AppHandle<R>, message: Value) {
    show_main(app);
    if let Some(window) = main_window(app) {
        let _ = window.emit("ultron:event", message);
    }
}

fn chat_labels() -> Vec<(String, String)> {
    CHATS.lock().map(|chats| chats.clone()).unwrap_or_default()
}

/// Build the tray menu, including the up-to-date recent-chat list.
fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let show = MenuItemBuilder::with_id("show", "Show Ultron").build(app)?;
    let hide = MenuItemBuilder::with_id("hide", "Hide Ultron").build(app)?;
    let new_chat = MenuItemBuilder::with_id("new-chat", "New chat").build(app)?;
    let self_check = MenuItemBuilder::with_id("self-check", "Run self-check").build(app)?;
    let open_web = MenuItemBuilder::with_id("open-web", "Open in browser").build(app)?;
    let quit = MenuItemBuilder::with_id("quit", "Quit Ultron").build(app)?;

    let chats = chat_labels();
    let recent = if chats.is_empty() {
        let empty = MenuItemBuilder::with_id("chat:none", "No recent chats")
            .enabled(false)
            .build(app)?;
        SubmenuBuilder::new(app, "Recent chats")
            .item(&empty)
            .build()?
    } else {
        let items: Vec<tauri::menu::MenuItem<R>> = chats
            .iter()
            .map(|(id, title)| {
                let label: String = title.chars().take(60).collect();
                MenuItemBuilder::with_id(format!("chat:{id}"), label).build(app)
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let refs: Vec<&dyn tauri::menu::IsMenuItem<R>> = items
            .iter()
            .map(|item| item as &dyn tauri::menu::IsMenuItem<R>)
            .collect();
        SubmenuBuilder::new(app, "Recent chats")
            .items(&refs)
            .build()?
    };

    MenuBuilder::new(app)
        .items(&[&show, &hide])
        .separator()
        .item(&new_chat)
        .item(&recent)
        .separator()
        .item(&self_check)
        .item(&open_web)
        .separator()
        .item(&quit)
        .build()
}

fn tray_icon<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<tauri::image::Image<'static>> {
    // The tray art ships a light plate for dark panels and a dark plate for
    // light panels, so the mark stays readable on either taskbar.
    let light = main_window(app)
        .and_then(|window| window.theme().ok())
        .map(|theme| theme == tauri::Theme::Light)
        .unwrap_or(false);
    let bytes: &'static [u8] = if light {
        include_bytes!("../ui/assets/UltronTrayOnLight.png")
    } else {
        include_bytes!("../ui/assets/UltronTrayOnDark.png")
    };
    tauri::image::Image::from_bytes(bytes)
}

/// Create the tray icon. Failures are logged, not fatal: a session without a
/// status-notifier host (some Wayland setups) still runs the app normally.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    let menu = match build_menu(app) {
        Ok(menu) => menu,
        Err(error) => {
            eprintln!("[ultron] tray menu unavailable: {error}");
            return;
        }
    };
    let icon = match tray_icon(app) {
        Ok(icon) => icon,
        Err(error) => {
            eprintln!("[ultron] tray icon unavailable: {error}");
            return;
        }
    };
    let tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Ultron — agentic coding desktop")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            match id.as_str() {
                "show" => show_main(app),
                "hide" => hide_main(app),
                "new-chat" => emit_main(app, json!({ "type": "tray:new-chat" })),
                "self-check" => emit_main(app, json!({ "type": "tray:self-check" })),
                "open-web" => {
                    let url = app.state::<crate::AppInfo>().url();
                    let _ = open::that_detached(&url);
                }
                "quit" => {
                    QUITTING.store(true, Ordering::SeqCst);
                    app.exit(0);
                }
                other => {
                    if let Some(chat) = other.strip_prefix("chat:") {
                        if chat != "none" {
                            emit_main(app, json!({ "type": "tray:open-chat", "id": chat }));
                        }
                    }
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main(tray.app_handle());
            }
        })
        .build(app);

    match tray {
        Ok(_) => {
            AVAILABLE.store(true, Ordering::SeqCst);
            println!("[ultron] system tray ready");
        }
        Err(error) => {
            eprintln!("[ultron] system tray unavailable: {error}");
        }
    }
}

/// Replace the recent-chat list in the tray menu (renderer's `setTrayChats`).
pub fn set_chats<R: Runtime>(app: &AppHandle<R>, chats: Vec<(String, String)>) {
    if let Ok(mut stored) = CHATS.lock() {
        *stored = chats.into_iter().take(10).collect();
    }
    if !available() {
        return;
    }
    if let (Ok(menu), Some(tray)) = (build_menu(app), app.tray_by_id(TRAY_ID)) {
        let _ = tray.set_menu(Some(menu));
    }
}
