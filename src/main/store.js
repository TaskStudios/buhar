"use strict";
// Simple JSON store for settings, games and the version history, in the module's data folder.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_SETTINGS = {
  // look
  theme: "steam",          // a built-in theme or "system"
  accent: "",              // empty: the theme's own color
  fontScale: 100,          // percent
  density: "normal",       // compact | normal | comfy
  font: "system",          // system | bahnschrift | mono
  radius: 10,              // corner radius (px)
  // notifications
  notifications: true,
  soundOnDone: false,
};

// Settings that no longer mean anything here (dropped when read): leftovers of the standalone
// app, and the Steam settings that Steam Core owns now.
const OBSOLETE_SETTINGS = [
  "closeToTray", "startWithWindows", "startMinimized", "globalShortcut", "autoUpdate", "updateToken",
  "username", "steamcmdPath", "sdkHint",
];

// Theme ids used before the English rename.
const LEGACY_THEMES = { buhar: "steam", mor: "violet", orman: "forest", gece: "night", kum: "sand", acik: "light" };

const newId = () => crypto.randomBytes(5).toString("hex");

class Store {
  constructor(dir) {
    this.dir = path.resolve(dir);
    for (const sub of ["", "logs", "scripts", "output"]) fs.mkdirSync(path.join(this.dir, sub), { recursive: true });
    this.config = this._read("config.json", { settings: {}, projects: [] });
    this.config.settings = { ...DEFAULT_SETTINGS, ...(this.config.settings || {}) };
    for (const k of OBSOLETE_SETTINGS) delete this.config.settings[k];
    const s = this.config.settings;
    if (LEGACY_THEMES[s.theme]) s.theme = LEGACY_THEMES[s.theme];
    this.config.projects = this.config.projects || [];
    this.history = this._read("history.json", []);
    // Mark entries left "running" when the app stopped mid-upload.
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

module.exports = { Store, newId, DEFAULT_SETTINGS, OBSOLETE_SETTINGS, LEGACY_THEMES };
