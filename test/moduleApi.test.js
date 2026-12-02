"use strict";
// Exports for other Vice modules (moduleApi.js), with a stubbed Steam Core and the fake steamcmd.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createModuleApi, authorize, EXPORTS } = require("../src/main/moduleApi");
const { setup, finished } = require("./helpers");

const FROM = "build-pipeline";

test("authorize: callers must declare steampipe-uploader in uses or requires", () => {
  assert.deepEqual(EXPORTS, ["games", "suggestVersion", "upload", "status", "cancel"]);
  const list = [
    { id: "build-pipeline", uses: ["steampipe-uploader", "unity"], requires: [] },
    { id: "needs-it", uses: [], requires: ["steampipe-uploader"] },
    { id: "stranger", uses: ["unity"], requires: [] },
  ];
  assert.doesNotThrow(() => authorize(list, "build-pipeline"));
  assert.doesNotThrow(() => authorize(list, "needs-it"));
  assert.throws(() => authorize(list, "stranger"), (e) => e.code === "NOT_ALLOWED" && /must list "steampipe-uploader"/.test(e.message));
  assert.throws(() => authorize(list, "unknown"), /must list/);
  assert.throws(() => authorize(undefined, "x"), /must list/);
});

test("games include depot folders; suggestVersion", async () => {
  const { core, content } = setup();
  const api = createModuleApi(core);
  assert.deepEqual(api.games(), [{ name: "Test Game", appId: "1000", depots: [{ id: "1001", path: content }], branches: ["beta"], lastVersion: null, repoPath: "" }]);
  const s = await api.suggestVersion(FROM, { game: "Test Game" });
  assert.equal(s.suggested, "0.1.0");
  await assert.rejects(api.suggestVersion(FROM, { game: "nope" }), /Unknown game/);
});

test("upload waits for the result and records the calling module", async () => {
  const { core } = setup();
  const api = createModuleApi(core, { nameOf: (id) => (id === FROM ? "Build Pipeline" : id) });
  const r = await api.upload(FROM, { game: "1000", version: "v1.2.0", notes: "Pipeline run" });
  assert.equal(r.status, "success");
  assert.equal(r.version, "1.2.0");
  assert.equal(r.buildId, "15234567");
  assert.equal(r.by, "Build Pipeline");
  assert.equal(core.store.history[0].by, "Build Pipeline");
  assert.equal(core.store.history[0].agent, undefined, "not marked as an AI upload");
  // existing rules still apply
  await assert.rejects(api.upload(FROM, { game: "1000", version: "1.2.0" }), /already been uploaded/);
  await assert.rejects(api.upload(FROM, { game: "1000" }), (e) => e.code === "BAD_ARGS");
  await assert.rejects(api.upload(FROM, { game: "1000", version: "1.3.0", preview: "y" }), (e) => e.code === "BAD_ARGS");
  const st = api.status(FROM, { entryId: r.entryId });
  assert.equal(st.uploading, false);
  assert.equal(st.entry.status, "success");
  assert.equal(api.status(FROM, {}).recent.length, 1);
  assert.deepEqual(api.status(FROM, { entryId: "nope" }).entry, null);
});

test("upload: failures reject with a code and the result", async () => {
  const { core } = setup();
  process.env.FAKE_MODE = "nologin";
  const api = createModuleApi(core);
  await assert.rejects(api.upload(FROM, { game: "Test Game", version: "1.0.0" }), (e) => {
    assert.equal(e.code, "NEEDS_LOGIN");
    assert.match(e.message, /Steam login/);
    assert.equal(e.result.status, "failed");
    return true;
  });
});

test("upload wait:false + status polling + cancel (only by the starter)", async () => {
  const { core } = setup();
  process.env.FAKE_DELAY = "400";
  const api = createModuleApi(core);
  const r = await api.upload(FROM, { game: "Test Game", version: "2.0.0", wait: false });
  assert.equal(r.status, "running");
  assert.ok(r.entryId);
  await assert.rejects(api.upload(FROM, { game: "Test Game", version: "2.0.1" }), (e) => e.code === "BUSY");
  const st = api.status(FROM, { entryId: r.entryId });
  assert.equal(st.uploading, true);
  assert.equal(st.entry.status, "running");
  assert.equal(st.running.entryId, r.entryId);
  assert.throws(() => api.cancel("someone-else", {}), (e) => e.code === "NOT_ALLOWED");
  assert.deepEqual(api.cancel(FROM, { entryId: "other" }), { cancelled: false });
  const done = finished(core);
  assert.deepEqual(api.cancel(FROM, { entryId: r.entryId }), { cancelled: true });
  assert.equal((await done).status, "cancelled");
  assert.equal(api.status(FROM, { entryId: r.entryId }).entry.status, "cancelled");
  assert.deepEqual(api.cancel(FROM, {}), { cancelled: false });
});

test("upload: a cancelled waiting upload rejects with UPLOAD_CANCELLED", async () => {
  const { core } = setup();
  process.env.FAKE_DELAY = "400";
  const api = createModuleApi(core);
  const p = api.upload(FROM, { game: "Test Game", version: "3.0.0" });
  await new Promise((resolve) => core.once("started", resolve));
  api.cancel(FROM, {});
  await assert.rejects(p, (e) => e.code === "UPLOAD_CANCELLED");
});
