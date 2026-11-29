// Testler icin steamcmd taklidi. FAKE_MODE: ok | nologin
// Gercek steamcmd gibi her satiri BUHAR_CONSOLE_LOG gunlugune de zaman damgasiyla yazar;
// ilerleme noktalari gunlukte ayri satirlardir.
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const mode = process.env.FAKE_MODE || "ok";
const clog = process.env.BUHAR_CONSOLE_LOG;
const delay = +(process.env.FAKE_DELAY || 0);
const stamp = () => "[" + new Date().toISOString().replace("T", " ").slice(0, 19) + "] ";
const log = (t) => { if (clog) try { fs.appendFileSync(clog, stamp() + t + "\n"); } catch { /* gunluk klasoru yok */ } };
const say = (t) => { process.stdout.write(t + "\n"); log(t); };
const dots = (n) => { for (let i = 0; i < n; i++) log("."); };
const sleep = (ms) => ms && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

say("Steam Console Client (c) Valve Corporation - version 1773188060");
say("-- type 'quit' to exit --");
if (!args.includes("+login")) process.exit(0); // "+quit": yalnizca kendini gunceller
say("Loading Steam API...OK");
say(`Logging in user '${args[args.indexOf("+login") + 1]}' to Steam Public...`);
if (mode === "nologin") {
  say("Cached credentials not found.");
  say("password: ");
  say("FAILED (Invalid Password)");
  process.exit(0); // gercek steamcmd de hata durumunda 0 donebilir
}
say("OK");
const script = args[args.indexOf("+run_app_build") + 1];
const text = fs.readFileSync(script, "utf8");
const preview = text.includes('"Preview" "1"');
say("Starting AppID 1000 build (flags 0x0).");
say("Building depot 1001...");
say("Scanning content");
for (const pct of [25, 50, 75, 100]) { dots(5); say(`.................................................. ${(pct * 62.1).toFixed(1)}MB (${pct}%)`); sleep(delay); }
const out = /"BuildOutput" "([^"]+)"/.exec(text)[1];
fs.appendFileSync(path.join(out, "depot_build_1001.log"),
  "[t]: Starting build for depot 1001, content path is x\n" +
  "[t]: Summary: 127 files added (5.64 GB), 44 files changed (406.32 MB), 20 files removed (550.97 MB)\n" +
  "[t]: Uploading 890 out of 890 missing chunks.\n");
if (!preview) {
  say("Uploading content...");
  for (const pct of [20, 40, 60, 80]) { dots(3); say(`...... ${(pct * 4.65).toFixed(1)}MB (${pct}%)`); sleep(delay); }
}
say(preview ? "Successfully finished AppID 1000 build (preview)." : "Successfully finished AppID 1000 build (BuildID 15234567).");
