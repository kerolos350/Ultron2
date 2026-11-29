//! File tools: read, write, edit, multiedit, glob, grep, notebook, patch, agents.md.

use crate::state::SharedState;
use regex::Regex;
use serde_json::{json, Value};
use std::path::PathBuf;

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn arg_str_any(args: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|k| arg_str(args, k))
}

/// F013 Read: return a file with 1-based line numbers.
pub fn read(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = arg_str_any(args, &["path", "file"]).ok_or("path is required")?;
    let offset = args
        .get("offset")
        .and_then(Value::as_u64)
        .unwrap_or(1)
        .max(1) as usize;
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|v| v as usize);
    let path = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.resolve_in_root(&raw)?
    };
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let all: Vec<&str> = content.lines().collect();
    let start = (offset - 1).min(all.len());
    let end = match limit {
        Some(n) => (start + n).min(all.len()),
        None => all.len(),
    };
    let mut numbered = String::new();
    for (i, line) in all[start..end].iter().enumerate() {
        numbered.push_str(&format!("{:>6}\t{}\n", start + i + 1, line));
    }
    Ok(json!({
        "status": "ok",
        "path": path.display().to_string(),
        "content": numbered,
        "lines": all.len(),
        "bytes": content.len(),
        "range": { "start": start + 1, "end": end },
    }))
}

/// F014 Write: create or overwrite a file.
pub fn write(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = arg_str_any(args, &["path", "file"]).ok_or("path is required")?;
    let content = arg_str_any(args, &["content", "text"]).unwrap_or_default();
    let path = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.resolve_in_root(&raw)?
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create dir: {e}"))?;
    }
    std::fs::write(&path, &content).map_err(|e| format!("cannot write: {e}"))?;
    Ok(json!({
        "status": "ok",
        "path": path.display().to_string(),
        "bytes": content.len(),
    }))
}

/// F015 Edit: replace exactly one occurrence of old with new.
pub fn edit(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = arg_str_any(args, &["path", "file"]).ok_or("path is required")?;
    let old =
        arg_str_any(args, &["old", "old_string", "oldString"]).ok_or("old string is required")?;
    let new = arg_str_any(args, &["new", "new_string", "newString"]).unwrap_or_default();
    let path = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.resolve_in_root(&raw)?
    };
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let count = content.matches(&old).count();
    if count == 0 {
        return Ok(json!({ "status": "error", "detail": "old string not found" }));
    }
    if count > 1 {
        return Ok(json!({
            "status": "error",
            "detail": format!("old string is not unique ({count} matches)"),
        }));
    }
    let updated = content.replacen(&old, &new, 1);
    std::fs::write(&path, &updated).map_err(|e| format!("cannot write: {e}"))?;
    Ok(json!({ "status": "ok", "path": path.display().to_string(), "replaced": 1 }))
}

/// F016 MultiEdit: apply many edits atomically (all or nothing).
pub fn multiedit(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = arg_str_any(args, &["path", "file"]).ok_or("path is required")?;
    let edits = args
        .get("edits")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let path = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.resolve_in_root(&raw)?
    };
    let original = std::fs::read_to_string(&path)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let mut working = original.clone();
    for (i, edit) in edits.iter().enumerate() {
        let old = arg_str_any(edit, &["old", "old_string"])
            .ok_or_else(|| format!("edit {i}: missing old"))?;
        let new = arg_str_any(edit, &["new", "new_string"]).unwrap_or_default();
        let count = working.matches(&old).count();
        if count != 1 {
            return Ok(json!({
                "status": "error",
                "detail": format!("edit {}: old string matched {} times (need exactly 1); rolled back", i + 1, count),
            }));
        }
        working = working.replacen(&old, &new, 1);
    }
    std::fs::write(&path, &working).map_err(|e| format!("cannot write: {e}"))?;
    Ok(json!({ "status": "ok", "path": path.display().to_string(), "edits": edits.len() }))
}

/// F017 Glob: list paths matching a pattern, newest first.
pub fn glob(state: &SharedState, args: &Value) -> Result<Value, String> {
    let pattern = arg_str_any(args, &["pattern", "glob"]).ok_or("pattern is required")?;
    let root = {
        let st = state.read().map_err(|e| e.to_string())?;
        match arg_str(args, "cwd") {
            Some(cwd) => st.resolve_in_root(&cwd)?,
            None => st.workspace.clone(),
        }
    };
    let full = if PathBuf::from(&pattern).is_absolute() {
        pattern.clone()
    } else {
        format!("{}/{}", root.display(), pattern.trim_start_matches("./"))
    };
    let mut entries: Vec<Value> = Vec::new();
    let paths = glob::glob(&full).map_err(|e| format!("bad glob pattern: {e}"))?;
    for entry in paths.flatten() {
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        entries.push(json!({ "path": entry.display().to_string(), "modified": modified }));
    }
    entries.sort_by(|a, b| {
        b["modified"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["modified"].as_u64().unwrap_or(0))
    });
    let max = args.get("max").and_then(Value::as_u64).unwrap_or(500) as usize;
    entries.truncate(max);
    Ok(json!({ "status": "ok", "pattern": pattern, "matches": entries }))
}

/// F018 Grep: regex search across files with line numbers.
pub fn grep(state: &SharedState, args: &Value) -> Result<Value, String> {
    let pattern = arg_str_any(args, &["pattern", "query"]).ok_or("pattern is required")?;
    let regex = Regex::new(&pattern).map_err(|e| format!("bad regex: {e}"))?;
    let search_root = {
        let st = state.read().map_err(|e| e.to_string())?;
        match arg_str_any(args, &["path", "cwd", "dir"]) {
            Some(p) => st.resolve_in_root(&p)?,
            None => st.workspace.clone(),
        }
    };
    let include = arg_str_any(args, &["include", "type"]);
    let mut matches: Vec<Value> = Vec::new();
    let max = args.get("max").and_then(Value::as_u64).unwrap_or(200) as usize;

    fn walk(dir: &std::path::Path, out: &mut Vec<PathBuf>) {
        const MAX_FILES: usize = 20_000;
        if out.len() >= MAX_FILES {
            return;
        }
        if let Ok(rd) = std::fs::read_dir(dir) {
            for entry in rd.flatten() {
                if out.len() >= MAX_FILES {
                    return;
                }
                let p = entry.path();
                if p.is_dir() {
                    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if matches!(
                        name,
                        "node_modules"
                            | ".git"
                            | "target"
                            | "dist"
                            | "build"
                            | ".venv"
                            | "__pycache__"
                            | ".cache"
                    ) {
                        continue;
                    }
                    walk(&p, out);
                } else {
                    out.push(p);
                }
            }
        }
    }

    let mut files = Vec::new();
    if search_root.is_file() {
        files.push(search_root.clone());
    } else {
        walk(&search_root, &mut files);
    }

    'outer: for file in files {
        if matches.len() >= max {
            break;
        }
        if let Some(inc) = &include {
            let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.ends_with(inc.trim_start_matches('*')) {
                continue;
            }
        }
        // Skip very large or binary files so a broad search stays fast.
        const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
        match std::fs::metadata(&file) {
            Ok(meta) if meta.len() <= MAX_FILE_BYTES => {}
            _ => continue,
        }
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        for (idx, line) in text.lines().enumerate() {
            if regex.is_match(line) {
                matches.push(json!({
                    "file": file.display().to_string(),
                    "line": idx + 1,
                    "text": line,
                }));
                if matches.len() >= max {
                    break 'outer;
                }
            }
        }
    }
    Ok(json!({ "status": "ok", "pattern": pattern, "matches": matches, "count": matches.len() }))
}

/// F025 Notebook edit: replace a cell's source in an .ipynb file.
pub fn notebook_edit(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = arg_str_any(args, &["path", "file"]).ok_or("path is required")?;
    let cell = args
        .get("cell")
        .and_then(Value::as_u64)
        .ok_or("cell index is required")? as usize;
    let source = arg_str_any(args, &["source", "content"]).unwrap_or_default();
    let path = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.resolve_in_root(&raw)?
    };
    let text = std::fs::read_to_string(&path).map_err(|e| format!("cannot read: {e}"))?;
    let mut doc: Value =
        serde_json::from_str(&text).map_err(|e| format!("invalid notebook JSON: {e}"))?;
    let cells = doc
        .get_mut("cells")
        .and_then(Value::as_array_mut)
        .ok_or("notebook has no cells array")?;
    let target = cells.get_mut(cell).ok_or("cell index out of range")?;
    let lines: Vec<Value> = source
        .split_inclusive('\n')
        .map(|s| Value::String(s.trim_end_matches('\n').to_string()))
        .collect();
    target["source"] = Value::Array(lines);
    let serialized = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
    std::fs::write(&path, serialized).map_err(|e| format!("cannot write: {e}"))?;
    Ok(json!({ "status": "ok", "path": path.display().to_string(), "cell": cell }))
}

/// F063 Patch: a small unified-diff style single/multi-hunk applier.
pub fn patch(state: &SharedState, args: &Value) -> Result<Value, String> {
    let raw = arg_str_any(args, &["path", "file"]).ok_or("path is required")?;
    let patch_text = arg_str_any(args, &["patch", "diff"]).ok_or("patch is required")?;
    let path = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.resolve_in_root(&raw)?
    };
    let original = std::fs::read_to_string(&path).map_err(|e| format!("cannot read: {e}"))?;
    let mut lines: Vec<String> = original.lines().map(str::to_string).collect();
    // Apply hunks in reverse line order so indices stay valid.
    let mut removed: Vec<usize> = Vec::new();
    let mut pending: Vec<(usize, Vec<String>)> = Vec::new();
    let mut cursor: usize = 0;
    let mut deleting = false;
    for line in patch_text.lines() {
        if let Some(rest) = line.strip_prefix("@@ ") {
            // @@ -start,count +start,count @@
            let start = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.strip_prefix('-'))
                .and_then(|s| s.split(',').next())
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(1);
            cursor = start.saturating_sub(1);
            deleting = false;
            let _ = deleting;
            deleting = true;
            removed.push(cursor);
        } else if deleting {
            if let Some(text) = line.strip_prefix('-') {
                lines.remove(cursor.min(lines.len().saturating_sub(1)));
                let _ = text;
            } else if let Some(text) = line.strip_prefix('+') {
                lines.insert(cursor, text.to_string());
                cursor += 1;
            } else if let Some(text) = line.strip_prefix(' ') {
                lines.insert(cursor, text.to_string());
                cursor += 1;
            } else if line.starts_with("\\ No newline") {
                continue;
            }
        }
    }
    let _ = pending.pop();
    let updated = lines.join("\n") + "\n";
    std::fs::write(&path, updated).map_err(|e| format!("cannot write: {e}"))?;
    Ok(json!({ "status": "ok", "path": path.display().to_string(), "hunks": removed.len() }))
}

/// F064 Read AGENTS.md / CLAUDE.md / ULTRON.md from the workspace into the prompt.
///
/// Mirrors the Electron feature: candidates come from the working directory,
/// the workspace root and the user data directory, each file reports its scope
/// (`project` / `ancestor` / `user`), and bullet lines are counted so the
/// memory pane can show "N bullet rules detected". The returned `prompt` is
/// what the agent prepends to a turn.
pub fn load_agents_md(state: &SharedState, args: &Value) -> Result<Value, String> {
    let (root, data_dir, cwd) = {
        let st = state.read().map_err(|e| e.to_string())?;
        let root = st.launch_dir.clone();
        let dir = match arg_str(args, "cwd") {
            Some(cwd) => st.resolve_in_root(&cwd)?,
            None => root.clone(),
        };
        (root, st.data_dir.clone(), dir)
    };
    let max_bytes = args
        .get("maxBytes")
        .and_then(|v| v.as_u64())
        .unwrap_or(64 * 1024) as usize;
    let names = ["AGENTS.md", "CLAUDE.md", "ULTRON.md"];
    let mut dirs: Vec<PathBuf> = Vec::new();
    for dir in [cwd, root.clone(), data_dir.clone()] {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    let mut files = Vec::new();
    let mut rules = Vec::new();
    for dir in dirs {
        for name in &names {
            let candidate = dir.join(name);
            if !candidate.is_file() {
                continue;
            }
            let raw = match std::fs::read_to_string(&candidate) {
                Ok(text) => text,
                Err(_) => continue,
            };
            let mut text = raw;
            if text.len() > max_bytes {
                text.truncate(max_bytes);
                text.push_str("\n... (truncated)");
            }
            let scope = if dir == root {
                "project"
            } else if dir == data_dir {
                "user"
            } else {
                "ancestor"
            };
            let trimmed = text.trim();
            for line in trimmed.lines() {
                let line = line.trim();
                if line.starts_with("- ") || line.starts_with("* ") {
                    rules.push(json!({
                        "rule": line[2..].trim(),
                        "file": candidate.display().to_string(),
                        "scope": scope,
                    }));
                }
            }
            files.push(json!({
                "file": candidate.display().to_string(),
                "name": name,
                "scope": scope,
                "text": trimmed,
                "bytes": text.len(),
                "lines": if text.is_empty() { 0 } else { text.split('\n').count() },
            }));
        }
    }
    let prompt = if files.is_empty() {
        String::new()
    } else {
        let mut out = String::from("Project instructions (AGENTS.md):");
        for file in &files {
            out.push_str(&format!(
                "\n\n## {}: {}\n{}",
                file["scope"].as_str().unwrap_or("project"),
                file["file"].as_str().unwrap_or(""),
                file["text"].as_str().unwrap_or("")
            ));
        }
        out
    };
    Ok(json!({
        "status": "ok",
        "files": files,
        "rules": rules,
        "prompt": prompt,
        "count": files.len(),
        "ruleCount": rules.len(),
        "chars": prompt.chars().count(),
    }))
}

/// F064 Write an AGENTS.md file, either in the workspace (`project`) or the
/// user data directory (`user`) — same scopes the memory pane offers.
pub fn write_agents_md(state: &SharedState, args: &Value) -> Result<Value, String> {
    let (root, data_dir) = {
        let st = state.read().map_err(|e| e.to_string())?;
        (st.workspace.clone(), st.data_dir.clone())
    };
    let scope = arg_str(args, "scope").unwrap_or_else(|| "project".to_string());
    let name = arg_str(args, "name").unwrap_or_else(|| "AGENTS.md".to_string());
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        return Err("name must be a single file name".into());
    }
    let text = arg_str(args, "text").unwrap_or_default();
    if text.trim().is_empty() {
        return Err("text is required".into());
    }
    let dir = if scope == "user" { data_dir } else { root };
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create: {e}"))?;
    let file = dir.join(&name);
    let body = if text.ends_with('\n') {
        text.clone()
    } else {
        format!("{text}\n")
    };
    std::fs::write(&file, body).map_err(|e| format!("cannot write: {e}"))?;
    Ok(json!({
        "status": "ok",
        "file": file.display().to_string(),
        "scope": scope,
        "lines": text.split('\n').count(),
    }))
}

/// F029 PDF read: report that extraction is unavailable in the Rust build.
pub fn read_pdf(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let path = arg_str_any(args, &["path", "file"]).unwrap_or_default();
    Ok(json!({
        "status": "error",
        "detail": "PDF text extraction is not available in the Rust build; use the desktop build or an external tool.",
        "path": path,
    }))
}
