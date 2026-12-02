"use strict";
// Exports for other Vice modules (vice.modules.call("steampipe-uploader", <name>, [args])), e.g. a
// build pipeline that uploads after a Unity build. Same rules as the UI and the AI tools: it never
// sets a branch live, refuses a version that was already uploaded and one upload runs at a time.
// No Vice dependency: backend.js wires these to vice.exports and passes the caller's module list.

const { findGame } = require("./tools");

const MODULE_ID = "steampipe-uploader";
const UPLOAD_WAIT_MS = 29 * 60_000; // vice.modules.call allows up to 30 min

const coded = (message, code) => Object.assign(new Error(message), { code });
const iso = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);

/**
 * Only modules that declare SteamPipe Uploader in their vice-module.json ("uses" or "requires") may
 * drive uploads. `list` is vice.modules.list().
 */
function authorize(list, from) {
  const caller = (Array.isArray(list) ? list : []).find((m) => m && m.id === from);
  const declared = caller && [...(caller.uses || []), ...(caller.requires || [])].includes(MODULE_ID);
  if (!declared) {
    throw coded(`Module "${from}" must list "${MODULE_ID}" in "uses" or "requires" in its vice-module.json to call SteamPipe Uploader.`, "NOT_ALLOWED");
  }
}

function summary(e) {
  const out = {
    entryId: e.id, game: e.projectName, appId: e.appId, version: e.version, status: e.status,
    preview: !!e.preview, buildId: e.buildId || null, startedAt: iso(e.startedAt),
    durationSec: e.status === "running" ? null : e.duration || 0,
  };
  if (e.summary) out.changes = e.summary;
  if (e.status === "failed" && e.hint) out.error = e.hint;
  if (e.by) out.by = e.by;
  else if (e.agent) out.by = "AI (" + e.agent + ")";
  return out;
}

/**
 * @param {import('./core').Core} core
 * @param {{ waitMs?: number, nameOf?: (moduleId: string) => string }} [opts]
 */
function createModuleApi(core, opts = {}) {
  const callerName = (from) => (opts.nameOf && opts.nameOf(from)) || String(from || "");
  const waitMs = opts.waitMs || UPLOAD_WAIT_MS;
  const startedBy = new Map(); // entryId -> calling module id
  let starting = null; // module whose core.upload() call is in flight ("started" fires inside it)
  core.on("started", (info) => { if (starting && info && info.entryId) startedBy.set(info.entryId, starting); });

  const waitFor = (entryId) => new Promise((resolve) => {
    const e0 = core.store.entry(entryId);
    if (e0 && e0.status !== "running") return resolve(e0);
    const onFinished = (e) => {
      if (e.id !== entryId) return;
      clearTimeout(timer);
      core.off("finished", onFinished);
      resolve(e);
    };
    const timer = setTimeout(() => { core.off("finished", onFinished); resolve(null); }, waitMs);
    core.on("finished", onFinished);
  });

  /** A finished upload as a result, or a thrown error with a code. */
  function settle(e) {
    const out = summary(e);
    if (e.status === "success") return out;
    if (e.status === "cancelled") throw Object.assign(coded(`Upload of v${e.version} was cancelled.`, "UPLOAD_CANCELLED"), { result: out });
    const msg = e.needsLogin
      ? "Steam login needed: sign in with the \"Steam login\" button in SteamPipe Uploader or Steam Core, then try again."
      : `Upload of v${e.version} failed${e.hint ? ": " + e.hint : "."}`;
    throw Object.assign(coded(msg, e.needsLogin ? "NEEDS_LOGIN" : "UPLOAD_FAILED"), { result: out });
  }

  const running = () => {
    if (!core.running()) return null;
    const j = core.job;
    const snap = j.snapshot(j.lines.length);
    return { entryId: j.entryId, version: j.version, progressPercent: snap.overall ?? null, etaSec: snap.eta ?? null, elapsedSec: Math.round(snap.elapsed) };
  };

  const api = {
    /** Games set up for uploads, with their depot folders (a build step can write there). */
    games: () => core.store.config.projects.map((p) => ({
      name: p.name, appId: p.appId,
      depots: p.depots.map((d) => ({ id: d.id, path: d.path })),
      branches: p.branches || [], lastVersion: p.lastVersion || null, repoPath: p.repoPath || "",
    })),

    suggestVersion: async (_from, args = {}) => {
      const p = findGame(core, args.game);
      const r = await core.suggest(p.id);
      return { game: p.name, appId: p.appId, lastVersion: p.lastVersion || null, suggested: r.pick, reason: r.reason };
    },

    /**
     * { game, version, notes?, preview?, wait? = true }. With wait (default) resolves with the
     * finished upload, or { status: "running", entryId } if it takes longer than ~29 min (poll
     * status); a failed / cancelled upload rejects with code UPLOAD_FAILED / NEEDS_LOGIN /
     * UPLOAD_CANCELLED. wait: false resolves right after the start with { entryId, status: "running" }.
     */
    upload: async (from, args = {}) => {
      const p = findGame(core, args.game);
      if (typeof args.version !== "string" && typeof args.version !== "number") throw coded("version is required, e.g. \"1.2.3\".", "BAD_ARGS");
      if (args.notes != null && typeof args.notes !== "string") throw coded("notes must be a string.", "BAD_ARGS");
      if (args.preview != null && typeof args.preview !== "boolean") throw coded("preview must be true or false.", "BAD_ARGS");
      if (core.running()) throw coded(`An upload is already running (v${core.job.version}).`, "BUSY");
      let entryId;
      starting = from;
      try {
        ({ entryId } = await core.upload({
          projectId: p.id, version: String(args.version), notes: (args.notes || "").slice(0, 4000),
          preview: args.preview === true, by: callerName(from),
        }));
      } finally {
        starting = null;
      }
      startedBy.set(entryId, from);
      if (args.wait === false) return { entryId, status: "running", game: p.name, version: String(args.version).replace(/^[vV]/, "") };
      const e = await waitFor(entryId);
      if (!e) return { entryId, status: "running", game: p.name, note: "Still uploading; poll status with this entryId." };
      return settle(e);
    },

    /** { entryId? }: that upload (running or finished; failed ones resolve, not reject), plus what runs now. */
    status: (_from, args = {}) => {
      const out = { uploading: core.running(), running: running() };
      if (args.entryId) {
        const e = core.store.entry(String(args.entryId));
        out.entry = e ? summary(e) : null;
        if (e && e.status === "running" && out.running && out.running.entryId === e.id) out.entry.progress = out.running;
      } else {
        out.recent = core.store.history.slice(0, 5).map(summary);
      }
      return out;
    },

    /** Cancels the running upload if this module started it (and it is `entryId`, when given). */
    cancel: (from, args = {}) => {
      if (!core.running()) return { cancelled: false };
      const id = core.job.entryId;
      if (args.entryId && args.entryId !== id) return { cancelled: false };
      if (startedBy.get(id) !== from) throw coded("Only the upload your module started can be cancelled from here.", "NOT_ALLOWED");
      core.cancel();
      return { cancelled: true };
    },
  };
  return api;
}

const EXPORTS = ["games", "suggestVersion", "upload", "status", "cancel"];

module.exports = { createModuleApi, authorize, EXPORTS, MODULE_ID };
