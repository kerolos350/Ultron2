// Remote mode: talk to the LAN bridge running inside Ultron desktop or a standalone web server.
import { createSSEParser } from './providers.js';
import { getJson, postJson, postSse, networkMessage } from './transport.js';
import { normalizeUrl } from './util.js';

export class BridgeError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.name = 'BridgeError';
    this.status = status;
    this.code = code;
  }
}

export function bridgeUrl(settings) {
  return normalizeUrl(settings?.bridge?.url || '');
}

export function bridgeToken(settings) {
  return String(settings?.bridge?.token || '');
}

function auth(settings) {
  const token = bridgeToken(settings);
  if (!token) throw new BridgeError('This phone is not paired with a backend yet.', { code: 'EPAIR' });
  return { Authorization: `Bearer ${token}` };
}

async function bridgeFetchJson(settings, path, options = {}) {
  const url = `${bridgeUrl(settings)}${path}`;
  if (!bridgeUrl(settings)) throw new BridgeError('Add your desktop address in Settings → Connection.', { code: 'EURL' });
  try {
    return await getJson({
      url,
      headers: auth(settings),
      signal: options.signal,
      timeoutMs: options.timeoutMs || 20000,
    });
  } catch (error) {
    if (error.status === 401) throw new BridgeError('The desktop does not recognise this phone. Pair again.', { status: 401, code: 'EPAIR' });
    throw error;
  }
}

export async function pingBridge(url, { signal } = {}) {
  const base = normalizeUrl(url);
  if (!base) throw new BridgeError('Enter the address shown in Settings → Mobile on the desktop.', { code: 'EURL' });
  try {
    // /api/bridge is public and returns pairing info; works with both desktop
    // and standalone web server backends (no auth required before pairing).
    const json = await getJson({ url: `${base}/api/bridge`, signal, timeoutMs: 8000 });
    return { ok: Boolean(json.ok), ...json };
  } catch (error) {
    throw new BridgeError(networkMessage(error), { code: 'ENET' });
  }
}

export async function pairBridge({ url, code, deviceName, signal }) {
  const base = normalizeUrl(url);
  if (!base) throw new BridgeError('Enter the desktop address first.', { code: 'EURL' });
  const json = await postJson({
    url: `${base}/api/pair`,
    body: { code: String(code || '').replace(/\D/g, ''), device: deviceName || 'Ultron mobile' },
    signal,
    timeoutMs: 15000,
  });
  if (!json.ok || !json.token) throw new BridgeError(json.error || 'Pairing failed', { code: 'EPAIR' });
  return { token: json.token, desktop: json.desktop || {}, url: base };
}

export async function remoteInfo(settings, options = {}) {
  return bridgeFetchJson(settings, '/api/info', options);
}

export async function remoteModels(settings, { refresh = false, signal } = {}) {
  return bridgeFetchJson(settings, `/api/models${refresh ? '?refresh=1' : ''}`, { signal });
}

export async function remoteSessions(settings, { signal } = {}) {
  return bridgeFetchJson(settings, '/api/sessions', { signal });
}

export async function remoteSession(settings, id, { signal } = {}) {
  return bridgeFetchJson(settings, `/api/sessions/${encodeURIComponent(id)}`, { signal });
}

export async function deleteRemoteSession(settings, id, { signal } = {}) {
  const url = `${bridgeUrl(settings)}/api/sessions/${encodeURIComponent(id)}`;
  try {
    const res = await fetch(url, { method: 'DELETE', headers: auth(settings), signal });
    if (!res.ok) throw new BridgeError(`Desktop returned HTTP ${res.status}`, { status: res.status });
    return await res.json();
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    throw new BridgeError(networkMessage(error), { code: 'ENET' });
  }
}

export async function cancelRemote(settings) {
  const url = `${bridgeUrl(settings)}/api/cancel`;
  if (!url) return { ok: false };
  try {
    return await postJson({ url, headers: auth(settings), body: {}, timeoutMs: 5000 });
  } catch {
    return { ok: false };
  }
}

export async function remoteChat({
  settings,
  messages,
  model,
  session,
  signal,
  onEvent = () => {},
  save = true,
}) {
  const base = bridgeUrl(settings);
  if (!base) throw new BridgeError('Add your backend address in Settings → Connection.', { code: 'EURL' });
  const token = bridgeToken(settings);
  if (!token) throw new BridgeError('Pair this phone with the desktop first.', { code: 'EPAIR' });

  const payload = {
    messages: messages.map((message) => ({ role: message.role, content: message.content })),
    model,
    stream: true,
    save,
    title: session?.title && session.title !== 'New chat' ? session.title : undefined,
    sessionId: session?.remoteSessionId || undefined,
    ...(settings.bridge.policy && settings.bridge.policy !== 'inherit' ? { toolPolicy: settings.bridge.policy } : {}),
  };

  const result = { content: '', usage: { inputTokens: 0, outputTokens: 0 }, saved: null, turns: 0, transcript: [] };
  let done = false;

  try {
    const response = await postSse({
      url: `${base}/api/chat`,
      headers: { Authorization: `Bearer ${token}` },
      body: payload,
      signal,
      timeoutMs: 300000,
      onEvent: (event) => {
        if (!event.data || event.data === 'undefined') return;
        if (event.event === 'run') {
          onEvent({ type: 'run', runId: safeParse(event.data)?.runId });
          return;
        }
        const data = safeParse(event.data);
        if (!data) return;
        if (event.event === 'start') {
          onEvent({ type: 'start', mode: 'remote', model: data.model, tools: data.tools, policy: data.policy });
        } else if (event.event === 'thinking') {
          onEvent({ type: 'thinking', turn: data.turn });
        } else if (event.event === 'delta') {
          result.content += data.text || '';
          onEvent({ type: 'delta', text: data.text || '' });
        } else if (event.event === 'reasoning') {
          onEvent({ type: 'reasoning', text: data.text || '' });
        } else if (event.event === 'tool') {
          onEvent({ type: 'tool', ...data });
        } else if (event.event === 'usage') {
          result.usage = data.usage || result.usage;
          onEvent({ type: 'usage', usage: result.usage });
        } else if (event.event === 'done') {
          done = true;
          result.content = data.content || result.content;
          result.usage = data.usage || result.usage;
          result.saved = data.saved || null;
          result.turns = data.turns || 0;
          result.transcript = data.transcript || [];
          result.model = data.model || model;
          onEvent({ type: 'done', ...data });
        } else if (event.event === 'error') {
          throw new BridgeError(data.error || 'The desktop turn failed.', { code: data.cancelled ? 'ECANCEL' : 'EREMOTE' });
        }
      },
    });
    if (!result.streamed && response.json) {
      const json = response.json;
      if (!json.ok) throw new BridgeError(json.error || 'The desktop turn failed.');
      Object.assign(result, {
        content: json.content || '',
        usage: json.usage || result.usage,
        saved: json.saved || null,
        turns: json.turns || 0,
        transcript: json.transcript || [],
      });
      if (result.content) onEvent({ type: 'delta', text: result.content });
      done = true;
    }
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    if (error.status === 401) throw new BridgeError('The desktop does not recognise this phone. Pair again.', { status: 401, code: 'EPAIR' });
    if (error.status === 409) throw new BridgeError('The desktop is already running another turn. Wait for it to finish.', { status: 409, code: 'EBUSY' });
    throw new BridgeError(networkMessage(error), { status: error.status || 0 });
  }

  if (!done && !result.content) throw new BridgeError('The desktop closed the connection before replying.');
  return {
    ...result,
    mode: 'remote',
    provider: 'desktop',
    providerName: 'Desktop bridge',
  };
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
