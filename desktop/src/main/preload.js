'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let nativeFileDropCallback = null;

// Capture native DOM drop inside the preload isolated world BEFORE contextBridge,
// so webUtils.getPathForFile(file) receives genuine DOM File objects (files & folders!),
// and pass plain cloned `{ paths, clientX, clientY }` safely into main world via contextBridge callback.
window.addEventListener('drop', (e) => {
  const files = e.dataTransfer?.files;
  if (!files || !files.length) return;
  const paths = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!f) continue;
    try {
      const p = webUtils?.getPathForFile ? webUtils.getPathForFile(f) : (f.path || '');
      if (p) paths.push(String(p));
    } catch {
      if (f.path) paths.push(String(f.path));
    }
  }
  if (paths.length) {
    e.preventDefault();
    if (typeof nativeFileDropCallback === 'function') {
      try {
        nativeFileDropCallback({
          paths,
          clientX: Number(e.clientX) || 0,
          clientY: Number(e.clientY) || 0,
        });
      } catch {}
    }
  }
}, true);

contextBridge.exposeInMainWorld('stationDesktop', {
  getInitPayload: () => ipcRenderer.invoke('desktop:get-init'),
  setHitRegions: (regions) => ipcRenderer.send('desktop:hit-regions', regions),
  setDragActive: (active) => ipcRenderer.send('desktop:drag-active', Boolean(active)),
  setTrackedWindow: (hwnd) => ipcRenderer.send('desktop:track-window', String(hwnd || '')),
  setDropZone: (zone) => ipcRenderer.send('desktop:set-drop-zone', zone),
  setDragEffect: (effect) => ipcRenderer.send('desktop:set-drag-effect', String(effect || 'copy')),
  sendAction: (action, payload = {}) => ipcRenderer.send('desktop:action', { action, payload }),
  inspectFilePaths: (paths) => ipcRenderer.invoke('desktop:inspect-files', Array.isArray(paths) ? paths : []),
  executeFileAction: (action, paths) => ipcRenderer.invoke('desktop:file-action', { action, paths }),
  startCarryDragOut: () => ipcRenderer.send('desktop:start-carry-drag'),
  clearCarriedFiles: () => ipcRenderer.invoke('desktop:clear-carried'),
  removeCarriedItem: (index) => ipcRenderer.invoke('desktop:remove-carried-item', Number(index)),
  onNativeFileDrop: (cb) => {
    nativeFileDropCallback = typeof cb === 'function' ? cb : null;
  },
  onStageCommand: (cb) => {
    const handler = (_ev, cmd) => cb(cmd);
    ipcRenderer.on('desktop:stage-command', handler);
    return () => ipcRenderer.removeListener('desktop:stage-command', handler);
  },
  onCursorUpdate: (cb) => {
    const handler = (_ev, pos) => cb(pos);
    ipcRenderer.on('desktop:cursor', handler);
    return () => ipcRenderer.removeListener('desktop:cursor', handler);
  },
  onEnvironmentUpdate: (cb) => {
    const handler = (_ev, env) => cb(env);
    ipcRenderer.on('desktop:environment', handler);
    return () => ipcRenderer.removeListener('desktop:environment', handler);
  },
  onTrackedRectUpdate: (cb) => {
    const handler = (_ev, data) => cb(data);
    ipcRenderer.on('desktop:tracked-rect', handler);
    return () => ipcRenderer.removeListener('desktop:tracked-rect', handler);
  },
});
