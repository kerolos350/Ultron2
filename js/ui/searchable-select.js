'use strict';
// Ultron — searchable select.
//
// Wraps a native <select> so it behaves like Claude Code's model selector:
// a clickable pill with a type-ahead list, keyboard navigation, and the
// original select is kept in sync (value + `change` event) so existing
// `onchange` handlers keep working. No Electron APIs — pure DOM shell code.
//
// Usage:
//   new SearchableSelect(selectEl, { placeholder: 'Choose…' });
//
// API:
//   .value()        → current value
//   .setValue(v)    → set value, sync native select, fire change
//   .destroy()      → remove the custom UI, show the native select again

class SearchableSelect {
  constructor(select, options = {}) {
    this.select = select;
    this.options = {
      placeholder: options.placeholder || 'Select…',
      width: options.width,
      ...options,
    };
    this.open = false;
    this.index = -1;
    this.query = '';
    this.items = []; // {value, label, selected, disabled}
    this.wrap = null;
    this.button = null;
    this.list = null;
    this.input = null;
    this._bound = {};
    this.init();
  }

  init() {
    const select = this.select;
    select.style.display = 'none';
    select.setAttribute('aria-hidden', 'true');

    this.wrap = document.createElement('div');
    this.wrap.className = 'u-searchable-select';
    if (this.options.width) this.wrap.style.width = this.options.width;
    select.parentNode.insertBefore(this.wrap, select.nextSibling);

    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'u-searchable-btn';
    this.button.setAttribute('role', 'combobox');
    this.button.setAttribute('aria-expanded', 'false');
    this.button.setAttribute('aria-haspopup', 'listbox');
    this.button.setAttribute('aria-label', this.options.placeholder || 'Select');
    this.button.innerHTML = `
      <span class="u-searchable-value">${this.options.placeholder}</span>
      <span class="u-searchable-caret">▾</span>
    `;
    this.wrap.appendChild(this.button);

    this.list = document.createElement('div');
    this.list.className = 'u-searchable-list';
    this.list.setAttribute('role', 'listbox');
    this.list.hidden = true;
    document.body.appendChild(this.list);

    // The menu escapes top-bar overflow and stacking contexts while remaining
    // anchored to the selector's viewport position.
    this._bound.reposition = () => this.positionList();
    this._bound.resize = () => { if (this.open) this.positionList(); };
    this._bound.scroll = () => { if (this.open) this.positionList(); };
    this._bound.listClick = (e) => {
      const option = e.target.closest('[data-index]');
      if (option) this.pick(Number(option.dataset.index));
    };

    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.className = 'u-searchable-input';
    this.input.setAttribute('autocomplete', 'off');
    this.input.setAttribute('role', 'searchbox');
    this.input.placeholder = this.options.placeholder;
    this.list.appendChild(this.input);

    this.itemsEl = document.createElement('div');
    this.itemsEl.className = 'u-searchable-items';
    this.list.appendChild(this.itemsEl);

    this.refreshItems();
    this.syncLabel();

    this._bound.click = () => this.toggle();
    this._bound.input = (e) => this.filter(e.target.value);
    this._bound.keydown = (e) => this.onKeydown(e);
    this._bound.outer = (e) => {
      if (this.wrap && !this.wrap.contains(e.target) && !this.list.contains(e.target)) this.close();
    };

    this.button.addEventListener('click', this._bound.click);
    this.list.addEventListener('click', this._bound.listClick);
    this.input.addEventListener('input', this._bound.input);
    this.input.addEventListener('keydown', this._bound.keydown);
    document.addEventListener('click', this._bound.outer);
    window.addEventListener('resize', this._bound.resize);
    window.addEventListener('scroll', this._bound.scroll, true);

    // Keep in sync if the native select is changed externally.
    this.select.addEventListener('change', () => {
      this.refreshItems();
      this.syncLabel();
    });
  }

  refreshItems() {
    const select = this.select;
    this.items = [...select.options].map((opt) => ({
      value: opt.value,
      label: opt.label || opt.text,
      selected: opt.selected,
      disabled: opt.disabled,
      // <optgroup> becomes a visible section heading in the list.
      group: opt.parentElement && opt.parentElement.tagName === 'OPTGROUP' ? opt.parentElement.label : '',
    }));
    if (!this.items.some((i) => i.selected) && this.items.length) {
      this.items[0].selected = true;
      select.value = this.items[0].value;
    }
    this.renderList();
  }

  renderList() {
    const selectedValue = this.value();
    let lastGroup = '';
    this.itemsEl.innerHTML = this.items.map((item, i) => {
      const active = item.selected || item.value === selectedValue;
      const highlight = i === this.index && this.open && !this.query;
      const heading = item.group && item.group !== lastGroup
        ? `<div class="u-searchable-group">${this.escape(item.group)}</div>`
        : '';
      lastGroup = item.group || lastGroup;
      return heading + `<div role="option" data-index="${i}" class="u-searchable-item${
        active ? ' u-searchable-item-selected' : ''
      }${highlight ? ' u-searchable-item-highlight' : ''}"${
        item.disabled ? ' aria-disabled="true"' : ''
      }>${this.escape(item.label)}</div>`;
    }).join('');
    this.input.value = this.query;
    if (this.open) this.input.focus();
    if (this.open && this.index >= 0) {
      const active = this.itemsEl.querySelector('.u-searchable-item-highlight') || this.itemsEl.querySelector('.u-searchable-item-selected');
      if (active) active.scrollIntoView({ block: 'nearest' });
    }
  }

  positionList() {
    if (!this.button || this.list.hidden) return;
    const rect = this.button.getBoundingClientRect();
    const gap = 4;
    const maxHeight = 280;
    const below = window.innerHeight - rect.bottom - gap;
    const above = rect.top - gap;
    const placeAbove = below < 180 && above > below;
    const height = Math.max(120, Math.min(maxHeight, placeAbove ? above : below));
    // The menu grows along the inline axis, which flips in an RTL shell: anchor
    // its trailing edge to the button's trailing edge so it opens inward.
    const rtl = (document.documentElement.dir || '').toLowerCase() === 'rtl';
    const width = Math.max(rect.width, 280);
    let left = rtl ? rect.right - width : rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    this.list.style.position = 'fixed';
    // The base rule pins both `left` and `right`; clear `right` or the shell's
    // RTL direction makes it win and the menu detaches from its field.
    this.list.style.right = 'auto';
    this.list.style.left = `${left}px`;
    this.list.style.width = `${width}px`;
    this.list.style.maxHeight = `${height}px`;
    this.list.style.top = placeAbove ? 'auto' : `${rect.bottom + gap}px`;
    this.list.style.bottom = placeAbove ? `${window.innerHeight - rect.top + gap}px` : 'auto';
    this.list.style.zIndex = '10000';
  }

  filter(query) {
    this.query = String(query || '');
    this.index = -1;
    const items = this.itemsEl.querySelectorAll('[data-index]');
    let visible = 0;
    items.forEach((el) => {
      const item = this.items[Number(el.dataset.index)];
      const query = this.query.toLowerCase();
      const match = !query || String(item.label || '').toLowerCase().includes(query) || String(item.value || '').toLowerCase().includes(query);
      el.hidden = !match;
      if (!match) return;
      visible++;
      el.classList.toggle('u-searchable-item-selected', item.value === this.value());
    });
    // Hide section headings whose models all filtered out.
    this.itemsEl.querySelectorAll('.u-searchable-group').forEach((head) => {
      let node = head.nextElementSibling;
      let any = false;
      while (node && !node.classList.contains('u-searchable-group')) {
        if (!node.hidden) { any = true; break; }
        node = node.nextElementSibling;
      }
      head.hidden = !any;
    });
    this.list.hidden = false;
    this.open = true;
    this.button.setAttribute('aria-expanded', 'true');
    this.positionList();
    const empty = this.itemsEl.querySelector('.u-searchable-empty');
    if (empty) empty.remove();
    if (visible === 0 && this.query) {
      const div = document.createElement('div');
      div.className = 'u-searchable-empty u-searchable-item';
      div.textContent = this.tr('ui.noMatches', 'No matches');
      this.itemsEl.appendChild(div);
    }
    this.input.scrollIntoView({ block: 'nearest' });
  }

  syncLabel() {
    const sel = this.select.options[this.select.selectedIndex];
    const span = this.button.querySelector('.u-searchable-value');
    let text = sel ? (sel.label || sel.text) : this.options.placeholder;
    // Show "Provider / model" on the pill, matching the composer status line.
    const group = sel && sel.parentElement && sel.parentElement.tagName === 'OPTGROUP' ? sel.parentElement.label : '';
    if (sel && group) text = `${group} / ${text}`;
    if (span) span.textContent = text;
    this.button.setAttribute('aria-label', text);
    this.button.title = text;
  }

  value() {
    return this.select.value;
  }

  setValue(v) {
    this.select.value = String(v);
    // mark selected
    [...this.select.options].forEach((o) => (o.selected = o.value === String(v)));
    this.select.dispatchEvent(new Event('change', { bubbles: true }));
    this.refreshItems();
    this.syncLabel();
    this.close();
  }

  pick(index) {
    const item = this.items[index];
    if (!item || item.disabled) return;
    this.setValue(item.value);
  }

  toggle() {
    if (this.open) return this.close();
    this.open = true;
    this.list.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.query = '';
    this.input.value = '';
    this.index = -1;
    this.renderList();
    this.positionList();
  }

  close() {
    this.open = false;
    this.list.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    this.query = '';
    this.input.value = '';
  }

  onKeydown(e) {
    if (!this.open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.toggle();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.index = Math.min(this.index + 1, this.items.length - 1);
      this.renderList();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      this.index = Math.max(this.index - 1, 0);
      this.renderList();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (this.index >= 0) this.pick(this.index);
      else this.close();
      return;
    }
    // printable chars: focus input and let `input` handler filter
  }

  destroy() {
    this.close();
    document.removeEventListener('click', this._bound.outer);
    this.button.removeEventListener('click', this._bound.click);
    this.input.removeEventListener('input', this._bound.input);
    this.input.removeEventListener('keydown', this._bound.keydown);
    if (this.wrap) this.wrap.remove();
    if (this.list) this.list.remove();
    window.removeEventListener('resize', this._bound.resize);
    window.removeEventListener('scroll', this._bound.scroll, true);
    if (this.list) this.list.removeEventListener('click', this._bound.listClick);
    this.select.style.display = '';
    this.select.removeAttribute('aria-hidden');
    this.wrap = null;
    this.button = null;
    this.list = null;
    this.input = null;
  }

  escape(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  tr(key, fallback) {
    const i = window.UltronI18n;
    return i && i.t ? i.t(key, fallback) : fallback;
  }
}

// Auto-enhance any select with data-searchable-select once the DOM is ready.
function enhanceSelect(select) {
  if (select.dataset.searchableNative === 'true') return;
  if (select.dataset.searchableEnhanced === 'true') {
    if (select.__searchable) select.__searchable.refreshItems();
    return;
  }
  select.dataset.searchableEnhanced = 'true';
  select.__searchable = new SearchableSelect(select, {
    placeholder: select.dataset.searchablePlaceholder || 'Search options…',
    width: select.dataset.searchableWidth || undefined,
  });
}

function enhanceAll(root = document) {
  if (root.matches && root.matches('select')) enhanceSelect(root);
  root.querySelectorAll && root.querySelectorAll('select:not([data-searchable-native])').forEach(enhanceSelect);
}

function watchDynamicSelects() {
  if (!document.body || window.__ultronSelectObserver) return;
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.target instanceof HTMLSelectElement && mutation.target.dataset.searchableEnhanced === 'true') {
        mutation.target.__searchable && mutation.target.__searchable.refreshItems();
      }
      for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && (node.matches('select') || node.querySelector('select'))) enhanceAll(node);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.__ultronSelectObserver = observer;
}

if (typeof document !== 'undefined') {
  const start = () => { enhanceAll(); watchDynamicSelects(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

window.UltronSearchableSelect = SearchableSelect;
window.UltronSearchableSelectEnhance = enhanceAll;
