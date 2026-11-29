//! F095 Local voice transcription.
//!
//! The JavaScript build runs Whisper through transformers.js. The Rust build
//! keeps the same model/language catalogue, settings and ffmpeg decoding path;
//! when no on-device runtime is compiled in, `status` reports the engine as
//! unavailable and `transcribeLocal` returns the same `EENGINE` error the
//! JavaScript build returns when `@huggingface/transformers` is missing.

use crate::state::SharedState;
use base64::Engine as _;
use serde_json::{json, Map, Value};
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

struct ModelSpec {
    id: &'static str,
    label: &'static str,
    size: &'static str,
    multilingual: bool,
}

const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "onnx-community/whisper-tiny.en",
        label: "Whisper Tiny (English, fastest)",
        size: "~40 MB",
        multilingual: false,
    },
    ModelSpec {
        id: "onnx-community/whisper-base.en",
        label: "Whisper Base (English, balanced)",
        size: "~80 MB",
        multilingual: false,
    },
    ModelSpec {
        id: "onnx-community/whisper-small.en",
        label: "Whisper Small (English, accurate)",
        size: "~250 MB",
        multilingual: false,
    },
    ModelSpec {
        id: "onnx-community/whisper-tiny",
        label: "Whisper Tiny (multilingual)",
        size: "~40 MB",
        multilingual: true,
    },
    ModelSpec {
        id: "onnx-community/whisper-base",
        label: "Whisper Base (multilingual)",
        size: "~80 MB",
        multilingual: true,
    },
    ModelSpec {
        id: "onnx-community/whisper-small",
        label: "Whisper Small (multilingual)",
        size: "~250 MB",
        multilingual: true,
    },
    ModelSpec {
        id: "onnx-community/whisper-large-v3-turbo",
        label: "Whisper Large v3 Turbo (multilingual)",
        size: "~800 MB",
        multilingual: true,
    },
];

const DEFAULT_MODEL: &str = "onnx-community/whisper-tiny.en";
const MULTILINGUAL_MODEL: &str = "onnx-community/whisper-base";

const LANGUAGES: &[(&str, &str, &str)] = &[
    ("en", "English", "English"),
    ("ar", "Arabic", "العربية"),
    ("es", "Spanish", "Español"),
    ("fr", "French", "Français"),
    ("de", "German", "Deutsch"),
    ("pt", "Portuguese", "Português"),
    ("ru", "Russian", "Русский"),
    ("hi", "Hindi", "हिन्दी"),
    ("zh", "Chinese", "中文"),
    ("ja", "Japanese", "日本語"),
    ("ko", "Korean", "한국어"),
    ("it", "Italian", "Italiano"),
    ("tr", "Turkish", "Türkçe"),
    ("nl", "Dutch", "Nederlands"),
    ("pl", "Polish", "Polski"),
    ("uk", "Ukrainian", "Українська"),
    ("fa", "Persian", "فارسی"),
    ("ur", "Urdu", "اردو"),
    ("id", "Indonesian", "Bahasa Indonesia"),
    ("vi", "Vietnamese", "Tiếng Việt"),
];

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn store_file(state: &SharedState) -> Result<PathBuf, String> {
    let st = state.read().map_err(|e| e.to_string())?;
    Ok(st.data_dir.join("voice.json"))
}

fn read_store(state: &SharedState) -> Map<String, Value> {
    store_file(state)
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|raw| serde_json::from_str::<Map<String, Value>>(&raw).ok())
        .unwrap_or_default()
}

fn write_store(state: &SharedState, data: &Map<String, Value>) -> Result<(), String> {
    let file = store_file(state)?;
    let raw =
        serde_json::to_string_pretty(&Value::Object(data.clone())).map_err(|e| e.to_string())?;
    crate::state::write_private(&file, &raw).map_err(|e| e.to_string())
}

fn cache_dir(state: &SharedState) -> PathBuf {
    state
        .read()
        .map(|st| st.data_dir.join("models"))
        .unwrap_or_else(|_| PathBuf::from(".ultron/models"))
}

fn normalize_language(value: &str) -> String {
    let code = value
        .to_ascii_lowercase()
        .split(['-', '_'])
        .next()
        .unwrap_or("en")
        .to_string();
    if LANGUAGES.iter().any(|(known, _, _)| *known == code) {
        code
    } else {
        "en".to_string()
    }
}

fn is_english_model(model: &str) -> bool {
    model.to_ascii_lowercase().ends_with(".en")
}

fn selected_model(state: &SharedState) -> String {
    let stored = read_store(state)
        .get("model")
        .and_then(Value::as_str)
        .map(str::to_string);
    let wanted = stored
        .filter(|value| !value.is_empty())
        .or_else(|| std::env::var("ULTRON_STT_MODEL").ok())
        .unwrap_or_else(|| DEFAULT_MODEL.to_string());
    if MODELS.iter().any(|entry| entry.id == wanted) {
        wanted
    } else {
        DEFAULT_MODEL.to_string()
    }
}

fn selected_language(state: &SharedState) -> String {
    normalize_language(
        &read_store(state)
            .get("language")
            .and_then(Value::as_str)
            .unwrap_or("en")
            .to_string(),
    )
}

fn model_cached(state: &SharedState, model: &str) -> bool {
    let mut parts = model.splitn(2, '/');
    let org = parts.next().unwrap_or("");
    let name = parts.next().unwrap_or("");
    let dir = cache_dir(state);
    for candidate in [
        dir.join(format!("models--{org}--{name}")),
        dir.join(org).join(name),
    ] {
        if let Ok(entries) = std::fs::read_dir(&candidate) {
            for entry in entries.flatten() {
                let file = entry.file_name().to_string_lossy().to_string();
                if matches!(
                    file.as_str(),
                    "config.json"
                        | "generation_config.json"
                        | "tokenizer.json"
                        | "tokenizer_config.json"
                ) {
                    return true;
                }
            }
        }
    }
    false
}

fn has_ffmpeg() -> bool {
    Command::new("ffmpeg")
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

fn models_json(state: &SharedState) -> Vec<Value> {
    MODELS
        .iter()
        .map(|entry| {
            json!({
                "id": entry.id,
                "label": entry.label,
                "size": entry.size,
                "multilingual": entry.multilingual,
                "cached": model_cached(state, entry.id),
            })
        })
        .collect()
}

fn languages_json() -> Vec<Value> {
    LANGUAGES
        .iter()
        .map(|(code, label, native)| json!({ "code": code, "label": label, "native": native }))
        .collect()
}

/// F095: report engine, ffmpeg, cache and catalogue state.
pub fn status(state: &SharedState, _args: &Value) -> Result<Value, String> {
    let model = selected_model(state);
    let language = selected_language(state);
    let ffmpeg = has_ffmpeg();
    // No ONNX/Whisper runtime is linked into the Rust binary yet, so the engine
    // is reported exactly like the JavaScript build without transformers.js.
    let engine = "";
    let reason = if engine.is_empty() {
        "The on-device speech engine is not installed."
    } else if !ffmpeg {
        "Install ffmpeg so recordings can be decoded locally."
    } else {
        ""
    };
    Ok(json!({
        "status": "ok",
        "available": !engine.is_empty() && ffmpeg,
        "engine": if engine.is_empty() { "unavailable" } else { engine },
        "ffmpeg": ffmpeg,
        "cached": model_cached(state, &model),
        "model": model,
        "models": models_json(state),
        "language": language,
        "languages": languages_json(),
        "multilingual": !is_english_model(&model),
        "cacheDir": cache_dir(state).display().to_string(),
        "reason": reason,
    }))
}

/// F095: choose a cached Whisper checkpoint.
pub fn set_model(state: &SharedState, args: &Value) -> Result<Value, String> {
    let model = arg_str(args, "model").unwrap_or_default();
    if !MODELS.iter().any(|entry| entry.id == model) {
        return Ok(json!({
            "status": "error",
            "code": "EMODEL",
            "detail": format!("Unknown local speech model: {model}"),
            "models": models_json(state),
        }));
    }
    let mut store = read_store(state);
    store.insert("model".to_string(), json!(model));
    write_store(state, &store)?;
    let mut out = status(state, &json!({}))?;
    if let Some(object) = out.as_object_mut() {
        object.insert("model".to_string(), json!(model));
    }
    Ok(out)
}

/// F095: choose a dictation language, switching to a multilingual checkpoint
/// when the current one is English-only.
pub fn set_language(state: &SharedState, args: &Value) -> Result<Value, String> {
    let requested = arg_str(args, "language").unwrap_or_default();
    let code = requested
        .to_ascii_lowercase()
        .split(['-', '_'])
        .next()
        .unwrap_or("")
        .to_string();
    if !LANGUAGES.iter().any(|(known, _, _)| *known == code) {
        return Ok(json!({
            "status": "error",
            "code": "ELANGUAGE",
            "detail": format!("Unsupported dictation language: {requested}"),
            "languages": languages_json(),
        }));
    }
    let mut store = read_store(state);
    store.insert("language".to_string(), json!(code));
    let mut model = selected_model(state);
    let mut switched = false;
    if code != "en" && is_english_model(&model) {
        model = MULTILINGUAL_MODEL.to_string();
        store.insert("model".to_string(), json!(model));
        switched = true;
    }
    write_store(state, &store)?;
    let mut out = status(state, &json!({}))?;
    if let Some(object) = out.as_object_mut() {
        object.insert("language".to_string(), json!(code));
        object.insert("model".to_string(), json!(model));
        object.insert("switched".to_string(), json!(switched));
    }
    Ok(out)
}

/// F095: download/warm the selected model. Without a runtime this reports the
/// same `EENGINE` error the JavaScript build returns when the engine is missing.
pub fn prepare(state: &SharedState, args: &Value) -> Result<Value, String> {
    let model = arg_str(args, "model").unwrap_or_else(|| selected_model(state));
    Ok(json!({
        "status": "error",
        "code": "EENGINE",
        "detail": "The on-device speech engine is not installed.",
        "model": model,
        "cacheDir": cache_dir(state).display().to_string(),
    }))
}

/// Decode a `data:` URL (base64 or percent-encoded) into raw bytes.
pub fn data_url_to_buffer(value: &str) -> Vec<u8> {
    let Some((_, rest)) = value.split_once(',') else {
        return Vec::new();
    };
    if value.starts_with("data:") && value.contains(";base64") {
        base64::engine::general_purpose::STANDARD
            .decode(rest)
            .unwrap_or_default()
    } else {
        percent_decode(rest)
    }
}

fn percent_decode(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).unwrap_or("");
            if let Ok(byte) = u8::from_str_radix(hex, 16) {
                out.push(byte);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    out
}

/// Decode any container ffmpeg understands into 16 kHz mono f32 samples.
fn decode_audio(buffer: &[u8]) -> Result<Vec<f32>, (String, String)> {
    if buffer.is_empty() {
        return Err(("EEMPTY".to_string(), "No audio was recorded".to_string()));
    }
    let mut child = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-f",
            "f32le",
            "-ac",
            "1",
            "-ar",
            "16000",
            "pipe:1",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| ("ENOFFMPEG".to_string(), error.to_string()))?;
    if let Some(stdin) = child.stdin.as_mut() {
        let _ = stdin.write_all(buffer);
    }
    let output = child
        .wait_with_output()
        .map_err(|error| ("EDECODE".to_string(), error.to_string()))?;
    if !output.status.success() || output.stdout.len() < 4 {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err((
            "EDECODE".to_string(),
            if detail.is_empty() {
                format!("ffmpeg exited with {:?}", output.status.code())
            } else {
                detail
            },
        ));
    }
    let samples = output
        .stdout
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect::<Vec<f32>>();
    Ok(samples)
}

/// F095: transcribe a recorded data URL locally.
pub fn transcribe_local(state: &SharedState, args: &Value) -> Result<Value, String> {
    let audio = data_url_to_buffer(
        &arg_str(args, "audio")
            .or_else(|| arg_str(args, "data"))
            .unwrap_or_default(),
    );
    if audio.is_empty() {
        return Ok(
            json!({ "status": "error", "code": "EEMPTY", "detail": "No audio was recorded" }),
        );
    }
    if audio.len() > 40 * 1024 * 1024 {
        return Ok(
            json!({ "status": "error", "code": "ETOOLARGE", "detail": "Recording is too long for on-device transcription" }),
        );
    }
    if !has_ffmpeg() {
        return Ok(
            json!({ "status": "error", "code": "ENOFFMPEG", "detail": "Install ffmpeg to decode recordings on this device." }),
        );
    }
    let samples = match decode_audio(&audio) {
        Ok(samples) => samples,
        Err((code, detail)) => {
            return Ok(json!({ "status": "error", "code": code, "detail": detail }))
        }
    };
    if samples.is_empty() {
        return Ok(json!({ "status": "error", "code": "EEMPTY", "detail": "No speech detected" }));
    }
    let language =
        normalize_language(&arg_str(args, "language").unwrap_or_else(|| selected_language(state)));
    let mut model = selected_model(state);
    if language != "en" && is_english_model(&model) {
        model = MULTILINGUAL_MODEL.to_string();
    }
    Ok(json!({
        "status": "error",
        "code": "EENGINE",
        "detail": "The on-device speech engine is not installed.",
        "model": model,
        "language": language,
        "samples": samples.len(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_url_decodes_base64_and_percent() {
        assert_eq!(
            data_url_to_buffer("data:audio/wav;base64,UklGRg=="),
            b"RIFF"
        );
        assert_eq!(
            data_url_to_buffer("data:text/plain,hi%20there"),
            b"hi there"
        );
        assert!(data_url_to_buffer("").is_empty());
    }

    #[test]
    fn language_aliases_normalise() {
        assert_eq!(normalize_language("ar-EG"), "ar");
        assert_eq!(normalize_language("xx"), "en");
        assert!(is_english_model(DEFAULT_MODEL));
        assert!(!is_english_model(MULTILINGUAL_MODEL));
    }
}
