// Ultron mobile — browser smoke test.
// Serves the production build, stubs the desktop LAN bridge and drives the real
// UI with Playwright: boot, remote chat streaming, markdown, chat history and
// the model picker. Run with `npm run smoke`.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(ROOT, 'dist');
const OUT = process.env.ULTRON_SMOKE_OUT || '/tmp/opencode';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file = path.join(DIST, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end();
      return;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    const body = fs.readFileSync(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const results = [];
function step(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(34)} ${detail}`);
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const BRIDGE = 'http://bridge.ultron.test';
const TOKEN = 'smoke-token';
const REPLY = 'Hello from the mock bridge. **Markdown works** and so do code blocks.\n\n```js\nconst ok = true;\n```';

function sseBody() {
  const events = [
    ['run', { runId: 'run-smoke' }],
    ['start', { model: 'openrouter/smoke-model', tools: ['read'], policy: 'read-only' }],
    ['thinking', { turn: 1 }],
    ['delta', { text: 'Hello from the mock bridge. ' }],
    ['delta', { text: '**Markdown works** and so do code blocks.\n\n```js\nconst ok = true;\n```' }],
    ['usage', { usage: { inputTokens: 12, outputTokens: 20 } }],
    ['done', { content: REPLY, usage: { inputTokens: 12, outputTokens: 20 }, turns: 1, model: 'openrouter/smoke-model' }],
  ];
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

async function main() {
  assert(fs.existsSync(path.join(DIST, 'index.html')), 'run `npm run build` first (dist missing)');
  fs.mkdirSync(OUT, { recursive: true });
  const { server, port } = await startServer();
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 2 });
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon/i.test(message.text())) consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  await page.addInitScript(({ bridge, token }) => {
    const settings = {
      schema: 1,
      mode: 'remote',
      model: 'openrouter/smoke-model',
      onboardingDone: true,
      lastSessionId: null,
      theme: 'dark',
      accent: 'terracotta',
      bridge: {
        url: bridge,
        token,
        deviceName: 'Smoke phone',
        workspace: '/home/smoke/project',
        desktopName: 'Smoke Desktop',
        policy: 'read-only',
        saveOnDesktop: false,
        connectedAt: new Date().toISOString(),
      },
    };
    localStorage.setItem('ultron.mobile.settings', JSON.stringify(settings));
  }, { bridge: BRIDGE, token: TOKEN });

  await page.route(`${BRIDGE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
      'access-control-allow-headers': 'authorization,content-type',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/api/health') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, version: 'smoke' }) });
    if (url.pathname === '/api/info') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, desktop: { name: 'Smoke Desktop', platform: 'linux' }, workspace: '/home/smoke/project' }) });
    if (url.pathname === '/api/models') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'ok', models: [{ id: 'openrouter/smoke-model', label: 'Smoke Model', provider: 'openrouter', providerName: 'OpenRouter' }], source: 'bridge', connected: ['openrouter'] }) });
    if (url.pathname === '/api/sessions') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'ok', sessions: [] }) });
    if (url.pathname === '/api/chat') {
      assert(request.headers().authorization === `Bearer ${TOKEN}`, 'bridge request must carry the bearer token');
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sseBody() });
    }
    return route.fulfill({ status: 404, headers: cors, body: JSON.stringify({ error: `unhandled ${url.pathname}` }) });
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#app:not([hidden])', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#boot')?.hidden === true, null, { timeout: 10000 });
  step('boot', true, 'app visible, boot screen dismissed');

  const hint = (await page.locator('#model-hint').textContent()).trim();
  assert(/smoke model/i.test(hint), `model hint should show the bridge model, got "${hint}"`);
  step('bridge models', true, hint);

  await page.fill('#prompt', 'Say hello in markdown');
  await page.click('#send-btn');
  await page.waitForFunction((needle) => document.querySelector('#transcript')?.innerText.includes(needle), 'Hello from the mock bridge', { timeout: 15000 });
  const transcript = await page.locator('#transcript').innerHTML();
  assert(await page.locator('#transcript .welcome').count() === 0, 'welcome state must disappear once the chat has messages');
  assert(transcript.includes('Hello from the mock bridge'), 'streamed text');
  assert(/<strong>markdown works<\/strong>/i.test(transcript), 'markdown bold');
  assert(transcript.includes('md-code'), 'code block');
  assert(await page.locator('.composer .send-btn').count() === 1, 'composer restored');
  step('streamed remote chat', true, 'SSE deltas + markdown rendered');

  await page.screenshot({ path: path.join(OUT, 'mobile-chat.png') });

  await page.click('[data-tab="chats"]');
  await page.waitForSelector('#chats-view:not([hidden])');
  await page.waitForFunction(() => document.querySelectorAll('#chats-view .chat-row, #chats-view [data-session]').length > 0, null, { timeout: 5000 });
  const chatRows = await page.locator('#chats-view .chat-row, #chats-view [data-session]').count();
  assert(chatRows >= 1, 'saved chat appears in history');
  step('chat history', true, `${chatRows} session(s)`);

  await page.click('[data-tab="chat"]');
  await page.click('#model-hint');
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 5000 });
  const sheetText = await page.locator('#overlay').innerText();
  assert(/smoke model/i.test(sheetText), 'model sheet lists bridge models');
  await page.screenshot({ path: path.join(OUT, 'mobile-models.png') });
  const option = page.locator('#overlay [data-model], #overlay button', { hasText: 'Smoke Model' }).first();
  if (await option.count()) await option.click();
  step('model picker', true, 'bridge catalogue shown');

  await page.click('[data-tab="settings"]');
  await page.waitForSelector('#settings-view:not([hidden])');
  const settingsText = await page.locator('#settings-view').innerText();
  assert(/Settings/.test(settingsText), 'settings screen renders');
  assert(/Desktop|Connection|Providers/.test(settingsText), 'settings sections render');
  step('settings screen', true, 'sections rendered');
  await page.screenshot({ path: path.join(OUT, 'mobile-settings.png') });

  step('console clean', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

  await browser.close();
  server.close();

  const failed = results.filter((result) => !result.ok);
  console.log('-'.repeat(78));
  console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
  console.log(`screenshots: ${OUT}/mobile-*.png`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error('SMOKE FAILED:', error.stack || error.message);
  process.exit(1);
});
