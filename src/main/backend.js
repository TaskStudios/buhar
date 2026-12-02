"use strict";
// SteamPipe Uploader's Vice backend. Vice runs it in its own Node process; the UI (src/renderer)
// is a Vice tab. Uploads keep running when the tab is closed.
// The Steam connection (username, steamcmd, SDK, login) belongs to the Steam Core module.

const fs = require("fs");
const { app, ipcMain, dialog, shell, Notification } = require("electron");
const vice = require("vice");
const { Core, ApiError } = require("./core");
const { SteamLink, STEAM_CORE, explain } = require("./steamcore");
const { TOOL_SPECS, createTools } = require("./tools");
const { createModuleApi, authorize, EXPORTS } = require("./moduleApi");

const steam = new SteamLink({
  call: (id, name, args, options) => vice.modules.call(id, name, args, options),
  isAvailable: (id) => vice.modules.isAvailable(id),
});

const core = new Core({ dataDir: vice.dataDir, version: app.getVersion(), steam });
vice.log("data folder:", vice.dataDir);

const send = (channel, data) => vice.ui.send(channel, data);

// ---- notifications ----------------------------------------------------------
// We can't tell whether the tab is in front, so every finished upload is announced.
function notify(title, body, onClick) {
  const s = core.store.settings;
  try {
    if (Notification.isSupported()) {
      const n = new Notification({ title, body, silent: !s.soundOnDone });
      if (onClick) n.on("click", onClick);
      n.show();
      return;
    }
  } catch { /* fall back to vice.notify */ }
  vice.notify(title, body).catch(() => {});
}

function onFinished(entry) {
  send("finished", entry);
  const s = core.store.settings;
  if (s.notifications) {
    const name = `${entry.projectName} v${entry.version}`;
    const open = () => send("nav:project", entry.projectId);
    if (entry.status === "success") notify(entry.preview ? "Preview finished" : "Uploaded to Steam", entry.preview ? name : `${name}${entry.buildId ? " · BuildID " + entry.buildId : ""}`, open);
    else if (entry.status === "failed") notify("Upload failed", `${name}\n${entry.hint || ""}`.trim(), open);
    else if (entry.status === "cancelled") notify("Upload cancelled", name, open);
  } else if (s.soundOnDone) shell.beep();
}

core.on("job", (snap) => send("job", snap));
core.on("started", (info) => send("started", info));
core.on("finished", onFinished);
core.on("settings", (s) => send("settings", s));

// ---- Steam Core status --------------------------------------------------------
async function pushSteam() {
  if (!vice.ui.isOpen()) return;
  send("steam", await steam.status());
}
vice.on("modules-change", pushSteam);
vice.on("ui-open", pushSteam);

// ---- AI tools (Agent Tools is optional) ----------------------------------------
// Agents see them as steampipe-uploader_<name>. Only Agent Tools may run them.
const tools = createTools(core);
const fromAgentTools = (ctx, name) => {
  if (!ctx || ctx.from !== "agent-tools") throw new Error(`${name} is only for Agent Tools.`);
};
for (const spec of TOOL_SPECS) {
  vice.exports.handle("tool:" + spec.name, async (ctx, args, meta) => {
    fromAgentTools(ctx, "tool:" + spec.name);
    return tools.handlers[spec.name](args && typeof args === "object" ? args : {}, meta && typeof meta === "object" ? meta : {});
  });
}
vice.exports.handle("tool:$cancel", (ctx, info) => {
  fromAgentTools(ctx, "tool:$cancel");
  return tools.cancel(info && info.callId);
});

async function registerTools() {
  if (!vice.modules.isAvailable("agent-tools")) return;
  try {
    const r = await vice.modules.call("agent-tools", "registerTools", [TOOL_SPECS]);
    if (r && r.rejected && r.rejected.length) vice.log("agent-tools rejected tools:", JSON.stringify(r.rejected));
  } catch (err) {
    vice.log("agent-tools unavailable:", (err && err.code) || "", err && err.message);
  }
}
registerTools();
vice.on("modules-change", registerTools);

// ---- Exports for other modules (e.g. Build Pipeline) -------------------------------
// Callers must list "steampipe-uploader" in "uses" or "requires" of their vice-module.json.
const listModules = () => { try { return vice.modules.list(); } catch { return []; } };
const moduleApi = createModuleApi(core, {
  nameOf: (id) => { const m = listModules().find((x) => x.id === id); return m ? m.name : id; },
});
for (const name of EXPORTS) {
  vice.exports.handle(name, async (ctx, args) => {
    const from = ctx && ctx.from;
    authorize(listModules(), from);
    try {
      return await moduleApi[name](from, args && typeof args === "object" ? args : {});
    } catch (err) {
      // ApiError (validation) -> a plain message with a code callers can branch on
      if (err instanceof ApiError && !err.code) err.code = "REFUSED";
      throw err;
    }
  });
}

// ---- UI calls --------------------------------------------------------------
const METHODS = {
  state: () => core.state(),
  steam: () => steam.status(),
  openSteamCore: async () => {
    try { await vice.modules.open(STEAM_CORE); } catch (err) { throw explain(err); }
    return { ok: true };
  },
  saveSettings: (b) => core.saveSettings(b),
  saveProject: (b) => core.saveProject(b),
  deleteProject: (b) => core.deleteProject(b),
  reorderProjects: (b) => core.reorderProjects(b),
  deleteEntry: (b) => core.deleteEntry(b),
  upload: (b) => core.upload({ projectId: b.projectId, version: b.version, notes: b.notes, branch: b.branch, preview: b.preview }),
  job: (b) => core.jobStatus(b && b.since),
  cancel: () => core.cancel(),
  // Steam Core opens the login in a Vice terminal tab; the password never reaches this module.
  login: async () => {
    if (core.running()) throw new ApiError("Can't open the Steam login while an upload is running.");
    await steam.openLogin();
    return { opened: true };
  },
  scan: (b) => core.scan(b.projectId),
  suggest: (b) => core.suggest(b.projectId),
  log: (b) => core.log(b.id),
  migrationSources: () => core.migrationSources(),
  importSource: (b) => core.importSource(b.kind),
  importFolder: (b) => core.importData(b.dir),
  openPath: (b) => {
    const p = String(b.path || "");
    if (p && fs.existsSync(p)) shell.openPath(p);
    return { ok: true };
  },
  openDataDir: () => { shell.openPath(core.store.dir); return { ok: true }; },
  openExternal: (b) => { if (/^https:\/\//.test(b.url)) shell.openExternal(b.url); return { ok: true }; },
  pickFolder: async (b) => {
    const r = await dialog.showOpenDialog({ title: b.title || "Choose a folder", defaultPath: b.start || undefined, properties: ["openDirectory"] });
    return { path: r.canceled ? "" : r.filePaths[0] };
  },
};

ipcMain.handle("api", async (_e, method, body) => {
  if (!Object.prototype.hasOwnProperty.call(METHODS, method)) return { error: "Unknown action." };
  try {
    return { data: await METHODS[method](body || {}) };
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    return { error: "Unexpected error: " + (err && err.message) };
  }
});

// When Vice stops the module (quit, disable, reload), don't leave steamcmd half done.
app.on("before-quit", () => core.cancel());
