// HTTP helpers. Streaming uses fetch + ReadableStream with a small SSE parser.
import { createSSEParser } from './providers.js';

export class HttpError extends Error {
  constructor(status, detail, body) {
    super(`HTTP ${status}: ${String(detail || '').slice(0, 300)}`);
    this.name = 'HttpError';
    this.status = status;
    this.detail = detail;
    this.body = body;
  }
}

export class NetworkError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'NetworkError';
    this.cause = cause;
  }
}

export function networkMessage(error) {
  const text = String((error && error.message) || error || '');
  if (error instanceof HttpError) return error.message;
  if (/abort/i.test(text)) return 'Cancelled';
  if (/failed to fetch|networkerror|load failed|cors|network request failed/i.test(text)) {
    return 'The request did not reach the provider. Direct mode needs a provider that allows browser requests, and the phone needs a working connection. If the provider blocks web apps, pair the Ultron desktop bridge in Settings → Connection.';
  }
  return text || 'Network request failed';
}

async function readError(res) {
  let text = '';
  try {
    text = await res.text();
  } catch {}
  let detail = text;
  try {
    const json = JSON.parse(text);
    detail = json.error?.message || json.error?.detail || json.message || json.detail || text;
  } catch {}
  return { text, detail: String(detail || '').slice(0, 600) };
}

export async function postJson({ url, headers = {}, body, signal, timeoutMs = 120000 }) {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const { detail, text } = await readError(res);
      throw new HttpError(res.status, detail, text);
    }
    return await res.json();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (controller.signal.aborted && !(signal && signal.aborted)) {
      throw new NetworkError('The request timed out.');
    }
    throw new NetworkError(networkMessage(error), error);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', forwardAbort);
  }
}

export async function postSse({ url, headers = {}, body, signal, timeoutMs = 300000, onEvent }) {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const { detail, text } = await readError(res);
      throw new HttpError(res.status, detail, text);
    }
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.body || (!contentType.includes('event-stream') && !contentType.includes('stream'))) {
      const json = await res.json();
      return { streamed: false, json };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parser = createSSEParser(onEvent);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.flush();
    return { streamed: true, json: null };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (controller.signal.aborted && !(signal && signal.aborted)) {
      throw new NetworkError('The request timed out.');
    }
    if (signal && signal.aborted) throw new NetworkError('Cancelled');
    throw new NetworkError(networkMessage(error), error);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', forwardAbort);
  }
}

export async function getJson({ url, headers = {}, signal, timeoutMs = 30000 }) {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      const { detail, text } = await readError(res);
      throw new HttpError(res.status, detail, text);
    }
    return await res.json();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new NetworkError(networkMessage(error), error);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', forwardAbort);
  }
}
