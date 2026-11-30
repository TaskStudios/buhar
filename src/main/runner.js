"use strict";
// Runs steamcmd and reads its output (progress, BuildID, errors).

const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");
const { EventEmitter } = require("events");

const IS_WINDOWS = process.platform === "win32";
const BUILD_ID = /BuildID\s+(\d+)/i;

// [text to look for in the output, explanation for the user, needs a Steam login]
const HINTS = [
  ["cached credentials not found", "No saved Steam login. Sign in once with \"Steam login\".", true],
  ["password:", "Steam asked for the password: there is no saved login or it has expired. Sign in again with \"Steam login\".", true],
  ["steam guard", "Steam Guard code required. Sign in with \"Steam login\" and enter the code.", true],
  ["two-factor", "Steam Guard code required. Sign in with \"Steam login\" and enter the code.", true],
  ["invalid password", "Steam did not accept the password. Try again with \"Steam login\".", true],
  ["rate limit", "Too many login attempts. Wait a while (usually about 30 minutes) and try again.", false],
  ["failed to get application info", "Steam returned no info for this App ID. Check the App ID and that your account has access to this app.", false],
  ["access denied", "Your account may not upload to this app or depot. Check the \"Edit App Metadata\" and \"Publish App Changes To Steam\" permissions in Steamworks.", false],
  ["no connection", "Could not connect to Steam. Check your internet connection.", false],
  ["failed to load script", "steamcmd could not read the build script.", false],
  ["content root", "The content folder was not found or is empty.", false],
];

// Stages on the upload screen: [number, texts to look for in an output line]
const STAGES = [
  [1, ["loading steam api", "logging in"]],
  [2, ["starting appid", "building depot", "scanning"]],
  [3, ["uploading", "upload "]],
  [4, ["successfully finished", "committing"]],
];
const SUMMARY = /Summary:\s*(\d+) files added \(([^)]*)\),\s*(\d+) files changed \(([^)]*)\),\s*(\d+) files removed/i;
const PERCENT = /(\d{1,3}(?:\.\d+)?)\s*%/;
const PROGRESS = /([\d.]+)\s*MB\s*\((\d{1,3})%\)/;
const LOG_STAMP = /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\]\s?/;
const PIPE_GRACE = 15000; // fall back to the pipe output if steamcmd's log does not grow within this time

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// File count and total size of a folder. Returns a partial result when time runs out.
async function scanFolder(dir, limitSeconds = 20) {
  let files = 0, bytes = 0;
  const deadline = Date.now() + limitSeconds * 1000;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let items;
    try { items = await fs.promises.readdir(cur, { withFileTypes: true }); } catch { continue; }
    for (const it of items) {
      const full = path.join(cur, it.name);
      if (it.isDirectory()) stack.push(full);
      else if (it.isFile()) {
        try { bytes += (await fs.promises.stat(full)).size; files++; } catch { /* skip */ }
      }
    }
    if (Date.now() > deadline) return { files, bytes, partial: true };
  }
  return { files, bytes, partial: false };
}

function git(dir, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile("git", ["-C", dir, ...args], { timeout, windowsHide: true, encoding: "utf8" }, (err, stdout) => {
      resolve(err ? null : stdout);
    });
  });
}

// Short commit id if the folder is in a git repository ("+" = uncommitted changes).
async function gitInfo(dir) {
  if (!dir || !isDir(dir)) return "";
  const head = await git(dir, ["rev-parse", "--short", "HEAD"]);
  if (!head) return "";
  const dirty = ((await git(dir, ["status", "--porcelain"])) || "").trim();
  return head.trim() + (dirty ? "+" : "");
}

// Commit subjects since `commit` (newest first).
async function gitLogSince(dir, commit, limit = 60) {
  commit = String(commit || "").replace(/\+$/, "");
  if (!dir || !isDir(dir) || !/^[0-9a-f]{4,40}$/.test(commit)) return [];
  const out = await git(dir, ["log", `${commit}..HEAD`, "--no-merges", "--pretty=%s", "-n", String(limit)], 8000);
  return out ? out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
}

// The Player Settings version if the folder is a Unity project.
function unityVersion(dir) {
  if (!dir) return "";
  try {
    const text = fs.readFileSync(path.join(dir, "ProjectSettings", "ProjectSettings.asset"), "utf8");
    const m = /^\s*bundleVersion:\s*(\S+)/m.exec(text);
    return m ? m[1] : "";
  } catch { return ""; }
}

// One steamcmd run. Emits "update" (live status) and "done".
class Job extends EventEmitter {
  // consoleLog: steamcmd's own logs/console_log.txt. On Windows steamcmd buffers what it writes
  // to the pipe (percentages arrive late and all at once) but writes the log line by line, so
  // live progress is read from there.
  // expect: { scanSec, uploadSec } of the game's previous upload (for the time-left estimate).
  constructor({ entryId, args, cwd, logPath, preview = false, watchDir = null, consoleLog = null, expect = null }) {
    super();
    Object.assign(this, { entryId, args, cwd, logPath, preview, watchDir, consoleLog, expect });
    this.source = consoleLog ? "pending" : "pipe"; // pending | console | pipe
    this._pipeLines = [];
    this._clOffset = 0;
    this._clPending = "";
    this.phase = "";          // "" | scan | upload
    this.phaseAt = 0;
    this.mb = null;
    this.timing = {};         // scanStart, scanEnd, uploadStart, uploadEnd, uploadMB
    this.lines = [];
    this.status = "running";
    this.buildId = "";
    this.hint = "";
    this.needsLogin = false;
    this.stage = 0;
    this.percent = null;
    this.summary = "";
    this.exitCode = null;
    this.started = Date.now();
    this.finished = null;
    this.cancelled = false;
    this.proc = null;
    this._emitTimer = null;
  }

  start() {
    let pending = "";
    if (this.consoleLog) {
      try { this._clOffset = fs.statSync(this.consoleLog).size; } catch { this._clOffset = 0; }
      this._clTimer = setInterval(() => this._readConsoleLog(), 700);
    }
    try {
      let [cmd, ...rest] = this.args;
      // The fake steamcmd of the tests is a Node script.
      if (cmd.endsWith(".js")) { rest = [cmd, ...rest]; cmd = process.execPath; }
      this.proc = spawn(cmd, rest, { cwd: this.cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (err) {
      this._add("Could not start steamcmd: " + err.message);
      this.exitCode = -1;
      setImmediate(() => this._finish());
      return;
    }
    const onData = (chunk) => {
      pending += chunk.toString("utf8");
      const parts = pending.split(/[\r\n]+/);
      pending = parts.pop();
      parts.forEach((p) => this._pipe(p));
      this._changed();
    };
    this.proc.stdout.on("data", onData);
    this.proc.stderr.on("data", onData);
    this.proc.on("error", (err) => { this._add("Could not start steamcmd: " + err.message); });
    this.proc.on("close", (code) => {
      this._pipe(pending);
      this._readConsoleLog();
      if (this.source === "pending") this._usePipe();
      this.exitCode = code == null ? -1 : code;
      this._finish();
    });
    if (this.watchDir) {
      this._watch = setInterval(() => { this._readDepotLogs(); this._changed(); }, 1500);
    }
  }

  // A pipe line: while the log is read, the same lines come from there.
  _pipe(line) {
    if (this.source === "pipe") return this._add(line);
    if (this.source === "pending") {
      this._pipeLines.push(line);
      if (Date.now() - this.started > PIPE_GRACE) this._usePipe();
    }
  }

  _usePipe() {
    this.source = "pipe";
    clearInterval(this._clTimer);
    const lines = this._pipeLines;
    this._pipeLines = [];
    lines.forEach((l) => this._add(l));
  }

  // Reads the new part of steamcmd's log. Lines look like "[date time] text".
  _readConsoleLog() {
    if (this.source === "pipe" || !this.consoleLog) return;
    let fd;
    try {
      const size = fs.statSync(this.consoleLog).size;
      if (size < this._clOffset) this._clOffset = 0; // the file was replaced
      if (size === this._clOffset) return;
      const buf = Buffer.alloc(Math.min(size - this._clOffset, 4 * 1024 * 1024));
      fd = fs.openSync(this.consoleLog, "r");
      const n = fs.readSync(fd, buf, 0, buf.length, this._clOffset);
      this._clOffset += n;
      this._clPending += buf.toString("utf8", 0, n);
    } catch { return; }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* */ } }
    const parts = this._clPending.split(/\r?\n/);
    this._clPending = parts.pop();
    let got = false;
    for (let line of parts) {
      line = line.replace(LOG_STAMP, "");
      if (/^[.\s]*$/.test(line)) continue; // progress dots
      if (this.source === "pending") { this.source = "console"; this._pipeLines = []; }
      this._add(line);
      got = true;
    }
    if (got) this._changed();
  }

  // Throttles events: a few per second reach the UI.
  _changed() {
    if (this._emitTimer) return;
    this._emitTimer = setTimeout(() => { this._emitTimer = null; this._emit(); }, 250);
  }

  // Sends only the lines added since the last event.
  _emit() {
    const snap = this.snapshot(this._sent || 0);
    this._sent = snap.next;
    this.emit("update", snap);
  }

  // Reads the summary from the depot logs steamcmd writes to BuildOutput.
  // Console output can arrive late on Windows, so the real progress comes from here.
  _readDepotLogs() {
    let added = 0, changed = 0, removed = 0, uploading = false;
    const parts = [];
    let names;
    try { names = fs.readdirSync(this.watchDir).filter((n) => n.startsWith("depot_build_") && n.endsWith(".log")); }
    catch { return; }
    for (const name of names) {
      const p = path.join(this.watchDir, name);
      let text;
      try {
        if (fs.statSync(p).mtimeMs < this.started - 2000) continue;
        text = fs.readFileSync(p, "utf8");
      } catch { continue; }
      // The file also holds earlier runs; look at the last one only.
      const at = text.lastIndexOf("Starting build for depot");
      if (at >= 0) text = text.slice(at);
      const m = SUMMARY.exec(text);
      if (m) {
        added += +m[1]; changed += +m[3]; removed += +m[5];
        parts.push(`${m[2]} new, ${m[4]} changed`);
      }
      if (text.includes("missing chunks") || text.includes("Uploading new manifest")) uploading = true;
    }
    if (parts.length) this.summary = `${added} files added, ${changed} changed, ${removed} removed (${parts.join(" + ")})`;
    if (uploading && this.stage < 3 && !this.preview) { this.stage = 3; this.percent = null; }
  }

  _add(line) {
    line = String(line || "").trimEnd();
    if (!line) return;
    this.lines.push(line);
    const low = line.toLowerCase();
    const b = BUILD_ID.exec(line);
    if (b && low.includes("success")) this.buildId = b[1];
    for (const [n, needles] of STAGES) {
      if (n > this.stage && needles.some((x) => low.includes(x))) { this.stage = n; this.percent = null; }
    }
    const now = Date.now();
    if (low.startsWith("scanning content")) this._phase("scan", now);
    else if (low.startsWith("uploading content")) this._phase("upload", now);
    else if (low.includes("successfully finished") && this.phase) this._phase("", now);
    if (this.stage >= 2) { // earlier percentages are steamcmd updating itself
      const pr = PROGRESS.exec(line);
      const m = pr ? [null, pr[2]] : PERCENT.exec(line);
      if (m && +m[1] <= 100) {
        this.percent = +m[1];
        if (pr) {
          this.mb = +pr[1];
          if (this.phase === "upload" && this.percent > 0) this.timing.uploadMB = Math.round(this.mb * 100 / this.percent);
        }
      }
    }
    if (!this.hint) {
      for (const [needle, text, login] of HINTS) {
        if (low.includes(needle)) { this.hint = text; this.needsLogin = login; break; }
      }
    }
  }

  _phase(name, now) {
    const t = this.timing;
    if (this.phase === "scan") t.scanEnd = now;
    if (this.phase === "upload") t.uploadEnd = now;
    if (name === "scan") t.scanStart = now;
    if (name === "upload") { t.uploadStart = now; if (!t.scanEnd && t.scanStart) t.scanEnd = now; }
    this.phase = name;
    this.phaseAt = now;
    this.percent = null;
    this.mb = null;
  }

  // Timing summary (seconds); saved in the history and used to estimate the next upload.
  timingSummary() {
    const t = this.timing, sec = (a, b) => (a && b ? Math.round((b - a) / 1000) : null);
    return { scanSec: sec(t.scanStart, t.scanEnd), uploadSec: sec(t.uploadStart, t.uploadEnd), uploadMB: t.uploadMB || null };
  }

  // Time left and overall progress: from the speed of the current phase, and for phases that
  // have not started yet from the durations of the game's previous upload.
  _estimate(now) {
    if (this.status !== "running") return { eta: null, etaScan: null, etaUpload: null, overall: this.status === "success" ? 100 : null, rate: null };
    const exp = this.expect || {};
    const inPhase = (now - this.phaseAt) / 1000;
    const pct = this.percent;
    const live = (pct != null && pct >= 2 && inPhase >= 3) ? inPhase * (100 - pct) / pct : null;
    const rate = (this.mb != null && inPhase >= 3) ? this.mb / inPhase : null;
    const scanning = this.phase === "scan", uploading = this.phase === "upload";
    const scanDone = !!this.timing.scanEnd || uploading || this.stage >= 3;
    const upDone = this.preview || this.stage >= 4;
    const etaScan = scanDone ? 0 : scanning ? live : (exp.scanSec ?? null);
    const etaUpload = upDone ? 0 : uploading ? live : (exp.uploadSec ?? null);
    const eta = etaScan != null && etaUpload != null ? Math.max(1, Math.round(etaScan + etaUpload)) : null;
    // Overall bar: preparing 3%, scan and upload share the rest by their previous durations.
    const ws = exp.scanSec || 45, wu = this.preview ? 0 : (exp.uploadSec || 50), wp = 3;
    const f = pct != null ? pct / 100 : 0;
    let done = 0;
    if (this.stage >= 4) done = wp + ws + wu;
    else if (uploading || this.stage >= 3) done = wp + ws + wu * (uploading ? f : 0);
    else if (scanning) done = wp + ws * f;
    else if (this.stage >= 1) done = wp / 2;
    const overall = Math.min(99, Math.round(done * 100 / (wp + ws + wu)));
    const r = (x) => (x == null ? null : Math.round(x));
    return { eta, etaScan: r(etaScan), etaUpload: r(etaUpload), overall, rate: rate == null ? null : Math.round(rate * 10) / 10 };
  }

  _finish() {
    if (this.finished) return;
    clearInterval(this._clTimer);
    if (this.phase) this._phase("", Date.now());
    clearInterval(this._watch);
    clearTimeout(this._emitTimer);
    if (this.watchDir) this._readDepotLogs();
    this.finished = Date.now();
    const text = this.lines.join("\n").toLowerCase();
    if (this.cancelled) this.status = "cancelled";
    else if (this.exitCode === 0 && text.includes("successfully finished")) this.status = "success";
    else if (this.preview && this.exitCode === 0 && !this.hint && !text.includes("error") && !text.includes("fail")) {
      // A preview may not print the success line. For a real upload steamcmd's exit code
      // can't be trusted: the success line is required.
      this.status = "success";
    } else {
      this.status = "failed";
      if (!this.hint) this.hint = this._lastError();
    }
    try { fs.writeFileSync(this.logPath, this.lines.join("\n") + "\n", "utf8"); } catch { /* not important */ }
    this._emit();
    this.emit("done", this);
  }

  _lastError() {
    // The first error line usually names the cause; later ones follow from it.
    for (const line of this.lines) {
      const low = line.toLowerCase();
      if (low.includes("error") || low.includes("fail")) return line.trim().replace(/^\[[^\]]*\]:\s*/, "");
    }
    return `steamcmd exited with code ${this.exitCode}. See the log for details.`;
  }

  cancel() {
    this.cancelled = true;
    if (this.proc && this.proc.exitCode == null) {
      if (IS_WINDOWS && this.proc.pid) {
        // steamcmd may start child processes: end the whole tree.
        spawn("taskkill", ["/pid", String(this.proc.pid), "/t", "/f"], { windowsHide: true, stdio: "ignore" });
      } else {
        try { this.proc.kill(); } catch { /* already closed */ }
      }
    }
  }

  snapshot(since = 0) {
    return {
      entryId: this.entryId,
      status: this.status,
      from: since,
      lines: this.lines.slice(since),
      next: this.lines.length,
      buildId: this.buildId,
      stage: this.stage,
      summary: this.summary,
      percent: this.percent,
      phase: this.phase,
      mb: this.mb,
      uploadMB: this.timing.uploadMB || null,
      expect: this.expect,
      ...this._estimate(Date.now()),
      preview: this.preview,
      hint: this.status === "failed" ? this.hint : "",
      needsLogin: this.needsLogin && this.status === "failed",
      elapsed: Math.round(((this.finished || Date.now()) - this.started) / 100) / 10,
    };
  }
}

module.exports = { IS_WINDOWS, scanFolder, gitInfo, gitLogSince, unityVersion, Job, isDir, isFile };
