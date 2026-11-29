// The composer owns the draft, attachment chips, dictation and the send/stop
// button. Main wires attachments in and receives {text, attachments} on send.
import { escapeAttr, escapeHtml, formatBytes, isNative } from '../core/util.js';
import { speechSupported, createDictation } from '../core/voice.js';
import { haptic, icon, toast } from './dom.js';

export function createComposer({
  root,
  onSend = () => {},
  onAttach = () => {},
  onPickModel = () => {},
  onStop = () => {},
} = {}) {
  const prompt = root.querySelector('#prompt');
  const sendBtn = root.querySelector('#send-btn');
  const attachBtn = root.querySelector('[data-action="attach"]');
  const micBtn = root.querySelector('#mic-btn');
  const attachmentsHost = root.querySelector('#attachments');
  const notice = root.querySelector('#composer-notice');
  const modelHint = root.querySelector('#model-hint');
  const hintNote = root.querySelector('#hint-note');

  let attachments = [];
  let busy = false;
  let dictation = null;
  let dictating = false;
  let dictationBase = '';
  let dictationTail = '';

  const coarsePointer = (() => {
    try {
      return matchMedia('(pointer: coarse)').matches;
    } catch {
      return isNative();
    }
  })();

  if (prompt) {
    prompt.setAttribute('enterkeyhint', 'send');
    prompt.setAttribute('rows', '1');
  }

  function autosize() {
    if (!prompt) return;
    prompt.style.height = 'auto';
    prompt.style.height = `${Math.min(prompt.scrollHeight, 164)}px`;
  }

  function hasDraft() {
    return Boolean((prompt?.value || '').trim()) || attachments.length > 0;
  }

  function refreshSendState() {
    if (!sendBtn) return;
    if (busy) {
      sendBtn.disabled = false;
      sendBtn.classList.add('stopping');
      sendBtn.setAttribute('aria-label', 'Stop');
      sendBtn.innerHTML = icon('stop', 20);
      return;
    }
    sendBtn.classList.remove('stopping');
    sendBtn.setAttribute('aria-label', 'Send');
    sendBtn.innerHTML = icon('send', 21, 'send-icon');
    sendBtn.disabled = !hasDraft();
  }

  function renderAttachments() {
    if (!attachmentsHost) return;
    if (!attachments.length) {
      attachmentsHost.hidden = true;
      attachmentsHost.innerHTML = '';
      refreshSendState();
      return;
    }
    attachmentsHost.hidden = false;
    attachmentsHost.innerHTML = attachments.map((item) => {
      const isImage = item.kind === 'image' && item.dataUrl;
      const preview = isImage
        ? `<img src="${escapeAttr(item.dataUrl)}" alt="" />`
        : `<span class="file-ico">${icon('file', 18)}</span>`;
      const meta = isImage ? 'Image' : 'Text file';
      return `<div class="chip-attachment">
        ${preview}
        <span class="chip-meta">
          <strong>${escapeHtml(item.name || meta)}</strong>
          <span>${meta} · ${formatBytes(item.bytes || 0)}</span>
        </span>
        <button type="button" class="chip-remove" data-remove="${escapeAttr(item.id)}" aria-label="Remove attachment">${icon('x', 12)}</button>
      </div>`;
    }).join('');
    refreshSendState();
  }

  attachmentsHost?.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove]');
    if (!remove) return;
    attachments = attachments.filter((item) => item.id !== remove.dataset.remove);
    renderAttachments();
  });

  function submit() {
    if (busy) {
      onStop();
      return;
    }
    const text = (prompt?.value || '').trim();
    if (!text && !attachments.length) return;
    haptic('light');
    onSend({ text, attachments: attachments.slice() });
  }

  prompt?.addEventListener('input', () => {
    autosize();
    refreshSendState();
  });

  prompt?.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (coarsePointer && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    submit();
  });

  sendBtn?.addEventListener('click', submit);
  attachBtn?.addEventListener('click', async () => {
    haptic('light');
    onAttach();
  });
  modelHint?.addEventListener('click', () => {
    onPickModel();
  });

  function stopDictation() {
    if (dictation) {
      try { dictation.stop(); } catch {}
    }
    dictating = false;
    micBtn?.classList.remove('recording');
    if (dictation) {
      prompt.value = (dictationBase + dictationTail).trim();
      dictationTail = '';
      autosize();
      refreshSendState();
    }
  }

  function startDictation() {
    if (!speechSupported()) {
      toast('Dictation is not available in this WebView.', 'error');
      return;
    }
    dictationBase = prompt.value ? `${prompt.value.trimEnd()} ` : '';
    dictationTail = '';
    dictation?.abort?.();
    dictation = createDictation({
      onResult(text, final) {
        dictationTail = text;
        prompt.value = `${dictationBase}${dictationTail}`.trimStart();
        autosize();
        refreshSendState();
        if (final) haptic('light');
      },
      onEnd() {
        dictating = false;
        micBtn?.classList.remove('recording');
        dictation = null;
      },
      onError(message) {
        dictating = false;
        micBtn?.classList.remove('recording');
        toast(message || 'Dictation stopped', 'error');
      },
    });
    if (!dictation || !dictation.start()) {
      dictating = false;
      toast('Dictation could not start.', 'error');
      return;
    }
    dictating = true;
    micBtn?.classList.add('recording');
    haptic('medium');
  }

  if (micBtn) {
    if (speechSupported()) micBtn.hidden = false;
    micBtn.addEventListener('click', () => {
      if (dictating) stopDictation();
      else startDictation();
    });
  }

  autosize();
  renderAttachments();

  return {
    focus() {
      try {
        prompt?.focus({ preventScroll: true });
      } catch {}
    },
    blur() {
      prompt?.blur();
    },
    getText() {
      return prompt?.value || '';
    },
    setText(value) {
      if (!prompt) return;
      prompt.value = String(value || '');
      autosize();
      refreshSendState();
    },
    addText(value) {
      if (!prompt) return;
      const text = String(value || '');
      prompt.value = prompt.value ? `${prompt.value.trimEnd()} ${text}` : text;
      autosize();
      refreshSendState();
      prompt.focus();
    },
    clear() {
      stopDictation();
      if (prompt) prompt.value = '';
      attachments = [];
      renderAttachments();
      autosize();
      refreshSendState();
    },
    setAttachments(list = []) {
      attachments = Array.isArray(list) ? list : [];
      renderAttachments();
    },
    getAttachments() {
      return attachments.slice();
    },
    addAttachment(item) {
      if (!item) return;
      attachments.push(item);
      renderAttachments();
      autosize();
    },
    setBusy(value) {
      busy = Boolean(value);
      refreshSendState();
    },
    isBusy() {
      return busy;
    },
    setModel(label, note = '') {
      if (modelHint) modelHint.textContent = label || 'Choose a model';
      if (hintNote) hintNote.textContent = note || '';
    },
    setPlaceholder(text) {
      if (prompt) prompt.placeholder = text || 'Message Ultron…';
    },
    setNotice(text, kind = '') {
      if (!notice) return;
      if (!text) {
        notice.hidden = true;
        notice.textContent = '';
        notice.className = 'composer-notice';
        return;
      }
      notice.hidden = false;
      notice.textContent = text;
      notice.className = `composer-notice ${kind}`.trim();
    },
  };
}
