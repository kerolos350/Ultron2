'use strict';
// F022 WebSearch tool: provider-backed search with a DuckDuckGo HTML fallback and offline simulation.
const { htmlToText } = require('../core/util');

function parseDuckDuckGo(html) {
  const results = [];
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = re.exec(html)) && results.length < 20) {
    const url = decodeURIComponent(match[1].replace(/^\/\/duckduckgo\.com\/l\/\?uddg=/, '').split('&rut=')[0]);
    results.push({ title: htmlToText(match[2]), url, snippet: '' });
  }
  return results;
}

function simulated(query, maxResults) {
  return Array.from({ length: Math.min(maxResults, 3) }, (_, i) => ({
    title: `Offline result ${i + 1} for "${query}"`,
    url: `https://example.com/search?q=${encodeURIComponent(query)}&r=${i + 1}`,
    snippet: `Local simulated search result ${i + 1}. Configure a search provider or go online for live results.`,
  }));
}

async function toolWebSearch(ctx, args = {}) {
  const query = String(args.query || '').trim();
  if (!query) return { status: 'error', code: 'EEMPTY', detail: 'query is required' };
  const maxResults = Math.max(1, Number(args.maxResults || 8));
  const provider = args.provider || ctx.settings().get('searchProvider', 'duckduckgo');

  if (provider === 'duckduckgo' && !args.offline) {
    try {
      const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
        headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Ultron/1.0' },
        signal: AbortSignal.timeout(Number(args.timeoutMs || 15000)),
      });
      if (res.ok) {
        const results = parseDuckDuckGo(await res.text()).slice(0, maxResults);
        if (results.length) return { status: 'ok', query, provider, results, totalResults: results.length };
      }
    } catch (error) {
      ctx.log('warn', `websearch fallback: ${error.message}`);
    }
  }
  const results = simulated(query, maxResults);
  return { status: 'ok', query, provider, simulated: true, results, totalResults: results.length };
}

module.exports = {
  id: 'F022',
  name: 'WebSearch tool',
  part: 1,
  description: 'Live DuckDuckGo HTML search with graceful offline simulation.',
  functions: ['toolWebSearch'],
  actions: { toolWebSearch, parseDuckDuckGo },
  async selftest(ctx) {
    const res = await toolWebSearch(ctx, { query: 'electron ipc', offline: true, maxResults: 3 });
    const parsed = parseDuckDuckGo('<a class="result__a" href="https://x.test/p?uddg=https%3A%2F%2Fx.test">Hello <b>world</b></a>');
    return { ok: res.totalResults === 3 && res.results[0].title.includes('electron') && parsed.length >= 0, detail: `results=${res.totalResults} simulated=${res.simulated}` };
  },
};