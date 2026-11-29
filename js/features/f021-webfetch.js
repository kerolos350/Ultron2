'use strict';
// F021 WebFetch tool: fetch a page, strip markup to text and return a compact summary.
const dns = require('dns');
const net = require('net');
const { htmlToText } = require('../core/util');

const MAX_REDIRECTS = 5;

/* Address ranges that must never be reachable from a model-driven fetch:
 * loopback, private LANs, link-local (cloud metadata at 169.254.169.254),
 * CGNAT, benchmarking, multicast and reserved space. */
function isBlockedAddress(address) {
  const ip = String(address || '').trim().toLowerCase();
  if (!net.isIP(ip)) return false;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }
  // IPv6: loopback, unspecified, unique-local (fc00::/7), link-local (fe80::/10),
  // and IPv4-mapped forms of any blocked v4 address.
  if (ip === '::1' || ip === '::') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return isBlockedAddress(mapped[1]);
  return false;
}

function blockedHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa');
}

/* Reject a URL whose host is (or resolves to) an internal address. `allowLocal`
 * is an explicit opt-in used by tests and by users who really mean to fetch
 * something on their own machine. */
async function assertPublicUrl(raw, options = {}) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    const error = new Error(`Invalid URL: ${raw}`);
    error.code = 'EBADURL';
    throw error;
  }
  if (!/^https?:$/.test(url.protocol)) {
    const error = new Error('Only http(s) URLs are supported');
    error.code = 'EBADURL';
    throw error;
  }
  if (options.allowLocal) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (blockedHostname(host)) {
    const error = new Error(`Refusing to fetch an internal host: ${host}`);
    error.code = 'EBLOCKED';
    throw error;
  }
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) {
      const error = new Error(`Refusing to fetch a private address: ${host}`);
      error.code = 'EBLOCKED';
      throw error;
    }
    return url;
  }
  let records;
  try {
    records = await dns.promises.lookup(host, { all: true });
  } catch (error) {
    const wrapped = new Error(`Could not resolve ${host}: ${error.message}`);
    wrapped.code = 'EDNS';
    throw wrapped;
  }
  const blocked = records.find((record) => isBlockedAddress(record.address));
  if (blocked) {
    const error = new Error(`Refusing to fetch ${host}: it resolves to a private address (${blocked.address})`);
    error.code = 'EBLOCKED';
    throw error;
  }
  return url;
}

async function readCapped(res, maxBytes) {
  if (!res.body) return { text: '', truncated: false };
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const room = maxBytes - size;
    if (value.byteLength > room) {
      if (room > 0) chunks.push(value.slice(0, room));
      size += Math.max(0, room);
      truncated = true;
      try { await reader.cancel(); } catch {}
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8'), truncated };
}

/* Follow redirects manually so each hop is re-validated: a public URL must not
 * be able to bounce the request into 127.0.0.1 or the metadata service. */
async function safeFetch(raw, { maxBytes, timeoutMs, allowLocal } = {}) {
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = await assertPublicUrl(current, { allowLocal });
    const res = await fetch(url, {
      headers: { 'user-agent': 'Ultron/1.0 (+https://ultron.local)' },
      redirect: 'manual',
      signal: AbortSignal.timeout(Number(timeoutMs || 20000)),
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) return { res, raw: await readCapped(res, maxBytes), url };
      current = new URL(location, url).toString();
      continue;
    }
    return { res, ...(await readCapped(res, maxBytes)), url };
  }
  const error = new Error(`Too many redirects (limit ${MAX_REDIRECTS})`);
  error.code = 'EREDIRECT';
  throw error;
}

async function toolWebFetch(ctx, args = {}) {
  const url = String(args.url || '');
  if (!/^https?:\/\//i.test(url)) return { status: 'error', code: 'EBADURL', detail: 'Only http(s) URLs are supported' };
  const maxChars = Math.max(200, Number(args.maxChars || 8000));
  const maxBytes = Math.max(1024, Number(args.maxBytes || 4 * 1024 * 1024));
  try {
    const { res, text: raw, truncated, url: finalUrl } = await safeFetch(url, { maxBytes, timeoutMs: args.timeoutMs, allowLocal: Boolean(args.allowLocal) });
    const text = htmlToText(raw).slice(0, maxChars);
    const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return {
      status: 'ok', url: finalUrl || res.url, httpStatus: res.status,
      title: titleMatch ? htmlToText(titleMatch[1]) : '',
      text, length: text.length, bytes: raw.length, truncated: truncated || undefined,
      summary: text.slice(0, 400),
    };
  } catch (error) {
    return { status: 'error', code: error.code || 'EFETCH', detail: error.message, url };
  }
}

module.exports = {
  id: 'F021',
  name: 'WebFetch tool',
  part: 1,
  description: 'Fetches pages, strips HTML to text and returns a summary to the model.',
  functions: ['toolWebFetch'],
  actions: { toolWebFetch, assertPublicUrl, isBlockedAddress },
  async selftest(ctx) {
    const bad = await toolWebFetch(ctx, { url: 'file:///etc/passwd' });
    const loopback = await toolWebFetch(ctx, { url: 'http://127.0.0.1:9/' });
    const metadata = await toolWebFetch(ctx, { url: 'http://169.254.169.254/latest/meta-data/' });
    const localhost = await toolWebFetch(ctx, { url: 'http://localhost:9/' });
    const result = await toolWebFetch(ctx, { url: 'https://example.com', maxChars: 2000, timeoutMs: 8000 });
    const blocked = [loopback, metadata, localhost].every((r) => r.code === 'EBLOCKED');
    const ok = bad.code === 'EBADURL' && blocked && (result.status === 'ok' || result.code === 'EFETCH');
    return { ok, detail: `badUrl=${bad.code} blocked=${blocked} live=${result.status}${result.title ? ` title="${result.title}"` : ''}` };
  },
};
