"use strict";
// The UI only gets this small API; it has no direct Node access.
// In Vice, ipcRenderer talks to the module backend (src/main/backend.js).

const { contextBridge, ipcRenderer, webFrame } = require("electron");

const EVENTS = ["job", "started", "finished", "settings", "steam", "toast", "nav:project"];

contextBridge.exposeInMainWorld("uploader", {
  async call(method, body) {
    const r = await ipcRenderer.invoke("api", method, body);
    if (r && r.error) throw new Error(r.error);
    return r ? r.data : null;
  },
  on(event, fn) {
    if (!EVENTS.includes(event)) return () => {};
    const handler = (_e, data) => fn(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
  // Settings > Appearance > Text size: zooms the whole tab (media queries follow it).
  zoom(factor) {
    const f = Number(factor);
    if (webFrame && f >= 0.5 && f <= 2) webFrame.setZoomFactor(f);
  },
  platform: process.platform,
});
