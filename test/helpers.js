"use strict";
// Shared test helpers: a stubbed Steam Core (vice.modules.call) and a Core with one game.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Core } = require("../src/main/core");
const { SteamLink } = require("../src/main/steamcore");

const FAKE = path.join(__dirname, "fake-steamcmd.js");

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

module.exports = { FAKE, fakeSteamCore, setup, finished };
