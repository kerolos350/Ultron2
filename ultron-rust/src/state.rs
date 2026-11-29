//! Shared application state for the Rust Ultron build.
//!
//! The state holds everything the HTTP server and the desktop commands need:
//! workspace root (sandbox), data directory, saved sessions, keys and memory.
//! It is wrapped in a `RwLock` and shared through an `Arc`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

/// Persisted window bounds (F038).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WindowBounds {
    pub width: u32,
    pub height: u32,
    pub x: Option<i32>,
    pub y: Option<i32>,
}

/// A single stored API key entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyEntry {
    pub name: String,
    pub value: String,
    #[serde(default)]
    pub provider: String,
}

/// A user-memory fact (F054 style, shell-level user memory).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryFact {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub created_at: String,
}

/// Aggregated state shared across threads.
pub struct AppState {
    /// The sandbox root for all file tools. The renderer repoints this at the
    /// active chat's project folder during boot.
    pub workspace: PathBuf,
    /// The directory the app was started from. Project instructions (F064)
    /// keep reading from here even after the renderer moves `workspace` to the
    /// default chat folder, which mirrors the desktop shell reading AGENTS.md
    /// from its install/project directory.
    pub launch_dir: PathBuf,
    /// The immutable application directory (where the UI assets live).
    pub app_root: PathBuf,
    /// User data directory (`~/.ultron` by default).
    pub data_dir: PathBuf,
    /// Version string reported in the manifest.
    pub version: String,
    /// Stored window bounds.
    pub window_bounds: Option<WindowBounds>,
    /// Saved key entries (provider -> key).
    pub keys: BTreeMap<String, KeyEntry>,
    /// Long-term user memory facts.
    pub memory: Vec<MemoryFact>,
    /// Id of the web server (`None` when not running).
    pub web_port: Option<u16>,
}

impl AppState {
    /// Build the initial state, creating the data directory if needed.
    pub fn new(app_root: PathBuf, data_dir: PathBuf, version: String) -> Self {
        let _ = std::fs::create_dir_all(&data_dir);
        let workspace = std::env::current_dir().unwrap_or_else(|_| app_root.clone());
        let launch_dir = workspace.clone();
        let mut state = Self {
            workspace,
            launch_dir,
            app_root,
            data_dir,
            version,
            window_bounds: None,
            keys: BTreeMap::new(),
            memory: Vec::new(),
            web_port: None,
        };
        state.load_persisted();
        state
    }

    /// Load keys, memory and window bounds from disk.
    pub fn load_persisted(&mut self) {
        if let Ok(raw) = std::fs::read_to_string(self.data_dir.join("keys.json")) {
            if let Ok(map) = serde_json::from_str::<BTreeMap<String, KeyEntry>>(&raw) {
                self.keys = map;
            }
        }
        if let Ok(raw) = std::fs::read_to_string(self.data_dir.join("memory.json")) {
            if let Ok(facts) = serde_json::from_str::<Vec<MemoryFact>>(&raw) {
                self.memory = facts;
            }
        }
        if let Ok(raw) = std::fs::read_to_string(self.data_dir.join("window.json")) {
            if let Ok(bounds) = serde_json::from_str::<WindowBounds>(&raw) {
                self.window_bounds = Some(bounds);
            }
        }
    }

    /// Persist keys to disk.
    pub fn save_keys(&self) {
        let path = self.data_dir.join("keys.json");
        if let Ok(raw) = serde_json::to_string_pretty(&self.keys) {
            let _ = write_private(&path, &raw);
        }
    }

    /// Persist memory to disk.
    pub fn save_memory(&self) {
        let path = self.data_dir.join("memory.json");
        if let Ok(raw) = serde_json::to_string_pretty(&self.memory) {
            let _ = write_private(&path, &raw);
        }
    }

    /// Persist window bounds to disk.
    pub fn save_window(&self) {
        let path = self.data_dir.join("window.json");
        if let Some(bounds) = &self.window_bounds {
            if let Ok(raw) = serde_json::to_string_pretty(bounds) {
                let _ = write_private(&path, &raw);
            }
        }
    }

    /// Resolve a user-supplied path inside the sandbox. Returns an error when the
    /// path escapes the workspace root (F042 path sandbox).
    pub fn resolve_in_root(&self, requested: &str) -> Result<PathBuf, String> {
        let raw = Path::new(requested);
        let candidate = if raw.is_absolute() {
            raw.to_path_buf()
        } else {
            self.workspace.join(raw)
        };
        let canon_root =
            std::fs::canonicalize(&self.workspace).unwrap_or_else(|_| self.workspace.clone());
        // The target may not exist yet, so canonicalize the closest existing parent.
        let mut probe = candidate.clone();
        let mut suffix: Vec<std::ffi::OsString> = Vec::new();
        while !probe.exists() {
            match probe.file_name() {
                Some(name) => {
                    suffix.push(name.to_os_string());
                    probe.pop();
                }
                None => break,
            }
        }
        let canon_probe = std::fs::canonicalize(&probe).unwrap_or(probe.clone());
        let mut resolved = canon_probe;
        for part in suffix.iter().rev() {
            resolved.push(part);
        }
        if resolved == canon_root || resolved.starts_with(&canon_root) {
            Ok(resolved)
        } else {
            Err(format!(
                "Path '{}' is outside the workspace sandbox ({})",
                requested,
                canon_root.display()
            ))
        }
    }

    /// Repoint the sandbox root at an existing directory (F042 / project folders).
    pub fn set_workspace(&mut self, requested: &str) -> Result<PathBuf, String> {
        if requested.trim().is_empty() {
            return Err("A folder path is required".into());
        }
        let raw = Path::new(requested);
        let candidate = if raw.is_absolute() {
            raw.to_path_buf()
        } else {
            self.workspace.join(raw)
        };
        let canon = std::fs::canonicalize(&candidate)
            .map_err(|err| format!("cannot open {}: {err}", candidate.display()))?;
        if !canon.is_dir() {
            return Err(format!("{} is not a folder", canon.display()));
        }
        self.workspace = canon.clone();
        Ok(canon)
    }

    /// The default project folder reported to the UI.
    pub fn default_folder(&self) -> String {
        if cfg!(target_os = "windows") {
            let docs = dirs::home_dir()
                .map(|h| h.join("Documents"))
                .filter(|p| p.exists());
            return docs
                .or_else(dirs::home_dir)
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| self.workspace.display().to_string());
        }
        dirs::home_dir()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| self.workspace.display().to_string())
    }
}

pub type SharedState = Arc<RwLock<AppState>>;

/// Write a file with owner-only permissions where the platform supports it.
pub fn write_private(path: &Path, contents: &str) -> std::io::Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    file.write_all(contents.as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}
