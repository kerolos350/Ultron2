// Ultron mobile — verification.
// Static integrity checks plus dependency-free unit tests for the pure core
// modules. Run with `npm run verify` (or `npm test` for verify + smoke).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SRC = path.join(ROOT, 'src');

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}
async function checkAsync(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail || '' });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/* ------------------------------------------------------------- structure */

check('project files', () => {
  const required = [
    'index.html',
    'capacitor.config.json',
    'package.json',
    'vite.config.js',
    'src/main.js',
    'src/styles.css',
    'src/assets/Ultron.svg',
    'android/app/build.gradle',
    'ios/App/App/Info.plist',
  ];
  const missing = required.filter((file) => !fs.existsSync(path.join(ROOT, file)));
  assert(!missing.length, `missing: ${missing.join(', ')}`);
  return `${required.length} required files`;
});

check('feature files are small and focused', () => {
  const files = walk(SRC).filter((file) => file.endsWith('.js'));
  const huge = files.filter((file) => fs.readFileSync(file, 'utf8').split('\n').length > 1800);
  assert(!huge.length, `unreasonably large: ${huge.map((f) => path.relative(ROOT, f)).join(', ')}`);
  return `${files.length} js files`;
});

check('imports resolve', () => {
  const files = walk(SRC).filter((file) => file.endsWith('.js'));
  const broken = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = path.resolve(path.dirname(file), match[1]);
      if (!fs.existsSync(target)) broken.push(`${path.relative(ROOT, file)} -> ${match[1]}`);
    }
  }
  assert(!broken.length, broken.join('; '));
  return `${files.length} modules`;
});

check('html ids and entry', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const id of ['app', 'topbar', 'view', 'chat-view', 'transcript', 'composer', 'prompt', 'send-btn', 'tabbar', 'toast-host']) {
    assert(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert(html.includes('src="./src/main.js"'), 'main module script missing');
  assert(!/onclick=/.test(html), 'inline handlers are not allowed (CSP/no-eval policy)');
  return 'shell markup ok';
});

check('no remote code or eval', () => {
  const files = walk(SRC).filter((file) => file.endsWith('.js'));
  const bad = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (/\beval\s*\(/.test(text) || /new\s+Function\s*\(/.test(text)) bad.push(path.relative(ROOT, file));
    if (/<script[^>]+src=["']https?:/i.test(text)) bad.push(path.relative(ROOT, file));
  }
  assert(!bad.length, `unsafe evaluation or remote script in ${bad.join(', ')}`);
  return 'no eval, no remote scripts';
});

check('sqlite dependency', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.dependencies && pkg.dependencies['@capacitor-community/sqlite'];
  assert(version, '@capacitor-community/sqlite must be a dependency');
  assert(fs.existsSync(path.join(ROOT, 'node_modules', '@capacitor-community', 'sqlite')), 'sqlite plugin is not installed');
  return version;
});

check('capacitor config', () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
  equal(config.webDir, 'dist', 'webDir');
  equal(config.appId, 'com.ultron.mobile', 'appId');
  assert(config.appName === 'Ultron', 'appName must be Ultron');
  return `${config.appId} → ${config.webDir}`;
});

check('vite build', () => {
  const binary = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'vite.cmd' : 'vite');
  assert(fs.existsSync(binary), 'vite is not installed');
  const run = spawnSync(binary, ['build', '--logLevel', 'error'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert(run.status === 0, (run.stderr || run.stdout || 'vite build failed').trim().slice(0, 800));
  const index = path.join(ROOT, 'dist', 'index.html');
  assert(fs.existsSync(index), 'dist/index.html missing');
  const html = fs.readFileSync(index, 'utf8');
  assert(/assets\/index-[^"]+\.js/.test(html), 'built JS bundle missing');
  assert(/assets\/index-[^"]+\.css/.test(html), 'built CSS bundle missing');
  return 'dist built';
});

/* ------------------------------------------------------------- unit tests */

const load = (relative) => import(pathToFileURL(path.join(SRC, relative)).href);

await checkAsync('util helpers', async () => {
  const util = await load('core/util.js');
  equal(util.escapeHtml('<b a="x">&'), '&lt;b a=&quot;x&quot;&gt;&amp;', 'escapeHtml');
  equal(util.normalizeUrl('example.local:4780/'), 'http://example.local:4780', 'normalizeUrl adds scheme');
  equal(util.normalizeUrl('https://desk.lan///'), 'https://desk.lan', 'normalizeUrl trims slashes');
  equal(util.truncate('abcdefghij', 5), 'abcd…', 'truncate');
  equal(util.clamp(12, 1, 10), 10, 'clamp');
  assert(util.uid('x') !== util.uid('x'), 'uid must be unique');
  return 'escape/url/clamp/uid';
});

await checkAsync('markdown rendering', async () => {
  const md = await load('core/markdown.js');
  const rendered = md.renderMarkdown('# Title\n\n**bold** and `code`\n\n```js\nconst a = 1;\n```\n\n- one\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |');
  const html = rendered.html;
  assert(html.includes('<h1>Title</h1>'), 'heading');
  assert(html.includes('<strong>bold</strong>'), 'bold');
  assert(html.includes('<code>code</code>'), 'inline code');
  assert(html.includes('md-code'), 'fenced code block');
  assert(html.includes('<li>one</li>'), 'list');
  assert(html.includes('<table>'), 'table');
  const escaped = md.renderMarkdown('<script>alert(1)</script>').html;
  assert(!escaped.includes('<script>alert'), 'raw script must be escaped');
  assert(escaped.includes('&lt;script&gt;'), 'escaped script text');
  return 'headings, lists, tables, escaping';
});

await checkAsync('provider catalog and request shaping', async () => {
  const providers = await load('core/providers.js');
  const models = providers.availableModels({ keys: { gemini: true } });
  assert(models.some((model) => model.provider === 'gemini'), 'gemini models with a key');
  assert(!models.some((model) => model.provider === 'openrouter'), 'locked providers hidden');
  const resolved = providers.resolveModel(models[0].id);
  assert(resolved && resolved.provider.id === 'gemini', 'resolveModel');
  const custom = providers.normalizeCustomProvider({ name: 'Desk', baseUrl: 'https://llm.example/v1', protocol: 'openai', models: ['a', 'b'] });
  const customModels = providers.availableModels({ keys: { [`provider:${custom.id}`]: true }, customProviders: [custom] });
  assert(customModels.some((model) => model.id === 'desk:a'), 'custom models');
  const openai = providers.buildOpenAIRequest({ baseUrl: 'https://x/v1' }, { model: 'm', messages: [{ role: 'user', content: 'hi' }], system: 'sys', stream: true });
  assert(openai.body.stream === true, 'openai stream flag');
  assert(openai.body.messages[0].role === 'system', 'openai system message');
  const anthropic = providers.buildAnthropicRequest({ baseUrl: 'https://x' }, { model: 'm', messages: [{ role: 'user', content: 'hi' }], system: 'sys' });
  equal(anthropic.body.system, 'sys', 'anthropic system');
  const gemini = providers.buildGeminiRequest({ baseUrl: 'https://x' }, { model: 'm', messages: [{ role: 'user', content: 'hi' }], system: 'sys' });
  assert(JSON.stringify(gemini.body).includes('sys'), 'gemini system instruction');
  return `${models.length} available models`;
});

await checkAsync('sse parser handles split chunks', async () => {
  const providers = await load('core/providers.js');
  const events = [];
  const parser = providers.createSSEParser((event) => events.push(event));
  parser.push('event: delta\ndata: {"text":"hel');
  parser.push('lo"}\n\nevent: done\ndata: {"content":"hello"}\n\n');
  parser.flush();
  equal(events.length, 2, 'two events');
  equal(events[0].event, 'delta', 'event name');
  equal(JSON.parse(events[0].data).text, 'hello', 'assembled data');
  return 'split + multiple events';
});

await checkAsync('settings merge and persistence', async () => {
  const { createSettingsStore, mergeSettings, DEFAULT_SETTINGS } = await load('core/settings.js');
  const { createMemoryStorage } = await load('core/storage.js');
  const merged = mergeSettings({ bridge: { url: 'http://desk:4780', token: 't' } }, { bridge: { policy: 'full' }, theme: 'light' });
  equal(merged.bridge.url, 'http://desk:4780', 'bridge url preserved');
  equal(merged.bridge.policy, 'full', 'bridge patch applied');
  equal(merged.theme, 'light', 'top-level patch');
  assert(Array.isArray(merged.memory), 'memory default');
  equal(merged.bridge.saveOnDesktop, DEFAULT_SETTINGS.bridge.saveOnDesktop, 'nested default');
  const store = await createSettingsStore(createMemoryStorage());
  await store.save({ model: 'gemini-2.5-flash' });
  equal(store.get().model, 'gemini-2.5-flash', 'saved model');
  return 'deep merge + save';
});

await checkAsync('session store lifecycle', async () => {
  const { createSessionStore, createSessionData, titleFromMessages } = await load('core/sessions.js');
  const { createMemoryStorage } = await load('core/storage.js');
  equal(titleFromMessages([{ role: 'user', content: '  Explain SSE  ' }]), 'Explain SSE', 'title');
  const store = await createSessionStore(createMemoryStorage());
  const session = createSessionData({ title: 'One' });
  await store.save(session);
  await store.save(createSessionData({ title: 'Two' }));
  const list = await store.list();
  equal(list.length, 2, 'list size');
  const loaded = await store.get(session.id);
  equal(loaded.title, 'One', 'round trip');
  await store.remove(session.id);
  equal((await store.list()).length, 1, 'delete');
  return 'create/list/get/delete';
});

await checkAsync('key store masks and persists', async () => {
  const { createKeyStore, maskKey } = await load('core/keys.js');
  const { createMemoryStorage } = await load('core/storage.js');
  equal(maskKey('sk-1234567890'), 'sk-123…7890', 'mask');
  const store = await createKeyStore(createMemoryStorage(), { secure: false });
  await store.set('openrouter', '  sk-test-key  ');
  equal(await store.get('openrouter'), 'sk-test-key', 'trimmed storage');
  assert(await store.has('openrouter'), 'has');
  const names = await store.names();
  assert(names.includes('openrouter'), 'names');
  await store.remove('openrouter');
  assert(!(await store.has('openrouter')), 'remove');
  return 'local fallback backend';
});

await checkAsync('agent system prompt honours privacy facts', async () => {
  const { buildSystemPrompt } = await load('core/agent.js');
  const local = buildSystemPrompt({ mode: 'direct', memory: [{ text: 'Prefers TypeScript' }] });
  assert(local.includes('Prefers TypeScript'), 'memory fact included');
  assert(local.includes('no workspace or shell tools'), 'direct mode is explicit');
  const remote = buildSystemPrompt({ mode: 'remote', memory: [] });
  assert(remote.includes('Ultron desktop'), 'remote mode context');
  return 'direct + remote prompts';
});

await checkAsync('sqlite adapter', async () => {
  const sqlite = await load('core/sqlite.js');
  assert(sqlite.SCHEMA.join(' ').includes('CREATE TABLE IF NOT EXISTS kv'), 'kv schema');
  assert(sqlite.SCHEMA.join(' ').includes('CREATE INDEX'), 'key index');
  assert(sqlite.SQL.upsert.includes('ON CONFLICT'), 'upsert is conflict safe');

  const store = new Map();
  const meta = new Map();
  const fake = {
    async execute() { return {}; },
    async query(sql, params = []) {
      if (/^SELECT value FROM kv/.test(sql)) return { values: store.has(params[0]) ? [{ value: store.get(params[0]) }] : [] };
      if (/^SELECT key FROM kv/.test(sql)) return { values: [...store.keys()].sort().map((key) => ({ key })) };
      if (/COUNT\(\*\)/.test(sql)) return { values: [{ count: store.size }] };
      if (/page_count/.test(sql)) return { values: [{ page_count: 2 }] };
      if (/page_size/.test(sql)) return { values: [{ page_size: 4096 }] };
      if (/^SELECT value FROM meta/.test(sql)) return { values: meta.has(params[0]) ? [{ value: meta.get(params[0]) }] : [] };
      return { values: [] };
    },
    async run(sql, params = []) {
      if (/^INSERT INTO kv/.test(sql)) store.set(params[0], params[1]);
      else if (/^INSERT OR IGNORE INTO kv/.test(sql)) { if (!store.has(params[0])) store.set(params[0], params[1]); }
      else if (/^DELETE FROM kv/.test(sql)) store.delete(params[0]);
      else if (/^INSERT INTO meta/.test(sql)) meta.set(params[0], params[1]);
      return { changes: { changes: 1 } };
    },
  };
  const adapter = sqlite.createSqliteAdapter({ db: fake, database: 'ultron' });
  equal(adapter.backend, 'sqlite', 'backend name');
  await adapter.set('settings', '{\"theme\":\"dark\"}');
  equal(await adapter.get('settings'), '{\"theme\":\"dark\"}', 'sqlite get');
  equal((await adapter.keys())[0], 'settings', 'sqlite keys');
  await adapter.remove('settings');
  equal(await adapter.get('settings'), null, 'sqlite remove');

  const legacy = {
    async keys() { return ['sessions.index', 'settings']; },
    async get(key) { return key === 'settings' ? '{\"mode\":\"direct\"}' : '[]'; },
  };
  const first = await adapter.migrate(legacy);
  assert(first.migrated && first.count === 2, 'first migration copies both keys');
  equal(JSON.parse(await adapter.get('settings')).mode, 'direct', 'migrated value');
  const second = await adapter.migrate(legacy);
  assert(!second.migrated && second.count === 0, 'migration runs once');
  const stats = await adapter.stats();
  equal(stats.backend, 'sqlite', 'stats backend');
  equal(stats.keys, 2, 'stats key count');
  equal(stats.bytes, 8192, 'stats size');
  await adapter.vacuum();

  // The storage wrapper must JSON-encode through the SQLite adapter.
  const { createStorage } = await load('core/storage.js');
  const wrapped = createStorage(adapter);
  equal(wrapped.backend, 'sqlite', 'wrapped backend');
  await wrapped.set('object', { a: [1, 2] });
  equal((await wrapped.get('object')).a[1], 2, 'json round trip');
  const info = await wrapped.info();
  equal(info.backend, 'sqlite', 'storage info');
  return 'schema, upsert, migration, stats, vacuum';
});

await checkAsync('storage round trip', async () => {
  const { createStorage, createMemoryStorage, getStorage } = await load('core/storage.js');
  const storage = createStorage(createMemoryStorage());
  await storage.set('thing', { a: 1 });
  equal((await storage.get('thing')).a, 1, 'object round trip');
  assert((await storage.keys()).includes('thing'), 'keys');
  await storage.remove('thing');
  equal(await storage.get('thing', 'fallback'), 'fallback', 'default');
  // In a browser the auto adapter uses localStorage; in Node it must at least
  // resolve without throwing instead of crashing the app.
  const auto = await getStorage();
  assert(auto && typeof auto.get === 'function', 'auto adapter resolves');
  return 'memory + auto adapter';
});

/* ------------------------------------------------------------- report */

const failed = results.filter((result) => !result.ok);
for (const result of results) {
  const status = result.ok ? 'PASS' : 'FAIL';
  console.log(`${status}  ${result.name.padEnd(40)} ${result.detail}`);
}
console.log('-'.repeat(78));
console.log(`${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
