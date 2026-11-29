"use strict";
// GitHub Releases uzerinden otomatik guncelleme (electron-updater).
// Depo private ise kullanicinin Ayarlar'a girdigi okuma token'i kullanilir;
// token uygulamanin icine gomulmez.

const { app } = require("electron");
const { autoUpdater } = require("electron-updater");
const repo = require("./update-config.json");

const CHECK_EVERY = 4 * 60 * 60 * 1000; // 4 saat

class Updater {
  // opts: { getToken(), isBusy(), send(status), autoDownload() }
  constructor(opts) {
    this.opts = opts;
    this.status = { state: "idle" };
    this.timer = null;
    this.readyVersion = "";
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;

    autoUpdater.on("checking-for-update", () => this._set({ state: "checking" }));
    autoUpdater.on("update-not-available", () => this._set({ state: "latest", checkedAt: Date.now() }));
    autoUpdater.on("update-available", (info) => {
      this._set({ state: "available", version: info.version, notes: notesText(info.releaseNotes) });
      if (this.opts.autoDownload()) this.download();
    });
    autoUpdater.on("download-progress", (p) => this._set({ ...this.status, state: "downloading", percent: Math.round(p.percent || 0) }));
    autoUpdater.on("update-downloaded", (info) => {
      this.readyVersion = info.version;
      this._set({ state: "ready", version: info.version, notes: notesText(info.releaseNotes) });
    });
    autoUpdater.on("error", (err) => this._set({ state: "error", message: explain(err) }));
  }

  _set(status) {
    this.status = { ...status, privateRepo: !!repo.private };
    this.opts.send(status);
  }

  // Guncelleme yapilabilir mi? Degilse nedenini durum olarak bildirir.
  _configure() {
    if (!app.isPackaged) return this._set({ state: "dev" }), false;
    if (!repo.owner || /KULLANICI|OWNER/.test(repo.owner)) return this._set({ state: "unconfigured" }), false;
    const feed = { provider: "github", owner: repo.owner, repo: repo.repo };
    if (repo.private) {
      const token = this.opts.getToken();
      if (!token) return this._set({ state: "needToken" }), false;
      Object.assign(feed, { private: true, token });
    }
    autoUpdater.setFeedURL(feed);
    return true;
  }

  async check() {
    if (["checking", "downloading"].includes(this.status.state)) return this.status;
    if (this.status.state === "ready") return this.status;
    if (!this._configure()) return this.status;
    try { await autoUpdater.checkForUpdates(); }
    catch (err) { this._set({ state: "error", message: explain(err) }); }
    return this.status;
  }

  async download() {
    if (this.status.state !== "available") return this.status;
    this._set({ ...this.status, state: "downloading", percent: 0 });
    try { await autoUpdater.downloadUpdate(); }
    catch (err) { this._set({ state: "error", message: explain(err) }); }
    return this.status;
  }

  install() {
    if (this.status.state !== "ready") return { ok: false, error: "Hazır bir güncelleme yok." };
    if (this.opts.isBusy()) return { ok: false, error: "Yükleme sürüyor. Bitince yeniden başlatabilirsin." };
    setImmediate(() => {
      app.isQuitting = true;
      autoUpdater.quitAndInstall(true, true);
    });
    return { ok: true };
  }

  start() {
    setTimeout(() => this.check(), 8000);
    this.timer = setInterval(() => this.check(), CHECK_EVERY);
  }
}

function notesText(notes) {
  if (!notes) return "";
  if (Array.isArray(notes)) notes = notes.map((n) => n.note || "").join("\n");
  return String(notes).replace(/<[^>]+>/g, "").trim().slice(0, 2000);
}

function explain(err) {
  const msg = String((err && err.message) || err || "");
  if (/404/.test(msg)) return repo.private
    ? "Sürüm bulunamadı. Token'ın bu depoya okuma izni olduğundan ve en az bir yayımlanmış sürüm bulunduğundan emin ol."
    : "Sürüm bulunamadı. GitHub'da yayımlanmış bir sürüm olduğundan emin ol.";
  if (/401|403|Bad credentials/i.test(msg)) return "GitHub token'ı reddetti. Ayarlar'dan yeni bir token gir.";
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::/i.test(msg)) return "GitHub'a bağlanılamadı. İnternet bağlantını kontrol et.";
  return msg.split("\n")[0].slice(0, 300) || "Bilinmeyen güncelleme hatası.";
}

module.exports = { Updater };
