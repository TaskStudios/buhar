"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vdf = require("../src/main/vdf");
const versioning = require("../src/main/versioning");
const { Core, ApiError } = require("../src/main/core");

const FAKE = path.join(__dirname, "fake-steamcmd.js");

test("vdf: app build", () => {
  const depot = { id: "1001", path: "/tmp/oyun", exclude: ["*.pdb", "*.log"] };
  const text = vdf.appBuild("1000", 'v1.2.0 - "tirnakli"\nnot', [depot], "/tmp/out", "beta", false);
  assert.ok(text.includes('"AppID" "1000"'));
  assert.ok(text.includes('"SetLive" "beta"'));
  assert.ok(text.includes('"Preview" "0"'));
  assert.ok(text.includes("\"Desc\" \"v1.2.0 - 'tirnakli' not\""));
  assert.ok(text.includes('"1001" "depot_build_1001.vdf"'));
  assert.equal(text.split("{").length, text.split("}").length);
});

test("vdf: depot build LocalPath goreli", () => {
  const text = vdf.depotBuild({ id: "1001", path: "/tmp/oyun", exclude: ["*.pdb", "*.log"] });
  assert.ok(text.includes('"LocalPath" "*"'));
  assert.ok(text.includes(`"ContentRoot" "${path.resolve("/tmp/oyun") + path.sep}"`));
  assert.equal(text.split('"FileExclusion"').length - 1, 2);
});

test("vdf: onizleme canliya almaz", () => {
  const text = vdf.appBuild("1", "x", [{ id: "2", path: "/a" }], "/o", "beta", true);
  assert.ok(!text.includes("SetLive"));
  assert.ok(text.includes('"Preview" "1"'));
});

test("surum onerisi", () => {
  assert.equal(versioning.suggest("").pick, "0.1.0");
  assert.equal(versioning.suggest("", "0.8").pick, "0.8.0");
  assert.equal(versioning.suggest("0.8", "", ["fix: kapi hatasi"]).pick, "0.8.1");
  assert.equal(versioning.suggest("0.8.1", "", ["fix: x", "Yeni bolum eklendi"]).pick, "0.9.0");
  assert.equal(versioning.suggest("0.8.1", "", ["feat!: kayit bicimi degisti"]).pick, "1.0.0");
  assert.equal(versioning.suggest("1.2.3").pick, "1.2.4");
  assert.equal(versioning.suggest("0.8.1", "1.0", ["fix: x"]).pick, "1.0.0");
  assert.equal(versioning.suggest("0.8.1", "0.8.1", ["fix: x"]).pick, "0.8.2");
  assert.equal(versioning.suggest("1.0.0", "", ["Envanter eklendi"]).pick, "1.1.0");
  assert.equal(versioning.suggest("1.0.0", "", ["addressables fix"]).pick, "1.0.1");
});

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buhar-test-"));
  const content = path.join(root, "build");
  fs.mkdirSync(content);
  fs.writeFileSync(path.join(content, "oyun.exe"), Buffer.alloc(2048));
  process.env.BUHAR_STEAMCMD = FAKE;
  process.env.FAKE_MODE = "ok";
  process.env.FAKE_DELAY = "0";
  process.env.BUHAR_CONSOLE_LOG = path.join(root, "console_log.txt");
  fs.writeFileSync(process.env.BUHAR_CONSOLE_LOG, "[2026-01-01 00:00:00] eski calisma (100%)\n");
  const core = new Core({ dataDir: path.join(root, "data"), version: "test" });
  core.saveSettings({ username: "deneme_kullanici" });
  const { id } = core.saveProject({
    name: "Deneme", appId: "1000", branches: ["beta"],
    depots: [{ id: "1001", path: content, exclude: ["*.pdb"] }],
  });
  return { core, pid: id, root, content };
}

const finished = (core) => new Promise((resolve) => core.once("finished", resolve));

test("yukleme kaydedilir", async () => {
  const { core, pid } = setup();
  const done = finished(core);
  const events = [];
  core.on("job", (s) => events.push(s));
  await core.upload({ projectId: pid, version: "v1.0.0", notes: "ilk", branch: "beta" });
  const e = await done;
  assert.equal(e.status, "success");
  assert.equal(e.buildId, "15234567");
  assert.equal(e.version, "1.0.0");
  assert.equal(e.branch, "beta");
  assert.equal(e.files, 1);
  assert.equal(core.store.project(pid).lastVersion, "1.0.0");
  assert.ok(core.log(e.id).text.includes("BuildID"));
  assert.ok(fs.existsSync(core.store.path("scripts", "depot_build_1001.vdf")));
  assert.equal(core.job.stage, 4);
  assert.ok(e.summary.includes("127 dosya eklendi, 44 değişti, 20 silindi"));
  assert.ok(e.summary.includes("5.64 GB yeni"));
  // Olaylardaki satirlar parca parca gelir ve birlestirince tam gunluk olur.
  const lines = [];
  for (const s of events) { assert.equal(s.from, lines.length); lines.push(...s.lines); }
  assert.deepEqual(lines, core.job.lines);
  assert.equal((await core.suggest(pid)).pick, "1.0.1");
  await assert.rejects(core.upload({ projectId: pid, version: "1.0.0" }), ApiError);
});

test("onizleme surumu ilerletmez", async () => {
  const { core, pid } = setup();
  const done = finished(core);
  await core.upload({ projectId: pid, version: "1.0.0", preview: true, branch: "beta" });
  const e = await done;
  assert.equal(e.status, "success");
  assert.equal(e.preview, true);
  assert.equal(e.branch, "");
  assert.equal(core.store.project(pid).lastVersion, "");
});

test("giris yoksa basarisiz ve ipucu", async () => {
  const { core, pid } = setup();
  process.env.FAKE_MODE = "nologin";
  const done = finished(core);
  await core.upload({ projectId: pid, version: "1.0.0" });
  const e = await done;
  assert.equal(e.status, "failed");
  assert.equal(core.job.needsLogin, true);
  assert.equal(core.store.project(pid).lastVersion, "");
});

test("dogrulamalar", async () => {
  const { core, pid, content } = setup();
  for (const body of [
    { projectId: pid, version: "" },
    { projectId: pid, version: "1.0", branch: "default" },
    { projectId: "yok", version: "1.0" },
  ]) await assert.rejects(core.upload(body), ApiError);
  assert.throws(() => core.saveProject({ name: "x", appId: "abc", depots: [{ id: "1", path: "/a" }] }), ApiError);
  assert.throws(() => core.saveSettings({ username: "a b; rm" }), ApiError);
  assert.throws(() => core.saveSettings({ accent: "red" }), ApiError);
  fs.rmSync(path.join(content, "oyun.exe"));
  await assert.rejects(core.upload({ projectId: pid, version: "1.0.0" }), ApiError);
});

test("ayarlar kismi kaydedilir, bagimsiz uygulamanin ayarlari yok sayilir", () => {
  const { core } = setup();
  core.saveSettings({ fontScale: 500, density: "compact", accent: "#AABBCC", theme: "yok", notifications: false });
  const s = core.state().settings;
  assert.equal(s.fontScale, 140);
  assert.equal(s.density, "compact");
  assert.equal(s.accent, "#aabbcc");
  assert.equal(s.theme, "buhar");
  assert.equal(s.notifications, false);
  assert.equal(s.username, "deneme_kullanici");
  core.saveSettings({ updateToken: "github_pat_" + "x".repeat(40), closeToTray: true, globalShortcut: "Ctrl+B" });
  for (const k of ["updateToken", "hasUpdateToken", "closeToTray", "globalShortcut", "autoUpdate", "startWithWindows"]) {
    assert.equal(core.state().settings[k], undefined, k);
  }
});

test("Steam girisi komutu", () => {
  const { core } = setup();
  const cmd = core.loginCommand();
  assert.equal(cmd.command, FAKE);
  assert.deepEqual(cmd.args, ["+login", "deneme_kullanici", "+quit"]);
  assert.equal(cmd.cwd, path.dirname(FAKE));
  core.saveSettings({ username: "" });
  assert.throws(() => core.loginCommand(), ApiError);
});

test("bagimsiz Buhar verisi aktarilir", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buhar-test-"));
  const old = path.join(root, "Buhar");
  fs.mkdirSync(path.join(old, "logs"), { recursive: true });
  fs.writeFileSync(path.join(old, "config.json"), JSON.stringify({
    settings: { username: "eski_ad", theme: "orman", fontScale: 120, closeToTray: false, updateToken: "enc:xyz", globalShortcut: "Ctrl+Alt+B" },
    projects: [
      { id: "p1", name: "Oyun 1", appId: "5", depots: [{ id: "6", path: "C:/x", exclude: [] }], branches: [], lastVersion: "1.2.0" },
      { id: "p2", name: "Oyun 2", appId: "7", depots: [{ id: "8", path: "C:/y", exclude: [] }], branches: ["beta"], lastVersion: "" },
    ],
  }));
  fs.writeFileSync(path.join(old, "history.json"), JSON.stringify([
    { id: "aa01", projectId: "p1", version: "1.2.0", status: "success", startedAt: 2 },
    { id: "aa02", projectId: "p1", version: "1.1.0", status: "running", startedAt: 1 },
  ]));
  fs.writeFileSync(path.join(old, "logs", "aa01.log"), "gunluk\n");
  process.env.BUHAR_STANDALONE_DIR = old;
  try {
    assert.equal(Core.standaloneDir(), path.resolve(old));
    const core = new Core({ dataDir: path.join(root, "data"), version: "test" });
    assert.deepEqual(core.standaloneData(), { found: true, projects: 2, history: 2, dir: path.resolve(old) });
    assert.equal(core.standaloneData(path.join(root, "yok")).found, false);
    core.saveSettings({ theme: "gece" }); // burada degistirilen ayar korunur
    let sent = null;
    core.on("settings", (s) => { sent = s; });
    const r = core.importStandalone();
    assert.equal(r.projects, 2);
    assert.equal(r.entries, 2);
    assert.equal(r.state.projects.length, 2);
    const s = r.state.settings;
    assert.equal(s.username, "eski_ad");
    assert.equal(s.fontScale, 120);
    assert.equal(s.theme, "gece");
    for (const k of ["closeToTray", "updateToken", "globalShortcut"]) assert.equal(s[k], undefined, k);
    assert.ok(sent && sent.username === "eski_ad");
    assert.equal(core.store.entry("aa02").status, "interrupted");
    assert.equal(core.log("aa01").text, "gunluk\n");
    const saved = JSON.parse(fs.readFileSync(path.join(root, "data", "config.json"), "utf8"));
    assert.equal(saved.projects.length, 2);
    assert.equal(saved.settings.closeToTray, undefined);
    // Oyunlar geldikten sonra artik teklif edilmez; tekrar aktarmak bir sey eklemez.
    assert.equal(core.standaloneData().found, false);
    const again = core.importStandalone();
    assert.equal(again.projects + again.entries, 0);
    // Eski klasor oldugu gibi kalir.
    assert.ok(fs.existsSync(path.join(old, "config.json")));
  } finally {
    delete process.env.BUHAR_STANDALONE_DIR;
  }
});

test("eski Buhar verisi ice aktarilir", () => {
  const { core, root } = setup();
  const old = path.join(root, "eski", "data");
  fs.mkdirSync(path.join(old, "logs"), { recursive: true });
  fs.writeFileSync(path.join(old, "config.json"), JSON.stringify({
    settings: { username: "eski_ad", theme: "mor" },
    projects: [{ id: "abc123", name: "Eski Oyun", appId: "5", depots: [{ id: "6", path: "C:/x", exclude: [] }], branches: [], lastVersion: "0.8.6" }],
  }));
  fs.writeFileSync(path.join(old, "history.json"), JSON.stringify([{ id: "e1", projectId: "abc123", version: "0.8.6", status: "success", startedAt: 1 }]));
  fs.writeFileSync(path.join(old, "logs", "e1.log"), "gunluk\n");
  const r = core.importLegacy(old);
  assert.equal(r.projects, 1);
  assert.equal(r.entries, 1);
  assert.equal(core.store.project("abc123").lastVersion, "0.8.6");
  assert.equal(core.log("e1").text, "gunluk\n");
  assert.equal(core.store.settings.username, "deneme_kullanici"); // var olan korunur
  const again = core.importLegacy(old);
  assert.equal(again.projects + again.entries, 0);
});

test("ilerleme steamcmd gunlugunden canli okunur, kalan sure hesaplanir", async () => {
  const { core, pid } = setup();
  process.env.FAKE_DELAY = "1300"; // hiz olcumu asamada 3 sn sonra baslar
  const done = finished(core);
  const events = [];
  core.on("job", (s) => events.push(s));
  await core.upload({ projectId: pid, version: "2.0.0" });
  const e = await done;
  assert.equal(e.status, "success");
  // Calisirken tarama ve yukleme asamalari, MB ve genel ilerleme goruldu.
  const running = events.filter((s) => s.status === "running");
  const scan = running.find((s) => s.phase === "scan" && s.mb != null);
  const up = running.filter((s) => s.phase === "upload" && s.percent != null).pop();
  assert.ok(scan, "tarama ilerlemesi canli gelmedi");
  assert.ok(up, "yukleme ilerlemesi canli gelmedi");
  assert.ok(up.overall > scan.overall && up.overall < 100);
  assert.ok(up.eta != null && up.eta > 0, "yuklemede kalan sure yok");
  // Gunlukteki eski satirlar ve noktalar alinmaz, satirlar iki kez eklenmez.
  const lines = core.job.lines;
  assert.ok(!lines.some((l) => l.includes("eski calisma")));
  assert.ok(!lines.some((l) => /^[.\s]*$/.test(l)));
  assert.equal(lines.filter((l) => l.startsWith("Scanning content")).length, 1);
  assert.ok(!lines.some((l) => l.startsWith("[20")), "zaman damgasi silinmedi");
  // Sureler kaydedilir ve sonraki yukleme tahmin icin kullanir.
  assert.ok(e.timing.scanSec >= 2 && e.timing.uploadSec >= 2);
  assert.equal(e.timing.uploadMB, 465);
  assert.deepEqual(core.expectTiming(pid, false), { scanSec: e.timing.scanSec, uploadSec: e.timing.uploadSec, uploadMB: 465 });
});

test("gunluk yoksa boru ciktisina donulur", async () => {
  const { core, pid } = setup();
  process.env.BUHAR_CONSOLE_LOG = path.join(os.tmpdir(), "buhar-yok-" + Date.now(), "console_log.txt");
  const done = finished(core);
  await core.upload({ projectId: pid, version: "3.0.0" });
  const e = await done;
  assert.equal(e.status, "success");
  assert.equal(e.buildId, "15234567");
  assert.equal(core.job.source, "pipe");
});

// ---- Steamworks SDK --------------------------------------------------------
const sdk = require("../src/main/sdk");

function fakeSdk(root, version) {
  const builder = path.join(root, "tools", "ContentBuilder", "builder");
  fs.mkdirSync(path.join(builder, "logs"), { recursive: true });
  fs.mkdirSync(path.join(root, "public", "steam"), { recursive: true });
  fs.writeFileSync(path.join(root, "Readme.txt"), `Welcome to the Steamworks SDK.\n\n----\nv${version} 23th July 2026\n----\n`);
  fs.writeFileSync(path.join(root, "public", "steam", "steam_api.h"), "// " + version);
  fs.copyFileSync(FAKE, path.join(builder, "steamcmd.js"));
  return path.join(builder, "steamcmd.js");
}

test("sdk: surum ve steamcmd bilgisi okunur", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "buhar-sdk-"));
  const cmd = fakeSdk(root, "1.65");
  fs.writeFileSync(path.join(path.dirname(cmd), "logs", "console_log.txt"),
    "[2026-11-29 10:00:00] Client version: 111\n[2026-11-30 01:44:24] Client version: 222\n");
  const i = sdk.info(cmd);
  assert.equal(i.root, root);
  assert.equal(i.version, "1.65");
  assert.equal(i.date, "23th July 2026");
  assert.deepEqual(i.steamcmd, { build: "222", seenAt: "2026-11-30 01:44:24" });
  assert.equal(sdk.info(path.join(os.tmpdir(), "yok", "steamcmd.exe")).version, "");
});

test("sdk: steamcmd guncelleme calisir, yukleme surerken engellenir", async () => {
  const r = await sdk.updateSteamcmd(FAKE);
  assert.equal(r.ok, true);
  assert.equal(r.build, "1773188060");
  const { core, pid } = setup();
  process.env.FAKE_DELAY = "300";
  const done = finished(core);
  await core.upload({ projectId: pid, version: "4.0.0" });
  await assert.rejects(core.updateSteamcmd(), ApiError);
  await done;
  const u = await core.updateSteamcmd();
  assert.equal(u.build, "1773188060");
});

// Testler icin kucuk zip yazici (deflate). dir'in icerigini prefix/ altina koyar.
function writeZip(zipPath, dir, prefix) {
  const zlib = require("zlib");
  const locals = [], centrals = [];
  let offset = 0;
  const walk = (rel) => {
    for (const ent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? rel + "/" + ent.name : ent.name;
      if (ent.isDirectory()) { walk(r); continue; }
      const data = fs.readFileSync(path.join(dir, r));
      const comp = zlib.deflateRawSync(data);
      const name = Buffer.from(prefix + "/" + r, "utf8");
      const crc = zlib.crc32(data);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
      lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22);
      lh.writeUInt16LE(name.length, 26);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
      ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
      ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
      locals.push(lh, name, comp);
      centrals.push(ch, name);
      offset += 30 + name.length + comp.length;
    }
  };
  walk("");
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(zipPath, Buffer.concat([...locals, cd, end]));
}

test("sdk: zip'ten kurulum ContentBuilder dosyalarini korur", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "buhar-sdkzip-"));
  const root = path.join(base, "kurulu");
  const cmd = fakeSdk(root, "1.65");
  const cfg = path.join(path.dirname(cmd), "config", "config.vdf");
  fs.mkdirSync(path.dirname(cfg));
  fs.writeFileSync(cfg, "giris bilgisi");
  // Yeni SDK: zip icinde "sdk/" klasoru
  const fresh = path.join(base, "yeni", "sdk");
  const freshCmd = fakeSdk(fresh, "1.66");
  fs.writeFileSync(freshCmd, "eski bootstrap");
  fs.writeFileSync(path.join(fresh, "tools", "ContentBuilder", "readme.txt"), "yeni dosya");
  const zip = path.join(base, "steamworks_sdk_166.zip");
  writeZip(zip, fresh, "sdk");
  const r = await sdk.installZip(zip, root);
  assert.equal(r.version, "1.66");
  assert.equal(sdk.readSdkVersion(root).version, "1.66");
  assert.equal(fs.readFileSync(path.join(root, "public", "steam", "steam_api.h"), "utf8"), "// 1.66");
  assert.notEqual(fs.readFileSync(cmd, "utf8"), "eski bootstrap");       // var olan steamcmd korunur
  assert.equal(fs.readFileSync(cfg, "utf8"), "giris bilgisi");           // giris bilgisi korunur
  assert.equal(fs.readFileSync(path.join(root, "tools", "ContentBuilder", "readme.txt"), "utf8"), "yeni dosya"); // eksik olan eklenir
  assert.ok(r.kept >= 1 && r.copied >= 2);
  await assert.rejects(sdk.installZip(path.join(base, "yok.zip"), root));
  // Zip disina yazmaya calisan kayit reddedilir.
  const evil = path.join(base, "kotu");
  fs.mkdirSync(evil);
  fs.writeFileSync(path.join(evil, "x.txt"), "x");
  const evilZip = path.join(base, "kotu.zip");
  writeZip(evilZip, evil, "..");
  await assert.rejects(sdk.expand(evilZip, path.join(base, "acilan")), /güvenli olmayan/);
  assert.ok(!fs.existsSync(path.join(base, "x.txt")));
});
