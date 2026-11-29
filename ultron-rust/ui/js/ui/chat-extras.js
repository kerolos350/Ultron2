'use strict';
// Ultron — chat UI extras (shell code, not a feature module).
//
// Claude-Desktop-style message affordances layered on top of renderer.js's
// renderTimeline(): per-message hover actions (copy / read aloud / vote /
// edit / retry / timestamps), long-message "Show more", collapsed tool-run
// groups ("Ran N tool steps ›"), file card groups ("Presented N files" +
// Download all), the usage-limit Continue card, and a scroll-to-bottom
// button. All state lives in the renderer's timeline; this module only
// decorates and reports clicks back through the `actions` callbacks.

(function () {
  const votes = new Map(); // `${sessionId}:${idx}` -> 'up' | 'down'

  function $ (sel, root = document) { return root.querySelector(sel); }
  function $$ (sel, root = document) { return [...root.querySelectorAll(sel)]; }
  function esc(t) { return String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&quot;').replace(/"/g, '&quot;'); }
  function attr(t) { return esc(t).replace(/'/g, '&#39;'); }

  function relTime(at) {
    if (!at) return '';
    const diff = Date.now() - Number(at);
    if (diff < 45000) return 'just now';
    if (diff < 3600000) return `${Math.max(1, Math.round(diff / 60000))} min ago`;
    if (diff < 86400000) return `${Math.round(diff / 3600000)} h ago`;
    if (diff < 172800000) return 'yesterday';
    return `${Math.round(diff / 86400000)} days ago`;
  }

  function clampNeeded(text) {
    const t = String(text || '');
    return t.length > 1200 || t.split('\n').length > 14;
  }

  /* Turn a run of tool calls into the Claude-style one-liner, e.g.
   * "Searched the web, read 2 pages". */
  function toolRunSummary(tools) {
    const counts = {};
    for (const tool of tools) {
      const name = String((tool && tool.name) || '').toLowerCase();
      let key = 'other';
      if (/search/.test(name)) key = 'search';
      else if (/fetch|page|http/.test(name)) key = 'fetch';
      else if (/read|pdf|notebook|view/.test(name)) key = 'read';
      else if (/glob|grep|list|find/.test(name)) key = 'find';
      else if (/write|edit|patch/.test(name)) key = 'write';
      else if (/bash|shell|run|exec|command|background/.test(name)) key = 'run';
      counts[key] = (counts[key] || 0) + 1;
    }
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    const bits = [];
    if (counts.search) bits.push('Searched the web');
    if (counts.fetch) bits.push(`read ${plural(counts.fetch, 'page', 'pages')}`);
    if (counts.read) bits.push(`read ${plural(counts.read, 'file', 'files')}`);
    if (counts.find) bits.push(`searched ${plural(counts.find, 'path', 'paths')}`);
    if (counts.write) bits.push(`edited ${plural(counts.write, 'file', 'files')}`);
    if (counts.run) bits.push(`ran ${plural(counts.run, 'command', 'commands')}`);
    if (!bits.length) bits.push(plural(tools.length, 'tool step', 'tool steps'));
    return bits;
  }

  function actionBarHtml(idx, entry, side) {
    const time = entry.at ? `<span class="msg-time" title="${attr(new Date(entry.at).toLocaleString())}">${esc(relTime(entry.at))}</span>` : '';
    let buttons = `<button type="button" class="msg-act" data-act="copy" data-idx="${idx}" title="Copy" aria-label="Copy">⧉</button>`;
    if (side === 'assistant') {
      buttons += `
        <button type="button" class="msg-act" data-act="speak" data-idx="${idx}" title="Read aloud" aria-label="Read aloud">🔉</button>
        <button type="button" class="msg-act vote ${votes.get(entry.voteKey) === 'up' ? 'on' : ''}" data-act="up" data-idx="${idx}" title="Good reply" aria-label="Good reply">👍</button>
        <button type="button" class="msg-act vote ${votes.get(entry.voteKey) === 'down' ? 'on' : ''}" data-act="down" data-idx="${idx}" title="Bad reply" aria-label="Bad reply">👎</button>
        <button type="button" class="msg-act" data-act="retry" data-idx="${idx}" title="Regenerate" aria-label="Regenerate">⟳</button>`;
    } else if (side === 'user') {
      buttons += `<button type="button" class="msg-act" data-act="edit" data-idx="${idx}" title="Edit and resend" aria-label="Edit and resend">✎</button>`;
    }
    return `<div class="msg-actions">${time}${buttons}</div>`;
  }

  /* Rebuild tool/artifact groups and decorate messages. `entries` is the
     renderer's timeline; DOM children line up 1:1 with it. */
  function enhance({ host, entries, actions, sessionId }) {
    if (!host || !Array.isArray(entries) || !actions) return;

    // Map each entry to its DOM element by consuming children in order.
    const want = { user: 'message user', assistant: 'message assistant', reasoning: 'message assistant', thinking: 'message assistant', tool: 'message tool', artifact: 'message artifact-message', system: 'system-note', paused: 'system-note' };
    const matches = (el, cls) => cls.split(' ').every((c) => el.classList && el.classList.contains(c));
    const elFor = [];
    let p = 0;
    const kids = [...host.children];
    for (let i = 0; i < entries.length; i++) {
      const kind = entries[i] && entries[i].kind;
      const cls = want[kind];
      if (!cls) { elFor[i] = null; continue; }
      while (p < kids.length && !matches(kids[p], cls)) p++;
      elFor[i] = p < kids.length ? kids[p] : null;
      p++;
    }

    // 1. Group contiguous tool + artifact entries into ONE activity block
    //    ("Ran 3 tool steps · 2 files ›") like Claude's turn summaries.
    (function groupActivity() {
      const isAct = (el) => el && el.classList && el.classList.contains('message') && (el.classList.contains('tool') || el.classList.contains('artifact-message'));
      let i = 0;
      while (i < entries.length) {
        if (!isAct(elFor[i])) { i++; continue; }
        let j = i;
        const items = [];
        const idxs = [];
        while (j < entries.length && isAct(elFor[j])) {
          items.push(entries[j]);
          idxs.push({ el: elFor[j] });
          j++;
        }
        const tools = items.filter((e) => e.kind === 'tool');
        const files = items.filter((e) => e.kind === 'artifact' && e.path);
        const labelBits = toolRunSummary(tools);
        if (files.length) labelBits.push(`${files.length} file${files.length === 1 ? '' : 's'}`);
        const group = document.createElement('div');
        group.className = 'u-tool-run';
        group.innerHTML = `<details><summary><span class="tr-label">${esc(labelBits.join(', '))}</span><span class="tr-chev" aria-hidden="true">›</span></summary><div class="tr-body"></div></details>`;
        // Insert the wrapper BEFORE moving children into it: the anchor's
        // parent is #u-messages only until the messages are re-parented.
        elFor[i].parentNode.insertBefore(group, elFor[i]);
        const body = $('.tr-body', group);
        idxs.forEach((x, k) => {
          const entry = items[k];
          if (entry.kind === 'artifact' && entry.path) {
            const wrap = document.createElement('div');
            wrap.className = 'fs-card-wrap';
            wrap.appendChild(x.el);
            const dl = document.createElement('button');
            dl.type = 'button';
            dl.className = 'fs-dl';
            dl.title = 'Download file';
            dl.setAttribute('aria-label', 'Download file');
            dl.setAttribute('data-act', 'download');
            dl.setAttribute('data-path', entry.path);
            dl.textContent = '⬇';
            wrap.appendChild(dl);
            body.appendChild(wrap);
          } else {
            body.appendChild(x.el);
          }
        });
        if (files.length > 1) {
          const all = document.createElement('button');
          all.type = 'button';
          all.className = 'fs-download-all';
          all.setAttribute('data-act', 'download-all');
          all.setAttribute('data-paths', JSON.stringify(files.map((e) => e.path)));
          all.textContent = '⬇ Download all';
          body.appendChild(all);
        }
        for (let k = i; k < j; k++) elFor[k] = null; // consumed
        elFor[i] = group;
        i = j;
      }
    })();

    // 3. Hover action bars, timestamps, Show more.
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const el = elFor[i];
      if (!el || el.classList.contains('rendered-extras')) continue;
      if (entry.kind === 'user' && entry.at) {
        const bubble = $('.bubble', el);
        if (!bubble) continue;
        entry.voteKey = `${sessionId}:${i}`;
        decorateLong(bubble, entry.content, entry, i);
        bubble.insertAdjacentHTML('beforeend', actionBarHtml(i, entry, 'user'));
        el.classList.add('rendered-extras');
      } else if ((entry.kind === 'assistant' || entry.kind === 'reasoning') && entry.at) {
        const bubble = $('.bubble', el);
        if (!bubble) continue;
        entry.voteKey = `${sessionId}:${i}`;
        decorateLong(bubble, entry.content || '', entry, i);
        bubble.insertAdjacentHTML('beforeend', actionBarHtml(i, entry, 'assistant'));
        el.classList.add('rendered-extras');
      }
    }

    bind(host, entries, actions);
  }

  /* Wrap long content with a Show more/less toggle. */
  function decorateLong(bubble, text, entry, idx) {
    if (!clampNeeded(text)) return;
    entry.__clamped = entry.__clamped === undefined ? true : entry.__clamped;
    bubble.classList.toggle('msg-clamp', entry.__clamped);
    if ($('.msg-showmore', bubble.closest('.message') || bubble)) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msg-showmore';
    btn.setAttribute('data-act', 'showmore');
    btn.setAttribute('data-idx', String(idx == null ? '' : idx));
    btn.textContent = entry.__clamped ? 'Show more' : 'Show less';
    const holder = bubble.closest('.message') || bubble;
    holder.appendChild(btn);
  }

  /* Delegated click handling for every data-act control. */
  function bind(host, entries, actions) {
    if (host.__ultronExtrasHandler) host.removeEventListener('click', host.__ultronExtrasHandler);
    const handler = async (event) => {
      const act = event.target.closest('[data-act]');
      if (!act) return;
      const kind = act.getAttribute('data-act');
      const idx = Number(act.getAttribute('data-idx'));
      const entry = entries[idx];
      if (kind === 'showmore') {
        entry.__clamped = !entry.__clamped;
        const bubble = $('.bubble', act.closest('.message') || document);
        if (bubble) bubble.classList.toggle('msg-clamp', entry.__clamped);
        act.textContent = entry.__clamped ? 'Show more' : 'Show less';
        return;
      }
      if (kind === 'copy') {
        const text = entry && entry.kind === 'assistant' ? String(entry.content || '') : String((entry && entry.content) || '');
        try { await navigator.clipboard.writeText(text); act.textContent = '✓'; setTimeout(() => (act.textContent = '⧉'), 1200); } catch {}
        return;
      }
      if (kind === 'speak') {
        if (!('speechSynthesis' in window)) return;
        if (window.speechSynthesis.speaking) { window.speechSynthesis.cancel(); act.classList.remove('speaking'); return; }
        const u = new SpeechSynthesisUtterance(String((entry && entry.content) || '').slice(0, 4000));
        u.onend = () => act.classList.remove('speaking');
        act.classList.add('speaking');
        window.speechSynthesis.speak(u);
        return;
      }
      if (kind === 'up' || kind === 'down') {
        const key = entry && entry.voteKey;
        if (!key) return;
        const next = votes.get(key) === kind ? null : kind;
        if (next) votes.set(key, next); else votes.delete(key);
        const bar = act.closest('.msg-actions');
        if (bar) {
          $$('.msg-act.vote', bar).forEach((b) => b.classList.remove('on'));
          if (next) act.classList.add('on');
        }
        if (actions.vote) actions.vote(idx, next);
        return;
      }
      if (kind === 'edit') { if (actions.edit) actions.edit(idx); return; }
      if (kind === 'retry') { if (actions.retry) actions.retry(idx); return; }
      if (kind === 'continue') { if (actions.continueTurn) actions.continueTurn(idx); return; }
      if (kind === 'download') { if (actions.download) actions.download(act.getAttribute('data-path')); return; }
      if (kind === 'download-all') {
        let paths = [];
        try { paths = JSON.parse(act.getAttribute('data-paths') || '[]'); } catch {}
        if (actions.download) for (const p of paths) await actions.download(p);
        return;
      }
    };
    host.__ultronExtrasHandler = handler;
    host.addEventListener('click', handler);
  }

  /* Floating scroll-to-bottom button (bound once per scroll container). */
  function initScrollButton(scrollSel, hostSel) {
    const scroll = $(scrollSel);
    if (!scroll || scroll.__ultronSb) return;
    scroll.__ultronSb = true;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'scroll-bottom-btn';
    btn.title = 'Scroll to bottom';
    btn.setAttribute('aria-label', 'Scroll to bottom');
    btn.textContent = '↓';
    btn.hidden = true;
    btn.addEventListener('click', () => scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' }));
    (scroll.parentElement || document.body).appendChild(btn);
    const update = () => {
      const far = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 120;
      btn.hidden = !far;
    };
    scroll.addEventListener('scroll', update, { passive: true });
    const mo = new MutationObserver(update);
    const host = $(hostSel);
    if (host) mo.observe(host, { childList: true, subtree: true });
    update();
  }

  window.UltronChatExtras = { enhance, initScrollButton, relTime };
})();
