//! F097 Interface languages: shell translations for ten widely used languages.
//!
//! Reads translation files from `lang/<code>/translation.json` (shipped with the
//! app) plus `lang/languages.json` for the language catalogue. Arabic switches
//! the document to right-to-left layout.

use crate::state::SharedState;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const LANG_DIR_NAME: &str = "lang";

#[derive(Clone, Debug)]
struct LanguageInfo {
    code: String,
    label: String,
    native: String,
    dir: String,
}

#[derive(Clone, Default)]
struct F097State {
    languages: Vec<LanguageInfo>,
    dictionaries: BTreeMap<String, Value>,
    literal_tables: BTreeMap<String, Value>,
    base_dir: Option<PathBuf>,
}

impl F097State {
    fn new(base_dir: &Path) -> Self {
        let mut state = Self {
            base_dir: Some(base_dir.to_path_buf()),
            ..Default::default()
        };
        state.load_languages();
        state
    }

    fn lang_dir(&self) -> Option<PathBuf> {
        self.base_dir.as_ref().map(|d| d.join(LANG_DIR_NAME))
    }

    fn load_languages(&mut self) {
        let Some(lang_dir) = self.lang_dir() else {
            return;
        };
        let languages_file = lang_dir.join("languages.json");
        let data: Value = fs::read_to_string(&languages_file)
            .ok()
            .and_then(|raw: String| serde_json::from_str::<Value>(&raw).ok())
            .unwrap_or(Value::Null);

        let list = data
            .get("languages")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        for entry in list {
            let code = entry
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if code.is_empty() {
                continue;
            }
            let label = entry
                .get("label")
                .and_then(Value::as_str)
                .unwrap_or(&code)
                .to_string();
            let native = entry
                .get("native")
                .and_then(Value::as_str)
                .unwrap_or(&label)
                .to_string();
            let dir = entry
                .get("dir")
                .and_then(Value::as_str)
                .unwrap_or("ltr")
                .to_string();

            let code_clone = code.clone();
            self.languages.push(LanguageInfo {
                code,
                label,
                native,
                dir,
            });

            // Load the translation dictionary for this language.
            let dict = self.read_translation(&code_clone);
            if !dict.is_null() {
                self.dictionaries.insert(code_clone.clone(), dict);
            }

            // Load the literals table.
            let literals = self.read_literals(&code_clone);
            if !literals.is_null() {
                self.literal_tables.insert(code_clone, literals);
            }
        }
    }

    fn read_translation(&self, code: &str) -> Value {
        let Some(lang_dir) = self.lang_dir() else {
            return Value::Null;
        };
        let file = lang_dir.join(code).join("translation.json");
        fs::read_to_string(&file)
            .ok()
            .and_then(|raw: String| serde_json::from_str::<Value>(&raw).ok())
            .and_then(|v: Value| v.get("translations").cloned())
            .unwrap_or(Value::Null)
    }

    fn read_literals(&self, code: &str) -> Value {
        let Some(lang_dir) = self.lang_dir() else {
            return Value::Null;
        };
        let file = lang_dir.join(code).join("translation.json");
        fs::read_to_string(&file)
            .ok()
            .and_then(|raw: String| serde_json::from_str::<Value>(&raw).ok())
            .and_then(|v: Value| v.get("literals").cloned())
            .unwrap_or(Value::Null)
    }

    fn dictionary(&self, code: &str) -> Value {
        self.dictionaries
            .get(code)
            .cloned()
            .unwrap_or_else(|| self.dictionaries.get("en").cloned().unwrap_or_default())
    }

    fn translate(&self, code: &str, key: &str) -> String {
        let dict = self.dictionary(code);
        dict.get(key)
            .and_then(Value::as_str)
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                self.dictionary("en")
                    .get(key)
                    .and_then(Value::as_str)
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| key.to_string())
            })
    }

    fn language_info(&self, code: &str) -> Value {
        let code = code.split(['-', '_']).next().unwrap_or("en");
        for lang in &self.languages {
            if lang.code == code {
                return json!({
                    "status": "ok",
                    "lang": lang.code,
                    "label": lang.label,
                    "native": lang.native,
                    "dir": lang.dir,
                    "dictionary": self.dictionary(&lang.code),
                });
            }
        }
        json!({ "status": "error", "code": "ELANGUAGE", "detail": format!("Unknown language: {code}") })
    }

    fn ui_dictionary(&self, code: &str) -> Value {
        let dict = self.dictionary(code);
        let mut out = Value::Object(serde_json::Map::new());
        if let Some(obj) = dict.as_object() {
            for (k, v) in obj {
                if k.starts_with("ui.") {
                    if let Some(map) = out.as_object_mut() {
                        map.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        out
    }

    fn assets(&self, code: &str) -> Value {
        let lang = self
            .languages
            .iter()
            .find(|l| l.code == code)
            .cloned()
            .unwrap_or_else(|| LanguageInfo {
                code: code.to_string(),
                label: code.to_string(),
                native: code.to_string(),
                dir: "ltr".to_string(),
            });
        json!({
            "css": format!("lang/{code}/language.css"),
            "dir": lang.dir,
        })
    }

    fn status(&self, code: &str) -> Value {
        let info = self.language_info(code);
        if info.get("status").and_then(Value::as_str) == Some("error") {
            return info;
        }
        let dict = self.dictionary(code);
        json!({
            "status": "ok",
            "lang": code,
            "dir": self
                .languages
                .iter()
                .find(|l| l.code == code)
                .map(|l| l.dir.as_str())
                .unwrap_or("ltr"),
            "dictionary": dict,
        })
    }

    fn languages_list(&self) -> Value {
        json!({
            "languages": self
                .languages
                .iter()
                .map(|l| {
                    json!({
                        "code": l.code,
                        "label": l.label,
                        "native": l.native,
                        "dir": l.dir,
                    })
                })
                .collect::<Vec<Value>>(),
        })
    }
}

fn state() -> F097State {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let base_dir = manifest_dir
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or(manifest_dir);
    F097State::new(&base_dir)
}

/// F097: report language status for a given code.
pub fn status(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let code = args.get("lang").and_then(Value::as_str).unwrap_or("en");
    Ok(state().status(code))
}

/// F097: return the translation dictionary for a language.
pub fn dictionary(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let code = args.get("code").and_then(Value::as_str).unwrap_or("en");
    Ok(state().dictionary(code))
}

/// F097: translate a key for a language.
pub fn translate(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let code = args.get("code").and_then(Value::as_str).unwrap_or("en");
    let key = args.get("key").and_then(Value::as_str).unwrap_or("");
    Ok(json!({ "status": "ok", "text": state().translate(code, key) }))
}

/// F097: language info (code, label, native, dir, dictionary).
pub fn language_info(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let code = args.get("code").and_then(Value::as_str).unwrap_or("en");
    Ok(state().language_info(code))
}

/// F097: UI-only dictionary entries (keys starting with "ui.").
pub fn ui_dictionary(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let code = args.get("code").and_then(Value::as_str).unwrap_or("en");
    Ok(state().ui_dictionary(code))
}

/// F097: asset paths (css, dir) for a language.
pub fn assets(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let code = args.get("code").and_then(Value::as_str).unwrap_or("en");
    Ok(state().assets(code))
}

/// F097: list all available languages.
pub fn languages(_state: &SharedState, _args: &Value) -> Result<Value, String> {
    Ok(state().languages_list())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn languages_are_loaded() {
        let st = state();
        let list = st.languages_list();
        let langs = list.get("languages").and_then(Value::as_array).unwrap();
        assert!(langs.len() >= 10);
        let codes: Vec<&str> = langs
            .iter()
            .filter_map(|l| l.get("code").and_then(Value::as_str))
            .collect();
        assert!(codes.contains(&"en"));
        assert!(codes.contains(&"ar"));
    }

    #[test]
    fn arabic_is_rtl() {
        let st = state();
        let info = st.language_info("ar");
        assert_eq!(info.get("dir").and_then(Value::as_str), Some("rtl"));
    }

    #[test]
    fn translate_falls_back_to_english() {
        let st = state();
        let en = st.translate("en", "nav.new");
        let xx = st.translate("xx", "nav.new");
        assert_eq!(en, xx);
        assert!(!en.is_empty());
    }
}
