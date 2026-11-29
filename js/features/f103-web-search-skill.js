'use strict';
// F103 Web search skill: the default web-search skill for every chat.
//
// Ultron already had a `websearch` tool (F022); this feature promotes it to a
// default skill the agent always has, and connects it to the live browser that
// sits in the side panel: the very search the model ran opens in the real
// browser, so the user watches the page instead of a list of links.
//
// The skill is a capability of the app, not a hand-written SKILL.md: F045 keeps
// loading skills from disk only, and the catalogue still points at real
// upstream packs. Every endpoint the skill names is a real one.

const SEARCH_ENGINE = 'DuckDuckGo';
const SEARCH_URL = 'https://duckduckgo.com/?q=';

function searchPageUrl(query) {
  return `${SEARCH_URL}${encodeURIComponent(String(query || '').trim())}`;
}

/* Search the live web and hand the page to the side-panel browser. */
async function searchWeb(ctx, args = {}) {
  const query = String(args.query || '').trim();
  if (!query) return { status: 'error', code: 'EEMPTY', detail: 'query is required' };
  const res = await ctx.invoke('F022', 'toolWebSearch', {
    query,
    maxResults: args.maxResults,
    provider: args.provider,
    offline: args.offline,
  });
  const results = (res && res.results) || [];
  // Show the live search page: it is the same query, in the same browser the
  // user can keep browsing from.
  const url = args.open === false ? '' : searchPageUrl(query);
  ctx.store('web-search').set('last', { query, url, results, at: Date.now() });
  ctx.emit('web:open', { query, url, results: results.slice(0, 10), count: results.length });
  return {
    status: 'ok',
    query,
    url,
    results,
    count: results.length,
    simulated: Boolean(res && res.simulated),
  };
}

/* The default skill descriptor: shown in Customize → Skills and offered from
 * the composer's skill menu. It tells the model how to use the live search and
 * where the user can follow it. */
function defaultSkill(ctx) {
  return {
    status: 'ok',
    skill: {
      name: 'web-search',
      label: 'Web search',
      description: 'Search the live web; the same search opens in the side-panel browser.',
      builtIn: true,
      tool: 'websearch',
      body: [
        '# Web search',
        '',
        `Use the \`websearch\` tool whenever the answer depends on current information`,
        '(news, versions, prices, documentation, live status).',
        '',
        `The tool queries ${SEARCH_ENGINE} and returns titles, URLs and snippets.`,
        'The same search opens live in the side-panel browser, so the user can read the',
        'page while you work.',
        '',
        'Rules:',
        '- Search first, then answer; do not guess at facts that change.',
        '- Cite the URL you used so the user can open it again.',
        '- Use `webfetch` to read a page when its snippet is not enough.',
        '- Say plainly when a search returned nothing useful.',
      ].join('\n'),
    },
  };
}

/* The last search the agent ran, so the UI can show it again later. */
function lastSearch(ctx) {
  return { status: 'ok', search: ctx.store('web-search').get('last', null) };
}

module.exports = {
  id: 'F103',
  name: 'Web search skill',
  part: 3,
  description: 'Default web-search skill: live search results plus the same search opened in the side-panel browser.',
  functions: ['searchWeb', 'defaultSkill'],
  actions: { searchWeb, defaultSkill, lastSearch, searchPageUrl },
  async selftest(ctx) {
    const skill = defaultSkill(ctx).skill;
    const page = searchPageUrl('ultron web search');
    const searched = await searchWeb(ctx, { query: 'ultron web search', offline: true, maxResults: 2, open: false });
    return {
      ok: skill.name === 'web-search' && skill.builtIn === true && skill.body.includes('websearch')
        && page.startsWith('https://duckduckgo.com/?q=') && searched.status === 'ok' && searched.count >= 1,
      detail: `skill=${skill.name} page=${page.slice(0, 40)} results=${searched.count}`,
    };
  },
};
