// Testler icin steamcmd taklidi. FAKE_MODE: ok | nologin
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const mode = process.env.FAKE_MODE || "ok";
const say = (t) => process.stdout.write(t + "\n");

say("Steam Console Client (c) Valve Corporation - version 1773188060");
say("-- type 'quit' to exit --");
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
const out = /"BuildOutput" "([^"]+)"/.exec(text)[1];
fs.appendFileSync(path.join(out, "depot_build_1001.log"),
  "[t]: Starting build for depot 1001, content path is x\n" +
  "[t]: Summary: 127 files added (5.64 GB), 44 files changed (406.32 MB), 20 files removed (550.97 MB)\n" +
  "[t]: Uploading 890 out of 890 missing chunks.\n");
for (const pct of [10, 45, 80, 100]) say(`.................................................. ${(pct * 62.1).toFixed(1)}MB (${pct}%)`);
say(preview ? "Successfully finished AppID 1000 build (preview)." : "Successfully finished AppID 1000 build (BuildID 15234567).");
