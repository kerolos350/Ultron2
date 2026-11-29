'use strict';
// F069 Sidebar and sessions UI: indexed session list with search, grouping and new-chat entry.
function sessionIndex(ctx) {
  if (!ctx.features.has('F055')) return [];
  return ctx.features.get('F055').actions.listSessions(ctx).sessions || [];
}

function groupByDay(sessions) {
  const groups = new Map();
  for (const session of sessions) {
    const day = String(session.updatedAt || '').slice(0, 10) || 'unknown';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(session);
  }
  return [...groups.entries()].map(([day, items]) => ({ day, items }));
}

function searchSessions(ctx, args = {}) {
  const query = String(args.query || '').trim().toLowerCase();
  const all = sessionIndex(ctx);
  if (!query) return all;
  return all.filter((s) => `${s.id} ${s.title || ''} ${s.model || ''}`.toLowerCase().includes(query));
}

function renderSidebar(ctx, args = {}) {
  const sessions = searchSessions(ctx, args);
  const active = args.activeId || null;
  const groups = groupByDay(sessions);
  const html = [
    '<aside class="sidebar" id="sidebar">',
    '<div class="sidebar-head"><span class="brand">Ultron</span><button class="btn-new" data-action="new-chat">New chat</button></div>',
    `<input class="session-search" id="session-search" placeholder="Search chats" value="${escapeAttr(args.query || '')}" />`,
    '<nav class="session-list" id="session-list">',
    ...groups.map((group) => [
      `<div class="session-group"><div class="session-day">${escapeAttr(group.day)}</div>`,
      ...group.items.map((s) => `<button class="session-item${s.id === active ? ' active' : ''}" data-session="${escapeAttr(s.id)}"><span class="session-title">${escapeHtml(s.title || s.id)}</span><span class="session-meta">${escapeHtml(s.model || '')} · ${s.count || 0}</span></button>`),
      '</div>',
    ].join('')),
    sessions.length ? '' : '<div class="session-empty">No chats yet</div>',
    '</nav>',
    '<div class="sidebar-foot"><button data-action="settings">Settings</button><span class="version">v' + escapeHtml(ctx.version) + '</span></div>',
    '</aside>',
  ].join('');
  return { status: 'ok', html, sessions, groups: groups.map((g) => ({ day: g.day, count: g.items.length })), count: sessions.length, active };
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeAttr(text) {
  return escapeHtml(text);
}

module.exports = {
  id: 'F069',
  name: 'Sidebar and sessions UI',
  part: 3,
  description: 'Session index rendered as a searchable, day-grouped sidebar with active and new-chat states.',
  functions: ['renderSidebar'],
  actions: { renderSidebar, searchSessions, sessionIndex, groupByDay },
  async selftest(ctx) {
    if (!ctx.features.has('F055')) return { ok: false, detail: 'F055 sessions missing' };
    const stamp = Date.now();
    ctx.features.get('F055').actions.saveSession(ctx, { id: `sidebar-a-${stamp}`, title: 'Refactor parser', messages: [{ role: 'user', content: 'refactor parser' }] });
    ctx.features.get('F055').actions.saveSession(ctx, { id: `sidebar-b-${stamp}`, title: 'Deploy checklist', messages: [{ role: 'user', content: 'deploy' }] });
    const found = searchSessions(ctx, { query: 'refactor' });
    const rendered = renderSidebar(ctx, { activeId: `sidebar-a-${stamp}` });
    ctx.features.get('F055').actions.deleteSession(ctx, { id: `sidebar-a-${stamp}` });
    ctx.features.get('F055').actions.deleteSession(ctx, { id: `sidebar-b-${stamp}` });
    return {
      ok: found.some((s) => s.id === `sidebar-a-${stamp}`) && rendered.html.includes('Refactor parser') && rendered.html.includes('session-search') && rendered.html.includes('class="session-item active"') && rendered.count >= 2,
      detail: `sessions=${rendered.count} groups=${rendered.groups.length} searchHits=${found.length} activeClass=${rendered.html.includes('session-item active')}`,
    };
  },
};