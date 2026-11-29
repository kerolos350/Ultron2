'use strict';
// F061 Notifications: Electron desktop notifications with event fallback and history.
function notify(ctx, args = {}) {
  const title = String(args.title || 'Ultron');
  const body = String(args.body || args.message || '');
  const enabled = ctx.settings().get('notifications', true);
  const notification = { id: `note-${Date.now()}`, title, body, at: new Date().toISOString(), shown: false, native: false };

  if (enabled) {
    try {
      const { Notification } = require('electron');
      if (Notification && Notification.isSupported && Notification.isSupported()) {
        new Notification({ title, body, silent: Boolean(args.silent) }).show();
        notification.shown = true;
        notification.native = true;
      }
    } catch {
      notification.native = false;
    }
  }
  if (!notification.shown) {
    notification.shown = enabled;
    ctx.emit('notification', notification);
  }

  const history = ctx.store('notifications').get('history', []);
  history.unshift(notification);
  ctx.store('notifications').set('history', history.slice(0, 100));
  return { status: 'ok', ...notification, enabled };
}

function listNotifications(ctx) {
  return { status: 'ok', notifications: ctx.store('notifications').get('history', []) };
}

function clearNotifications(ctx) {
  ctx.store('notifications').set('history', []);
  ctx.emit('notification:cleared', {});
  return { status: 'ok', cleared: true };
}

function setNotifications(ctx, args = {}) {
  ctx.settings().set('notifications', Boolean(args.enabled));
  return { status: 'ok', enabled: Boolean(args.enabled) };
}

module.exports = {
  id: 'F061',
  name: 'Notifications',
  part: 2,
  description: 'Desktop turn-complete notifications with history and an event fallback.',
  functions: ['notify'],
  actions: { notify, listNotifications, clearNotifications, setNotifications },
  async selftest(ctx) {
    clearNotifications(ctx);
    const events = [];
    const off = ctx.events.on('notification', (n) => events.push(n));
    const sent = notify(ctx, { title: 'Turn complete', body: 'Ultron finished' });
    off();
    const listed = listNotifications(ctx);
    // Delivery counts as success whether it went out as a native OS notification
    // (Electron) or through the `notification` event fallback (plain Node).
    const delivered = events.length === 1 || (sent.native && sent.shown);
    return { ok: sent.title === 'Turn complete' && listed.notifications.length === 1 && delivered, detail: `shown=${sent.shown} native=${sent.native} history=${listed.notifications.length} events=${events.length}` };
  },
};