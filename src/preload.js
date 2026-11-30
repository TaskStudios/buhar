"use strict";
// Arayuze yalnizca bu kucuk API acilir; Node'a dogrudan erisim yoktur.
// Vice'ta ipcRenderer modulun arka ucuna (src/main/backend.js) baglanir.

const { contextBridge, ipcRenderer, webFrame } = require("electron");

const EVENTS = ["job", "finished", "settings", "toast", "nav:project"];

contextBridge.exposeInMainWorld("buhar", {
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
  // Ayarlar > Gorunum > Yazi boyutu: sekmenin tamamini buyutur (medya sorgulari da buna uyar).
  zoom(factor) {
    const f = Number(factor);
    if (webFrame && f >= 0.5 && f <= 2) webFrame.setZoomFactor(f);
  },
  platform: process.platform,
});
