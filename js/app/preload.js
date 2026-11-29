'use strict';
/* Ultron — preload bridge. Exposes a narrow, typed API to the renderer. */
const { contextBridge, ipcRenderer } = require('electron');

function invoke(id, action, args) {
  return ipcRenderer.invoke('ultron:invoke', id, action, args || {});
}

function on(type, callback) {
  const handler = (_event, message) => {
    if (type === '*' || (message && message.type === type)) callback(message);
  };
  ipcRenderer.on('ultron:event', handler);
  return true;
}

contextBridge.exposeInMainWorld('ultron', {
  invoke,
  manifest: () => ipcRenderer.invoke('ultron:manifest'),
  on,
  openExternal: (url) => ipcRenderer.invoke('ultron:open-external', url),
  window: (action) => ipcRenderer.invoke('ultron:window', action),
  notify: (args) => ipcRenderer.invoke('ultron:notify', args),
  browser: {
    float: (args) => ipcRenderer.invoke('ultron:browser', 'float', args || {}),
    inspect: (args) => ipcRenderer.invoke('ultron:browser', 'inspect', args || {}),
    closeAll: () => ipcRenderer.invoke('ultron:browser', 'close-all', {}),
  },
  providerTest: (args) => ipcRenderer.invoke('ultron:provider-test', args || {}),
  /* Production controls. Each returns { ok, value } so the settings panes can
   * render status without special-casing IPC failures. */
  updater: {
    info: () => ipcRenderer.invoke('ultron:updater', 'info', {}),
    check: (args) => ipcRenderer.invoke('ultron:updater', 'check', args || {}),
    setFeed: (url) => ipcRenderer.invoke('ultron:updater', 'setFeed', { url }),
    getFeed: () => ipcRenderer.invoke('ultron:updater', 'getFeed', {}),
    download: () => ipcRenderer.invoke('ultron:updater', 'download', {}),
    installedPath: () => ipcRenderer.invoke('ultron:updater', 'installedPath', {}),
  },
  crashes: {
    list: () => ipcRenderer.invoke('ultron:crash-reports', 'list', {}),
    get: (id) => ipcRenderer.invoke('ultron:crash-reports', 'get', { id }),
    remove: (id) => ipcRenderer.invoke('ultron:crash-reports', 'delete', { id }),
    count: () => ipcRenderer.invoke('ultron:crash-reports', 'count', {}),
  },
  health: {
    info: () => ipcRenderer.invoke('ultron:health', 'info', {}),
    start: () => ipcRenderer.invoke('ultron:health', 'start', {}),
    stop: () => ipcRenderer.invoke('ultron:health', 'stop', {}),
  },
  memory: {
    get: () => ipcRenderer.invoke('ultron:memory', 'get', {}),
    add: (text, source) => ipcRenderer.invoke('ultron:memory', 'add', { text, source }),
    update: (id, text) => ipcRenderer.invoke('ultron:memory', 'update', { id, text }),
    remove: (id) => ipcRenderer.invoke('ultron:memory', 'remove', { id }),
    clear: () => ipcRenderer.invoke('ultron:memory', 'clear', {}),
  },
  bridge: {
    info: () => ipcRenderer.invoke('ultron:bridge', 'info', {}),
    update: (args) => ipcRenderer.invoke('ultron:bridge', 'update', args || {}),
    rotateCode: () => ipcRenderer.invoke('ultron:bridge', 'rotate-code', {}),
    removeDevice: (id) => ipcRenderer.invoke('ultron:bridge', 'remove-device', { id }),
    revoke: () => ipcRenderer.invoke('ultron:bridge', 'revoke', {}),
    restart: () => ipcRenderer.invoke('ultron:bridge', 'restart', {}),
  },
  web: {
    info: () => ipcRenderer.invoke('ultron:web', 'info', {}),
    update: (args) => ipcRenderer.invoke('ultron:web', 'update', args || {}),
    start: (args) => ipcRenderer.invoke('ultron:web', 'start', args || {}),
    stop: () => ipcRenderer.invoke('ultron:web', 'stop', {}),
    restart: () => ipcRenderer.invoke('ultron:web', 'restart', {}),
  },
  openSessionWindow: (args) => ipcRenderer.invoke('ultron:open-session-window', args || {}),
  openToolWindow: (args) => ipcRenderer.invoke('ultron:open-tool-window', args || {}),
  openPath: (target) => ipcRenderer.invoke('ultron:open-path', target),
  downloadFile: (args) => ipcRenderer.invoke('ultron:download-file', args || {}),
  setTrayChats: (chats) => ipcRenderer.invoke('ultron:tray-chats', chats || []),
  chooseDirectory: (args) => ipcRenderer.invoke('ultron:choose-directory', args || {}),
  chooseFiles: (args) => ipcRenderer.invoke('ultron:choose-files', args || {}),
  defaultFolder: () => ipcRenderer.invoke('ultron:default-folder'),
  setWorkspaceRoot: (dir) => ipcRenderer.invoke('ultron:set-workspace', dir),
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  // Legacy compatibility with the original single-file UI.
  send: (channel, data) => {
    let safe = null;
    try {
      safe = data === undefined ? null : JSON.parse(JSON.stringify(data));
    } catch {
      safe = null;
    }
    ipcRenderer.send('ultron:legacy', { channel, data: safe });
  },
  onLegacy: (channel, callback) => {
    ipcRenderer.on(channel, (event, ...args) => callback(event, ...args));
  },
});