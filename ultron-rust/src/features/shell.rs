//! Shell tools: bash, background jobs and git helpers.

use crate::state::SharedState;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn shell_cmd(command: &str) -> Command {
    #[cfg(target_os = "windows")]
    {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(command);
        c
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut c = Command::new("sh");
        c.arg("-c").arg(command);
        c
    }
}

/// F019 Bash: run a command, capture combined output, honour a timeout.
pub fn bash(state: &SharedState, args: &Value) -> Result<Value, String> {
    use std::sync::Mutex as StdMutex;
    use std::time::{Duration, Instant};

    let command = arg_str(args, "command").ok_or("command is required")?;
    let cwd = {
        let st = state.read().map_err(|e| e.to_string())?;
        match arg_str(args, "cwd") {
            Some(c) => st.resolve_in_root(&c)?,
            None => st.workspace.clone(),
        }
    };
    let timeout_ms = args
        .get("timeout")
        .and_then(Value::as_u64)
        .unwrap_or(120_000)
        .max(100);

    let mut child = shell_cmd(&command)
        .current_dir(&cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn: {e}"))?;

    let out_buf = Arc::new(StdMutex::new(Vec::<u8>::new()));
    let err_buf = Arc::new(StdMutex::new(Vec::<u8>::new()));
    let drain = |pipe: Option<std::process::ChildStdout>, sink: Arc<StdMutex<Vec<u8>>>| {
        pipe.map(|mut pipe| {
            std::thread::spawn(move || {
                let mut chunk = [0u8; 8192];
                while let Ok(n) = pipe.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    if let Ok(mut guard) = sink.lock() {
                        guard.extend_from_slice(&chunk[..n]);
                    }
                }
            })
        })
    };
    let stdout_reader = drain(child.stdout.take(), out_buf.clone());
    let stderr_reader = {
        let sink = err_buf.clone();
        child.stderr.take().map(|mut pipe| {
            std::thread::spawn(move || {
                let mut chunk = [0u8; 8192];
                while let Ok(n) = pipe.read(&mut chunk) {
                    if n == 0 {
                        break;
                    }
                    if let Ok(mut guard) = sink.lock() {
                        guard.extend_from_slice(&chunk[..n]);
                    }
                }
            })
        })
    };

    // Poll for exit so a slow command is killed at the deadline instead of
    // blocking the caller for the whole timeout.
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    timed_out = true;
                    break None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(err) => return Err(format!("failed to wait: {err}")),
        }
    };

    if let Some(handle) = stdout_reader {
        let _ = handle.join();
    }
    if let Some(handle) = stderr_reader {
        let _ = handle.join();
    }

    let mut text =
        String::from_utf8_lossy(&out_buf.lock().map(|g| g.clone()).unwrap_or_default()).to_string();
    let err =
        String::from_utf8_lossy(&err_buf.lock().map(|g| g.clone()).unwrap_or_default()).to_string();
    if !err.is_empty() {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&err);
    }
    if timed_out {
        text.push_str(&format!("\n[timed out after {timeout_ms} ms]"));
    }
    Ok(json!({
        "status": if timed_out { "timeout" } else if status.as_ref().map(|s| s.success()).unwrap_or(false) { "ok" } else { "error" },
        "output": text.trim_end().to_string(),
        "code": status.and_then(|s| s.code()),
        "timedOut": timed_out,
        "cwd": cwd.display().to_string(),
    }))
}

struct Job {
    child: std::process::Child,
    output: Arc<Mutex<String>>,
}

fn jobs() -> &'static Mutex<HashMap<String, Job>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Job>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// F020 bashBg: start a detached job and stream its output into a buffer.
pub fn bash_bg(state: &SharedState, args: &Value) -> Result<Value, String> {
    let command = arg_str(args, "command").ok_or("command is required")?;
    let cwd = {
        let st = state.read().map_err(|e| e.to_string())?;
        st.workspace.clone()
    };
    let mut child = shell_cmd(&command)
        .current_dir(&cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to spawn: {e}"))?;
    let id = uuid::Uuid::new_v4().to_string();
    let output = Arc::new(Mutex::new(String::new()));

    if let Some(mut stdout) = child.stdout.take() {
        let buf = output.clone();
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            let reader: &mut dyn Read = &mut stdout;
            while let Ok(n) = reader.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if let Ok(mut guard) = buf.lock() {
                    guard.push_str(&String::from_utf8_lossy(&chunk[..n]));
                }
            }
        });
    }
    if let Some(mut stderr) = child.stderr.take() {
        let buf = output.clone();
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            let reader: &mut dyn Read = &mut stderr;
            while let Ok(n) = reader.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                if let Ok(mut guard) = buf.lock() {
                    guard.push_str(&String::from_utf8_lossy(&chunk[..n]));
                }
            }
        });
    }

    jobs()
        .lock()
        .map_err(|e| e.to_string())?
        .insert(id.clone(), Job { child, output });

    Ok(json!({ "status": "ok", "id": id, "command": command, "cwd": cwd.display().to_string() }))
}

/// F020 bashOutput: read the buffered output of a background job.
pub fn bash_output(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").ok_or("id is required")?;
    let mut guard = jobs().lock().map_err(|e| e.to_string())?;
    let job = guard.get_mut(&id).ok_or("unknown job id")?;
    let text = job.output.lock().map(|g| g.clone()).unwrap_or_default();
    let done = match job.child.try_wait() {
        Ok(Some(_)) => true,
        Ok(None) => false,
        Err(_) => true,
    };
    Ok(json!({ "status": "ok", "id": id, "output": text, "done": done }))
}

/// F020 bashKill: terminate a background job.
pub fn bash_kill(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let id = arg_str(args, "id").ok_or("id is required")?;
    let mut guard = jobs().lock().map_err(|e| e.to_string())?;
    if let Some(mut job) = guard.remove(&id) {
        let _ = job.child.kill();
        let _ = job.child.wait();
        return Ok(json!({ "status": "ok", "id": id, "killed": true }));
    }
    Ok(json!({ "status": "error", "detail": "unknown job id", "id": id }))
}

/// Run git in the workspace (or a sandboxed `args.cwd`), returning stdout/stderr.
fn git_run(
    state: &SharedState,
    cwd: &std::path::Path,
    argv: &[&str],
) -> Result<(bool, String, String), String> {
    let _ = state;
    let output = Command::new("git")
        .args(argv)
        .current_dir(cwd)
        .output()
        .map_err(|e| format!("git failed: {e}"))?;
    Ok((
        output.status.success(),
        String::from_utf8_lossy(&output.stdout)
            .trim_end()
            .to_string(),
        String::from_utf8_lossy(&output.stderr)
            .trim_end()
            .to_string(),
    ))
}

fn git_cwd(state: &SharedState, args: &Value) -> Result<std::path::PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    match arg_str(args, "cwd") {
        Some(c) => st.resolve_in_root(&c),
        None => Ok(st.workspace.clone()),
    }
}

/// F058 Git integration: status, diff, branch and commit.
pub fn git(state: &SharedState, action: &str, args: &Value) -> Result<Value, String> {
    let cwd = git_cwd(state, args)?;
    match action {
        "status" | "gitStatus" => {
            let (ok, stdout, stderr) = git_run(state, &cwd, &["status", "--porcelain=v1", "-b"])?;
            if !ok {
                return Ok(json!({ "status": "error", "code": "ENOTREPO", "detail": stderr }));
            }
            let mut lines = stdout.lines().filter(|l| !l.trim().is_empty());
            let branch_line = lines.next().unwrap_or("");
            let branch = branch_line
                .trim_start_matches('#')
                .trim_start()
                .trim_start_matches("## ")
                .split("...")
                .next()
                .unwrap_or("")
                .trim()
                .to_string();
            let changes: Vec<Value> = lines
                .map(|line| {
                    let code = line.get(..2).unwrap_or("").trim().to_string();
                    let path = line.get(3..).unwrap_or("").trim().to_string();
                    json!({ "code": code, "path": path })
                })
                .collect();
            Ok(json!({
                "status": "ok",
                "branch": branch,
                "clean": changes.is_empty(),
                "changes": changes,
                "count": changes.len(),
            }))
        }
        "diff" | "gitDiff" => {
            let staged = args.get("staged").and_then(Value::as_bool).unwrap_or(false);
            let stat_args: Vec<&str> = if staged {
                vec!["diff", "--stat", "--staged"]
            } else {
                vec!["diff", "--stat"]
            };
            let patch_args: Vec<&str> = if staged {
                vec!["diff", "--staged", "--patch"]
            } else {
                vec!["diff", "--patch"]
            };
            let (ok, stat, stderr) = git_run(state, &cwd, &stat_args)?;
            if !ok {
                return Ok(json!({ "status": "error", "code": "ENOTREPO", "detail": stderr }));
            }
            let (_, patch, _) = git_run(state, &cwd, &patch_args)?;
            Ok(json!({
                "status": "ok",
                "stat": stat,
                "patch": patch,
                "changed": if stat.is_empty() { 0 } else { stat.lines().count() },
            }))
        }
        "branch" | "gitBranch" => {
            if let Some(create) = arg_str(args, "create") {
                let (ok, _, stderr) = git_run(state, &cwd, &["checkout", "-b", &create])?;
                return Ok(if ok {
                    json!({ "status": "ok", "branch": create, "created": true })
                } else {
                    json!({ "status": "error", "code": "EGIT", "detail": stderr })
                });
            }
            if let Some(switch) = arg_str(args, "switch") {
                let (ok, _, stderr) = git_run(state, &cwd, &["checkout", &switch])?;
                return Ok(if ok {
                    json!({ "status": "ok", "branch": switch, "switched": true })
                } else {
                    json!({ "status": "error", "code": "EGIT", "detail": stderr })
                });
            }
            let (ok, current, stderr) = git_run(state, &cwd, &["branch", "--show-current"])?;
            if !ok {
                return Ok(json!({ "status": "error", "code": "ENOTREPO", "detail": stderr }));
            }
            let (_, all, _) = git_run(state, &cwd, &["branch", "--format=%(refname:short)"])?;
            let branches: Vec<&str> = all.lines().filter(|l| !l.trim().is_empty()).collect();
            Ok(json!({ "status": "ok", "branch": current, "branches": branches }))
        }
        "commit" | "gitCommit" => {
            let message = arg_str(args, "message").unwrap_or_default();
            if message.trim().is_empty() {
                return Ok(
                    json!({ "status": "error", "code": "EEMPTY", "detail": "commit message is required" }),
                );
            }
            let files: Vec<String> = args
                .get("files")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .map(str::to_string)
                        .collect()
                })
                .unwrap_or_default();
            let add_args: Vec<&str> = if files.is_empty() {
                vec!["add", "-A"]
            } else {
                let mut v = vec!["add"];
                v.extend(files.iter().map(String::as_str));
                v
            };
            let (add_ok, _, add_err) = git_run(state, &cwd, &add_args)?;
            if !add_ok {
                return Ok(json!({ "status": "error", "code": "EGIT", "detail": add_err }));
            }
            let (ok, stdout, stderr) = git_run(
                state,
                &cwd,
                &[
                    "-c",
                    "user.email=ultron@local",
                    "-c",
                    "user.name=Ultron",
                    "commit",
                    "-m",
                    &message,
                ],
            )?;
            if !ok {
                return Ok(
                    json!({ "status": "error", "code": "EGIT", "detail": if stderr.is_empty() { stdout } else { stderr } }),
                );
            }
            let (_, hash, _) = git_run(state, &cwd, &["rev-parse", "--short", "HEAD"])?;
            Ok(json!({ "status": "ok", "hash": hash, "message": message, "output": stdout }))
        }
        other => Err(format!("unsupported git action: {other}")),
    }
}
