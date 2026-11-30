"use strict";
// AI tools for Agent Tools (optional). Agents see them as steampipe-uploader_<name>.
// Descriptions are short on purpose: they cost tokens in every agent session.
// No Vice dependency: backend.js wires these handlers to vice.exports.

const STAGES = ["preparing", "connecting to Steam", "scanning files", "uploading changed files", "finishing"];
const GAME = { type: "string", description: "Game name or Steam App ID" };
const UPLOAD_TIMEOUT_MS = 30 * 60_000;      // Agent Tools' maximum
const UPLOAD_WAIT_MS = UPLOAD_TIMEOUT_MS - 60_000; // answer "still running" before the call times out

const TOOL_SPECS = [
  { name: "games", description: "List the games set up for Steam uploads (name, App ID, depots, last version).", inputSchema: { type: "object", properties: {} } },
  { name: "status", description: "Progress of the running Steam upload (or idle) and the last 5 uploads.", inputSchema: { type: "object", properties: {} } },
  {
    name: "suggest_version",
    description: "Suggest the next version number for a game (last upload, git commits, Unity version).",
    inputSchema: { type: "object", properties: { game: GAME }, required: ["game"] },
  },
  {
    name: "upload",
    description: "Upload a game's build to Steam via SteamPipe and wait for the result. Doesn't set any branch live. preview: true only checks the build.",
    inputSchema: {
      type: "object",
      properties: {
        game: GAME,
        version: { type: "string", description: "New version, e.g. 1.2.3" },
        notes: { type: "string", description: "What changed (first line = Steamworks build description)" },
        preview: { type: "boolean", description: "Check only, upload nothing (default false)" },
      },
      required: ["game", "version"],
    },
    timeoutMs: UPLOAD_TIMEOUT_MS,
    openUi: true,
  },
];

const errorResult = (text) => ({ content: [{ type: "text", text }], isError: true });
const fail = (message) => new Error(message);
const iso = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);

/** Finds a configured game by App ID or name (exact, then unique partial match). Throws a helpful error. */
function findGame(core, query) {
  if (typeof query !== "string" && typeof query !== "number") throw fail("game is required: a game name or App ID.");
  const q = String(query).trim();
  if (!q) throw fail("game is required: a game name or App ID.");
  const games = core.store.config.projects;
  if (!games.length) throw fail("No games are set up in SteamPipe Uploader yet. Ask the user to add the game in its tab first.");
  const list = () => games.map((p) => `${p.name} (${p.appId})`).join(", ");
  let hits = /^\d+$/.test(q) ? games.filter((p) => p.appId === q) : [];
  if (!hits.length) hits = games.filter((p) => p.name.toLowerCase() === q.toLowerCase());
  if (!hits.length) hits = games.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw fail(`"${q}" matches several games: ${hits.map((p) => `${p.name} (${p.appId})`).join(", ")}. Use the App ID.`);
  throw fail(`Unknown game "${q}". Set up games: ${list()}.`);
}

function entrySummary(e) {
  const out = {
    game: e.projectName, appId: e.appId, version: e.version, status: e.status,
    preview: !!e.preview, branch: e.branch || null, buildId: e.buildId || null,
    startedAt: iso(e.startedAt), durationSec: e.status === "running" ? null : e.duration || 0,
  };
  if (e.status === "failed" && e.hint) out.error = e.hint;
  if (e.agent) out.by = e.agent;
  return out;
}

/**
 * @param {import('./core').Core} core
 * @param {{ waitMs?: number }} [opts]
 * @returns {{ handlers: Record<string, (args: object, meta?: object) => Promise<any>>, cancel: (callId: string) => { cancelled: boolean } }}
 */
function createTools(core, opts = {}) {
  const waitMs = opts.waitMs || UPLOAD_WAIT_MS;
  const calls = new Map(); // callId -> entryId of the upload that call started

  const running = () => {
    if (!core.running()) return null;
    const j = core.job;
    const snap = j.snapshot(j.lines.length);
    const p = core.store.project(j.projectId);
    return {
      game: p ? p.name : "", appId: p ? p.appId : "", version: j.version, preview: !!j.preview,
      stage: STAGES[snap.stage] || STAGES[0], progressPercent: snap.overall ?? null,
      etaSec: snap.eta ?? null, elapsedSec: Math.round(snap.elapsed),
    };
  };

  const waitFor = (entryId) => new Promise((resolve) => {
    const onFinished = (e) => {
      if (e.id !== entryId) return;
      clearTimeout(timer);
      core.off("finished", onFinished);
      resolve(e);
    };
    const timer = setTimeout(() => { core.off("finished", onFinished); resolve(null); }, waitMs);
    core.on("finished", onFinished);
  });

  const handlers = {
    games: async () => core.store.config.projects.map((p) => ({
      name: p.name, appId: p.appId, depots: p.depots.map((d) => d.id),
      branches: p.branches || [], lastVersion: p.lastVersion || null,
    })),

    status: async () => {
      const now = running();
      return { uploading: !!now, running: now, recent: core.store.history.slice(0, 5).map(entrySummary) };
    },

    suggest_version: async (args = {}) => {
      const p = findGame(core, args.game);
      const r = await core.suggest(p.id);
      return {
        game: p.name, appId: p.appId, lastVersion: p.lastVersion || null,
        suggested: r.pick, reason: r.reason,
        options: r.options.map((o) => ({ kind: o.kind, version: o.version })),
        commitsSinceLastUpload: r.commits.slice(0, 30),
      };
    },

    upload: async (args = {}, meta = {}) => {
      const p = findGame(core, args.game);
      if (typeof args.version !== "string" && typeof args.version !== "number") throw fail("version is required, e.g. \"1.2.3\".");
      if (args.notes != null && typeof args.notes !== "string") throw fail("notes must be a string.");
      if (args.preview != null && typeof args.preview !== "boolean") throw fail("preview must be true or false.");
      const notes = (args.notes || "").slice(0, 4000);
      if (core.running()) {
        const r = running();
        throw fail(`An upload is already running (${r.game} v${r.version}). Wait for it; check it with status.`);
      }
      // core.upload validates the version, refuses versions that were already uploaded and
      // checks Steam Core (username, steamcmd).
      const { entryId } = await core.upload({
        projectId: p.id, version: String(args.version), notes, preview: args.preview === true,
        agent: (meta && meta.agent) || "AI agent",
      });
      const callId = meta && meta.callId;
      if (callId) calls.set(callId, entryId);
      try {
        const e = await waitFor(entryId);
        if (!e) {
          return { status: "running", game: p.name, version: String(args.version).replace(/^[vV]/, ""), note: "Still uploading. Check progress with status; the user sees it in the SteamPipe Uploader tab." };
        }
        const out = entrySummary(e);
        if (e.summary) out.changes = e.summary;
        if (e.status === "success") return out;
        if (e.status === "cancelled") return errorResult(JSON.stringify({ ...out, error: "The upload was cancelled." }));
        if (e.needsLogin) out.action = "The user must sign in to Steam: the \"Steam login\" button in SteamPipe Uploader or Steam Core.";
        return errorResult(JSON.stringify(out));
      } finally {
        if (callId) calls.delete(callId);
      }
    },
  };

  /** Agent Tools' Stop: cancel the upload started by that call (if it still runs). */
  function cancel(callId) {
    const entryId = calls.get(callId);
    if (!entryId || !core.running() || core.job.entryId !== entryId) return { cancelled: false };
    core.cancel();
    return { cancelled: true };
  }

  return { handlers, cancel };
}

module.exports = { TOOL_SPECS, createTools, findGame, errorResult };
