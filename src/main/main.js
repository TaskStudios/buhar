"use strict";
// Buhar ana sureci: pencere, sistem tepsisi, kisayol, bildirimler, guncelleme.

const path = require("path");
const fs = require("fs");
const {
  app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, Notification,
  globalShortcut, nativeImage, safeStorage, screen,
} = require("electron");
const { Core, ApiError } = require("./core");
const { Updater } = require("./updater");

const DEV = process.argv.includes("--dev");
const START_HIDDEN = process.argv.includes("--hidden");
const ICON = path.join(__dirname, "..", "assets", "icon.ico");

if (process.platform === "win32") app.setAppUserModelId("com.buhar.app");
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(start);
}

let core, updater, win, tray;
let quitWhenDone = false;
let trayHintShown = false;

// ---- gizli bilgiler (Windows DPAPI ile sifrelenir) ------------------------
const secrets = {
  encrypt(text) {
    if (!safeStorage.isEncryptionAvailable()) return "plain:" + Buffer.from(text).toString("base64");
    return "enc:" + safeStorage.encryptString(text).toString("base64");
  },
  decrypt(value) {
    if (value.startsWith("plain:")) return Buffer.from(value.slice(6), "base64").toString();
    if (value.startsWith("enc:")) return safeStorage.decryptString(Buffer.from(value.slice(4), "base64"));
    return "";
  },
};

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

// ---- pencere ----------------------------------------------------------------
const boundsFile = () => path.join(app.getPath("userData"), "window.json");

function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    // Ekran degistiyse pencere gorunmez yerde kalmasin.
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 60;
    });
    return visible ? b : { width: b.width, height: b.height, maximized: b.maximized };
  } catch { return { width: 1240, height: 860 }; }
}

function saveBounds() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.isMaximized() ? { ...(loadBounds()), maximized: true } : { ...win.getBounds(), maximized: false };
    fs.writeFileSync(boundsFile(), JSON.stringify(b));
  } catch { /* onemli degil */ }
}

function createWindow(show) {
  const b = loadBounds();
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width || 1240, height: b.height || 860,
    minWidth: 940, minHeight: 620,
    frame: false, show: false, backgroundColor: "#0e1116", icon: ICON, title: "Buhar",
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  if (b.maximized) win.maximize();
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  win.once("ready-to-show", () => {
    applyZoom();
    if (show) win.show();
  });
  if (DEV) win.webContents.openDevTools({ mode: "detach" });

  // Dis baglantilar varsayilan tarayicida acilir; pencere baska yere gitmez.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://")) { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); }
  });

  const winState = () => send("win:state", { maximized: win.isMaximized(), focused: win.isFocused() });
  ["maximize", "unmaximize", "focus", "blur"].forEach((ev) => win.on(ev, winState));
  ["resize", "move"].forEach((ev) => win.on(ev, debounce(saveBounds, 500)));

  win.on("close", (e) => {
    if (app.isQuitting) { saveBounds(); return; }
    const s = core.store.settings;
    if (s.closeToTray || core.running()) {
      e.preventDefault();
      win.hide();
      if (core.running() && !s.closeToTray) {
        quitWhenDone = true;
        notify("Yükleme arka planda sürüyor", "Bitince Buhar kendiliğinden kapanacak.");
      } else if (!trayHintShown) {
        trayHintShown = true;
        notify("Buhar tepside çalışıyor", "Kapatmak için tepsi simgesine sağ tıkla → Çıkış.");
      }
    }
  });
}

function applyZoom() {
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor((core.store.settings.fontScale || 100) / 100);
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleWindow() {
  if (win && win.isVisible() && win.isFocused()) win.hide();
  else showWindow();
}

// ---- tepsi ------------------------------------------------------------------
function trayMenu() {
  const running = core.running();
  const projects = core.store.config.projects.slice(0, 8);
  return Menu.buildFromTemplate([
    { label: "Buhar'ı göster", click: showWindow },
    { type: "separator" },
    running
      ? { label: "Yükleme sürüyor…", enabled: false }
      : { label: "Oyunlar", enabled: projects.length > 0, submenu: projects.map((p) => ({
          label: p.name + (p.lastVersion ? `  v${p.lastVersion}` : ""),
          click: () => { showWindow(); send("nav:project", p.id); },
        })) },
    ...(running ? [{ label: "Yüklemeyi iptal et", click: () => core.cancel() }] : []),
    { label: "Steam girişi", enabled: !running, click: () => { try { core.login(); } catch (e) { notify("Steam girişi", e.message); } } },
    { type: "separator" },
    { label: "Güncellemeleri denetle", click: () => { showWindow(); send("nav:settings", "update"); updater.check(); } },
    { label: "Ayarlar", click: () => { showWindow(); send("nav:settings", "general"); } },
    { type: "separator" },
    { label: "Çıkış", click: quit },
  ]);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON));
  tray.setToolTip("Buhar");
  tray.on("click", toggleWindow);
  tray.on("right-click", () => tray.popUpContextMenu(trayMenu()));
}

async function quit() {
  if (core.running()) {
    const { response } = await dialog.showMessageBox(win && win.isVisible() ? win : undefined, {
      type: "warning", buttons: ["Yüklemeyi iptal et ve çık", "Vazgeç"], defaultId: 1, cancelId: 1,
      title: "Buhar", message: "Süren bir yükleme var", detail: "Çıkarsan steamcmd durdurulur ve yükleme yarıda kalır.",
    });
    if (response !== 0) return;
    core.cancel();
  }
  app.isQuitting = true;
  app.quit();
}

// ---- bildirim ve gorev cubugu ---------------------------------------------
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON, silent: !core.store.settings.soundOnDone });
  n.on("click", onClick || showWindow);
  n.show();
}

function onJob(snap) {
  send("job", snap);
  if (!win || win.isDestroyed()) return;
  if (snap.status === "running") {
    // Windows'ta 1'den buyuk deger "belirsiz" ilerleme cubugu gosterir.
    const known = snap.overall != null && snap.stage >= 1;
    win.setProgressBar(known ? Math.max(0.02, snap.overall / 100) : 2);
    const eta = snap.eta != null ? ` · ~${Math.max(1, Math.round(snap.eta / 60))} dk kaldı` : "";
    tray && tray.setToolTip(`Buhar — yükleniyor${known ? " %" + snap.overall : "…"}${eta}`);
  }
}

function onFinished(entry) {
  send("finished", entry);
  tray && tray.setToolTip("Buhar");
  if (win && !win.isDestroyed()) {
    if (entry.status === "failed") {
      win.setProgressBar(1, { mode: "error" });
      setTimeout(() => win && !win.isDestroyed() && win.setProgressBar(-1), 6000);
    } else win.setProgressBar(-1);
    if (!win.isFocused()) win.flashFrame(true);
  }
  const s = core.store.settings;
  const focused = win && !win.isDestroyed() && win.isVisible() && win.isFocused();
  if (s.notifications && !focused) {
    const name = `${entry.projectName} v${entry.version}`;
    if (entry.status === "success") notify(entry.preview ? "Önizleme tamam" : "Steam'e yüklendi", entry.preview ? name : `${name}${entry.buildId ? " · BuildID " + entry.buildId : ""}`);
    else if (entry.status === "failed") notify("Yükleme başarısız", `${name}\n${entry.hint || ""}`.trim());
    else if (entry.status === "cancelled") notify("Yükleme iptal edildi", name);
  } else if (s.soundOnDone) shell.beep();
  if (quitWhenDone) { app.isQuitting = true; setTimeout(() => app.quit(), 1500); }
}

// ---- sistem ayarlari ----------------------------------------------------------
let registeredShortcut = "";
function applySystemSettings() {
  const s = core.store.settings;
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: !!s.startWithWindows, args: ["--hidden"] });
  }
  if (registeredShortcut) { globalShortcut.unregister(registeredShortcut); registeredShortcut = ""; }
  if (s.globalShortcut) {
    let ok = false;
    try { ok = globalShortcut.register(s.globalShortcut, toggleWindow); } catch { ok = false; }
    if (ok) registeredShortcut = s.globalShortcut;
    else send("toast", `"${s.globalShortcut}" kısayolu kaydedilemedi; başka bir uygulama kullanıyor olabilir.`);
  }
  applyZoom();
}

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
  login: () => core.login(),
  scan: (b) => core.scan(b.projectId),
  suggest: (b) => core.suggest(b.projectId),
  log: (b) => core.log(b.id),
  importLegacy: (b) => core.importLegacy(b.dir),
  legacyCandidates: () => Core.legacyCandidates(),
  openPath: (b) => {
    const p = String(b.path || "");
    if (p && fs.existsSync(p)) shell.openPath(p);
    return { ok: true };
  },
  openDataDir: () => { shell.openPath(core.store.dir); return { ok: true }; },
  openExternal: (b) => { if (/^https:\/\//.test(b.url)) shell.openExternal(b.url); return { ok: true }; },
  pickFolder: async (b) => {
    const r = await dialog.showOpenDialog(win, { title: b.title || "Klasör seç", defaultPath: b.start || undefined, properties: ["openDirectory"] });
    return { path: r.canceled ? "" : r.filePaths[0] };
  },
  pickFile: async (b) => {
    const r = await dialog.showOpenDialog(win, {
      title: b.title || "Dosya seç", defaultPath: b.start || undefined, properties: ["openFile"],
      filters: b.exe ? [{ name: "steamcmd", extensions: ["exe", "sh"] }] : b.zip ? [{ name: "Zip", extensions: ["zip"] }] : [],
    });
    return { path: r.canceled ? "" : r.filePaths[0] };
  },
  sdkInfo: () => core.sdkInfo(),
  sdkUpdateSteamcmd: () => core.updateSteamcmd(),
  sdkInstallZip: (b) => core.installSdkZip(b.path),
  updateStatus: () => updater.status,
  updateCheck: () => updater.check(),
  updateDownload: () => updater.download(),
  updateInstall: () => updater.install(),
  quit: () => { setImmediate(quit); return { ok: true }; },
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

ipcMain.on("win", (_e, action) => {
  if (!win) return;
  if (action === "minimize") win.minimize();
  else if (action === "maximize") (win.isMaximized() ? win.unmaximize() : win.maximize());
  else if (action === "close") win.close();
  else if (action === "devtools" && DEV) win.webContents.openDevTools({ mode: "detach" });
});

// ---- baslangic ----------------------------------------------------------------
function start() {
  Menu.setApplicationMenu(null);
  core = new Core({
    dataDir: app.getPath("userData"),
    version: app.getVersion(),
    hintDirs: [path.dirname(process.execPath), process.cwd(), app.getAppPath()],
    secrets,
  });
  core.on("job", onJob);
  core.on("finished", onFinished);
  core.on("settings", (s) => {
    send("settings", s);
    applySystemSettings();
    if (s.autoUpdate && !updater.timer) updater.start();
  });

  updater = new Updater({
    getToken: () => core.updateToken(),
    isBusy: () => core.running(),
    autoDownload: () => !!core.store.settings.autoUpdate,
    send: (st) => {
      send("update", st);
      if (st.state === "ready" && (!win || !win.isVisible())) notify("Buhar güncellemesi hazır", `v${st.version} — yeniden başlatınca kurulur.`);
    },
  });

  createTray();
  const hidden = START_HIDDEN || core.store.settings.startMinimized;
  createWindow(!hidden);
  applySystemSettings();
  if (core.store.settings.autoUpdate) updater.start();
}

// Tepsiye kucultme kapaliysa pencereyi kapatmak uygulamayi kapatir.
app.on("window-all-closed", () => { if (!core.store.settings.closeToTray) app.quit(); });
app.on("before-quit", () => { app.isQuitting = true; });
app.on("will-quit", () => globalShortcut.unregisterAll());

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
