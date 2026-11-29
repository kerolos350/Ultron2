'use strict';
// F075 Todo display: checklist above the prompt fed by the todo tool state.
function todosFor(ctx, sessionId) {
  if (ctx.features.has('F023')) return ctx.features.get('F023').actions.getTodos(ctx, { sessionId }).todos;
  return [];
}

function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderTodos(ctx, args = {}) {
  const sessionId = args.sessionId || 'default';
  const todos = todosFor(ctx, sessionId);
  const done = todos.filter((t) => t.status === 'completed').length;
  const total = todos.length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  const html = total
    ? [
        `<div class="todo-panel" id="todo-panel" data-total="${total}" data-done="${done}">`,
        `<div class="todo-head"><span>Tasks</span><span class="todo-count">${done}/${total}</span></div>`,
        `<div class="todo-progress"><div class="todo-progress-bar" style="width:${percent}%"></div></div>`,
        '<ul class="todo-list">',
        ...todos.map((todo) => `<li class="todo-item status-${escapeHtml(todo.status)}" data-id="${escapeHtml(todo.id)}"><label><input type="checkbox" data-action="toggle-todo" data-id="${escapeHtml(todo.id)}"${todo.status === 'completed' ? ' checked' : ''}/><span>${escapeHtml(todo.content)}</span></label></li>`),
        '</ul></div>',
      ].join('')
    : '<div class="todo-panel empty" id="todo-panel" data-total="0" data-done="0"></div>';
  return { status: 'ok', html, todos, total, done, percent, visible: total > 0 };
}

function toggleTodo(ctx, args = {}) {
  if (!ctx.features.has('F023')) return { status: 'unavailable' };
  const result = ctx.features.get('F023').actions.toolTodo(ctx, { sessionId: args.sessionId || 'default', action: 'toggle', id: args.id });
  return { status: 'ok', ...result };
}

module.exports = {
  id: 'F075',
  name: 'Todo display',
  part: 3,
  description: 'Checklist panel with progress bar, per-item toggles and live todo state.',
  functions: ['renderTodos'],
  actions: { renderTodos, toggleTodo, todosFor },
  async selftest(ctx) {
    if (!ctx.features.has('F023')) return { ok: false, detail: 'F023 todo tool missing' };
    const sessionId = 'todo-display-selftest';
    const set = ctx.features.get('F023').actions.toolTodo(ctx, { sessionId, todos: [{ content: 'read spec' }, { content: 'write code' }, { content: 'run checks' }] });
    ctx.features.get('F023').actions.toolTodo(ctx, { sessionId, action: 'toggle', id: set.todos[0].id });
    const rendered = renderTodos(ctx, { sessionId });
    const items = (rendered.html.match(/class="todo-item/g) || []).length;
    ctx.features.get('F023').actions.toolTodo(ctx, { sessionId, action: 'clear' });
    return {
      ok: rendered.total === 3 && items === 3 && rendered.done === 1 && rendered.percent === 33 && rendered.html.includes('todo-progress-bar') && rendered.html.includes('checked'),
      detail: `total=${rendered.total} items=${items} done=${rendered.done} percent=${rendered.percent}%`,
    };
  },
};