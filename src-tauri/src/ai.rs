use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

use crate::db::{AiCacheMetaInput, AiConfig, Database};
use crate::error::{AppError, AppResult};

pub const AI_STREAM_EVENT_NAME: &str = "ai-stream-event";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub image_data_url: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamRequest {
    pub request_id: String,
    pub messages: Vec<AiChatMessage>,
    pub temperature: Option<f64>,
    pub max_tokens: Option<u32>,
    pub cache_key: Option<String>,
    pub book_id: Option<String>,
    pub mode: Option<String>,
    pub selected_text: Option<String>,
    pub selection_kind: Option<String>,
    pub context_text: Option<String>,
    pub anchor: Option<String>,
    pub page_number: Option<i64>,
    pub chapter_label: Option<String>,
    pub bypass_cache: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsageDelta {
    pub prompt_tokens: i64,
    pub prompt_cache_hit_tokens: i64,
    pub prompt_cache_miss_tokens: i64,
    pub completion_tokens: i64,
    pub estimated_cost_cny: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamEventPayload {
    pub request_id: String,
    pub kind: String, // "delta" | "done" | "error"
    pub delta: Option<String>,
    pub full_text: Option<String>,
    pub from_cache: bool,
    pub usage: Option<AiUsageDelta>,
    pub code: Option<String>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiBalanceResult {
    pub ok: bool,
    pub provider_kind: String, // "deepseek" | "openai-compatible"
    pub is_available: Option<bool>,
    pub currency: Option<String>,
    pub total_balance: Option<String>,
    pub granted_balance: Option<String>,
    pub topped_up_balance: Option<String>,
    pub message: String,
}

/// Manages active streaming requests so a new selection or UI close cancels prior HTTP streams immediately.
#[derive(Default)]
pub struct AiStreamRegistry {
    active: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

impl AiStreamRegistry {
    pub fn register(&self, request_id: &str) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut guard) = self.active.lock() {
            if let Some(prev) = guard.insert(request_id.to_string(), tx) {
                let _ = prev.send(());
            }
        }
        rx
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(tx) = guard.remove(request_id) {
                let _ = tx.send(());
                return true;
            }
        }
        false
    }

    pub fn remove(&self, request_id: &str) {
        if let Ok(mut guard) = self.active.lock() {
            guard.remove(request_id);
        }
    }
}

pub fn is_deepseek_target(base_url: &str, model: &str) -> bool {
    let url_l = base_url.to_ascii_lowercase();
    let model_l = model.to_ascii_lowercase();
    url_l.contains("deepseek.com") || model_l.starts_with("deepseek-")
}

pub fn build_chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/chat/completions")
    }
}

pub fn build_balance_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let root = trimmed
        .strip_suffix("/chat/completions")
        .unwrap_or(trimmed)
        .strip_suffix("/v1")
        .unwrap_or(trimmed.strip_suffix("/chat/completions").unwrap_or(trimmed));
    format!("{}/user/balance", root.trim_end_matches('/'))
}

pub fn build_models_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    let root = trimmed.strip_suffix("/chat/completions").unwrap_or(trimmed);
    format!("{}/models", root.trim_end_matches('/'))
}

pub fn is_likely_vision_model(model: &str) -> bool {
    let m = model.to_ascii_lowercase();
    const HINTS: &[&str] = &[
        "gpt-4o",
        "gpt-4.1",
        "gpt-5",
        "gemini",
        "claude-3",
        "claude-4",
        "claude-sonnet",
        "claude-opus",
        "vl",
        "vision",
        "llava",
        "pixtral",
        "minicpm-v",
        "internvl",
        "glm-4v",
        "bakllava",
        "moondream",
    ];
    HINTS.iter().any(|h| m.contains(h))
}

pub fn resolve_effective_endpoint(
    config: &AiConfig,
    has_images: bool,
) -> (String, String, String, bool) {
    if has_images {
        let vmodel = config.vision_model.trim();
        if !vmodel.is_empty() {
            let vurl = if config.vision_base_url.trim().is_empty() {
                config.base_url.clone()
            } else {
                config.vision_base_url.clone()
            };
            let vkey = if config.vision_api_key.trim().is_empty() {
                config.api_key.clone()
            } else {
                config.vision_api_key.clone()
            };
            return (vurl, vkey, vmodel.to_string(), true);
        }
        if is_likely_vision_model(&config.model) {
            return (
                config.base_url.clone(),
                config.api_key.clone(),
                config.model.clone(),
                true,
            );
        }
    }
    (
        config.base_url.clone(),
        config.api_key.clone(),
        config.model.clone(),
        false,
    )
}

/// Builds the official DeepSeek / OpenAI-compatible streaming payload.
/// Per DeepSeek official docs (`api-docs.deepseek.com`), `deepseek-flash` enables thinking by default;
/// passing `"thinking": {"type": "disabled"}` keeps translation instant & avoids paying for reasoning tokens.
pub fn build_chat_payload(config: &AiConfig, req: &AiStreamRequest) -> Value {
    let has_images = req
        .messages
        .iter()
        .any(|m| m.image_data_url.as_deref().is_some_and(|s| s.starts_with("data:image/")));
    let (eff_base_url, _, eff_model, use_vision) = resolve_effective_endpoint(config, has_images);

    let messages: Vec<Value> = req
        .messages
        .iter()
        .map(|m| {
            if use_vision {
                if let Some(img_url) = m
                    .image_data_url
                    .as_deref()
                    .filter(|s| s.starts_with("data:image/"))
                {
                    return json!({
                        "role": m.role,
                        "content": [
                            { "type": "text", "text": m.content },
                            { "type": "image_url", "image_url": { "url": img_url } }
                        ]
                    });
                }
            }
            json!({ "role": m.role, "content": m.content })
        })
        .collect();

    let mut body = json!({
        "model": eff_model,
        "messages": messages,
        "stream": true,
        "stream_options": { "include_usage": true },
        "max_tokens": req.max_tokens.unwrap_or(900).clamp(64, 4096),
    });

    let deepseek = is_deepseek_target(&eff_base_url, &eff_model);
    if deepseek {
        if config.thinking_mode {
            body["thinking"] = json!({ "type": "enabled" });
        } else {
            body["thinking"] = json!({ "type": "disabled" });
            let temp = req.temperature.unwrap_or(0.4).clamp(0.0, 2.0);
            body["temperature"] = json!(temp);
        }
    } else {
        let temp = req.temperature.unwrap_or(0.4).clamp(0.0, 2.0);
        body["temperature"] = json!(temp);
    }

    body
}

/// Estimates cost in CNY using official DeepSeek-Flash pricing (peak vs off-peak conservative blend
/// or explicit peak/off-peak rates per 1M tokens).
pub fn estimate_deepseek_flash_cost_cny(
    prompt_cache_hit_tokens: i64,
    prompt_cache_miss_tokens: i64,
    completion_tokens: i64,
    is_peak: bool,
) -> f64 {
    let (in_miss_rate, in_hit_rate, out_rate) = if is_peak {
        (2.00_f64, 0.04_f64, 8.00_f64)
    } else {
        (1.00_f64, 0.02_f64, 4.00_f64)
    };
    let hit = prompt_cache_hit_tokens.max(0) as f64;
    let miss = prompt_cache_miss_tokens.max(0) as f64;
    let out = completion_tokens.max(0) as f64;
    (hit * in_hit_rate + miss * in_miss_rate + out * out_rate) / 1_000_000.0
}

/// Approximate China Standard Time (GMT+8) peak-hour check:
/// Workdays (Mon–Fri) 09:00–12:00 and 14:00–18:00 CST.
pub fn is_china_peak_hour_now() -> bool {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let cst_secs = secs + 8 * 3600;
    let days_since_epoch = cst_secs / 86400;
    // 1970-01-01 was Thursday (index 3 when Mon=0..Sun=6)
    let weekday = (days_since_epoch + 3) % 7;
    if weekday >= 5 {
        return false; // Saturday or Sunday -> off-peak
    }
    let hour = (cst_secs % 86400) / 3600;
    (9..12).contains(&hour) || (14..18).contains(&hour)
}

#[derive(Debug, Default, PartialEq)]
pub struct ParsedSseLine {
    pub delta_text: Option<String>,
    pub usage: Option<AiUsageDelta>,
    pub done: bool,
}

/// Parses a single SSE `data: ...` line from DeepSeek / OpenAI streaming responses.
pub fn parse_sse_data_line(line: &str, is_peak: bool) -> ParsedSseLine {
    let trimmed = line.trim();
    let Some(raw_data) = trimmed.strip_prefix("data:") else {
        return ParsedSseLine::default();
    };
    let payload = raw_data.trim();
    if payload.is_empty() {
        return ParsedSseLine::default();
    }
    if payload == "[DONE]" {
        return ParsedSseLine {
            done: true,
            ..Default::default()
        };
    }

    let Ok(json_val) = serde_json::from_str::<Value>(payload) else {
        return ParsedSseLine::default();
    };

    let delta_text = json_val
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("delta"))
        .and_then(|delta| delta.get("content"))
        .and_then(|content| content.as_str())
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let usage = json_val.get("usage").and_then(|u| {
        if u.is_null() {
            return None;
        }
        let prompt_tokens = u.get("prompt_tokens").and_then(Value::as_i64).unwrap_or(0);
        let completion_tokens = u
            .get("completion_tokens")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        let cache_hit = u
            .get("prompt_cache_hit_tokens")
            .and_then(Value::as_i64)
            .or_else(|| {
                u.get("prompt_tokens_details")
                    .and_then(|d| d.get("cached_tokens"))
                    .and_then(Value::as_i64)
            })
            .unwrap_or(0);
        let cache_miss = u
            .get("prompt_cache_miss_tokens")
            .and_then(Value::as_i64)
            .unwrap_or_else(|| (prompt_tokens - cache_hit).max(0));

        let estimated_cost_cny =
            estimate_deepseek_flash_cost_cny(cache_hit, cache_miss, completion_tokens, is_peak);

        Some(AiUsageDelta {
            prompt_tokens,
            prompt_cache_hit_tokens: cache_hit,
            prompt_cache_miss_tokens: cache_miss,
            completion_tokens,
            estimated_cost_cny,
        })
    });

    ParsedSseLine {
        delta_text,
        usage,
        done: false,
    }
}

pub fn map_http_status_error(status: u16, body: &str) -> (String, String) {
    let provider_msg = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .map(ToString::to_string)
        })
        .unwrap_or_default();

    match status {
        401 => (
            "AUTH_FAILED".to_string(),
            "API Key 无效或未授权 (401)，请在 AI 设置中检查密钥。".to_string(),
        ),
        402 => (
            "INSUFFICIENT_BALANCE".to_string(),
            "DeepSeek 账户余额不足 (402)，请前往开放平台充值。".to_string(),
        ),
        429 => (
            "RATE_LIMITED".to_string(),
            "请求频率达到上限 (429)，请稍后再试。".to_string(),
        ),
        400 | 422 => (
            "INVALID_REQUEST".to_string(),
            if provider_msg.is_empty() {
                format!("请求参数或模型名无效 ({status})，请检查 AI 设置。")
            } else {
                format!("请求参数错误 ({status}): {provider_msg}")
            },
        ),
        500 | 502 | 503 | 504 => (
            "SERVICE_UNAVAILABLE".to_string(),
            format!("AI 服务暂时繁忙 ({status})，请稍后重试。"),
        ),
        _ => (
            format!("HTTP_{status}"),
            if provider_msg.is_empty() {
                format!("AI 请求失败 (HTTP {status})")
            } else {
                format!("AI 请求失败 ({status}): {provider_msg}")
            },
        ),
    }
}

fn emit_stream_event(app: &AppHandle, payload: AiStreamEventPayload) {
    let _ = app.emit(AI_STREAM_EVENT_NAME, payload);
}

/// Builds a shared HTTP/2 + Keep-Alive `reqwest::Client` reused across all AI calls
/// to avoid repeating DNS + TCP + TLS 1.3 handshakes on every translation or follow-up.
pub fn build_shared_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(90))
        .pool_idle_timeout(Duration::from_secs(90))
        .pool_max_idle_per_host(4)
        .tcp_keepalive(Duration::from_secs(30))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

/// Runs a streaming AI chat completion via Rust `reqwest` + SSE, emitting incremental chunks
/// over Tauri events and persisting cache & usage statistics cleanly in SQLite.
pub async fn run_ai_stream(
    app: AppHandle,
    db: Arc<Mutex<Database>>,
    registry: Arc<AiStreamRegistry>,
    client: reqwest::Client,
    req: AiStreamRequest,
) -> AppResult<()> {
    let request_id = req.request_id.clone();

    let config = {
        let guard = db
            .lock()
            .map_err(|_| AppError::DbError("Database mutex poisoned".to_string()))?;
        guard.get_ai_config()?
    };

    // 1. Check local SQLite cache first (0 token instant hit!)
    if !req.bypass_cache.unwrap_or(false) {
        if let Some(cache_key) = req.cache_key.as_deref().filter(|s| !s.is_empty()) {
            let cached = {
                let guard = db
                    .lock()
                    .map_err(|_| AppError::DbError("Database mutex poisoned".to_string()))?;
                guard.get_ai_cache(cache_key)?
            };
            if let Some(cached_text) = cached {
                if let Ok(guard) = db.lock() {
                    let _ = guard.touch_ai_cache_hit(
                        cache_key,
                        &AiCacheMetaInput {
                            selection_kind: req.selection_kind.as_deref(),
                            context_text: req.context_text.as_deref(),
                            anchor: req.anchor.as_deref(),
                            page_number: req.page_number,
                            chapter_label: req.chapter_label.as_deref(),
                        },
                    );
                    let _ = guard.record_ai_usage(true, 0, 0, 0, 0.0);
                }
                emit_stream_event(
                    &app,
                    AiStreamEventPayload {
                        request_id,
                        kind: "done".to_string(),
                        delta: None,
                        full_text: Some(cached_text),
                        from_cache: true,
                        usage: None,
                        code: None,
                        message: None,
                    },
                );
                return Ok(());
            }
        }
    }

    let has_images = req
        .messages
        .iter()
        .any(|m| m.image_data_url.as_deref().is_some_and(|s| s.starts_with("data:image/")));
    let (eff_base_url, eff_api_key, _, _) = resolve_effective_endpoint(&config, has_images);

    if eff_api_key.trim().is_empty()
        && !eff_base_url.contains("localhost")
        && !eff_base_url.contains("127.0.0.1")
    {
        emit_stream_event(
            &app,
            AiStreamEventPayload {
                request_id,
                kind: "error".to_string(),
                delta: None,
                full_text: None,
                from_cache: false,
                usage: None,
                code: Some("MISSING_API_KEY".to_string()),
                message: Some("尚未配置 API Key，请先在 AI 设置中填入你的 API Key。".to_string()),
            },
        );
        return Ok(());
    }

    let mut cancel_rx = registry.register(&request_id);
    let url = build_chat_completions_url(&eff_base_url);
    let payload = build_chat_payload(&config, &req);
    let is_peak = is_china_peak_hour_now();

    let mut builder = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("Accept", "text/event-stream");
    if !eff_api_key.trim().is_empty() {
        builder = builder.header("Authorization", format!("Bearer {}", eff_api_key.trim()));
    }

    let response = tokio::select! {
        _ = &mut cancel_rx => {
            registry.remove(&request_id);
            return Ok(());
        }
        res = builder.json(&payload).send() => res,
    };

    let response = match response {
        Ok(r) => r,
        Err(err) => {
            registry.remove(&request_id);
            emit_stream_event(
                &app,
                AiStreamEventPayload {
                    request_id,
                    kind: "error".to_string(),
                    delta: None,
                    full_text: None,
                    from_cache: false,
                    usage: None,
                    code: Some("NETWORK_ERROR".to_string()),
                    message: Some(format!("网络连接失败，请检查网络或代理设置：{err}")),
                },
            );
            return Ok(());
        }
    };

    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let (code, message) = map_http_status_error(status.as_u16(), &body);
        registry.remove(&request_id);
        emit_stream_event(
            &app,
            AiStreamEventPayload {
                request_id,
                kind: "error".to_string(),
                delta: None,
                full_text: None,
                from_cache: false,
                usage: None,
                code: Some(code),
                message: Some(message),
            },
        );
        return Ok(());
    }

    let mut stream = response.bytes_stream();
    let mut line_buffer = Vec::<u8>::new();
    let mut full_text = String::new();
    let mut final_usage: Option<AiUsageDelta> = None;

    loop {
        let next_chunk = tokio::select! {
            _ = &mut cancel_rx => {
                registry.remove(&request_id);
                return Ok(());
            }
            item = stream.next() => item,
        };

        let Some(chunk_res) = next_chunk else {
            break;
        };

        let chunk = match chunk_res {
            Ok(b) => b,
            Err(err) => {
                registry.remove(&request_id);
                emit_stream_event(
                    &app,
                    AiStreamEventPayload {
                        request_id,
                        kind: "error".to_string(),
                        delta: None,
                        full_text: Some(full_text),
                        from_cache: false,
                        usage: final_usage,
                        code: Some("STREAM_INTERRUPTED".to_string()),
                        message: Some(format!("流式传输中断：{err}")),
                    },
                );
                return Ok(());
            }
        };

        line_buffer.extend_from_slice(&chunk);
        while let Some(newline_pos) = line_buffer.iter().position(|&b| b == b'\n') {
            let raw_line: Vec<u8> = line_buffer.drain(..=newline_pos).collect();
            let line_str = String::from_utf8_lossy(&raw_line);
            let parsed = parse_sse_data_line(&line_str, is_peak);
            if let Some(usage) = parsed.usage {
                final_usage = Some(usage);
            }
            if let Some(delta) = parsed.delta_text {
                full_text.push_str(&delta);
                emit_stream_event(
                    &app,
                    AiStreamEventPayload {
                        request_id: request_id.clone(),
                        kind: "delta".to_string(),
                        delta: Some(delta),
                        full_text: None,
                        from_cache: false,
                        usage: None,
                        code: None,
                        message: None,
                    },
                );
            }
            if parsed.done {
                break;
            }
        }
    }

    // Flush any remaining trailing SSE line without final newline
    if !line_buffer.is_empty() {
        let line_str = String::from_utf8_lossy(&line_buffer);
        let parsed = parse_sse_data_line(&line_str, is_peak);
        if let Some(usage) = parsed.usage {
            final_usage = Some(usage);
        }
        if let Some(delta) = parsed.delta_text {
            full_text.push_str(&delta);
            emit_stream_event(
                &app,
                AiStreamEventPayload {
                    request_id: request_id.clone(),
                    kind: "delta".to_string(),
                    delta: Some(delta),
                    full_text: None,
                    from_cache: false,
                    usage: None,
                    code: None,
                    message: None,
                },
            );
        }
    }

    registry.remove(&request_id);

    // Persist cache + token usage stats
    if !full_text.trim().is_empty() {
        if let Ok(guard) = db.lock() {
            if let Some(cache_key) = req.cache_key.as_deref().filter(|s| !s.is_empty()) {
                let _ = guard.put_ai_cache_with_meta(
                    cache_key,
                    req.book_id.as_deref().unwrap_or(""),
                    req.mode.as_deref().unwrap_or("translate"),
                    req.selected_text.as_deref().unwrap_or(""),
                    &full_text,
                    &AiCacheMetaInput {
                        selection_kind: req.selection_kind.as_deref(),
                        context_text: req.context_text.as_deref(),
                        anchor: req.anchor.as_deref(),
                        page_number: req.page_number,
                        chapter_label: req.chapter_label.as_deref(),
                    },
                );
            }
            let u = final_usage.clone().unwrap_or_default();
            let _ = guard.record_ai_usage(
                false,
                u.prompt_tokens,
                u.prompt_cache_hit_tokens,
                u.completion_tokens,
                u.estimated_cost_cny,
            );
        }
    }

    emit_stream_event(
        &app,
        AiStreamEventPayload {
            request_id,
            kind: "done".to_string(),
            delta: None,
            full_text: Some(full_text),
            from_cache: false,
            usage: final_usage,
            code: None,
            message: None,
        },
    );

    Ok(())
}

/// Checks API key validity & retrieves live account balance from DeepSeek `/user/balance`
/// (zero token cost!), falling back to `/models` for third-party OpenAI-compatible endpoints.
pub async fn check_ai_balance_and_connection(
    client: &reqwest::Client,
    config: &AiConfig,
) -> AppResult<AiBalanceResult> {
    let is_deepseek = is_deepseek_target(&config.base_url, &config.model);

    if is_deepseek {
        if config.api_key.trim().is_empty() {
            return Ok(AiBalanceResult {
                ok: false,
                provider_kind: "deepseek".to_string(),
                is_available: None,
                currency: None,
                total_balance: None,
                granted_balance: None,
                topped_up_balance: None,
                message: "请先输入 DeepSeek API Key".to_string(),
            });
        }
        let url = build_balance_url(&config.base_url);
        let res = client
            .get(&url)
            .header("Accept", "application/json")
            .header("Authorization", format!("Bearer {}", config.api_key.trim()))
            .send()
            .await
            .map_err(|e| AppError::IoError(format!("连接 DeepSeek 失败：{e}")))?;

        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        if !status.is_success() {
            let (_code, msg) = map_http_status_error(status.as_u16(), &body);
            return Ok(AiBalanceResult {
                ok: false,
                provider_kind: "deepseek".to_string(),
                is_available: Some(false),
                currency: None,
                total_balance: None,
                granted_balance: None,
                topped_up_balance: None,
                message: msg,
            });
        }

        let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
        let is_available = parsed
            .get("is_available")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let info = parsed
            .get("balance_infos")
            .and_then(Value::as_array)
            .and_then(|arr| {
                arr.iter()
                    .find(|x| x.get("currency").and_then(Value::as_str) == Some("CNY"))
                    .or_else(|| arr.first())
            });
        let currency = info
            .and_then(|i| i.get("currency"))
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let total = info
            .and_then(|i| i.get("total_balance"))
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let granted = info
            .and_then(|i| i.get("granted_balance"))
            .and_then(Value::as_str)
            .map(ToString::to_string);
        let topped = info
            .and_then(|i| i.get("topped_up_balance"))
            .and_then(Value::as_str)
            .map(ToString::to_string);

        let message = match (&currency, &total) {
            (Some(c), Some(t)) => format!("连接正常 · 可用余额 {t} {c}"),
            _ => "连接正常 · DeepSeek API Key 有效".to_string(),
        };

        return Ok(AiBalanceResult {
            ok: true,
            provider_kind: "deepseek".to_string(),
            is_available: Some(is_available),
            currency,
            total_balance: total,
            granted_balance: granted,
            topped_up_balance: topped,
            message,
        });
    }

    // OpenAI-compatible fallback check via GET /models
    let url = build_models_url(&config.base_url);
    let mut builder = client.get(&url).header("Accept", "application/json");
    if !config.api_key.trim().is_empty() {
        builder = builder.header("Authorization", format!("Bearer {}", config.api_key.trim()));
    }
    let res = builder
        .send()
        .await
        .map_err(|e| AppError::IoError(format!("连接接口失败：{e}")))?;
    let status = res.status();
    let body = res.text().await.unwrap_or_default();
    if !status.is_success() {
        let (_code, msg) = map_http_status_error(status.as_u16(), &body);
        return Ok(AiBalanceResult {
            ok: false,
            provider_kind: "openai-compatible".to_string(),
            is_available: Some(false),
            currency: None,
            total_balance: None,
            granted_balance: None,
            topped_up_balance: None,
            message: msg,
        });
    }

    Ok(AiBalanceResult {
        ok: true,
        provider_kind: "openai-compatible".to_string(),
        is_available: Some(true),
        currency: None,
        total_balance: None,
        granted_balance: None,
        topped_up_balance: None,
        message: "连接正常 · 接口响应成功".to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_config(thinking_mode: bool) -> AiConfig {
        AiConfig {
            base_url: "https://api.deepseek.com".to_string(),
            api_key: "sk-test".to_string(),
            model: "deepseek-flash".to_string(),
            target_lang: "zh-CN".to_string(),
            thinking_mode,
            auto_translate: false,
            vision_base_url: String::new(),
            vision_api_key: String::new(),
            vision_model: String::new(),
            updated_at: 0,
        }
    }

    #[test]
    fn deepseek_payload_disables_thinking_by_default_and_requests_usage() {
        let req = AiStreamRequest {
            request_id: "r1".to_string(),
            messages: vec![AiChatMessage {
                role: "user".to_string(),
                content: "hello".to_string(),
                image_data_url: None,
            }],
            temperature: Some(0.35),
            max_tokens: Some(400),
            ..Default::default()
        };

        let body_fast = build_chat_payload(&sample_config(false), &req);
        assert_eq!(body_fast["model"], "deepseek-flash");
        assert_eq!(body_fast["stream"], true);
        assert_eq!(body_fast["stream_options"]["include_usage"], true);
        assert_eq!(body_fast["thinking"]["type"], "disabled");
        assert_eq!(body_fast["temperature"], 0.35);

        let body_think = build_chat_payload(&sample_config(true), &req);
        assert_eq!(body_think["thinking"]["type"], "enabled");
        assert!(body_think.get("temperature").is_none());
    }

    #[test]
    fn parses_sse_deltas_usage_cache_hits_and_done_sentinel() {
        let delta_line =
            r#"data: {"choices":[{"delta":{"content":"闭包"}}],"usage":null}"#;
        let parsed = parse_sse_data_line(delta_line, false);
        assert_eq!(parsed.delta_text.as_deref(), Some("闭包"));
        assert!(parsed.usage.is_none());
        assert!(!parsed.done);

        let usage_line = r#"data: {"choices":[],"usage":{"prompt_tokens":400,"completion_tokens":100,"prompt_cache_hit_tokens":200,"prompt_cache_miss_tokens":200}}"#;
        let parsed_u = parse_sse_data_line(usage_line, false);
        let u = parsed_u.usage.unwrap();
        assert_eq!(u.prompt_tokens, 400);
        assert_eq!(u.prompt_cache_hit_tokens, 200);
        assert_eq!(u.prompt_cache_miss_tokens, 200);
        assert_eq!(u.completion_tokens, 100);
        // Off-peak: 200*0.02 + 200*1.00 + 100*4.00 = 604 / 1_000_000 = 0.000604
        assert!((u.estimated_cost_cny - 0.000604).abs() < 1e-9);

        let done = parse_sse_data_line("data: [DONE]", false);
        assert!(done.done);
    }

    #[test]
    fn normalizes_deepseek_urls_and_maps_error_codes() {
        assert_eq!(
            build_chat_completions_url("https://api.deepseek.com/"),
            "https://api.deepseek.com/chat/completions"
        );
        assert_eq!(
            build_balance_url("https://api.deepseek.com/v1"),
            "https://api.deepseek.com/user/balance"
        );
        let (code, msg) = map_http_status_error(402, "");
        assert_eq!(code, "INSUFFICIENT_BALANCE");
        assert!(msg.contains("余额不足"));
    }

    #[test]
    fn multimodal_payload_routes_to_vision_model_and_falls_back_on_text_only() {
        let img_req = AiStreamRequest {
            request_id: "vis-1".to_string(),
            messages: vec![AiChatMessage {
                role: "user".to_string(),
                content: "Explain this diagram".to_string(),
                image_data_url: Some("data:image/png;base64,iVBORw0KGgo=".to_string()),
            }],
            ..Default::default()
        };

        // 1. Text-only DeepSeek without vision model -> strips image_url safely
        let ds_cfg = sample_config(false);
        let fallback = build_chat_payload(&ds_cfg, &img_req);
        assert_eq!(fallback["model"], "deepseek-flash");
        assert!(fallback["messages"][0]["content"].is_string());

        // 2. Separate Vision Model configured -> routes to vision endpoint with image_url array
        let mut vis_cfg = sample_config(false);
        vis_cfg.vision_base_url = "https://api.openai.com/v1".to_string();
        vis_cfg.vision_api_key = "sk-vis".to_string();
        vis_cfg.vision_model = "gpt-4o-mini".to_string();
        let (eff_url, eff_key, eff_model, using_vis) =
            resolve_effective_endpoint(&vis_cfg, true);
        assert!(using_vis);
        assert_eq!(eff_url, "https://api.openai.com/v1");
        assert_eq!(eff_key, "sk-vis");
        assert_eq!(eff_model, "gpt-4o-mini");

        let vis_payload = build_chat_payload(&vis_cfg, &img_req);
        assert_eq!(vis_payload["model"], "gpt-4o-mini");
        assert!(vis_payload["messages"][0]["content"].is_array());
        assert_eq!(vis_payload["messages"][0]["content"][1]["type"], "image_url");
    }
}
