// The only things the app can reach outside its own window: the key store and the
// read-along job runner in main.js. The renderer never touches the TorBox key.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('earmarkDesktop', {
  secret: {
    get: (key) => ipcRenderer.invoke('secret:get', key),
    set: (key, value) => ipcRenderer.invoke('secret:set', key, value),
    delete: (key) => ipcRenderer.invoke('secret:delete', key),
  },
  // One backup file a day in Documents/Earmark backups.
  backup: {
    save: (day, text) => ipcRenderer.invoke('backup:save', day, text),
    remove: (day) => ipcRenderer.invoke('backup:remove', day),
  },
  // Audiobooks on this computer, from a folder or files the user picks in the system's dialog.
  local: {
    pick: (kind) => ipcRenderer.invoke('local:pick', kind),
    scan: (root) => ipcRenderer.invoke('local:scan', root),
  },
  // A PNG of part of this window, for saving the year in review.
  capture: (rect) => ipcRenderer.invoke('window:capture', rect),
  // Updating the app in place. `kind` is null where it can't, e.g. when run from source.
  update: {
    kind: () => ipcRenderer.invoke('update:kind'),
    start: () => ipcRenderer.invoke('update:start'),
    cancel: () => ipcRenderer.invoke('update:cancel'),
    restart: () => ipcRenderer.invoke('update:restart'),
    onState: (cb) => { ipcRenderer.on('update:state', (_e, state) => cb(state)); },
  },
  readalong: {
    status: () => ipcRenderer.invoke('readalong:status'),
    readEpub: (hash) => ipcRenderer.invoke('readalong:readEpub', hash),
    fetchEpub: (url, hash) => ipcRenderer.invoke('readalong:fetchEpub', url, hash),
    run: (opts) => ipcRenderer.invoke('readalong:run', opts),
    cancel: () => ipcRenderer.invoke('readalong:cancel'),
    onEvent: (cb) => {
      const listener = (_e, event) => cb(event);
      ipcRenderer.on('readalong:event', listener);
      return () => ipcRenderer.removeListener('readalong:event', listener);
    },
  },
});
