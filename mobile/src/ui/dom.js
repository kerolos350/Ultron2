// DOM helpers, inline icons, toasts and native-feeling sheets.
import { escapeHtml, isNative } from '../core/util.js';

export function $(selector, root = document) {
  return root.querySelector(selector);
}

export function $$(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

const ICONS = {
  menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="16" y2="12"/><line x1="3" y1="18" x2="20" y2="18"/>',
  back: '<polyline points="15 18 9 12 15 6"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  chats: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/><line x1="8" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="13" y2="14"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z"/>',
  send: '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="6 11 12 5 18 11"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
  attach: '<path d="M21.4 11.05l-8.49 8.49a5.5 5.5 0 0 1-7.78-7.78l8.49-8.49a3.67 3.67 0 0 1 5.19 5.19l-8.49 8.49a1.83 1.83 0 0 1-2.6-2.6l7.78-7.78"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v1a7 7 0 0 1-14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.8a5 5 0 0 1-2-4V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v1.8a5 5 0 0 1-2 4l-1.2 1.2a1 1 0 0 0-.3.7V17h-3v-4.3a1 1 0 0 0-.3-.7z"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  chevron: '<polyline points="9 18 15 12 9 6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  server: '<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2"/><path d="M18 5l3 3"/><path d="M15 8l3 3"/>',
  palette: '<circle cx="12" cy="12" r="10"/><circle cx="8" cy="9" r="1"/><circle cx="12" cy="7" r="1"/><circle cx="16" cy="9" r="1"/><circle cx="16" cy="14" r="1"/><path d="M12 22a3 3 0 0 1 0-6h2a2 2 0 0 0 0-4"/>',
  brain: '<path d="M9.5 2a3.5 3.5 0 0 0-3.5 3.5A3 3 0 0 0 3 8.5a3.2 3.2 0 0 0 .6 1.9A3.5 3.5 0 0 0 2 13.5 3.5 3.5 0 0 0 5.5 17H6a3 3 0 0 0 3 3 3 3 0 0 0 3-3V5a3 3 0 0 0-2.5-3z"/><path d="M14.5 2A3.5 3.5 0 0 1 18 5.5 3 3 0 0 1 21 8.5a3.2 3.2 0 0 1-.6 1.9 3.5 3.5 0 0 1 1.6 3.1A3.5 3.5 0 0 1 18.5 17H18a3 3 0 0 1-3 3 3 3 0 0 1-3-3V5a3 3 0 0 1 2.5-3z"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10"/><path d="M20.5 15a9 9 0 0 1-14.9 3.4L1 14"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z"/>',
  desktop: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  arrowDown: '<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="10.6" x2="15.4" y2="6.4"/><line x1="8.6" y1="13.4" x2="15.4" y2="17.6"/>',
};

export function icon(name, size = 20, className = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function toast(message, kind = 'info', ms = 3200) {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  node.textContent = String(message || '');
  host.appendChild(node);
  requestAnimationFrame(() => node.classList.add('show'));
  setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 220);
  }, ms);
}

export async function haptic(style = 'light') {
  if (!isNative()) return;
  try {
    const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics');
    if (style === 'success') await Haptics.notification({ type: NotificationType.Success });
    else if (style === 'error') await Haptics.notification({ type: NotificationType.Error });
    else await Haptics.impact({ style: style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light });
  } catch {}
}

export function escape(value) {
  return escapeHtml(value);
}

function overlay() {
  return document.getElementById('overlay');
}

let sheetState = null;

export function closeSheet(value = null) {
  const host = overlay();
  if (!host || !sheetState) return;
  const state = sheetState;
  sheetState = null;
  host.classList.remove('open');
  document.body.classList.remove('sheet-open');
  setTimeout(() => {
    if (!sheetState) {
      host.hidden = true;
      host.innerHTML = '';
    }
  }, 220);
  if (state.resolve) state.resolve(value);
}

export function isSheetOpen() {
  return Boolean(sheetState);
}

export function openSheet({ title = '', body = '', actions = '', dismissible = true, className = '', onMount = null, resolve = null }) {
  closeSheet(null);
  const host = overlay();
  if (!host) return null;
  host.hidden = false;
  host.innerHTML = `
    <div class="sheet-scrim" data-sheet-scrim="${dismissible ? 'yes' : 'no'}"></div>
    <div class="sheet ${className}" role="dialog" aria-modal="true">
      <div class="sheet-grip" aria-hidden="true"></div>
      ${title ? `<div class="sheet-head"><h2>${escapeHtml(title)}</h2><button type="button" class="icon-btn ghost" data-sheet-close aria-label="Close">${icon('x', 18)}</button></div>` : ''}
      <div class="sheet-body">${body}</div>
      ${actions ? `<div class="sheet-actions">${actions}</div>` : ''}
    </div>`;
  requestAnimationFrame(() => host.classList.add('open'));
  document.body.classList.add('sheet-open');
  const state = { resolve };
  sheetState = state;
  const scrim = host.querySelector('[data-sheet-scrim]');
  scrim?.addEventListener('click', () => {
    if (dismissible) closeSheet(null);
  });
  host.querySelector('[data-sheet-close]')?.addEventListener('click', () => closeSheet(null));
  if (onMount) onMount(host.querySelector('.sheet'), { close: closeSheet });
  return { close: closeSheet, root: host.querySelector('.sheet') };
}

export function askText({
  title,
  label = '',
  value = '',
  placeholder = '',
  type = 'text',
  description = '',
  confirmLabel = 'Save',
  required = true,
}) {
  return new Promise((resolve) => {
    openSheet({
      title,
      body: `
        ${description ? `<p class="sheet-note">${escapeHtml(description)}</p>` : ''}
        ${label ? `<label class="sheet-field"><span>${escapeHtml(label)}</span>` : '<label class="sheet-field">'}
          <input class="sheet-input" id="sheet-text" type="${escapeHtml(type)}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false" />
        </label>`,
      actions: `<button type="button" class="btn ghost" data-sheet-cancel>Cancel</button><button type="button" class="btn primary" data-sheet-confirm>${escapeHtml(confirmLabel)}</button>`,
      resolve,
      onMount: (root, sheet) => {
        const input = root.querySelector('#sheet-text');
        const confirm = () => {
          const text = input.value.trim();
          if (required && !text) {
            input.focus();
            return;
          }
          closeSheet(text);
        };
        root.querySelector('[data-sheet-confirm]')?.addEventListener('click', confirm);
        root.querySelector('[data-sheet-cancel]')?.addEventListener('click', () => closeSheet(null));
        input?.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            confirm();
          }
        });
        setTimeout(() => input?.focus(), 280);
        sheet.close = closeSheet;
      },
    });
  });
}

export function askConfirm({ title, message = '', confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    openSheet({
      title,
      body: `<p class="sheet-note">${escapeHtml(message)}</p>`,
      actions: `<button type="button" class="btn ghost" data-sheet-cancel>Cancel</button><button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-sheet-confirm>${escapeHtml(confirmLabel)}</button>`,
      resolve,
      onMount: (root) => {
        root.querySelector('[data-sheet-confirm]')?.addEventListener('click', () => closeSheet(true));
        root.querySelector('[data-sheet-cancel]')?.addEventListener('click', () => closeSheet(false));
      },
    });
  });
}

export function showMenu({ title = '', items = [] }) {
  return new Promise((resolve) => {
    const body = `<div class="menu-list">${items.map((item, index) => `
      <button type="button" class="menu-item ${item.danger ? 'danger' : ''}" data-menu-index="${index}">
        ${item.icon ? `<span class="menu-icon">${icon(item.icon, 18)}</span>` : ''}
        <span class="menu-text"><strong>${escapeHtml(item.label)}</strong>${item.description ? `<span>${escapeHtml(item.description)}</span>` : ''}</span>
        ${item.trailing ? `<span class="menu-trailing">${escapeHtml(item.trailing)}</span>` : ''}
      </button>`).join('')}</div>`;
    openSheet({
      title,
      body,
      resolve,
      onMount: (root) => {
        root.querySelectorAll('[data-menu-index]').forEach((button) => {
          button.addEventListener('click', () => {
            const item = items[Number(button.dataset.menuIndex)];
            closeSheet(item ? item.value ?? item.label : null);
          });
        });
      },
    });
  });
}

export function modelBadge(text) {
  return `<span class="model-badge">${escapeHtml(text)}</span>`;
}

export async function copyText(text) {
  const value = String(text || '');
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      return true;
    } catch {
      return false;
    }
  }
}
