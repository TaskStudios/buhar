"use strict";
// Buhar'in Vice modulu arka ucu. Vice bunu ayri bir Node surecinde calistirir; arayuz
// (src/renderer) bir Vice sekmesidir. Sekme kapansa da surec ve suren yukleme devam eder.

const fs = require("fs");
const { app, ipcMain, dialog, shell, Notification } = require("electron");
const vice = require("vice");
const { Core, ApiError } = require("./core");

const core = new Core({ dataDir: vice.dataDir, version: app.getVersion() });

const send = (channel, data) => vice.ui.send(channel, data);

// ---- bildirim -----------------------------------------------------------------
// Sekmenin o an onde olup olmadigi bilinemez: acik oldukca her bitiste bildirilir.
function notify(title, body, onClick) {
  const s = core.store.settings;
  try {
    if (Notification.isSupported()) {
      const n = new Notification({ title, body, silent: !s.soundOnDone });
      if (onClick) n.on("click", onClick);
      n.show();
      return;
    }
  } catch { /* asagida vice.notify denenir */ }
  vice.notify(title, body).catch(() => {});
}

function onFinished(entry) {
  send("finished", entry);
  const s = core.store.settings;
  if (s.notifications) {
    const name = `${entry.projectName} v${entry.version}`;
    const open = () => send("nav:project", entry.projectId);
    if (entry.status === "success") notify(entry.preview ? "Önizleme tamam" : "Steam'e yüklendi", entry.preview ? name : `${name}${entry.buildId ? " · BuildID " + entry.buildId : ""}`, open);
    else if (entry.status === "failed") notify("Yükleme başarısız", `${name}\n${entry.hint || ""}`.trim(), open);
    else if (entry.status === "cancelled") notify("Yükleme iptal edildi", name, open);
  } else if (s.soundOnDone) shell.beep();
}

core.on("job", (snap) => send("job", snap));
core.on("finished", onFinished);
core.on("settings", (s) => send("settings", s));

// ---- arayuz ile iletisim ---------------------------------------------------
const METHODS = {
  state: () => core.state(),
  saveSettings: (b) => core.saveSettings(b),
  saveProject: (b) => core.saveProject(b),
  deleteProject: (b) => core.deleteProject(b),
  reorderProjects: (b) => core.reorderProjects(b),
  deleteEntry: (b) => core.deleteEntry(b),
  upload: (b) => core.upload(b),
  job: (b) => core.jobStatus(b && b.since),
  cancel: () => core.cancel(),
  // Steam girisi bir Vice terminal sekmesinde acilir; sifre Buhar'a hic ugramaz.
  login: async () => {
    const cmd = core.loginCommand();
    await vice.terminal.run({ ...cmd, title: "Steam girişi" });
    return { opened: true };
  },
  scan: (b) => core.scan(b.projectId),
  suggest: (b) => core.suggest(b.projectId),
  log: (b) => core.log(b.id),
  importLegacy: (b) => core.importLegacy(b.dir),
  legacyCandidates: () => Core.legacyCandidates(),
  standaloneData: () => core.standaloneData(),
  importStandalone: () => core.importStandalone(),
  openPath: (b) => {
    const p = String(b.path || "");
    if (p && fs.existsSync(p)) shell.openPath(p);
    return { ok: true };
  },
  openDataDir: () => { shell.openPath(core.store.dir); return { ok: true }; },
  openExternal: (b) => { if (/^https:\/\//.test(b.url)) shell.openExternal(b.url); return { ok: true }; },
  pickFolder: async (b) => {
    const r = await dialog.showOpenDialog({ title: b.title || "Klasör seç", defaultPath: b.start || undefined, properties: ["openDirectory"] });
    return { path: r.canceled ? "" : r.filePaths[0] };
  },
  pickFile: async (b) => {
    const r = await dialog.showOpenDialog({
      title: b.title || "Dosya seç", defaultPath: b.start || undefined, properties: ["openFile"],
      filters: b.exe ? [{ name: "steamcmd", extensions: ["exe", "sh"] }] : b.zip ? [{ name: "Zip", extensions: ["zip"] }] : [],
    });
    return { path: r.canceled ? "" : r.filePaths[0] };
  },
  sdkInfo: () => core.sdkInfo(),
  sdkUpdateSteamcmd: () => core.updateSteamcmd(),
  sdkInstallZip: (b) => core.installSdkZip(b.path),
};

ipcMain.handle("api", async (_e, method, body) => {
  if (!Object.prototype.hasOwnProperty.call(METHODS, method)) return { error: "Bilinmeyen işlem." };
  try {
    return { data: await METHODS[method](body || {}) };
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    return { error: "Beklenmeyen hata: " + (err && err.message) };
  }
});

// Vice modulu durdururken (kapatma, devre disi birakma, yeniden yukleme) steamcmd yarim kalmasin.
app.on("before-quit", () => core.cancel());
