'use strict';
// F023 Todo tool: live checklist stored per session and pushed to the UI.
function getList(ctx, sessionId) {
  const all = ctx.store('todos').get('sessions', {});
  return all[sessionId || 'default'] || [];
}

function saveList(ctx, sessionId, list) {
  const all = ctx.store('todos').get('sessions', {});
  all[sessionId || 'default'] = list;
  ctx.store('todos').set('sessions', all);
  ctx.emit('todo:updated', { sessionId: sessionId || 'default', todos: list });
  return list;
}

function toolTodo(ctx, args = {}) {
  const sessionId = args.sessionId || 'default';
  let list = getList(ctx, sessionId);
  const action = args.action || (Array.isArray(args.todos) ? 'set' : 'list');

  if (action === 'set' || Array.isArray(args.todos)) {
    list = (args.todos || []).map((todo, i) => ({
      id: todo.id || `todo-${Date.now()}-${i}`,
      content: String(todo.content || todo.text || ''),
      status: todo.status || (todo.completed ? 'completed' : 'pending'),
    }));
  } else if (action === 'add') {
    list = [...list, { id: args.id || `todo-${Date.now()}`, content: String(args.content || ''), status: args.status || 'pending' }];
  } else if (action === 'update') {
    list = list.map((t) => (t.id === args.id ? { ...t, ...(args.patch || { status: args.status, content: args.content }) } : t));
  } else if (action === 'toggle') {
    list = list.map((t) => (t.id === args.id ? { ...t, status: t.status === 'completed' ? 'pending' : 'completed' } : t));
  } else if (action === 'remove') {
    list = list.filter((t) => t.id !== args.id);
  } else if (action === 'clear') {
    list = [];
  }
  saveList(ctx, sessionId, list);
  const done = list.filter((t) => t.status === 'completed').length;
  return { status: 'ok', action, sessionId, todos: list, total: list.length, completed: done };
}

function getTodos(ctx, args = {}) {
  const list = getList(ctx, args.sessionId);
  return { status: 'ok', todos: list, total: list.length, completed: list.filter((t) => t.status === 'completed').length };
}

module.exports = {
  id: 'F023',
  name: 'Todo tool',
  part: 1,
  description: 'Session todo list with set/add/toggle/remove and UI events.',
  functions: ['toolTodo'],
  actions: { toolTodo, getTodos },
  async selftest(ctx) {
    const set = toolTodo(ctx, { sessionId: 'selftest', todos: [{ content: 'one' }, { content: 'two' }, { content: 'three' }] });
    toolTodo(ctx, { sessionId: 'selftest', action: 'toggle', id: set.todos[0].id });
    const view = getTodos(ctx, { sessionId: 'selftest' });
    toolTodo(ctx, { sessionId: 'selftest', action: 'clear' });
    return { ok: set.total === 3 && view.completed === 1 && view.todos.length === 3, detail: `total=${view.total} completed=${view.completed}` };
  },
};