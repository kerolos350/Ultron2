// Chat transcript: welcome state, message bubbles, streamed markdown replies,
// reasoning blocks and tool cards. Each message is keyed by id so a streaming
// reply can update one fragment instead of re-rendering the whole chat.
import { renderMarkdown } from '../core/markdown.js';
import { escapeHtml, escapeAttr, formatTime } from '../core/util.js';
import { icon, copyText, toast } from './dom.js';
import logoUrl from '../assets/Ultron.svg';

const SUGGESTIONS = {
  direct: [
    { title: 'Explain something', text: 'Explain how HTTPS works, in plain language with one analogy.', hint: 'General knowledge' },
    { title: 'Write', text: 'Draft a short, friendly email asking for a deadline extension.', hint: 'Writing help' },
    { title: 'Plan', text: 'Plan a focused four-hour study session for a difficult topic.', hint: 'Planning' },
    { title: 'Compare', text: 'Compare SQLite and PostgreSQL for a small offline-first app.', hint: 'Trade-offs' },
  ],
  remote: [
    { title: 'List my files', text: 'List the files in the workspace and summarise the project structure.', hint: 'Uses desktop tools' },
    { title: 'Run the tests', text: 'Run the test suite and summarise any failures.', hint: 'Uses desktop shell' },
    { title: 'Find TODOs', text: 'Search the workspace for TODO comments and group them by file.', hint: 'Uses grep' },
    { title: 'Explain the project', text: 'Read the README and explain what this project does in five bullets.', hint: 'Uses read' },
  ],
};

function markdownFor(message) {
  let source = String(message.content || '');
  if (message.streaming && ((source.match(/```/g) || []).length % 2 === 1)) {
    source += '\n```';
  }
  return renderMarkdown(source).html;
}

function toolArgSummary(args) {
  if (!args || typeof args !== 'object') return '';
  for (const key of ['path', 'command', 'query', 'pattern', 'url', 'description', 'text', 'name']) {
    if (args[key] != null && args[key] !== '') return String(args[key]);
  }
  const entries = Object.entries(args).slice(0, 2);
  return entries.map(([key, value]) => `${key}=${String(value).slice(0, 40)}`).join(' ');
}

function toolOutput(tool) {
  if (tool.output != null) {
    const text = typeof tool.output === 'string' ? tool.output : JSON.stringify(tool.output, null, 2);
    return String(text).slice(0, 24000);
  }
  if (tool.args) return JSON.stringify(tool.args, null, 2);
  return '';
}

function toolsHtml(tools = []) {
  return tools.map((tool) => {
    const status = tool.status === 'error' ? 'error' : tool.status === 'ok' ? 'ok' : 'running';
    const label = status === 'running' ? 'running' : status;
    const body = toolOutput(tool);
    return `<details class="tool-card" ${status === 'running' ? 'open' : ''}>
      <summary>
        <span class="tool-dot ${status}"></span>
        <span class="tool-name">${escapeHtml(tool.name || 'tool')}</span>
        <span class="tool-arg">${escapeHtml(toolArgSummary(tool.args))}</span>
        <span class="tool-state">${escapeHtml(label)}</span>
      </summary>
      ${body ? `<pre>${escapeHtml(body)}</pre>` : ''}
    </details>`;
  }).join('');
}

function attachmentsHtml(attachments = []) {
  if (!attachments.length) return '';
  const images = attachments.filter((item) => item.kind === 'image' && item.dataUrl);
  const files = attachments.filter((item) => item.kind !== 'image');
  return `<div class="attach-grid">
    ${files.map((file) => `<span class="attach-file">${icon('file', 13)}${escapeHtml(file.name || 'file')}</span>`).join('')}
    ${images.map((image) => `<img class="attach-thumb" src="${escapeAttr(image.dataUrl)}" alt="${escapeAttr(image.name || 'attachment')}" />`).join('')}
  </div>`;
}

function assistantActions(message) {
  if (message.streaming) return '';
  if (!String(message.content || '').trim()) return '';
  return `<div class="msg-actions" data-actions>
    <button type="button" data-msg-action="copy">Copy</button>
    <button type="button" data-msg-action="regenerate">Regenerate</button>
  </div>`;
}

function assistantHead(message) {
  const model = message.model ? `<span class="model-badge">${escapeHtml(message.model)}</span>` : '';
  const usage = message.usageLabel ? `<span class="model-badge">${escapeHtml(message.usageLabel)}</span>` : '';
  return `<div class="assistant-head">
    <span class="avatar">U</span>
    <span class="assistant-name">Ultron</span>
    ${model}${usage}
  </div>`;
}

function nodeHtml(message) {
  if (message.role === 'user') {
    const content = String(message.content || '');
    return `${attachmentsHtml(message.attachments)}
      ${content ? `<div class="bubble">${escapeHtml(content)}</div>` : ''}
      <div class="msg-meta">${formatTime(message.createdAt)}${message.queued ? ' · queued' : ''}</div>`;
  }
  if (message.role === 'system') {
    return `<div class="system-note ${message.error ? 'error' : message.ok ? 'ok' : ''}">${escapeHtml(message.content)}</div>`;
  }
  const tools = message.tools && message.tools.length ? `<div class="msg-tools" data-tools>${toolsHtml(message.tools)}</div>` : '<div class="msg-tools" data-tools hidden></div>';
  const reasoning = message.reasoning
    ? `<details class="reasoning" data-reasoning><summary>Reasoning</summary><div class="reasoning-body">${escapeHtml(message.reasoning)}</div></details>`
    : '<details class="reasoning" data-reasoning hidden><summary>Reasoning</summary><div class="reasoning-body"></div></details>';
  const typing = message.streaming && !String(message.content || '').trim()
    ? `<div class="typing" data-typing><i></i><i></i><i></i><span class="small muted">${escapeHtml(message.statusText || 'Thinking…')}</span></div>`
    : '<div class="typing" data-typing hidden></div>';
  return `${assistantHead(message)}
    ${tools}
    ${reasoning}
    <div class="md" data-md>${markdownFor(message)}</div>
    ${typing}
    ${assistantActions(message)}`;
}

function welcomeHtml(welcome) {
  const remote = welcome.mode === 'remote';
  const suggestions = SUGGESTIONS[remote ? 'remote' : 'direct'];
  let lede = 'Ask anything. Replies are generated with the model you pick.';
  if (remote) {
    lede = welcome.remoteName
      ? `Connected to ${welcome.remoteName}. Replies can use the tools your desktop allows.`
      : 'Pair with your Ultron desktop to use its models, workspace and tools from this phone.';
  } else if (!welcome.ready) {
    lede = 'Add a provider key, or pair a desktop to use its tools. Everything you type stays on this device until you send it.';
  }
  const hints = remote
    ? 'Tool calls follow <code>Settings → Connection</code>. Saved chats stay on this phone unless you keep them on the desktop.'
    : 'History stays on this phone. Direct mode has no workspace or shell tools.';
  return `<div class="welcome">
    <div class="welcome-mark"><img src="${logoUrl}" alt="" /></div>
    <h1>${remote && welcome.remoteName ? `Connected to ${escapeHtml(welcome.remoteName)}` : 'Ultron'}</h1>
    <p>${escapeHtml(lede)}</p>
    <div class="suggestion-grid">
      ${suggestions.map((item) => `<button type="button" class="suggestion" data-suggestion="${escapeAttr(item.text)}">
        <strong>${escapeHtml(item.title)}</strong>
        <span>${escapeHtml(item.hint)}</span>
      </button>`).join('')}
    </div>
    <div class="welcome-hints">${hints}</div>
  </div>`;
}

export function createTranscript({ root, onAction = () => {} } = {}) {
  const inner = document.createElement('div');
  inner.className = 'chat-inner';
  root.replaceChildren(inner);

  let messages = [];
  let welcome = { mode: 'direct', model: '', remoteName: '', ready: false };
  let stick = true;

  root.addEventListener('scroll', () => {
    const gap = root.scrollHeight - root.scrollTop - root.clientHeight;
    stick = gap < 64;
  }, { passive: true });

  root.addEventListener('click', async (event) => {
    const copy = event.target.closest('.md-copy');
    if (copy) {
      const code = copy.closest('.md-code')?.querySelector('pre code')?.textContent || '';
      const ok = await copyText(code);
      toast(ok ? 'Code copied' : 'Could not copy', ok ? 'success' : 'error', 1800);
      return;
    }
    const action = event.target.closest('[data-msg-action]');
    if (action) {
      const id = action.closest('[data-mid]')?.dataset.mid || '';
      onAction({ type: action.dataset.msgAction, id });
      return;
    }
    const suggestion = event.target.closest('[data-suggestion]');
    if (suggestion) {
      onAction({ type: 'suggestion', text: suggestion.dataset.suggestion || '' });
    }
  });

  function nodeFor(message) {
    const node = document.createElement('div');
    node.className = `msg ${message.role}`;
    node.dataset.mid = message.id;
    node.innerHTML = nodeHtml(message);
    return node;
  }

  function findNode(id) {
    return inner.querySelector(`[data-mid="${CSS.escape(String(id))}"]`);
  }

  function findMessage(id) {
    return messages.find((message) => message.id === id) || null;
  }

  function syncAssistant(node, message) {
    if (!node || !message || message.role !== 'assistant') return;
    const head = node.querySelector('.assistant-head');
    if (head) head.outerHTML = assistantHead(message);
    const tools = node.querySelector('[data-tools]');
    if (tools) {
      if (message.tools && message.tools.length) {
        tools.hidden = false;
        tools.innerHTML = toolsHtml(message.tools);
      } else {
        tools.hidden = true;
      }
    }
    const reasoning = node.querySelector('[data-reasoning]');
    if (reasoning) {
      if (message.reasoning) {
        reasoning.hidden = false;
        const body = reasoning.querySelector('.reasoning-body');
        if (body) body.textContent = message.reasoning;
      } else {
        reasoning.hidden = true;
      }
    }
    const md = node.querySelector('[data-md]');
    if (md) {
      const html = markdownFor(message);
      md.innerHTML = html + (message.streaming && message.content ? '<span class="cursor"></span>' : '');
    }
    const typing = node.querySelector('[data-typing]');
    if (typing) {
      const show = Boolean(message.streaming) && !String(message.content || '').trim();
      typing.hidden = !show;
      if (show) {
        const label = typing.querySelector('span');
        if (label) label.textContent = message.statusText || 'Thinking…';
      }
    }
    const actions = node.querySelector('[data-actions]');
    const wanted = assistantActions(message);
    if (wanted && !actions) {
      node.insertAdjacentHTML('beforeend', wanted);
    } else if (!wanted && actions) {
      actions.remove();
    } else if (wanted && actions) {
      actions.outerHTML = wanted;
    }
  }

  function render() {
    inner.innerHTML = messages.length ? '' : welcomeHtml(welcome);
    for (const message of messages) inner.appendChild(nodeFor(message));
  }

  function reRenderNode(message) {
    const node = findNode(message.id);
    const next = nodeFor(message);
    if (node) node.replaceWith(next);
    else inner.appendChild(next);
  }

  return {
    setWelcome(patch = {}) {
      welcome = { ...welcome, ...patch };
      if (!messages.length) render();
    },
    setMessages(list = []) {
      // Copy: callers pass their live session array, and the transcript must not
      // mutate it (or alias it) when appending streamed messages.
      messages = Array.isArray(list) ? list.slice() : [];
      render();
    },
    getMessages() {
      return messages;
    },
    append(message) {
      if (!message || !message.id) return;
      messages.push(message);
      // The welcome state is only ever present while the chat is empty.
      if (inner.querySelector('.welcome')) inner.innerHTML = '';
      inner.appendChild(nodeFor(message));
      if (stick) this.scrollToBottom();
    },
    update(message) {
      if (!message) return;
      const index = messages.findIndex((item) => item.id === message.id);
      if (index >= 0) messages[index] = message;
      reRenderNode(message);
      if (stick) this.scrollToBottom();
    },
    remove(id) {
      messages = messages.filter((message) => message.id !== id);
      findNode(id)?.remove();
      if (!messages.length) render();
    },
    setContent(id, content, streaming = true) {
      const message = findMessage(id);
      if (!message) return;
      message.content = content;
      message.streaming = streaming;
      syncAssistant(findNode(id), message);
      if (stick) this.scrollToBottom();
    },
    setReasoning(id, reasoning) {
      const message = findMessage(id);
      if (!message) return;
      message.reasoning = reasoning;
      syncAssistant(findNode(id), message);
    },
    setTools(id, tools) {
      const message = findMessage(id);
      if (!message) return;
      message.tools = tools;
      syncAssistant(findNode(id), message);
      if (stick) this.scrollToBottom();
    },
    setStatus(id, text) {
      const message = findMessage(id);
      if (!message) return;
      message.statusText = text;
      syncAssistant(findNode(id), message);
    },
    isAtBottom() {
      return stick;
    },
    scrollToBottom(force = false) {
      if (force) stick = true;
      if (!stick) return;
      requestAnimationFrame(() => {
        root.scrollTop = root.scrollHeight;
      });
    },
    clear() {
      messages = [];
      render();
      stick = true;
    },
  };
}
