//! F091 File viewer: read workspace files for the in-app reader.
//!
//! Markdown is rendered with F070, images become data URLs, HTML is returned
//! as-is, PDFs fall back to F029 (unavailable in the Rust build), and binary
//! files are reported instead of dumped as mojibake. All paths are sandboxed
//! to the workspace root.

use crate::features::{fs_tools, render, CATALOGUE};
use crate::state::SharedState;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

use base64::Engine as _;

const IMAGE_MIME: &[(&str, &str)] = &[
    (".png", "image/png"),
    (".jpg", "image/jpeg"),
    (".jpeg", "image/jpeg"),
    (".gif", "image/gif"),
    (".webp", "image/webp"),
    (".bmp", "image/bmp"),
    (".ico", "image/x-icon"),
    (".svg", "image/svg+xml"),
    (".avif", "image/avif"),
];

const TEXT_KINDS: &[(&str, &str, &str)] = &[
    (".md", "markdown", "text/markdown"),
    (".markdown", "markdown", "text/markdown"),
    (".mdx", "markdown", "text/markdown"),
    (".html", "html", "text/html"),
    (".htm", "html", "text/html"),
    (".xhtml", "html", "text/html"),
    (".pdf", "pdf", "application/pdf"),
    (".txt", "text", "text/plain"),
    (".log", "text", "text/plain"),
    (".csv", "text", "text/csv"),
    (".tsv", "text", "text/tab-separated-values"),
    (".json", "text", "application/json"),
    (".jsonc", "text", "application/json"),
    (".yaml", "text", "text/yaml"),
    (".yml", "text", "text/yaml"),
    (".toml", "text", "text/plain"),
    (".xml", "text", "application/xml"),
    (".css", "text", "text/css"),
    (".js", "text", "text/javascript"),
    (".mjs", "text", "text/javascript"),
    (".cjs", "text", "text/javascript"),
    (".ts", "text", "text/typescript"),
    (".tsx", "text", "text/typescript"),
    (".jsx", "text", "text/javascript"),
    (".py", "text", "text/x-python"),
    (".sh", "text", "text/x-shellscript"),
    (".rs", "text", "text/rust"),
    (".go", "text", "text/x-go"),
    (".java", "text", "text/x-java"),
    (".c", "text", "text/x-c"),
    (".h", "text", "text/x-c"),
    (".cpp", "text", "text/x-c++"),
    (".hpp", "text", "text/x-c++"),
    (".sql", "text", "text/plain"),
    (".ini", "text", "text/plain"),
    (".conf", "text", "text/plain"),
];

const MAX_TEXT_BYTES: u64 = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 12 * 1024 * 1024;
const DEFAULT_LINES: usize = 4000;

fn classify_file(path: &Path) -> (String, String, String) {
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default()
        .to_lowercase();
    if let Some((_, mime)) = IMAGE_MIME.iter().find(|(e, _)| *e == &ext) {
        return ("image".to_string(), ext.clone(), mime.to_string());
    }
    for (e, kind, mime) in TEXT_KINDS {
        if *e == ext {
            return (kind.to_string(), ext.clone(), mime.to_string());
        }
    }
    let mime = IMAGE_MIME
        .iter()
        .find(|(e, _)| *e == &ext)
        .map(|(_, m)| *m)
        .unwrap_or("text/plain");
    ("text".to_string(), ext, mime.to_string())
}

fn looks_binary(buffer: &[u8]) -> bool {
    buffer.iter().take(buffer.len().min(8192)).any(|&b| b == 0)
}

fn trim_bom(text: &str) -> &str {
    text.strip_prefix('\u{FEFF}').unwrap_or(text)
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Split on `\r?\n`, mirroring JavaScript's `"".split(/\r?\n/)` (keeps a
/// trailing empty element when the text ends with a newline).
fn split_lines(text: &str) -> Vec<&str> {
    text.split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .collect()
}

fn markdown_html(state: &SharedState, text: &str) -> String {
    let has_f070 = CATALOGUE.iter().any(|spec| spec.id == "F070");
    if !has_f070 {
        return format!("<pre>{}</pre>", escape_html(text));
    }
    match render::markdown(state, &json!({ "text": text, "markdown": text })) {
        Ok(v) => v
            .get("html")
            .and_then(Value::as_str)
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("<pre>{}</pre>", escape_html(text))),
        Err(_) => format!("<pre>{}</pre>", escape_html(text)),
    }
}

/// F091: open (read) a workspace file for the viewer.
pub fn open_file(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = args
        .get("path")
        .or_else(|| args.get("filePath"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if raw.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "A file path is required" }),
        );
    }

    let st = state.read().map_err(|e| e.to_string())?;
    let abs = st.resolve_in_root(raw)?;
    let workspace = st.workspace.clone();
    let stat = match fs::symlink_metadata(&abs) {
        Ok(meta) => meta,
        Err(_) => {
            return Ok(
                json!({ "status": "error", "code": "ENOENT", "detail": format!("File not found: {raw}") }),
            );
        }
    };
    if !stat.is_file() {
        return Ok(
            json!({ "status": "error", "code": "ENOTFILE", "detail": format!("Not a file: {raw}") }),
        );
    }
    let modified_at = stat
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis().to_string())
        .unwrap_or_default();
    drop(st);

    let (kind, ext, mime) = classify_file(&abs);
    let name = abs
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(raw)
        .to_string();
    let relative_path = abs
        .strip_prefix(&workspace)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| abs.to_string_lossy().replace('\\', "/"));

    if kind == "image" {
        if stat.len() > MAX_IMAGE_BYTES {
            return Ok(
                json!({ "status": "error", "code": "ETOOLARGE", "detail": format!("Image is larger than {} MB", MAX_IMAGE_BYTES / 1024 / 1024) }),
            );
        }
        let buffer = fs::read(&abs).map_err(|e| format!("cannot read {}: {e}", abs.display()))?;
        return Ok(json!({
            "status": "ok",
            "path": abs.display().to_string(),
            "relativePath": relative_path,
            "name": name,
            "ext": ext,
            "kind": "image",
            "mime": mime,
            "bytes": stat.len(),
            "modifiedAt": modified_at,
            "dataUrl": format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&buffer)),
        }));
    }

    if kind == "pdf" {
        let extracted = fs_tools::read_pdf(state, &json!({ "path": abs.display().to_string() }));
        let extracted = match extracted {
            Ok(v) => v,
            Err(e) => json!({ "status": "error", "code": "EREAD", "detail": e }),
        };
        if extracted.get("status").and_then(Value::as_str) != Some("ok") {
            return Ok(json!({
                "status": "error",
                "code": extracted.get("code").and_then(Value::as_str).unwrap_or("EREAD"),
                "detail": extracted.get("detail").and_then(Value::as_str).unwrap_or("Could not read the PDF"),
            }));
        }
        let text = extracted
            .get("text")
            .or_else(|| extracted.get("content"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let pages = extracted.get("pages").and_then(Value::as_u64);
        let lines: Vec<&str> = split_lines(text);
        return Ok(json!({
            "status": "ok",
            "path": abs.display().to_string(),
            "relativePath": relative_path,
            "name": name,
            "ext": ext,
            "kind": "pdf",
            "mime": mime,
            "bytes": stat.len(),
            "modifiedAt": modified_at,
            "content": text,
            "totalLines": lines.len(),
            "truncated": false,
            "mode": "text",
            "pages": pages,
        }));
    }

    if stat.len() > MAX_TEXT_BYTES {
        return Ok(
            json!({ "status": "error", "code": "ETOOLARGE", "detail": format!("File is larger than {} MB", MAX_TEXT_BYTES / 1024 / 1024) }),
        );
    }

    let buffer = fs::read(&abs).map_err(|e| format!("cannot read {}: {e}", abs.display()))?;
    if looks_binary(&buffer) {
        return Ok(
            json!({ "status": "error", "code": "EBINARY", "detail": "This file is binary and has no in-app preview" }),
        );
    }

    let full: String = trim_bom(&String::from_utf8_lossy(&buffer)).to_string();
    let all_lines: Vec<&str> = split_lines(&full);
    let limit = args
        .get("lines")
        .or_else(|| args.get("limit"))
        .and_then(Value::as_u64)
        .map(|n| n as usize)
        .filter(|&n| n >= 50)
        .unwrap_or(DEFAULT_LINES);
    let shown = &all_lines[..all_lines.len().min(limit)];
    let content = shown.join("\n");
    let truncated = all_lines.len() > shown.len();
    let mode = if kind == "markdown" || kind == "html" {
        "rendered"
    } else {
        "text"
    };
    let mut result = json!({
        "status": "ok",
        "path": abs.display().to_string(),
        "relativePath": relative_path,
        "name": name,
        "ext": ext,
        "kind": kind,
        "mime": mime,
        "bytes": stat.len(),
        "modifiedAt": modified_at,
        "content": content,
        "totalLines": all_lines.len(),
        "shownLines": shown.len(),
        "truncated": truncated,
        "mode": mode,
    });
    if kind == "markdown" {
        if let Some(obj) = result.as_object_mut() {
            obj.insert("html".to_string(), json!(markdown_html(state, &content)));
        }
    }
    Ok(result)
}

/// F091: classify a path without reading it.
pub fn classify_file_action(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = args.get("path").and_then(Value::as_str).unwrap_or("");
    let path = Path::new(raw);
    let (kind, ext, mime) = classify_file(path);
    Ok(json!({
        "status": "ok",
        "path": raw.to_string(),
        "ext": ext,
        "kind": kind,
        "mime": mime,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self as fs2};
    use std::path::PathBuf;
    use std::sync::{Arc, RwLock};

    fn tmp_dir(suffix: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!(
            "ultron-viewer-test-{}-{}",
            std::process::id(),
            suffix
        ));
        p
    }

    fn test_state(workspace: &Path) -> SharedState {
        let mut store = crate::state::AppState::new(
            workspace.to_path_buf(),
            workspace.join(".ultron"),
            "0.1.0".to_string(),
        );
        store.workspace = workspace.to_path_buf();
        Arc::new(RwLock::new(store))
    }

    #[test]
    fn open_file_marks_kinds_and_blocks_binary() {
        let dir = tmp_dir("viewer-ws");
        let _ = fs2::remove_dir_all(&dir);
        fs2::create_dir_all(&dir).unwrap();
        let state = test_state(&dir);

        fs2::write(
            dir.join("note.md"),
            "# Viewer\n\nUse **bold** and `code`.\n",
        )
        .unwrap();
        fs2::write(
            dir.join("page.html"),
            "<!doctype html><title>Viewer test</title><h1>Page</h1>",
        )
        .unwrap();
        fs2::write(dir.join("plain.txt"), "first line\nsecond line\n").unwrap();
        let png = base64::decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==").unwrap();
        fs2::write(dir.join("dot.png"), &png).unwrap();
        fs2::write(dir.join("blob.bin"), &[0u8, 1, 2, 3, 0, 255]).unwrap();

        let md = open_file(&state, &json!({ "path": "note.md" })).unwrap();
        assert_eq!(md.get("kind").and_then(Value::as_str), Some("markdown"));
        assert!(md
            .get("html")
            .and_then(Value::as_str)
            .unwrap_or("")
            .contains("<h1>Viewer</h1>"));

        let html = open_file(&state, &json!({ "path": "page.html" })).unwrap();
        assert_eq!(html.get("kind").and_then(Value::as_str), Some("html"));

        let txt = open_file(&state, &json!({ "path": "plain.txt" })).unwrap();
        assert_eq!(txt.get("kind").and_then(Value::as_str), Some("text"));
        assert_eq!(txt.get("totalLines").and_then(Value::as_u64), Some(3));

        let image = open_file(&state, &json!({ "path": "dot.png" })).unwrap();
        assert_eq!(image.get("kind").and_then(Value::as_str), Some("image"));
        assert!(image
            .get("dataUrl")
            .and_then(Value::as_str)
            .unwrap_or("")
            .starts_with("data:image/png;base64,"));

        let binary = open_file(&state, &json!({ "path": "blob.bin" })).unwrap();
        assert_eq!(binary.get("status").and_then(Value::as_str), Some("error"));
        assert_eq!(binary.get("code").and_then(Value::as_str), Some("EBINARY"));

        let missing = open_file(&state, &json!({ "path": "nope.txt" })).unwrap();
        assert_eq!(missing.get("code").and_then(Value::as_str), Some("ENOENT"));

        let escape = open_file(&state, &json!({ "path": "../../etc/passwd" }));
        assert!(escape.is_err());

        let _ = fs2::remove_dir_all(&dir);
    }
}
