//! Web tools: fetch a page and strip it to text, and a small HTML search.

use crate::state::SharedState;
use regex::Regex;
use serde_json::{json, Value};

fn arg_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(Value::as_str).map(str::to_string)
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .user_agent("Ultron/0.1 (+https://example.com/ultron)")
        .build()
        .map_err(|e| format!("http client: {e}"))
}

/// Strip HTML tags and collapse whitespace, keeping readable text.
fn html_to_text(html: &str) -> String {
    let script = Regex::new(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>").unwrap();
    let without_scripts = script.replace_all(html, " ");
    let tags = Regex::new(r"(?s)<[^>]+>").unwrap();
    let text = tags.replace_all(&without_scripts, " ");
    let whitespace = Regex::new(r"[ \t\r\f]+").unwrap();
    let lines = Regex::new(r"\n\s*\n+").unwrap();
    let collapsed = whitespace.replace_all(&text, " ");
    let collapsed = lines.replace_all(&collapsed, "\n\n");
    collapsed.trim().to_string()
}

/// F021 WebFetch: fetch a URL and return stripped text.
pub fn web_fetch(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let url = arg_str(args, "url").ok_or("url is required")?;
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Ok(json!({ "status": "error", "detail": "Only http(s) URLs are allowed" }));
    }
    let resp = client()?
        .get(&url)
        .send()
        .map_err(|e| format!("fetch failed: {e}"))?;
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let body = resp.text().map_err(|e| format!("read body: {e}"))?;
    let text = if content_type.contains("html") {
        html_to_text(&body)
    } else {
        body
    };
    let truncated: String = text.chars().take(20_000).collect();
    Ok(json!({
        "status": if (200..400).contains(&status) { "ok" } else { "error" },
        "url": url,
        "httpStatus": status,
        "contentType": content_type,
        "text": truncated,
        "bytes": text.len(),
    }))
}

/// F022 WebSearch: query DuckDuckGo's HTML endpoint and parse the result list.
pub fn web_search(_state: &SharedState, args: &Value) -> Result<Value, String> {
    let query = arg_str(args, "query").ok_or("query is required")?;
    let resp = client()?
        .get("https://html.duckduckgo.com/html/")
        .query(&[("q", query.as_str())])
        .send()
        .map_err(|e| format!("search failed: {e}"))?;
    let status = resp.status().as_u16();
    let body = resp.text().map_err(|e| format!("read body: {e}"))?;

    let link_re =
        Regex::new(r#"(?is)<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)</a>"#).unwrap();
    let snippet_re = Regex::new(r#"(?is)<a[^>]+class="result__snippet"[^>]*>(.*?)</a>"#).unwrap();
    let tag_re = Regex::new(r"(?s)<[^>]+>").unwrap();

    let snippets: Vec<String> = snippet_re
        .captures_iter(&body)
        .map(|c| html_to_text(&tag_re.replace_all(&c[1], " ")))
        .collect();

    let mut results: Vec<Value> = Vec::new();
    for (i, cap) in link_re.captures_iter(&body).enumerate() {
        if i >= 10 {
            break;
        }
        let url = cap
            .get(1)
            .map(|m| m.as_str().to_string())
            .unwrap_or_default();
        let title =
            html_to_text(&tag_re.replace_all(cap.get(2).map(|m| m.as_str()).unwrap_or(""), " "));
        let snippet = snippets.get(i).cloned().unwrap_or_default();
        results.push(json!({ "title": title, "url": url, "snippet": snippet }));
    }

    Ok(json!({
        "status": if (200..400).contains(&status) && !results.is_empty() { "ok" } else { "error" },
        "query": query,
        "provider": "duckduckgo",
        "httpStatus": status,
        "results": results,
    }))
}
