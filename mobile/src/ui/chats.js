// Chat list with search, pinned section and optional desktop sessions.
import { dayLabel, escapeAttr, escapeHtml, relativeTime } from '../core/util.js';
import { icon } from './dom.js';
import logoUrl from '../assets/Ultron.svg';

function chatRow(entry, { active = false, desktop = false } = {}) {
  const title = String(entry.title || 'New chat');
  const model = entry.model ? `<span class="model-badge">${escapeHtml(entry.model)}</span>` : '';
  const pin = entry.pinned ? icon('pin', 11, 'chat-pin') : '';
  const incognito = entry.incognito ? '<span>Incognito</span>' : '';
  const count = Number(entry.count || 0);
  const meta = desktop
    ? `${count ? `${count} messages` : 'Desktop chat'}${model ? ' · ' : ''}${model}`
    : `${count ? `${count} messages` : 'Empty chat'}${model ? ' · ' : ''}${model}${incognito}`;
  const action = desktop ? 'open-remote' : 'open-chat';
  return `<div class="chat-row ${active ? 'active' : ''}">
    <button type="button" class="chat-open" data-action="${action}" data-id="${escapeAttr(entry.id)}">
      <strong>${pin}${escapeHtml(title)}</strong>
      <span>${meta}</span>
    </button>
    <span class="chat-time">${escapeHtml(relativeTime(entry.updatedAt))}</span>
    ${desktop ? '' : `<button type="button" class="chat-more" data-action="chat-row-menu" data-id="${escapeAttr(entry.id)}" aria-label="Chat actions">${icon('more', 18)}</button>`}
  </div>`;
}

function groupEntries(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const label = dayLabel(entry.updatedAt);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(entry);
  }
  return [...groups.entries()];
}

function listHtml(entries, activeId) {
  const pinned = entries.filter((entry) => entry.pinned);
  const rest = entries.filter((entry) => !entry.pinned);
  const parts = [];
  if (pinned.length) {
    parts.push('<div class="section-title">Pinned</div>');
    parts.push(`<div class="chat-list">${pinned.map((entry) => chatRow(entry, { active: entry.id === activeId })).join('')}</div>`);
  }
  for (const [label, items] of groupEntries(rest)) {
    parts.push(`<div class="section-title">${escapeHtml(label)}</div>`);
    parts.push(`<div class="chat-list">${items.map((entry) => chatRow(entry, { active: entry.id === activeId })).join('')}</div>`);
  }
  return parts.join('');
}

export function createChatsScreen({ root, onAction = () => {} } = {}) {
  root.innerHTML = `<div class="screen-inner">
    <div class="search-wrap">
      ${icon('search', 16)}
      <input class="search-input" id="chat-search" type="search" placeholder="Search chats" autocomplete="off" spellcheck="false" aria-label="Search chats" />
    </div>
    <div id="chats-body"></div>
  </div>`;

  const search = root.querySelector('#chat-search');
  const body = root.querySelector('#chats-body');

  search?.addEventListener('input', () => {
    onAction({ type: 'search', value: search.value });
  });

  return {
    render({ entries = [], activeId = '', query = '', remote = null, mode = 'direct' } = {}) {
      if (search && document.activeElement !== search) search.value = query || '';
      const hasChats = entries.length > 0;
      const remoteConnected = Boolean(remote && remote.connected);
      const remoteSessions = (remote && remote.sessions) || [];
      const remoteLoading = Boolean(remote && remote.loading);
      const remoteError = (remote && remote.error) || '';

      if (!hasChats && !remoteConnected && !query) {
        body.innerHTML = `<div class="empty-state">
          <img src="${logoUrl}" alt="" />
          <h2>No chats yet</h2>
          <p>Start a conversation, or pair your desktop to use its workspace and tools from this phone.</p>
          <button type="button" class="btn primary mt" data-action="new-chat">Start a chat</button>
        </div>`;
        return;
      }

      body.innerHTML = `
        ${hasChats ? listHtml(entries, activeId) : `<div class="empty-state"><h2>No matches</h2><p>Try a different search.</p></div>`}
        ${remoteConnected ? `
          <div class="section-title">Desktop chats ${remoteLoading ? '<span class="spinner" style="margin-left:6px"></span>' : ''}</div>
          ${remoteError ? `<p class="small muted" style="margin:0 4px 8px">${escapeHtml(remoteError)}</p>` : ''}
          ${remoteSessions.length
            ? `<div class="chat-list">${remoteSessions.map((entry) => chatRow(entry, { desktop: true })).join('')}</div>`
            : (remoteLoading ? '' : '<p class="small muted" style="margin:0 4px 8px">No desktop chats saved yet.</p>')}
          <button type="button" class="btn small ghost mt" data-action="refresh-remote">${icon('refresh', 13)} Refresh desktop chats</button>
        ` : ''}
        ${!hasChats && query ? '' : ''}
        ${mode === 'remote' && !remoteConnected ? `<p class="small muted" style="margin-top:16px">Desktop chats appear here after you pair in Settings → Connection.</p>` : ''}
      `;
    },
  };
}
