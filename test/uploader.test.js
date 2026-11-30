"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vdf = require("../src/main/vdf");
const versioning = require("../src/main/versioning");
const { Core, ApiError } = require("../src/main/core");
const { SteamLink } = require("../src/main/steamcore");

const FAKE = path.join(__dirname, "fake-steamcmd.js");

test("vdf: app build", () => {
  const depot = { id: "1001", path: "/tmp/game", exclude: ["*.pdb", "*.log"] };
  const text = vdf.appBuild("1000", 'v1.2.0 - "quoted"\nnote', [depot], "/tmp/out", "beta", false);
  assert.ok(text.includes('"AppID" "1000"'));
  assert.ok(text.includes('"SetLive" "beta"'));
  assert.ok(text.includes('"Preview" "0"'));
  assert.ok(text.includes("\"Desc\" \"v1.2.0 - 'quoted' note\""));
  assert.ok(text.includes('"1001" "depot_build_1001.vdf"'));
  assert.equal(text.split("{").length, text.split("}").length);
});

test("vdf: depot build LocalPath is relative", () => {
  const text = vdf.depotBuild({ id: "1001", path: "/tmp/game", exclude: ["*.pdb", "*.log"] });
  assert.ok(text.includes('"LocalPath" "*"'));
  assert.ok(text.includes(`"ContentRoot" "${path.resolve("/tmp/game") + path.sep}"`));
  assert.equal(text.split('"FileExclusion"').length - 1, 2);
});

test("vdf: a preview never sets a branch live", () => {
  const text = vdf.appBuild("1", "x", [{ id: "2", path: "/a" }], "/o", "beta", true);
  assert.ok(!text.includes("SetLive"));
  assert.ok(text.includes('"Preview" "1"'));
});

test("version suggestion", () => {
  assert.equal(versioning.suggest("").pick, "0.1.0");
  assert.equal(versioning.suggest("", "0.8").pick, "0.8.0");
  assert.equal(versioning.suggest("0.8", "", ["fix: door bug"]).pick, "0.8.1");
  assert.equal(versioning.suggest("0.8.1", "", ["fix: x", "Yeni bolum eklendi"]).pick, "0.9.0");
  assert.equal(versioning.suggest("0.8.1", "", ["feat!: new save format"]).pick, "1.0.0");
  assert.equal(versioning.suggest("1.2.3").pick, "1.2.4");
  assert.equal(versioning.suggest("0.8.1", "1.0", ["fix: x"]).pick, "1.0.0");
  assert.equal(versioning.suggest("0.8.1", "0.8.1", ["fix: x"]).pick, "0.8.2");
  assert.equal(versioning.suggest("1.0.0", "", ["Added inventory"]).pick, "1.1.0");
  assert.equal(versioning.suggest("1.0.0", "", ["addressables fix"]).pick, "1.0.1");
  assert.match(versioning.suggest("1.0.0", "", ["fix: a", "fix: b"]).reason, /2 commits since the last upload/);
});

// ---- a stubbed Steam Core (vice.modules.call) ----------------------------------
// cfg: what Steam Core's config() returns; resolve: steamcmd.resolve(); calls: every call made.
function fakeSteamCore(over = {}) {
  const sc = {
    available: true,
    cfg: { username: "core_user", steamcmdPath: FAKE, steamcmdFound: true, sdk: { version: "1.63", date: "23th July 2026", root: "/sdk", busy: "" }, hasFinancialKey: false },
    resolve: FAKE,
    calls: [],
    fail: {},     // export name -> error code to throw
    ...over,
  };
  sc.call = async (id, name, args) => {
    sc.calls.push({ id, name, args });
    if (id !== "steam-core") throw Object.assign(new Error("unknown module"), { code: "MODULE_UNAVAILABLE" });
    if (sc.fail[name]) throw Object.assign(new Error("steam-core says " + sc.fail[name]), { code: sc.fail[name] });
    if (name === "config") return JSON.parse(JSON.stringify(sc.cfg));
    if (name === "steamcmd.resolve") return sc.resolve;
    if (name === "steamcmd.openLogin") {
      if (!sc.cfg.username) throw Object.assign(new Error("No Steam username set."), { code: "NO_USERNAME" });
      return { opened: true };
    }
    throw Object.assign(new Error("no export " + name), { code: "NO_EXPORT" });
  };
  sc.link = new SteamLink({ call: sc.call, isAvailable: (id) => id === "steam-core" && sc.available });
  return sc;
}

function setup(over) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spu-test-"));
  const content = path.join(root, "build");
  fs.mkdirSync(content);
  fs.writeFileSync(path.join(content, "game.exe"), Buffer.alloc(2048));
  process.env.FAKE_MODE = "ok";
  process.env.FAKE_DELAY = "0";
  process.env.SPU_CONSOLE_LOG = path.join(root, "console_log.txt");
  fs.writeFileSync(process.env.SPU_CONSOLE_LOG, "[2026-01-01 00:00:00] old run (100%)\n");
  const steam = fakeSteamCore(over);
  const core = new Core({ dataDir: path.join(root, "data"), version: "test", steam: steam.link, sources: [] });
  const { id } = core.saveProject({
    name: "Test Game", appId: "1000", branches: ["beta"],
    depots: [{ id: "1001", path: content, exclude: ["*.pdb"] }],
  });
  return { core, pid: id, root, content, steam };
}

const finished = (core) => new Promise((resolve) => core.once("finished", resolve));

test("an upload is recorded", async () => {
  const { core, pid, steam } = setup();
  const done = finished(core);
  const events = [];
  let started = null;
  core.on("job", (s) => events.push(s));
  core.on("started", (s) => { started = s; });
  await core.upload({ projectId: pid, version: "v1.0.0", notes: "first", branch: "beta" });
  assert.equal(started.projectId, pid);
  assert.equal(started.version, "1.0.0");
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
  assert.ok(e.summary.includes("127 files added, 44 changed, 20 removed"));
  assert.ok(e.summary.includes("5.64 GB new"));
  // steamcmd and the username came from Steam Core.
  assert.deepEqual(steam.calls.map((c) => c.name), ["config", "steamcmd.resolve"]);
  assert.ok(core.log(e.id).text.includes("Logging in user 'core_user'"));
  // The event lines arrive in chunks and add up to the full log.
  const lines = [];
  for (const s of events) { assert.equal(s.from, lines.length); lines.push(...s.lines); }
  assert.deepEqual(lines, core.job.lines);
  assert.equal((await core.suggest(pid)).pick, "1.0.1");
  await assert.rejects(core.upload({ projectId: pid, version: "1.0.0" }), /already been uploaded/);
});

test("a preview does not advance the version", async () => {
  const { core, pid } = setup();
  const done = finished(core);
  await core.upload({ projectId: pid, version: "1.0.0", preview: true, branch: "beta" });
  const e = await done;
  assert.equal(e.status, "success");
  assert.equal(e.preview, true);
  assert.equal(e.branch, "");
  assert.equal(core.store.project(pid).lastVersion, "");
});

test("no saved login: fails with a hint", async () => {
  const { core, pid } = setup();
  process.env.FAKE_MODE = "nologin";
  const done = finished(core);
  await core.upload({ projectId: pid, version: "1.0.0" });
  const e = await done;
  assert.equal(e.status, "failed");
  assert.equal(e.needsLogin, true);
  assert.match(e.hint, /Steam login/);
  assert.equal(core.store.project(pid).lastVersion, "");
});

test("validation", async () => {
  const { core, pid, content } = setup();
  for (const body of [
    { projectId: pid, version: "" },
    { projectId: pid, version: "1.0", branch: "default" },
    { projectId: "missing", version: "1.0" },
  ]) await assert.rejects(core.upload(body), ApiError);
  assert.throws(() => core.saveProject({ name: "x", appId: "abc", depots: [{ id: "1", path: "/a" }] }), ApiError);
  assert.throws(() => core.saveSettings({ accent: "red" }), ApiError);
  fs.rmSync(path.join(content, "game.exe"));
  await assert.rejects(core.upload({ projectId: pid, version: "1.0.0" }), /is empty/);
});

test("settings are saved partially; obsolete and Steam settings are dropped, old theme ids renamed", () => {
  const { core, root } = setup();
  core.saveSettings({ fontScale: 500, density: "compact", accent: "#AABBCC", theme: "nope", notifications: false });
  const s = core.state().settings;
  assert.equal(s.fontScale, 140);
  assert.equal(s.density, "compact");
  assert.equal(s.accent, "#aabbcc");
  assert.equal(s.theme, "steam");
  assert.equal(s.notifications, false);
  core.saveSettings({ theme: "orman" });
  assert.equal(core.state().settings.theme, "forest");
  // An old config.json: Turkish theme id, standalone-app and Steam settings.
  const dir = path.join(root, "old-data");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    settings: { theme: "gece", username: "x", steamcmdPath: "C:/steamcmd.exe", sdkHint: "C:/sdk", updateToken: "t", closeToTray: true },
    projects: [],
  }));
  const fresh = new Core({ dataDir: dir, version: "test", sources: [] }).state().settings;
  assert.equal(fresh.theme, "night");
  for (const k of ["username", "steamcmdPath", "sdkHint", "updateToken", "closeToTray"]) assert.equal(fresh[k], undefined, k);
});

// ---- Steam Core integration ------------------------------------------------------
test("steam core: status is read from config()", async () => {
  const sc = fakeSteamCore();
  const s = await sc.link.status();
  assert.equal(s.available, true);
  assert.equal(s.error, "");
  assert.equal(s.username, "core_user");
  assert.equal(s.steamcmdFound, true);
  assert.equal(s.steamcmdPath, FAKE);
  assert.equal(s.sdk.version, "1.63");

  sc.cfg = { username: "", steamcmdPath: "", steamcmdFound: false, sdk: null };
  const empty = await sc.link.status();
  assert.equal(empty.available, true);
  assert.equal(empty.steamcmdFound, false);
  assert.equal(empty.username, "");

  sc.available = false;
  const off = await sc.link.status();
  assert.equal(off.available, false);
  assert.match(off.error, /Steam Core is not installed or is turned off/);

  const forbidden = fakeSteamCore({ fail: { config: "FORBIDDEN" } });
  const f = await forbidden.link.status();
  assert.equal(f.available, true);
  assert.match(f.error, /Reinstall SteamPipe Uploader/);
});

test("steam core: uploads explain what is missing", async () => {
  const cases = [
    [{ available: false }, /Steam Core is not installed or is turned off/],
    [{ cfg: { username: "", steamcmdPath: FAKE, steamcmdFound: true, sdk: null } }, /No Steam username is set\. Open Steam Core settings/],
    [{ resolve: null }, /steamcmd was not found\. Open Steam Core settings/],
    [{ cfg: { username: "u", steamcmdPath: FAKE, steamcmdFound: true, sdk: { busy: "steamcmd" } } }, /Steam Core is updating steamcmd/],
    [{ fail: { config: "TIMEOUT" } }, /did not answer in time/],
    [{ fail: { "steamcmd.resolve": "NO_EXPORT" } }, /Update Steam Core/],
  ];
  for (const [over, message] of cases) {
    const { core, pid } = setup(over);
    await assert.rejects(core.upload({ projectId: pid, version: "1.0.0" }), (err) => err instanceof ApiError && message.test(err.message));
    assert.equal(core.running(), false);
    assert.equal(core.store.history.length, 0, "no history entry for a refused upload");
  }
  // Without any Steam Core link the core refuses too.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spu-test-"));
  const bare = new Core({ dataDir: root, version: "test", sources: [] });
  const { id } = bare.saveProject({ name: "G", appId: "1", depots: [{ id: "2", path: root }] });
  await assert.rejects(bare.upload({ projectId: id, version: "1.0.0" }), /needs Steam Core/);
});

test("steam core: Steam login is opened by Steam Core", async () => {
  const sc = fakeSteamCore();
  assert.deepEqual(await sc.link.openLogin(), { opened: true });
  assert.equal(sc.calls.pop().name, "steamcmd.openLogin");
  sc.cfg.username = "";
  await assert.rejects(sc.link.openLogin(), (err) => err instanceof ApiError && /No Steam username/.test(err.message) && err.code === "NO_USERNAME");
});

// ---- importing older data -----------------------------------------------------------
function writeOldData(dir, settings) {
  fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({
    settings,
    projects: [
      { id: "p1", name: "Game 1", appId: "5", depots: [{ id: "6", path: "C:/x", exclude: [] }], branches: [], lastVersion: "1.2.0" },
      { id: "p2", name: "Game 2", appId: "7", depots: [{ id: "8", path: "C:/y", exclude: [] }], branches: ["beta"], lastVersion: "" },
    ],
  }));
  fs.writeFileSync(path.join(dir, "history.json"), JSON.stringify([
    { id: "aa01", projectId: "p1", version: "1.2.0", status: "success", startedAt: 2 },
    { id: "aa02", projectId: "p1", version: "1.1.0", status: "running", startedAt: 1 },
  ]));
  fs.writeFileSync(path.join(dir, "logs", "aa01.log"), "log\n");
}

test("standalone app data is imported", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spu-test-"));
  const old = path.join(root, "Roaming", "Buhar");
  writeOldData(old, { username: "old_name", theme: "orman", fontScale: 120, closeToTray: false, updateToken: "enc:xyz", globalShortcut: "Ctrl+Alt+B" });
  process.env.SPU_STANDALONE_DIR = old;
  try {
    assert.equal(Core.standaloneDir(), path.resolve(old));
    const core = new Core({ dataDir: path.join(root, "data"), version: "test" });
    assert.deepEqual(core.migrationSources(), [{ kind: "standalone", found: true, projects: 2, history: 2, dir: path.resolve(old) }]);
    assert.equal(core.inspectData(path.join(root, "missing")).found, false);
    core.saveSettings({ fontScale: 110 }); // a setting changed here is kept
    let sent = null;
    core.on("settings", (s) => { sent = s; });
    const r = core.importSource("standalone");
    assert.equal(r.projects, 2);
    assert.equal(r.entries, 2);
    assert.equal(r.state.projects.length, 2);
    const s = r.state.settings;
    assert.equal(s.theme, "forest");
    assert.equal(s.fontScale, 110);
    for (const k of ["username", "closeToTray", "updateToken", "globalShortcut"]) assert.equal(s[k], undefined, k);
    assert.ok(sent && sent.theme === "forest");
    assert.equal(core.store.entry("aa02").status, "interrupted");
    assert.equal(core.log("aa01").text, "log\n");
    const saved = JSON.parse(fs.readFileSync(path.join(root, "data", "config.json"), "utf8"));
    assert.equal(saved.projects.length, 2);
    assert.equal(saved.settings.username, undefined);
    // Once there are games it is no longer offered; importing again adds nothing.
    assert.deepEqual(core.migrationSources(), []);
    const again = core.importSource("standalone");
    assert.equal(again.projects + again.entries, 0);
    // The old folder is left as it was.
    assert.ok(fs.existsSync(path.join(old, "config.json")));
    assert.throws(() => core.importSource("nope"), ApiError);
  } finally {
    delete process.env.SPU_STANDALONE_DIR;
  }
});

test("Buhar module data (sibling data folder) is offered and imported", () => {
  // Vice's layout: <user data>\module-data\<module id>
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spu-test-"));
  const moduleData = path.join(root, "module-data");
  const buhar = path.join(moduleData, "buhar");
  writeOldData(buhar, { username: "old_name", steamcmdPath: "C:/sdk/steamcmd.exe", theme: "kum", density: "comfy" });
  const standalone = path.join(root, "Roaming", "Buhar");
  writeOldData(standalone, { theme: "gece" });
  process.env.SPU_STANDALONE_DIR = standalone;
  try {
    const dataDir = path.join(moduleData, "steampipe-uploader");
    assert.deepEqual(Core.defaultSources(dataDir).map((s) => s.kind), ["module", "standalone"]);
    const core = new Core({ dataDir, version: "test" });
    const offered = core.migrationSources();
    assert.deepEqual(offered.map((s) => [s.kind, s.dir, s.projects, s.history]), [
      ["module", path.resolve(buhar), 2, 2],
      ["standalone", path.resolve(standalone), 2, 2],
    ]);
    const r = core.importSource("module");
    assert.equal(r.projects, 2);
    assert.equal(r.entries, 2);
    assert.equal(r.state.settings.theme, "sand");
    assert.equal(r.state.settings.density, "comfy");
    assert.equal(r.state.settings.username, undefined); // Steam Core takes the username over itself
    assert.equal(core.log("aa01").text, "log\n");
    assert.deepEqual(core.migrationSources(), []);
    assert.ok(fs.existsSync(path.join(buhar, "config.json")));
  } finally {
    delete process.env.SPU_STANDALONE_DIR;
  }
  // Nothing is offered when the sibling folders don't exist.
  const empty = new Core({ dataDir: path.join(root, "other", "module-data", "steampipe-uploader"), version: "test", sources: Core.defaultSources(path.join(root, "other", "module-data", "steampipe-uploader")).slice(0, 1) });
  assert.deepEqual(empty.migrationSources(), []);
});

test("a data folder can be imported by hand", () => {
  const { core, root } = setup();
  const old = path.join(root, "old", "data");
  writeOldData(old, { theme: "mor" });
  const r = core.importData(old);
  assert.equal(r.projects, 2);
  assert.equal(r.entries, 2);
  assert.equal(core.store.project("p1").lastVersion, "1.2.0");
  assert.equal(core.log("aa01").text, "log\n");
  assert.equal(core.store.settings.theme, "violet");
  const again = core.importData(old);
  assert.equal(again.projects + again.entries, 0);
  assert.throws(() => core.importData(core.store.dir), /own data folder/);
  assert.throws(() => core.importData(path.join(root, "nothing")), /No uploader data/);
});

// ---- progress ---------------------------------------------------------------------
test("progress is read live from steamcmd's log, time left is estimated", async () => {
  const { core, pid } = setup();
  process.env.FAKE_DELAY = "1300"; // speed is measured 3 s into a phase
  const done = finished(core);
  const events = [];
  core.on("job", (s) => events.push(s));
  await core.upload({ projectId: pid, version: "2.0.0" });
  const e = await done;
  assert.equal(e.status, "success");
  // While running: scan and upload phases, MB and overall progress were seen.
  const running = events.filter((s) => s.status === "running");
  const scan = running.find((s) => s.phase === "scan" && s.mb != null);
  const up = running.filter((s) => s.phase === "upload" && s.percent != null).pop();
  assert.ok(scan, "no live scan progress");
  assert.ok(up, "no live upload progress");
  assert.ok(up.overall > scan.overall && up.overall < 100);
  assert.ok(up.eta != null && up.eta > 0, "no time left while uploading");
  // Old lines and dots of the log are skipped, lines are not added twice.
  const lines = core.job.lines;
  assert.ok(!lines.some((l) => l.includes("old run")));
  assert.ok(!lines.some((l) => /^[.\s]*$/.test(l)));
  assert.equal(lines.filter((l) => l.startsWith("Scanning content")).length, 1);
  assert.ok(!lines.some((l) => l.startsWith("[20")), "timestamp not removed");
  // Durations are saved and used for the next estimate.
  assert.ok(e.timing.scanSec >= 2 && e.timing.uploadSec >= 2);
  assert.equal(e.timing.uploadMB, 465);
  assert.deepEqual(core.expectTiming(pid, false), { scanSec: e.timing.scanSec, uploadSec: e.timing.uploadSec, uploadMB: 465 });
});

test("without steamcmd's log the pipe output is used", async () => {
  const { core, pid } = setup();
  process.env.SPU_CONSOLE_LOG = path.join(os.tmpdir(), "spu-missing-" + Date.now(), "console_log.txt");
  const done = finished(core);
  await core.upload({ projectId: pid, version: "3.0.0" });
  const e = await done;
  assert.equal(e.status, "success");
  assert.equal(e.buildId, "15234567");
  assert.equal(core.job.source, "pipe");
});
