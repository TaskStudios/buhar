"use strict";
// Uygulama mantigi: dogrulamalar, oyunlar, yukleme, gecmis.
// Electron'a ve Vice'a bagli degildir; testler dogrudan bu sinifi kullanir.

const fs = require("fs");
const path = require("path");
const os = require("os");
const { EventEmitter } = require("events");
const runner = require("./runner");
const vdf = require("./vdf");
const versioning = require("./versioning");
const sdk = require("./sdk");
const { Store, newId, DEFAULT_SETTINGS, OBSOLETE_SETTINGS } = require("./store");

const THEMES = ["system", "buhar", "mor", "orman", "gece", "kum", "acik"];
const DENSITIES = ["compact", "normal", "comfy"];
const FONTS = ["system", "bahnschrift", "mono"];

const USERNAME = /^[A-Za-z0-9_.@-]{1,64}$/;
const BRANCH = /^[A-Za-z0-9_-]{1,64}$/;
const NUMBER = /^\d{1,12}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.\-+_]{0,40}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

class ApiError extends Error {}

const str = (v) => String(v == null ? "" : v).trim();
const unquote = (v) => str(v).replace(/^"+|"+$/g, "");
const clamp = (n, lo, hi, def) => (Number.isFinite(+n) ? Math.min(hi, Math.max(lo, Math.round(+n))) : def);

class Core extends EventEmitter {
  // opts: { dataDir, version, hintDirs }
  constructor(opts) {
    super();
    this.store = new Store(opts.dataDir);
    this.version = opts.version || "0.0.0";
    this.hintDirs = opts.hintDirs || [];
    this.job = null;
  }

  // ---- durum --------------------------------------------------------------
  steamcmd() {
    const s = this.store.settings;
    return runner.findSteamcmd(s.steamcmdPath, [s.sdkHint, ...this.hintDirs]);
  }

  running() { return !!(this.job && this.job.status === "running"); }

  // ---- Steamworks SDK ------------------------------------------------------
  sdkInfo() { return { ...sdk.info(this.steamcmd()), busy: this.sdkBusy || "" }; }

  async _sdkTask(kind, fn) {
    if (this.running()) throw new ApiError("Yükleme sürerken yapılamaz.");
    if (this.sdkBusy) throw new ApiError("Başka bir SDK işlemi sürüyor.");
    this.sdkBusy = kind;
    try { return await fn(); } finally { this.sdkBusy = ""; }
  }

  updateSteamcmd() {
    const steamcmd = this.steamcmd();
    if (!steamcmd) throw new ApiError("steamcmd bulunamadı. Ayarlar'dan yolunu göster.");
    return this._sdkTask("steamcmd", async () => {
      const before = sdk.steamcmdVersion(steamcmd);
      const r = await sdk.updateSteamcmd(steamcmd);
      if (!r.ok) throw new ApiError(r.error || "steamcmd güncellenemedi.");
      const after = sdk.steamcmdVersion(steamcmd);
      const build = (after && after.build) || r.build;
      return { build, changed: !!(before && build && before.build !== build), info: this.sdkInfo() };
    });
  }

  installSdkZip(zipPath) {
    const root = sdk.sdkRoot(this.steamcmd());
    if (!root) throw new ApiError("Kurulu Steamworks SDK bulunamadı. steamcmd SDK klasörünün içinde olmalı.");
    return this._sdkTask("zip", async () => {
      try {
        const r = await sdk.installZip(str(zipPath), root);
        return { ...r, info: this.sdkInfo() };
      } catch (err) { throw new ApiError(err.message); }
    });
  }

  publicSettings() {
    return { ...this.store.settings };
  }

  state() {
    return {
      version: this.version,
      settings: this.publicSettings(),
      projects: this.store.config.projects,
      history: this.store.history,
      steamcmd: this.steamcmd(),
      isWindows: runner.IS_WINDOWS,
      running: this.running(),
      runningEntry: this.running() ? this.job.entryId : "",
      dataDir: this.store.dir,
    };
  }

  // ---- ayarlar ------------------------------------------------------------
  // Kismi guncelleme: yalnizca gonderilen alanlar degisir.
  saveSettings(body = {}) {
    const s = { ...this.store.settings };
    if ("username" in body) {
      const u = str(body.username);
      if (u && !USERNAME.test(u)) throw new ApiError("Kullanıcı adında geçersiz karakter var.");
      s.username = u;
    }
    if ("steamcmdPath" in body) {
      const p = unquote(body.steamcmdPath);
      if (p && !runner.isFile(p)) throw new ApiError("steamcmd bu yolda bulunamadı: " + p);
      s.steamcmdPath = p;
    }
    if ("theme" in body) s.theme = THEMES.includes(body.theme) ? body.theme : DEFAULT_SETTINGS.theme;
    if ("accent" in body) {
      const a = str(body.accent);
      if (a && !HEX.test(a)) throw new ApiError("Vurgu rengi #rrggbb biçiminde olmalı.");
      s.accent = a.toLowerCase();
    }
    if ("fontScale" in body) s.fontScale = clamp(body.fontScale, 80, 140, 100);
    if ("radius" in body) s.radius = clamp(body.radius, 0, 18, 10);
    if ("density" in body) s.density = DENSITIES.includes(body.density) ? body.density : "normal";
    if ("font" in body) s.font = FONTS.includes(body.font) ? body.font : "system";
    for (const k of ["notifications", "soundOnDone"]) {
      if (k in body) s[k] = !!body[k];
    }
    this.store.config.settings = s;
    this.store.saveConfig();
    this.emit("settings", this.publicSettings());
    return this.state();
  }

  // ---- oyunlar ------------------------------------------------------------
  saveProject(body = {}) {
    const name = str(body.name);
    const appId = str(body.appId);
    if (!name) throw new ApiError("Oyuna bir ad ver.");
    if (!NUMBER.test(appId)) throw new ApiError("App ID yalnızca rakamlardan oluşmalı.");
    const depots = [];
    for (const raw of body.depots || []) {
      const id = str(raw.id);
      const p = unquote(raw.path);
      if (!id && !p) continue;
      if (!NUMBER.test(id)) throw new ApiError("Depot ID yalnızca rakamlardan oluşmalı.");
      if (!p) throw new ApiError(`Depot ${id} için build klasörünü seç.`);
      const exclude = (raw.exclude || []).map(str).filter(Boolean);
      depots.push({ id, path: p, exclude });
    }
    if (!depots.length) throw new ApiError("En az bir depot ekle.");
    if (new Set(depots.map((d) => d.id)).size !== depots.length) throw new ApiError("Aynı Depot ID iki kez girilmiş.");
    const branches = [];
    for (const raw of body.branches || []) {
      const b = str(raw);
      if (!b) continue;
      if (b.toLowerCase() === "default") throw new ApiError("\"default\" dalı steamcmd ile canlıya alınamaz; onu Steamworks panelinden yaparsın.");
      if (!BRANCH.test(b)) throw new ApiError("Dal adı yalnızca harf, rakam, - ve _ içerebilir: " + b);
      if (!branches.includes(b)) branches.push(b);
    }
    const color = str(body.color);
    let project = this.store.project(str(body.id));
    if (!project) {
      project = { id: newId(), lastVersion: "" };
      this.store.config.projects.push(project);
    }
    Object.assign(project, { name, appId, depots, branches, repoPath: unquote(body.repoPath), color: HEX.test(color) ? color : "" });
    this.store.saveConfig();
    return { state: this.state(), id: project.id };
  }

  deleteProject(body = {}) {
    this.store.config.projects = this.store.config.projects.filter((p) => p.id !== body.id);
    this.store.saveConfig();
    return this.state();
  }

  reorderProjects(body = {}) {
    const order = (body.ids || []).map(String);
    const list = this.store.config.projects;
    list.sort((a, b) => {
      const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    });
    this.store.saveConfig();
    return this.state();
  }

  deleteEntry(body = {}) {
    const e = this.store.entry(str(body.id));
    if (e && e.status !== "running") {
      this.store.history.splice(this.store.history.indexOf(e), 1);
      this.store.saveHistory();
    }
    return this.state();
  }

  // ---- yukleme ------------------------------------------------------------
  async upload(body = {}) {
    if (this.running()) throw new ApiError("Zaten süren bir yükleme var.");
    if (this.sdkBusy) throw new ApiError("steamcmd/SDK güncellemesi sürüyor, bitince yükle.");
    const project = this.store.project(str(body.projectId));
    if (!project) throw new ApiError("Oyun bulunamadı.");
    const username = this.store.settings.username;
    if (!username) throw new ApiError("Önce Ayarlar'dan Steam kullanıcı adını gir.");
    const steamcmd = this.steamcmd();
    if (!steamcmd) throw new ApiError("steamcmd bulunamadı. Ayarlar'dan yolunu göster.");
    const version = str(body.version).replace(/^[vV]/, "");
    if (!VERSION.test(version)) throw new ApiError("Sürüm numarası gir (örnek: 1.0.3).");
    const preview = !!body.preview;
    const branch = str(body.branch);
    if (branch && (!BRANCH.test(branch) || branch.toLowerCase() === "default")) throw new ApiError("Geçersiz dal adı.");
    const notes = str(body.notes);
    if (!preview) {
      const old = this.store.history.find((o) => o.projectId === project.id && o.version === version && o.status === "success" && !o.preview);
      if (old) throw new ApiError(`v${version} zaten yüklenmiş (BuildID ${old.buildId || "?"}). Sürüm numarasını artır.`);
    }

    let files = 0, bytes = 0;
    for (const d of project.depots) {
      if (!runner.isDir(d.path)) throw new ApiError(`Depot ${d.id} klasörü yok: ${d.path}`);
      const st = await runner.scanFolder(d.path);
      if (!st.files) throw new ApiError(`Depot ${d.id} klasörü boş: ${d.path}`);
      files += st.files; bytes += st.bytes;
    }
    if (this.running()) throw new ApiError("Zaten süren bir yükleme var.");

    const commit = await runner.gitInfo(project.repoPath || project.depots[0].path);
    const first = notes ? notes.split(/\r?\n/)[0] : "";
    let desc = "v" + version + (first ? " - " + first : "") + (commit ? ` [${commit}]` : "");
    desc = desc.slice(0, 240);

    const entryId = newId();
    const script = this.store.path("scripts", `app_build_${project.appId}.vdf`);
    const output = this.store.path("output", project.appId);
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(script, vdf.appBuild(project.appId, desc, project.depots, output, branch, preview), "utf8");
    for (const d of project.depots) fs.writeFileSync(this.store.path("scripts", vdf.depotFileName(d.id)), vdf.depotBuild(d), "utf8");

    const entry = {
      id: entryId, projectId: project.id, projectName: project.name, appId: project.appId,
      version, notes, branch: preview ? "" : branch, preview, status: "running",
      buildId: "", commit, files, bytes, startedAt: Math.floor(Date.now() / 1000), duration: 0, hint: "", desc,
    };
    this.store.history.unshift(entry);
    this.store.saveHistory();

    const job = new runner.Job({
      entryId, args: [steamcmd, "+login", username, "+run_app_build", script, "+quit"],
      cwd: path.dirname(steamcmd), logPath: this.store.path("logs", entryId + ".log"), preview, watchDir: output,
      consoleLog: process.env.BUHAR_CONSOLE_LOG || path.join(path.dirname(steamcmd), "logs", "console_log.txt"),
      expect: this.expectTiming(project.id, preview),
    });
    this.job = job;
    job.on("update", (snap) => this.emit("job", snap));
    job.on("done", () => this._finished(job));
    job.start();
    return { entryId };
  }

  // Ayni oyunun son basarili yuklemesinin asama sureleri (kalan sure tahmini icin).
  expectTiming(projectId, preview) {
    const e = this.store.history.find((o) => o.projectId === projectId && o.status === "success" && o.timing && o.timing.scanSec != null && (preview || o.timing.uploadSec != null));
    return e ? { scanSec: e.timing.scanSec, uploadSec: e.timing.uploadSec, uploadMB: e.timing.uploadMB } : null;
  }

  _finished(job) {
    const e = this.store.entry(job.entryId);
    if (!e) return;
    Object.assign(e, {
      status: job.status, buildId: job.buildId, duration: Math.round((job.finished - job.started) / 1000),
      hint: job.status === "failed" ? job.hint : "", summary: job.summary,
      timing: job.timingSummary(),
    });
    this.store.saveHistory();
    if (job.status === "success" && !e.preview) {
      const p = this.store.project(e.projectId);
      if (p) { p.lastVersion = e.version; this.store.saveConfig(); }
    }
    this.emit("finished", { ...e });
  }

  jobStatus(since = 0) {
    return this.job ? this.job.snapshot(+since || 0) : { status: "idle", lines: [], next: 0 };
  }

  cancel() {
    if (this.running()) this.job.cancel();
    return { ok: true };
  }

  // Steam girisi icin calistirilacak komut. Vice bunu bir terminal sekmesinde acar;
  // sifreyi ve Steam Guard kodunu kullanici orada steamcmd'ye kendisi yazar.
  loginCommand() {
    const username = this.store.settings.username;
    if (!username) throw new ApiError("Önce Ayarlar'dan Steam kullanıcı adını gir.");
    const steamcmd = this.steamcmd();
    if (!steamcmd) throw new ApiError("steamcmd bulunamadı. Ayarlar'dan yolunu göster.");
    if (this.running()) throw new ApiError("Yükleme sürerken Steam girişi açılamaz.");
    return { command: steamcmd, args: ["+login", username, "+quit"], cwd: path.dirname(steamcmd) };
  }

  // ---- yardimcilar --------------------------------------------------------
  async scan(projectId) {
    const p = this.store.project(projectId);
    if (!p) throw new ApiError("Oyun bulunamadı.");
    const depots = [];
    for (const d of p.depots) {
      if (runner.isDir(d.path)) depots.push({ id: d.id, exists: true, ...(await runner.scanFolder(d.path, 8)) });
      else depots.push({ id: d.id, exists: false, files: 0, bytes: 0 });
    }
    return { depots, commit: await runner.gitInfo(p.repoPath || p.depots[0].path) };
  }

  async suggest(projectId) {
    const p = this.store.project(projectId);
    if (!p) throw new ApiError("Oyun bulunamadı.");
    const last = this.store.history.find((e) => e.projectId === projectId && e.status === "success" && !e.preview) || null;
    const repo = p.repoPath || p.depots[0].path;
    const commits = last ? await runner.gitLogSince(repo, last.commit) : [];
    const r = versioning.suggest(p.lastVersion || (last ? last.version : ""), runner.unityVersion(p.repoPath), commits);
    return { ...r, commits };
  }

  log(entryId) {
    if (!/^[0-9a-f]{1,32}$/.test(String(entryId))) throw new ApiError("Geçersiz kayıt.");
    try { return { text: fs.readFileSync(this.store.path("logs", entryId + ".log"), "utf8") }; }
    catch { return { text: "" }; }
  }

  // Eski (Python) Buhar'in data klasorunu ice aktarir. Var olan kayitlarin uzerine yazmaz.
  importLegacy(dir) {
    dir = unquote(dir);
    const cfgPath = path.join(dir, "config.json");
    if (!runner.isFile(cfgPath)) throw new ApiError("Bu klasörde config.json yok. Eski Buhar'ın data klasörünü seç.");
    let cfg, hist = [];
    try { cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")); } catch { throw new ApiError("config.json okunamadı."); }
    try { hist = JSON.parse(fs.readFileSync(path.join(dir, "history.json"), "utf8")); } catch { /* gecmis yoksa da olur */ }

    let projects = 0, entries = 0;
    for (const p of cfg.projects || []) {
      if (!p || !p.id || this.store.project(p.id)) continue;
      this.store.config.projects.push(p);
      projects++;
    }
    const known = new Set(this.store.history.map((e) => e.id));
    for (const e of Array.isArray(hist) ? hist : []) {
      if (!e || !e.id || known.has(e.id)) continue;
      if (e.status === "running") e.status = "interrupted";
      this.store.history.push(e);
      entries++;
      const log = path.join(dir, "logs", e.id + ".log");
      try { fs.copyFileSync(log, this.store.path("logs", e.id + ".log"), fs.constants.COPYFILE_EXCL); } catch { /* yoksa gec */ }
    }
    this.store.history.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));

    const old = cfg.settings || {};
    const s = this.store.settings;
    if (!s.username && old.username && USERNAME.test(old.username)) s.username = old.username;
    if (!s.steamcmdPath && old.steamcmdPath && runner.isFile(old.steamcmdPath)) s.steamcmdPath = old.steamcmdPath;
    if (old.theme && THEMES.includes(old.theme) && s.theme === DEFAULT_SETTINGS.theme) s.theme = old.theme;
    // Eski exe SDK klasorunun icindeydi: steamcmd'yi oradan bulabilmek icin yeri hatirla.
    s.sdkHint = path.dirname(path.resolve(dir));
    if (!s.steamcmdPath) {
      const found = runner.findSteamcmd("", [s.sdkHint]);
      if (found) s.steamcmdPath = found;
    }
    this.store.saveConfig();
    this.store.saveHistory();
    return { projects, entries, state: this.state() };
  }

  // ---- bagimsiz Buhar'dan gecis -------------------------------------------
  // Bagimsiz (Electron) Buhar verisini %APPDATA%\Buhar'da tutuyordu. Testler icin
  // BUHAR_STANDALONE_DIR ile baska bir klasor gosterilebilir.
  static standaloneDir() {
    if (process.env.BUHAR_STANDALONE_DIR) return path.resolve(process.env.BUHAR_STANDALONE_DIR);
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(appData, "Buhar");
  }

  // Ice aktarilabilecek bagimsiz Buhar verisi var mi? Yalnizca burada henuz oyun yokken teklif edilir.
  standaloneData(dir = Core.standaloneDir()) {
    const none = { found: false, projects: 0, history: 0, dir };
    if (this.store.config.projects.length || path.resolve(dir) === this.store.dir) return none;
    const cfg = readJson(path.join(dir, "config.json"));
    if (!cfg || !Array.isArray(cfg.projects)) return none;
    const hist = readJson(path.join(dir, "history.json"));
    const projects = cfg.projects.filter((p) => p && p.id).length;
    const history = Array.isArray(hist) ? hist.filter((e) => e && e.id).length : 0;
    return { found: projects > 0 || history > 0, projects, history, dir };
  }

  // Bagimsiz Buhar'in config.json ve history.json'unu (ve gunluklerini) bu veri klasorune alir.
  // Hala var olan ayarlar alinir (burada degistirilmis olanlar korunur); var olan oyun ve
  // kayitlarin uzerine yazilmaz.
  importStandalone(dir = Core.standaloneDir()) {
    if (this.running()) throw new ApiError("Yükleme sürerken içe aktarılamaz.");
    if (path.resolve(dir) === this.store.dir) throw new ApiError("Bu zaten Buhar'ın kendi veri klasörü.");
    const cfg = readJson(path.join(dir, "config.json"));
    if (!cfg || !Array.isArray(cfg.projects)) throw new ApiError("Eski Buhar verisi bulunamadı: " + dir);
    const hist = readJson(path.join(dir, "history.json"));

    const cur = this.store.config;
    const s = { ...cur.settings };
    const old = cfg.settings || {};
    const untouched = (k) => s[k] == null || s[k] === "" || s[k] === DEFAULT_SETTINGS[k];
    for (const k of Object.keys(old)) {
      if (OBSOLETE_SETTINGS.includes(k) || (!(k in DEFAULT_SETTINGS) && k !== "sdkHint")) continue;
      if (old[k] == null || old[k] === "") continue;
      if (untouched(k)) s[k] = old[k];
    }

    let projects = 0, entries = 0;
    const list = [...cur.projects];
    for (const p of cfg.projects) {
      if (!p || !p.id || list.some((x) => x.id === p.id)) continue;
      list.push(p);
      projects++;
    }
    const history = [...this.store.history];
    const known = new Set(history.map((e) => e.id));
    for (const e of Array.isArray(hist) ? hist : []) {
      if (!e || !e.id || known.has(e.id)) continue;
      if (e.status === "running") e.status = "interrupted";
      history.push(e);
      entries++;
      if (/^[0-9a-f]{1,32}$/.test(String(e.id))) try { fs.copyFileSync(path.join(dir, "logs", e.id + ".log"), this.store.path("logs", e.id + ".log"), fs.constants.COPYFILE_EXCL); } catch { /* yoksa gec */ }
    }
    history.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));

    this.store.config = { ...cur, settings: s, projects: list };
    this.store.history = history;
    this.store.saveConfig();
    this.store.saveHistory();
    // Depoyu yeniden oku: eskimis ayarlar atilir, eksikler varsayilanla dolar.
    this.store = new Store(this.store.dir);
    this.emit("settings", this.publicSettings());
    return { projects, entries, state: this.state() };
  }

  // Eski Buhar'in data klasoru olabilecek yerler (ilk acilista teklif icin).
  static legacyCandidates(extra = []) {
    const home = os.homedir();
    const dirs = [...extra, path.join(home, "Desktop", "sdk", "buhar", "data"), path.join(home, "Desktop", "buhar", "data")];
    return [...new Set(dirs)].filter((d) => runner.isFile(path.join(d, "config.json")));
  }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

module.exports = { Core, ApiError, THEMES };
