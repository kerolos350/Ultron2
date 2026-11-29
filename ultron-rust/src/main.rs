//! Ultron — CLI and desktop entry point.
//!
//! * `ultron`            — launch the native desktop window (Tauri).
//! * `ultron --web`      — serve the same UI over HTTP and open a browser.
//! * `ultron --self-check` — run the Rust engine self-test and exit.
//! * `ultron <command>`  — run a CLI command (see `ultron help`).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(unix)]
fn ignore_sigpipe() {
    unsafe {
        libc::signal(libc::SIGPIPE, libc::SIG_IGN);
    }
}

fn safe_println(s: &str) {
    use std::io::Write;
    let _ = writeln!(std::io::stdout(), "{}", s);
}

fn main() {
    #[cfg(unix)]
    ignore_sigpipe();

    let args: Vec<String> = std::env::args().skip(1).collect();
    let first = args.first().map(|arg| arg.as_str()).unwrap_or("");

    match first {
        "" => ultron_lib::run(),
        "--desktop" | "desktop" => ultron_lib::run(),
        "--web" | "web" => ultron_lib::run_web_only(),
        "--self-check" | "self-check" | "selfcheck" => {
            let code = ultron_lib::run_self_check();
            std::process::exit(code);
        }
        _ => std::process::exit(ultron_lib::cli::run(&args)),
    }
}
