"use strict";
// Arayuze yalnizca bu kucuk API acilir; Node ve Electron'a dogrudan erisim yoktur.

const { contextBridge, ipcRenderer } = require("electron");

const EVENTS = ["job", "finished", "settings", "update", "toast", "win:state", "nav:project", "nav:settings"];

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
  win: (action) => ipcRenderer.send("win", action),
  platform: process.platform,
});
