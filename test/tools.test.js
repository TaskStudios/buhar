"use strict";
// AI tools (Agent Tools integration): specs and handlers, with a stubbed Steam Core and the fake steamcmd.
const test = require("node:test");
const assert = require("node:assert/strict");
const { TOOL_SPECS, createTools, findGame } = require("../src/main/tools");
const { setup, finished } = require("./helpers");

const spec = (name) => TOOL_SPECS.find((t) => t.name === name);

test("tool specs", () => {
  assert.deepEqual(TOOL_SPECS.map((t) => t.name), ["games", "status", "suggest_version", "upload"]);
  for (const t of TOOL_SPECS) {
    assert.match(t.name, /^[a-z_]+$/);
    assert.ok(("steampipe-uploader_" + t.name).length <= 64);
    assert.ok(t.description.length > 10 && t.description.length < 200, t.name);
    assert.equal(t.inputSchema.type, "object");
  }
  assert.equal(spec("upload").openUi, true);
  assert.ok(spec("upload").timeoutMs <= 30 * 60_000);
  assert.deepEqual(spec("upload").inputSchema.required, ["game", "version"]);
  assert.deepEqual(spec("suggest_version").inputSchema.required, ["game"]);
  // Every tool is described to agents in every session: keep the whole set small (~chars / 4 tokens).
  assert.ok(JSON.stringify(TOOL_SPECS).length < 2400, "tool specs are too long: " + JSON.stringify(TOOL_SPECS).length);
});

test("games and game lookup", async () => {
  const { core } = setup();
  core.saveProject({ name: "Other Game", appId: "2000", depots: [{ id: "2001", path: core.store.dir }] });
  const { handlers } = createTools(core);
  assert.deepEqual(await handlers.games(), [
    { name: "Test Game", appId: "1000", depots: ["1001"], branches: ["beta"], lastVersion: null },
    { name: "Other Game", appId: "2000", depots: ["2001"], branches: [], lastVersion: null },
  ]);
  assert.equal(findGame(core, "1000").name, "Test Game");
  assert.equal(findGame(core, 2000).name, "Other Game");
  assert.equal(findGame(core, "test game").appId, "1000");
  assert.equal(findGame(core, "other").appId, "2000");
  assert.throws(() => findGame(core, "game"), /matches several games/);
  assert.throws(() => findGame(core, "nope"), /Unknown game "nope"\. Set up games: Test Game \(1000\), Other Game \(2000\)/);
  assert.throws(() => findGame(core, ""), /game is required/);
  assert.throws(() => findGame(core, { x: 1 }), /game is required/);
  core.store.config.projects = [];
  assert.throws(() => findGame(core, "1000"), /No games are set up/);
});

test("suggest_version", async () => {
  const { core } = setup();
  const { handlers } = createTools(core);
  const r = await handlers.suggest_version({ game: "Test Game" });
  assert.equal(r.game, "Test Game");
  assert.equal(r.suggested, "0.1.0");
  assert.equal(r.lastVersion, null);
  assert.ok(r.reason);
  await assert.rejects(handlers.suggest_version({}), /game is required/);
});

test("upload: runs, waits for the result and records the agent", async () => {
  const { core } = setup();
  const { handlers } = createTools(core);
  let started = null;
  core.on("started", (s) => { started = s; });
  const r = await handlers.upload({ game: "1000", version: "v0.8.2", notes: "Fixed the door\nmore" }, { callId: "c1", agent: "claude" });
  assert.equal(r.status, "success");
  assert.equal(r.version, "0.8.2");
  assert.equal(r.buildId, "15234567");
  assert.equal(r.preview, false);
  assert.equal(r.branch, null);
  assert.equal(r.by, "claude");
  assert.match(r.changes, /127 files added/);
  assert.equal(started.agent, "claude");
  assert.equal(core.store.history[0].agent, "claude");
  assert.match(core.store.history[0].desc, /^v0\.8\.2 - Fixed the door/);
  // The existing rules still apply.
  await assert.rejects(handlers.upload({ game: "Test Game", version: "0.8.2" }, {}), /already been uploaded/);
  const preview = await handlers.upload({ game: "Test Game", version: "0.8.2", preview: true }, {});
  assert.equal(preview.status, "success");
  assert.equal(preview.preview, true);
  // status lists the last uploads, newest first.
  const st = await handlers.status();
  assert.equal(st.uploading, false);
  assert.equal(st.running, null);
  assert.deepEqual(st.recent.map((e) => [e.version, e.status, e.preview]), [["0.8.2", "success", true], ["0.8.2", "success", false]]);
  assert.ok(st.recent[1].startedAt.endsWith("Z"));
});

test("upload: input validation", async () => {
  const { core } = setup();
  const { handlers } = createTools(core);
  await assert.rejects(handlers.upload({ game: "Test Game" }, {}), /version is required/);
  await assert.rejects(handlers.upload({ game: "Test Game", version: "1.0.0", preview: "yes" }, {}), /preview must be true or false/);
  await assert.rejects(handlers.upload({ game: "Test Game", version: "1.0.0", notes: 5 }, {}), /notes must be a string/);
  await assert.rejects(handlers.upload({ game: "Test Game", version: "not a version!" }, {}), /Enter a version number/);
  await assert.rejects(handlers.upload({ version: "1.0.0" }, {}), /game is required/);
  assert.equal(core.store.history.length, 0);
});

test("upload: refused while another upload runs; status shows progress; Stop cancels it", async () => {
  const { core } = setup();
  process.env.FAKE_DELAY = "400";
  const { handlers, cancel } = createTools(core);
  const pending = handlers.upload({ game: "Test Game", version: "1.0.0" }, { callId: "call-1", agent: "codex" });
  await new Promise((resolve) => core.once("started", resolve));
  await assert.rejects(handlers.upload({ game: "Test Game", version: "1.0.1" }, { callId: "call-2" }), /already running \(Test Game v1\.0\.0\)/);
  const st = await handlers.status();
  assert.equal(st.uploading, true);
  assert.equal(st.running.game, "Test Game");
  assert.equal(st.running.version, "1.0.0");
  assert.equal(typeof st.running.stage, "string");
  assert.equal(st.recent[0].status, "running");
  assert.deepEqual(cancel("call-2"), { cancelled: false }); // not the call that started it
  assert.deepEqual(cancel("call-1"), { cancelled: true });
  const r = await pending;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /"status":"cancelled"/);
  assert.equal(core.running(), false);
  assert.deepEqual(cancel("call-1"), { cancelled: false });
});

test("upload: a failed login is reported as a tool error with what to do", async () => {
  const { core } = setup();
  process.env.FAKE_MODE = "nologin";
  const { handlers } = createTools(core);
  const r = await handlers.upload({ game: "Test Game", version: "1.0.0" }, { callId: "x" });
  assert.equal(r.isError, true);
  const body = JSON.parse(r.content[0].text);
  assert.equal(body.status, "failed");
  assert.match(body.error, /Steam login/);
  assert.match(body.action, /sign in to Steam/);
});

test("upload: answers before Agent Tools' timeout while the upload keeps running", async () => {
  const { core } = setup();
  process.env.FAKE_DELAY = "300";
  const { handlers } = createTools(core, { waitMs: 100 });
  const done = finished(core);
  const r = await handlers.upload({ game: "Test Game", version: "2.0.0" }, { callId: "slow" });
  assert.equal(r.status, "running");
  assert.match(r.note, /status/);
  assert.equal(core.running(), true);
  assert.equal((await done).status, "success");
});

test("upload: Steam Core not set up", async () => {
  const { core } = setup({ cfg: { username: "", steamcmdPath: "", steamcmdFound: false, sdk: null } });
  const { handlers } = createTools(core);
  await assert.rejects(handlers.upload({ game: "Test Game", version: "1.0.0" }, {}), /No Steam username is set/);
  const st = await handlers.status();
  assert.deepEqual(st, { uploading: false, running: null, recent: [] });
});
