"use strict";
// Ayarlar, oyunlar ve surum gecmisi icin basit JSON deposu.
// Uygulama icinde %APPDATA%\Buhar klasorunu kullanir.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_SETTINGS = {
  username: "",
  steamcmdPath: "",
  // gorunum
  theme: "buhar",          // hazir tema ya da "system"
  accent: "",              // bos: temanin kendi rengi
  fontScale: 100,          // yuzde
  density: "normal",       // compact | normal | comfy
  font: "system",          // system | inter | mono
  radius: 10,              // kose yuvarlakligi (px)
  // sistem
  closeToTray: true,
  startWithWindows: false,
  startMinimized: false,
  notifications: true,
  soundOnDone: false,
  globalShortcut: "Ctrl+Alt+B",
  // guncelleme
  autoUpdate: true,
  updateToken: "",         // sifreli saklanir (bkz. secrets.js)
};

const newId = () => crypto.randomBytes(5).toString("hex");

class Store {
  constructor(dir) {
    this.dir = path.resolve(dir);
    for (const sub of ["", "logs", "scripts", "output"]) fs.mkdirSync(path.join(this.dir, sub), { recursive: true });
    this.config = this._read("config.json", { settings: {}, projects: [] });
    this.config.settings = { ...DEFAULT_SETTINGS, ...(this.config.settings || {}) };
    this.config.projects = this.config.projects || [];
    this.history = this._read("history.json", []);
    // Arac kapanirken yarim kalan kayitlari isaretle.
    let dirty = false;
    for (const e of this.history) if (e.status === "running") { e.status = "interrupted"; dirty = true; }
    if (dirty) this.saveHistory();
  }

  path(...parts) { return path.join(this.dir, ...parts); }

  _read(name, fallback) {
    try { return JSON.parse(fs.readFileSync(this.path(name), "utf8")); }
    catch { return JSON.parse(JSON.stringify(fallback)); }
  }

  _write(name, data) {
    const tmp = this.path(name + ".tmp");
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, this.path(name));
  }

  get settings() { return this.config.settings; }
  saveConfig() { this._write("config.json", this.config); }
  saveHistory() { this._write("history.json", this.history); }
  project(id) { return this.config.projects.find((p) => p.id === id) || null; }
  entry(id) { return this.history.find((e) => e.id === id) || null; }
}

module.exports = { Store, newId, DEFAULT_SETTINGS };
