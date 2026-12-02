"use strict";

const call = (method, body) => window.uploader.call(method, body);

let S = null;            // state from the backend
let steam = null;        // Steam Core status: { available, error, username, steamcmdPath, steamcmdFound, sdk } (null = loading)
let sel = "";            // selected game
let view = "project";    // project | settings
let tab = "general";     // settings tab
let job = null;          // the run shown on screen
let migration = [];      // old data that can be imported: [{ kind, dir, projects, history }]
const drafts = {};       // form draft per game
const scans = {};        // folder summary per game
const suggests = {};     // version suggestion per game
const filters = {};      // history search per game
let loaderOpen = false;
let loaderLog = false;

const THEMES = [
  ["system", "System", null],
  ["steam", "Steam", ["#0e1116", "#161b22", "#62b0ff", "#29313c"]],
  ["violet", "Violet", ["#120e17", "#1a1422", "#e670b6", "#34283f"]],
  ["forest", "Forest", ["#0c1310", "#131c17", "#63d28d", "#27362d"]],
  ["night", "Night", ["#050506", "#0d0d10", "#f5a524", "#222228"]],
  ["sand", "Sand", ["#f3efe7", "#fbf8f2", "#b4561f", "#ddd4c4"]],
  ["light", "Light", ["#f4f5f7", "#ffffff", "#1668c4", "#dde1e7"]],
];
const ACCENTS = ["#62b0ff", "#7c8cff", "#b18cff", "#e670b6", "#ff6b6b", "#f5a524", "#e8c547", "#63d28d", "#2ec4b6"];
const PROJECT_COLORS = ["", "#62b0ff", "#b18cff", "#e670b6", "#ff6b6b", "#f5a524", "#63d28d", "#2ec4b6"];
const KIND = { patch: "Fix", minor: "New content", major: "Major", unity: "From Unity", first: "" };
const STAGES = ["Preparing", "Connecting to Steam", "Scanning files", "Uploading changed files", "Finishing"];
const UNITY_EXCLUDES = ["*.pdb", "*_BurstDebugInformation_DoNotShip*", "*_BackUpThisFolder_ButDontShipItWithYourGame*"];

const $ = (id) => document.getElementById(id);
const $$ = (q, root = document) => Array.from(root.querySelectorAll(q));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const nFiles = (n, more = "") => `${fmtCount(n)}${more} file${n === 1 && !more ? "" : "s"}`;
const nEntries = (n) => `${n} history ${n === 1 ? "entry" : "entries"}`;

function toast(text, ms) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, ms || 4500);
}

function remember(id) {
  sel = id;
  try { localStorage.setItem("spu.sel", id); } catch { /* not important */ }
}

// ---- formatting -----------------------------------------------------------
function fmtBytes(n) {
  if (!n) return "0 MB";
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
  if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
  return Math.max(1, Math.round(n / 1024)) + " KB";
}
const fmtCount = (n) => Number(n || 0).toLocaleString("en-US");
const fmtDate = (t) => new Date(t * 1000).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
function fmtDuration(s) {
  s = Math.round(s || 0);
  return s >= 60 ? Math.floor(s / 60) + " min " + (s % 60) + " s" : s + " s";
}
// Time left: rough and calm ("about 4 min"), it doesn't jump every second.
function fmtEta(s) {
  if (s == null) return "";
  if (s < 45) return "less than a minute";
  const m = Math.round(s / 60);
  return m < 60 ? "about " + m + " min" : "about " + Math.floor(m / 60) + " h " + (m % 60) + " min";
}
const fmtMB = (mb) => (mb >= 1024 ? (mb / 1024).toFixed(2) + " GB" : Math.round(mb) + " MB");

// Detail of the current phase: "Scanned 4.10 / 6.40 GB · 75 MB/s"
function phaseDetail(j) {
  if (!j.phase || j.percent == null || j.mb == null) return "";
  const total = j.percent > 0 ? j.mb * 100 / j.percent : null;
  const what = j.phase === "scan" ? "Scanned" : "Uploaded";
  return `${what} ${fmtMB(j.mb)}${total ? " / " + fmtMB(total) : ""}${j.rate ? " · " + j.rate + " MB/s" : ""}`;
}

// Time-left sentence. The upload time of a phase that hasn't started is taken from the previous build.
function etaText(j) {
  if (j.status !== "running") return "";
  if (j.eta != null) return fmtEta(j.eta) + " left";
  if (j.phase === "scan" && j.etaScan != null) return "Scan " + fmtEta(j.etaScan).replace("about ", "~") + " · upload time is known once the scan ends";
  return "Estimating time left…";
}

// ---- look -----------------------------------------------------------------
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? "#0b0f14" : "#ffffff";
}

function applyLook(s) {
  const root = document.documentElement;
  const theme = s.theme === "system" ? (darkQuery.matches ? "steam" : "light") : (s.theme || "steam");
  root.dataset.theme = theme;
  root.dataset.density = s.density || "normal";
  root.dataset.font = s.font || "system";
  root.style.setProperty("--r", (s.radius == null ? 10 : s.radius) + "px");
  const zoom = (s.fontScale || 100) / 100;
  if (window.uploader.zoom) window.uploader.zoom(zoom); else root.style.zoom = String(zoom);
  if (s.accent) {
    root.style.setProperty("--accent", s.accent);
    root.style.setProperty("--accent-ink", inkFor(s.accent));
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-ink");
  }
}
darkQuery.addEventListener("change", () => S && applyLook(S.settings));

// ---- Steam Core -------------------------------------------------------------
const steamReady = () => !!(steam && steam.available && !steam.error && steam.username && steam.steamcmdFound);

let steamLoading = null;
let steamAt = 0;
// Asks the backend for Steam Core's status (when the tab is shown, focused, or modules change).
function refreshSteam(force) {
  if (steamLoading || (!force && Date.now() - steamAt < 1500)) return steamLoading;
  steamLoading = call("steam")
    .then((s) => setSteam(s))
    .catch((e) => setSteam({ available: false, error: e.message }))
    .finally(() => { steamLoading = null; steamAt = Date.now(); });
  return steamLoading;
}

function setSteam(s) {
  const before = JSON.stringify(steam);
  steam = s;
  if (S && JSON.stringify(steam) !== before) {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes((document.activeElement || {}).tagName);
    if (view === "settings" || !project() || !steam.available || !typing) render();
    else drawPill();
  }
}

function drawPill() {
  const pill = $("cmdPill");
  let cls = "pill bad", text;
  if (!steam) { cls = "pill"; text = "Checking Steam Core…"; }
  else if (!steam.available) text = "Steam Core missing";
  else if (steam.error) text = "Steam Core error";
  else if (!steam.steamcmdFound) text = "steamcmd not found";
  else if (!steam.username) text = "No Steam username";
  else { cls = "pill ok"; text = steam.username; }
  pill.className = cls;
  pill.textContent = text;
  pill.title = steam ? (steam.error || steam.steamcmdPath || "") : "";
  $("loginBtn").disabled = !steamReady();
}

async function openSteamCore() {
  try { await call("openSteamCore"); } catch (e) { toast(e.message, 7000); }
}

function needsCoreView() {
  return `<div class="welcome">
    <h1>SteamPipe Uploader needs Steam Core</h1>
    <p>Steam Core holds your Steam username, steamcmd and the Steamworks SDK for all Steam modules.</p>
    <div class="note bad">${esc((steam && steam.error) || "Steam Core is not installed or is turned off.")}</div>
    <p class="help">Open Vice → <b>Modules</b>, then install or turn on <b>Steam Core</b>. This page updates by itself.</p>
  </div>`;
}

// ---- version suggestion -------------------------------------------------------
function bumps(last) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(last || "");
  if (!m) return ["0.1.0", "1.0.0"];
  const [a, b, c] = [+m[1], +(m[2] || 0), +(m[3] || 0)];
  return [`${a}.${b}.${c + 1}`, `${a}.${b + 1}.0`, `${a + 1}.0.0`];
}
function suggestionFor(p) {
  return suggests[p.id] || { pick: bumps(p.lastVersion)[0], reason: "", commits: [], options: bumps(p.lastVersion).map((v) => ({ kind: "first", version: v })) };
}

const project = () => (S ? S.projects.find((p) => p.id === sel) || null : null);

function draftFor(p) {
  if (!drafts[p.id]) drafts[p.id] = { version: suggestionFor(p).pick, touched: false, notes: "", branch: (p.branches || [])[0] || "", preview: false };
  return drafts[p.id];
}

// ---- main render ------------------------------------------------------------
function render() {
  $("appVersion").textContent = "v" + S.version;
  applyLook(S.settings);
  drawPill();
  $("settingsBtn").classList.toggle("active", view === "settings");

  if (!project() && S.projects.length) remember(S.projects[0].id);
  drawSidebar();

  if (view === "settings") { $("main").innerHTML = settingsView(); bindSettings(); return; }
  if (steam && !steam.available) { $("main").innerHTML = needsCoreView(); drawLoader(); return; }
  const p = project();
  $("main").innerHTML = p ? projectView(p) : welcomeView();
  if (p) bindProject(p); else bindWelcome();
}

function drawSidebar() {
  const runningId = job && job.status === "running" ? job.projectId : "";
  $("projectList").innerHTML = S.projects.map((p) =>
    `<button class="proj ${p.id === sel && view === "project" ? "active" : ""}" data-id="${esc(p.id)}" draggable="true" ${p.color ? `style="--pc:${esc(p.color)}"` : ""}>
      <i class="pdot"></i><span class="ptxt"><b>${esc(p.name)}</b><span class="sub">${esc(p.appId)}${p.lastVersion ? " · v" + esc(p.lastVersion) : ""}</span></span>
      ${p.id === runningId ? `<i class="live" title="Uploading"></i>` : ""}
    </button>`).join("");
  $$(".proj").forEach((b) => {
    b.onclick = () => { view = "project"; remember(b.dataset.id); render(); loadScan(); };
    b.ondragstart = (e) => { e.dataTransfer.setData("text/plain", b.dataset.id); b.classList.add("dragging"); };
    b.ondragend = () => b.classList.remove("dragging");
    b.ondragover = (e) => { e.preventDefault(); b.classList.add("dropbefore"); };
    b.ondragleave = () => b.classList.remove("dropbefore");
    b.ondrop = async (e) => {
      e.preventDefault();
      b.classList.remove("dropbefore");
      const from = e.dataTransfer.getData("text/plain");
      if (!from || from === b.dataset.id) return;
      const ids = S.projects.map((p) => p.id).filter((id) => id !== from);
      ids.splice(ids.indexOf(b.dataset.id), 0, from);
      S = await call("reorderProjects", { ids });
      drawSidebar();
    };
  });
}

const SOURCE_NAMES = { module: "the Buhar module", standalone: "the Buhar desktop app" };

function migrationCard() {
  if (S.projects.length || !migration.length) return "";
  return migration.map((m) => {
    const what = [m.projects ? plural(m.projects, "game") : "", m.history ? nEntries(m.history) : ""].filter(Boolean).join(" and ");
    const from = SOURCE_NAMES[m.kind] || "an older version";
    return `<div class="note info migrate"><b>Import ${m.projects ? plural(m.projects, "game") : "your data"} from ${esc(from)}</b>
      <span>Found ${esc(what)} in ${esc(from)} (<code>${esc(m.dir)}</code>). Games, version history, logs and look settings are copied here; the old data is left untouched.</span>
      <div class="row" style="margin-top:8px"><button class="btn small primary" data-import="${esc(m.kind)}">Import</button><button class="btn small ghost" data-skip="${esc(m.kind)}">Not now</button></div></div>`;
  }).join("");
}

function welcomeView() {
  const s = steam || {};
  const core = !steam ? `<span class="help">Checking…</span>`
    : steam.username && steam.steamcmdFound ? `<span class="done">${esc(s.username)} ✓</span>`
    : `<button class="btn small" data-act="core">Open Steam Core</button>`;
  return `<div class="welcome">
    <h1>Let's get ready to upload to Steam</h1>
    <p>Three steps. After that every upload is one click and every version is on record.</p>
    ${migrationCard()}
    <ul class="steps">
      <li><span>1. Set up Steam Core (Steam username and steamcmd)</span>${core}</li>
      <li><span>2. Sign in to Steam once</span><button class="btn small" data-act="login" ${steamReady() ? "" : "disabled"}>Steam login</button></li>
      <li><span>3. Add your game (App ID, Depot ID, build folder)</span><button class="btn small primary" data-act="add">Add game</button></li>
    </ul>
  </div>`;
}

function bindWelcome() {
  $$("[data-act=core]").forEach((b) => { b.onclick = openSteamCore; });
  $$("[data-act=login]").forEach((b) => { b.onclick = steamLogin; });
  $$("[data-act=add]").forEach((b) => { b.onclick = () => openProject(null); });
  $$("[data-import]").forEach((b) => { b.onclick = () => importSource(b.dataset.import, b); });
  $$("[data-skip]").forEach((b) => { b.onclick = () => { migration = migration.filter((m) => m.kind !== b.dataset.skip); render(); }; });
}

function afterImport(r) {
  S = r.state;
  migration = [];
  toast(`Imported ${plural(r.projects, "game")} and ${nEntries(r.entries)}.`);
  render();
  loadScan();
}

async function importSource(kind, btn) {
  if (btn) { btn.disabled = true; btn.textContent = "Importing…"; }
  try { afterImport(await call("importSource", { kind })); }
  catch (e) {
    toast(e.message, 7000);
    if (btn) { btn.disabled = false; btn.textContent = "Import"; }
  }
}

async function importFolder() {
  const r = await call("pickFolder", { title: "Choose an old data folder (with config.json)" });
  if (!r.path) return;
  try { afterImport(await call("importFolder", { dir: r.path })); }
  catch (e) { toast(e.message, 7000); }
}

function scanLine(p) {
  const sc = scans[p.id];
  if (!sc) return "";
  const missing = sc.depots.filter((d) => !d.exists);
  if (missing.length) return `<span style="color:var(--bad)">Folder not found: depot ${esc(missing.map((d) => d.id).join(", "))}</span>`;
  const files = sc.depots.reduce((a, d) => a + d.files, 0);
  const bytes = sc.depots.reduce((a, d) => a + d.bytes, 0);
  const more = sc.depots.some((d) => d.partial) ? "+" : "";
  return `<span>${nFiles(files, more)} · ${fmtBytes(bytes)}${more}</span>` + (sc.commit ? `<span>git <code>${esc(sc.commit)}</code></span>` : "");
}

function projectView(p) {
  const d = draftFor(p);
  const branches = p.branches || [];
  const opts = [`<option value="">Upload only, don't set live</option>`]
    .concat(branches.map((b) => `<option value="${esc(b)}" ${d.branch === b ? "selected" : ""}>Set live on ${esc(b)}</option>`)).join("");
  const sg = suggestionFor(p);
  const chips = sg.options.map((o) => `<button class="chip ${o.version === sg.pick ? "pick" : ""}" data-v="${esc(o.version)}">${KIND[o.kind] ? `<small>${esc(KIND[o.kind])}</small>` : ""}${esc(o.version)}</button>`).join("");
  const fill = sg.commits.length ? `<button class="linkbtn" id="fillNotes">Fill from the last ${plural(sg.commits.length, "commit")}</button>` : "";
  const setup = steam && !steamReady()
    ? `<div class="note warn">${esc(steam.error || (!steam.steamcmdFound ? "steamcmd was not found." : "No Steam username is set."))} <button class="btn small" data-act="core">Open Steam Core settings</button></div>`
    : "";
  return `<div class="wrap">
    <div class="head">
      <div>
        <h1>${esc(p.name)}</h1>
        <div class="meta"><span>App ID <code>${esc(p.appId)}</code></span><span>${plural(p.depots.length, "depot")}</span><span id="scanLine" style="display:contents">${scanLine(p)}</span></div>
      </div>
      <div class="actions">
        <button class="btn ghost" id="openFolder" title="Open the build folder in Explorer">Open folder</button>
        <a class="btn ghost" href="https://partner.steamgames.com/apps/builds/${esc(p.appId)}" target="_blank" rel="noopener">Open in Steamworks ↗</a>
        <button class="btn" id="editBtn">Edit</button>
      </div>
    </div>

    <section class="card">
      <h2>New upload</h2>
      <div class="card-body">
        ${setup}
        <div class="grid">
          <label class="f">Version
            <input type="text" id="fVersion" value="${esc(d.version)}" placeholder="1.0.0" spellcheck="false">
            <span class="chips">${chips}</span>
            <span class="help">${esc(sg.reason)}</span>
          </label>
          <label class="f">After uploading
            <select id="fBranch" ${d.preview ? "disabled" : ""}>${opts}</select>
            <span class="help">Steam only lets you change the <b>default</b> branch players get in the Steamworks dashboard.</span>
          </label>
          <label class="f full"><span class="row" style="justify-content:space-between"><span>What changed in this version?</span>${fill}</span>
            <textarea id="fNotes" placeholder="The first line becomes the build description in Steamworks">${esc(d.notes)}</textarea>
          </label>
        </div>
        <div class="foot">
          <label class="check"><input type="checkbox" id="fPreview" ${d.preview ? "checked" : ""}> Preview: nothing is uploaded, the build is only checked</label>
          <button class="btn primary" id="uploadBtn" ${S.running ? "disabled" : ""}>${d.preview ? "Run preview" : "Upload to Steam"}</button>
        </div>
        <div class="err" id="uploadErr"></div>
      </div>
      <div id="runBox"></div>
    </section>

    <section class="card">
      <h2>Version history</h2>
      ${S.history.some((e) => e.projectId === p.id) ? `<div class="filter"><input type="text" id="hFilter" placeholder="Search version, notes or BuildID" value="${esc(filters[p.id] || "")}" spellcheck="false"></div>` : ""}
      <div id="historyBox">${historyView(p)}</div>
    </section>
  </div>`;
}

function statusBadge(e) {
  if (e.status === "running") return `<span class="badge live">Running</span>`;
  if (e.status === "success") return e.preview ? `<span class="badge">Preview OK</span>` : `<span class="badge ok">Uploaded</span>`;
  if (e.status === "cancelled") return `<span class="badge warn">Cancelled</span>`;
  if (e.status === "interrupted") return `<span class="badge warn">Interrupted</span>`;
  return `<span class="badge bad">Failed</span>`;
}

function historyView(p) {
  const all = S.history.filter((e) => e.projectId === p.id);
  if (!all.length) return `<div class="empty">No uploads yet. After the first upload every version is listed here.</div>`;
  // The "live" badge does not depend on the search.
  const liveIds = new Set();
  const seen = {};
  for (const e of all) if (e.branch && e.status === "success" && !seen[e.branch]) { seen[e.branch] = true; liveIds.add(e.id); }
  const q = (filters[p.id] || "").toLowerCase().trim();
  const rows = q ? all.filter((e) => [e.version, e.notes, e.buildId, e.branch, e.commit].join(" ").toLowerCase().includes(q)) : all;
  if (!rows.length) return `<div class="empty">No entries match the search.</div>`;
  const body = rows.map((e) => {
    let branch = `<span class="sub">—</span>`;
    if (e.branch && e.status === "success") {
      branch = liveIds.has(e.id) ? `<span class="badge live" title="The last build this tool set live on this branch">${esc(e.branch)} · live</span>` : `<span class="badge">${esc(e.branch)}</span>`;
    } else if (e.branch) branch = `<span class="badge">${esc(e.branch)}</span>`;
    const sub = [e.notes ? esc(e.notes.split("\n")[0]) : "", e.commit ? `git <code>${esc(e.commit)}</code>` : "", e.agent ? `by AI (${esc(e.agent)})` : "", e.by ? `via ${esc(e.by)}` : ""].filter(Boolean).join(" · ");
    const diff = e.summary ? `<div class="sub">${esc(e.summary)}</div>` : "";
    const fail = e.status === "failed" && e.hint ? `<div class="sub" style="color:var(--bad)">${esc(e.hint)}</div>` : "";
    return `<tr>
      <td class="ver">v${esc(e.version)}</td>
      <td>${statusBadge(e)}${sub ? `<div class="sub">${sub}</div>` : ""}${diff}${fail}</td>
      <td>${branch}</td>
      <td class="num">${e.buildId ? esc(e.buildId) : `<span class="sub">—</span>`}</td>
      <td class="num">${fmtBytes(e.bytes)}<div class="sub">${nFiles(e.files)}</div></td>
      <td class="num">${fmtDate(e.startedAt)}<div class="sub">${e.status === "running" ? "" : fmtDuration(e.duration)}</div></td>
      <td class="tools">${e.status === "running" ? "" : `<button class="btn small ghost" data-log="${esc(e.id)}">Log</button> <button class="btn small ghost danger" data-del="${esc(e.id)}">Delete</button>`}</td>
    </tr>`;
  }).join("");
  return `<div class="table-wrap"><table>
    <thead><tr><th>Version</th><th>Status</th><th>Branch</th><th>BuildID</th><th>Size</th><th>Date</th><th></th></tr></thead>
    <tbody>${body}</tbody></table></div>`;
}

function bindHistory(p) {
  $$("[data-log]").forEach((b) => { b.onclick = () => openLog(b.dataset.log); });
  $$("[data-del]").forEach((b) => { b.onclick = () => confirmBox("Delete this entry from the history?", "The build on Steam is not touched; only this record is removed.", "Delete entry", async () => { S = await call("deleteEntry", { id: b.dataset.del }); render(); }); });
}

function bindProject(p) {
  const d = draftFor(p);
  $("fVersion").oninput = (e) => { d.version = e.target.value; d.touched = true; };
  if ($("fillNotes")) $("fillNotes").onclick = (ev) => {
    ev.preventDefault();
    d.notes = suggestionFor(p).commits.map((c) => "- " + c).join("\n");
    $("fNotes").value = d.notes;
  };
  $("fNotes").oninput = (e) => { d.notes = e.target.value; };
  $("fBranch").onchange = (e) => { d.branch = e.target.value; };
  $("fPreview").onchange = (e) => { d.preview = e.target.checked; render(); };
  $$(".chip").forEach((c) => { c.onclick = (ev) => { ev.preventDefault(); d.version = c.dataset.v; d.touched = true; $("fVersion").value = c.dataset.v; }; });
  $$("[data-act=core]").forEach((b) => { b.onclick = openSteamCore; });
  $("editBtn").onclick = () => openProject(p);
  $("openFolder").onclick = () => call("openPath", { path: p.depots[0].path });
  $("uploadBtn").onclick = () => startUpload(p);
  if ($("hFilter")) $("hFilter").oninput = (e) => { filters[p.id] = e.target.value; $("historyBox").innerHTML = historyView(p); bindHistory(p); };
  bindHistory(p);
  drawRun();
}

async function loadScan() {
  const p = project();
  if (!p) return;
  try {
    scans[p.id] = await call("scan", { projectId: p.id });
    const el = $("scanLine");
    if (el && view === "project" && project() && project().id === p.id) el.innerHTML = scanLine(p);
  } catch { /* the summary is optional */ }
  try {
    suggests[p.id] = await call("suggest", { projectId: p.id });
    const d = draftFor(p);
    if (!d.touched) d.version = suggests[p.id].pick;
    const typing = [$("fNotes"), $("fVersion"), $("hFilter")].includes(document.activeElement);
    if (view === "project" && project() && project().id === p.id && $("overlay").hidden && !typing) render();
  } catch { /* keep the local guess */ }
}

// ---- upload ---------------------------------------------------------------
function newJob(snap, extra) {
  return { entryId: snap.entryId, status: "running", lines: [], next: 0, stage: 0, percent: null, elapsed: 0, overall: null, eta: null, phase: "", mb: null, rate: null, ...extra };
}

async function startUpload(p) {
  const d = draftFor(p);
  $("uploadErr").textContent = "";
  $("uploadBtn").disabled = true;
  try {
    const res = await call("upload", { projectId: p.id, version: d.version, notes: d.notes, branch: d.branch, preview: d.preview });
    if (!job || job.entryId !== res.entryId) job = newJob(res, { projectId: p.id, version: d.version.replace(/^[vV]/, ""), preview: d.preview });
    loaderOpen = true;
    loaderLog = false;
    S = await call("state");
    render();
  } catch (e) {
    $("uploadErr").textContent = e.message;
    $("uploadBtn").disabled = false;
  }
}

// An upload was started (here or by an AI agent): show it.
async function onStarted(info) {
  if (job && job.entryId === info.entryId) return;
  S = await call("state");
  job = newJob({ entryId: info.entryId }, { projectId: info.projectId, version: info.version, preview: info.preview });
  loaderOpen = true;
  view = "project";
  remember(info.projectId);
  closeModal();
  render();
  resync();
}

// Progress event from the backend. Lines arrive in chunks (from..next).
function onJob(snap) {
  if (!job || job.entryId !== snap.entryId) {
    const e = S && S.history.find((x) => x.id === snap.entryId);
    if (!e) return;
    job = newJob(snap, { projectId: e.projectId, version: e.version, preview: e.preview });
  }
  if (snap.from > job.next) { resync(); return; }   // lines were missed
  job.lines = job.lines.concat(snap.lines.slice(job.next - snap.from));
  job.next = snap.next;
  Object.assign(job, {
    status: snap.status, elapsed: snap.elapsed, buildId: snap.buildId, hint: snap.hint,
    needsLogin: snap.needsLogin, stage: snap.stage || 0, summary: snap.summary || "", percent: snap.percent,
    overall: snap.overall ?? null, eta: snap.eta ?? null, etaScan: snap.etaScan ?? null, etaUpload: snap.etaUpload ?? null,
    phase: snap.phase || "", mb: snap.mb ?? null, rate: snap.rate ?? null, expect: snap.expect || null,
  });
  drawRun();
}

async function resync() {
  const snap = await call("job", { since: 0 });
  if (!job || snap.entryId !== job.entryId) return;
  job.lines = [];
  job.next = 0;
  onJob(snap);
}

async function onFinished(entry) {
  if (job && job.entryId === entry.id) {
    if (entry.status === "success" && !entry.preview) delete drafts[entry.projectId];
  }
  delete suggests[entry.projectId];
  S = await call("state");
  render();
  loadScan();
}

function resultNote() {
  if (job.status === "success") return `<div class="note ok">${job.preview ? "The preview finished without problems. Nothing was uploaded." : "v" + esc(job.version) + " was uploaded to Steam" + (job.buildId ? " (BuildID " + esc(job.buildId) + ")." : ".")}</div>`;
  if (job.status === "cancelled") return `<div class="note warn">The upload was cancelled.</div>`;
  return `<div class="note bad">${esc(job.hint || "The upload failed.")}${job.needsLogin ? ` <button class="btn small" data-login>Steam login</button>` : ""}</div>`;
}

const WAIT = "Starting steamcmd… The first run can take a few minutes while it updates itself.";

// Full-screen upload screen. A percentage is only shown when steamcmd reports one.
function drawLoader() {
  const el = $("loader");
  if (!job || !loaderOpen) { el.hidden = true; el.innerHTML = ""; return; }
  const p = S.projects.find((x) => x.id === job.projectId);
  const sc = scans[job.projectId];
  const size = sc ? fmtBytes(sc.depots.reduce((a, d) => a + d.bytes, 0)) : "";
  const running = job.status === "running";
  const stages = STAGES.map((label, i) => ({ label, i })).filter((s) => !(job.preview && s.i === 3));
  if (job.preview) stages[2].label = "Checking files";
  const list = stages.map((s) => {
    const done = !running ? job.status === "success" : s.i < job.stage;
    const now = running && s.i === job.stage;
    return `<li class="${done ? "done" : now ? "now" : ""}">${esc(s.label)}${now && job.percent != null ? " · " + Math.round(job.percent) + "%" : ""}</li>`;
  }).join("");
  let ring, title, bar, actions, note = "";
  if (running) {
    ring = `<div class="ring"></div>`;
    title = job.preview ? "Running preview" : "Uploading v" + esc(job.version) + " to Steam";
    const detail = phaseDetail(job);
    bar = (job.overall != null && job.stage >= 1
      ? `<div class="bar big"><i style="width:${Math.max(2, Math.min(100, job.overall))}%"></i></div>`
      : `<div class="bar big indet"><i></i></div>`)
      + `<div class="eta"><b>${job.overall != null && job.stage >= 1 ? job.overall + "%" : ""}</b><span>${esc(etaText(job))}</span></div>`
      + (detail ? `<div class="help eta-detail">${esc(detail)}</div>` : "");
    actions = `<button class="btn" id="ldHide">Continue in background</button><button class="btn danger" id="ldCancel">Cancel</button>`;
  } else {
    const kind = job.status === "success" ? "ok" : job.status === "cancelled" ? "warn" : "bad";
    ring = `<div class="ring ${kind}">${kind === "ok" ? "✓" : kind === "warn" ? "–" : "!"}</div>`;
    title = job.status === "success" ? (job.preview ? "Preview finished" : "v" + esc(job.version) + " uploaded") : job.status === "cancelled" ? "Cancelled" : "Upload failed";
    bar = `<div class="bar"><i style="width:${job.status === "success" ? 100 : 0}%"></i></div>`;
    actions = `<button class="btn primary" id="ldHide">Close</button>`;
    note = resultNote();
  }
  const log = $("ldLog");
  const stick = !log || log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
  el.innerHTML = `<div class="loader-card">
    ${ring}
    <h2>${title}</h2>
    <div class="sub">${esc(p ? p.name : "")}${size ? " · " + size : ""} · ${fmtDuration(job.elapsed)}</div>
    ${bar}
    <ol class="stages">${list}</ol>
    ${job.summary ? `<div class="help">Compared to the previous build: ${esc(job.summary)}</div>` : running && job.stage === 2 ? `<div class="help">Steam only uploads changed files. The whole folder is scanned first; for big games this takes a few minutes.</div>` : ""}
    ${note}
    <details ${loaderLog ? "open" : ""} id="ldDetails"><summary>steamcmd log</summary><div class="log" id="ldLog">${esc(job.lines.join("\n") || WAIT)}</div></details>
    <div class="loader-actions">${actions}</div>
  </div>`;
  el.hidden = false;
  const nl = $("ldLog");
  if (stick) nl.scrollTop = nl.scrollHeight;
  $("ldDetails").ontoggle = (e) => { loaderLog = e.target.open; };
  $("ldHide").onclick = () => { loaderOpen = false; drawLoader(); };
  if ($("ldCancel")) $("ldCancel").onclick = () => call("cancel");
  $$("[data-login]", el).forEach((b) => { b.onclick = () => { loaderOpen = false; drawLoader(); steamLogin(); }; });
}

function drawRun() {
  drawLoader();
  drawSidebar();
  const box = $("runBox");
  if (!box) return;
  if (!job || job.projectId !== sel) { box.innerHTML = ""; return; }
  let head, note = "";
  if (job.status === "running") {
    const eta = job.eta != null ? " · " + fmtEta(job.eta) + " left" : "";
    head = `<b><span class="spin"></span>${job.preview ? "Preview" : "Uploading v" + esc(job.version)}… <span class="help">${esc(STAGES[job.stage] || "")}${job.overall != null && job.stage >= 1 ? " · " + job.overall + "%" : ""}${eta} · ${fmtDuration(job.elapsed)}</span></b><span class="row"><button class="btn small" id="showLoader">Full screen</button><button class="btn small danger" id="cancelBtn">Cancel</button></span>`;
  } else {
    head = `<b>Last run</b><button class="btn small ghost" id="closeRun">Close</button>`;
    note = resultNote();
  }
  const wait = job.status === "running" && !job.lines.length ? WAIT : "";
  const old = $("logBox");
  const stick = !old || old.scrollTop + old.clientHeight >= old.scrollHeight - 30;
  box.innerHTML = `<div class="run"><div class="run-head">${head}</div>${note}<div class="log" id="logBox">${esc(job.lines.join("\n") || wait)}</div></div>`;
  const log = $("logBox");
  if (stick) log.scrollTop = log.scrollHeight;
  if ($("cancelBtn")) $("cancelBtn").onclick = () => call("cancel");
  if ($("closeRun")) $("closeRun").onclick = () => { job = null; drawRun(); };
  if ($("showLoader")) $("showLoader").onclick = () => { loaderOpen = true; drawLoader(); };
  $$("[data-login]", box).forEach((b) => { b.onclick = steamLogin; });
}

async function steamLogin() {
  try {
    await call("login");
    toast("Enter your password and Steam Guard code in the \"Steam login\" tab. Close the tab when it's done; the login is remembered.", 9000);
  } catch (e) { toast(e.message, 7000); }
}

// ---- settings page ----------------------------------------------------------
function openSettings(t) {
  view = "settings";
  if (t) tab = t;
  closeModal();
  render();
  refreshSteam(true);
}

const TABS = [["general", "General"], ["look", "Appearance"], ["notify", "Notifications"]];

function settingsView() {
  if (!TABS.some(([id]) => id === tab)) tab = "general";
  const tabs = TABS.map(([id, name]) => `<button class="tab ${tab === id ? "on" : ""}" data-tab="${id}">${name}</button>`).join("");
  const pane = { general: generalPane, look: lookPane, notify: notifyPane }[tab]();
  return `<div class="settings"><nav class="tabs"><h1>Settings</h1>${tabs}<button class="tab" id="backBtn" style="margin-top:12px">← Back to games</button></nav><div class="pane">${pane}</div></div>`;
}

const toggle = (key, on) => `<label class="toggle"><input type="checkbox" data-set="${key}" ${on ? "checked" : ""}><i></i></label>`;
const setrow = (title, help, ctl, cls = "") => `<div class="setrow ${cls}"><div class="lbl"><b>${title}</b>${help ? `<span class="help">${help}</span>` : ""}</div><div class="ctl">${ctl}</div></div>`;
const seg = (key, value, items) => `<div class="seg">${items.map(([v, n]) => `<button data-seg="${key}" data-v="${v}" class="${value === v ? "on" : ""}">${n}</button>`).join("")}</div>`;
const okText = (text) => `<span class="done" style="color:var(--ok)">${text}</span>`;
const badText = (text) => `<span style="color:var(--bad)">${text}</span>`;

function steamCard() {
  const s = steam;
  let rows;
  if (!s) rows = `<div class="card-body help">Reading Steam Core…</div>`;
  else if (!s.available || s.error) rows = `<div class="card-body"><div class="note bad" style="margin:0">${esc(s.error || "Steam Core is not available.")}</div></div>`;
  else {
    const sdk = s.sdk && s.sdk.version ? `v${esc(s.sdk.version)}${s.sdk.date ? " · " + esc(s.sdk.date) : ""}${s.sdk.busy ? " · " + (s.sdk.busy === "zip" ? "installing…" : "updating steamcmd…") : ""}` : "";
    rows = setrow("Steam username", s.username ? okText(esc(s.username) + " ✓") : badText("Not set"), "")
      + setrow("steamcmd", s.steamcmdFound ? okText("Found ✓") + `<br><code>${esc(s.steamcmdPath)}</code>` : badText("Not found"), "")
      + setrow("Steamworks SDK", sdk || "Not found (steamcmd is not inside an SDK folder)", "");
  }
  return `<section class="card"><h2>Steam</h2>
      <div class="card-body help" style="padding-bottom:0">Your Steam username, steamcmd and the Steamworks SDK are managed by <b>Steam Core</b> and shared with other Steam modules. Your password is never stored: you sign in once in a terminal tab and steamcmd remembers the login.</div>
      ${rows}
      <div class="setrow"><span></span><div class="ctl"><button class="btn" id="sLogin" ${steamReady() ? "" : "disabled"}>Steam login</button><button class="btn primary" id="sCore">Open Steam Core settings</button></div></div>
    </section>`;
}

function generalPane() {
  return `${steamCard()}
    <section class="card"><h2>Data</h2>
      ${setrow("Import from an older version", "Choose an old data folder (the one with <code>config.json</code>); games, history and logs are copied. Existing entries are kept.", `<button class="btn" id="sImport">Choose folder…</button>`)}
      ${setrow("Data folder", `<code>${esc(S.dataDir)}</code>`, `<button class="btn" id="sData">Open in Explorer</button>`)}
    </section>`;
}

function lookPane() {
  const s = S.settings;
  const themes = THEMES.map(([id, name, c]) => {
    const pv = c
      ? `<div class="pv" style="background:${c[0]}"><i style="background:${c[1]};border-right:1px solid ${c[3]}"></i><div class="pm"><s style="background:${c[2]};width:60%"></s><s style="background:${c[3]};width:85%"></s><s style="background:${c[3]};width:45%"></s></div></div>`
      : `<div class="pv" style="background:linear-gradient(135deg,#0e1116 50%,#f4f5f7 50%)"><i></i><div class="pm"><s style="background:#62b0ff;width:60%"></s><s style="background:#888;width:85%"></s></div></div>`;
    return `<button class="theme ${s.theme === id ? "on" : ""}" data-theme-pick="${id}">${pv}<span>${name}</span></button>`;
  }).join("");
  const accents = ACCENTS.map((c) => `<button class="acc ${s.accent === c ? "on" : ""}" data-accent="${c}" style="background:${c}" title="${c}"></button>`).join("");
  const custom = s.accent && !ACCENTS.includes(s.accent);
  return `<section class="card"><h2>Theme</h2><div class="themes">${themes}</div></section>
    <section class="card"><h2>Color and style</h2>
      ${setrow("Accent color", "Buttons, selected items and the progress bar use this color.", `<div class="accents"><button class="btn small ghost ${!s.accent ? "on" : ""}" data-accent="">Theme's</button>${accents}<label class="acc custom ${custom ? "on" : ""}" title="Custom color"><input type="color" id="accCustom" value="${esc(s.accent || "#62b0ff")}"></label></div>`)}
      ${setrow("Text size", "Makes the whole interface bigger or smaller.", `<input type="range" min="80" max="140" step="5" data-range="fontScale" value="${s.fontScale}"><span class="rangeval" id="rv-fontScale">${s.fontScale}%</span>`)}
      ${setrow("Corners", "How round cards and buttons are.", `<input type="range" min="0" max="18" step="1" data-range="radius" value="${s.radius}"><span class="rangeval" id="rv-radius">${s.radius}px</span>`)}
      ${setrow("Density", "Line spacing and padding.", seg("density", s.density, [["compact", "Compact"], ["normal", "Normal"], ["comfy", "Comfy"]]))}
      ${setrow("Font", "", seg("font", s.font, [["system", "Segoe UI"], ["bahnschrift", "Bahnschrift"], ["mono", "Monospace"]]))}
      <div class="setrow"><span></span><div class="ctl"><button class="btn small ghost" id="lookReset">Reset to defaults</button></div></div>
    </section>`;
}

function notifyPane() {
  const s = S.settings;
  return `<section class="card"><h2>Notifications</h2>
      ${setrow("Desktop notification", "Shows a Windows notification when an upload finishes, fails or is cancelled, also while this tab is closed. Click it to open the game.", toggle("notifications", s.notifications))}
      ${setrow("Sound", "Play a sound when an upload finishes.", toggle("soundOnDone", s.soundOnDone))}
    </section>`;
}

let saveTimer = null;
async function saveSetting(patch, rerender = true) {
  try {
    S = await call("saveSettings", patch);
    applyLook(S.settings);
    if (rerender) render();
  } catch (e) { toast(e.message); }
}

function bindSettings() {
  $$("[data-tab]").forEach((b) => { b.onclick = () => { tab = b.dataset.tab; render(); }; });
  $("backBtn").onclick = () => { view = "project"; render(); loadScan(); };
  $$("[data-set]").forEach((el) => { el.onchange = () => saveSetting({ [el.dataset.set]: el.checked }, false); });
  $$("[data-seg]").forEach((b) => { b.onclick = () => saveSetting({ [b.dataset.seg]: b.dataset.v }); });

  if (tab === "general") {
    $("sCore").onclick = openSteamCore;
    $("sLogin").onclick = steamLogin;
    $("sImport").onclick = importFolder;
    $("sData").onclick = () => call("openDataDir");
  }

  if (tab === "look") {
    $$("[data-theme-pick]").forEach((b) => { b.onclick = () => saveSetting({ theme: b.dataset.themePick }); });
    $$("[data-accent]").forEach((b) => { b.onclick = () => saveSetting({ accent: b.dataset.accent }); });
    const custom = $("accCustom");
    custom.oninput = () => applyLook({ ...S.settings, accent: custom.value });
    custom.onchange = () => saveSetting({ accent: custom.value });
    $$("[data-range]").forEach((r) => {
      const key = r.dataset.range;
      r.oninput = () => {
        const v = +r.value;
        $("rv-" + key).textContent = key === "fontScale" ? v + "%" : v + "px";
        if (key === "radius" || key === "fontScale") applyLook({ ...S.settings, [key]: v });
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveSetting({ [key]: v }, false), 250);
      };
    });
    $("lookReset").onclick = () => saveSetting({ theme: "steam", accent: "", fontScale: 100, radius: 10, density: "normal", font: "system" });
  }
}

// ---- dialogs --------------------------------------------------------------
function openModal(html) {
  $("modal").innerHTML = html;
  $("overlay").hidden = false;
  $$("[data-close]").forEach((b) => { b.onclick = closeModal; });
  const first = $("modal").querySelector("input[type=text]");
  if (first) first.focus();
}
function closeModal() { $("overlay").hidden = true; $("modal").innerHTML = ""; }

function confirmBox(title, text, action, fn) {
  openModal(`<h2>${esc(title)}</h2><p class="help" style="font-size:13px">${esc(text)}</p><div class="foot"><button class="btn" data-close>Cancel</button><button class="btn danger" id="okBtn">${esc(action)}</button></div>`);
  $("okBtn").onclick = async () => { closeModal(); try { await fn(); } catch (e) { toast(e.message); } };
}

let pd = null; // game being edited

function openProject(p) {
  pd = p ? JSON.parse(JSON.stringify(p)) : { id: "", name: "", appId: "", depots: [{ id: "", path: "", exclude: [] }], branches: ["beta"], repoPath: "", color: "" };
  drawProject();
}

function readProject() {
  pd.name = $("pName").value;
  pd.appId = $("pApp").value;
  pd.branches = $("pBranches").value.split(",").map((s) => s.trim()).filter(Boolean);
  pd.repoPath = $("pRepo").value;
  pd.depots.forEach((d, i) => {
    d.id = $("dId" + i).value;
    d.path = $("dPath" + i).value;
    d.exclude = $("dEx" + i).value.split(",").map((s) => s.trim()).filter(Boolean);
  });
}

function drawProject(error) {
  const depots = pd.depots.map((d, i) => `<div class="depot">
      <label class="f">Depot ID<input type="text" id="dId${i}" value="${esc(d.id)}" placeholder="${esc(pd.appId ? String(+pd.appId + 1) : "1001")}" spellcheck="false"></label>
      <label class="f">Build folder (the folder with the game's .exe)
        <span class="row"><input type="text" id="dPath${i}" value="${esc(d.path)}" spellcheck="false"><button class="btn" data-browse="dPath${i}">Browse…</button></span>
      </label>
      <label class="f full">Files to exclude (comma separated)
        <span class="row"><input type="text" id="dEx${i}" value="${esc((d.exclude || []).join(", "))}" placeholder="*.pdb" spellcheck="false"><button class="btn" data-unity="${i}" title="Adds the Unity folders that should not be shipped">Unity preset</button>${pd.depots.length > 1 ? `<button class="btn danger" data-rm="${i}">Remove</button>` : ""}</span>
      </label>
    </div>`).join("");
  const colors = PROJECT_COLORS.map((c) => `<button class="acc ${pd.color === c ? "on" : ""}" data-pcolor="${c}" style="background:${c || "var(--accent)"}" title="${c ? c : "Accent color"}"></button>`).join("");
  openModal(`<h2>${pd.id ? "Edit game" : "Add game"}</h2>
    <div class="grid">
      <label class="f">Game name<input type="text" id="pName" value="${esc(pd.name)}"></label>
      <label class="f">App ID<input type="text" id="pApp" value="${esc(pd.appId)}" placeholder="480" spellcheck="false"></label>
      <div class="f full">Sidebar color<div class="colors">${colors}</div></div>
    </div>
    <div class="side-title" style="padding:18px 0 8px">Depots</div>
    ${depots}
    <button class="btn dashed" id="addDepot">+ Add depot</button>
    <div class="grid" style="margin-top:16px">
      <label class="f">Beta branches (comma separated)<input type="text" id="pBranches" value="${esc((pd.branches || []).join(", "))}" placeholder="beta, test" spellcheck="false">
        <span class="help">Create the branch in Steamworks first.</span></label>
      <label class="f">Source folder (optional)
        <span class="row"><input type="text" id="pRepo" value="${esc(pd.repoPath)}" spellcheck="false"><button class="btn" data-browse="pRepo">Browse…</button></span>
        <span class="help">If it is a git repository, each upload records the commit; if it is a Unity project, the version is suggested from it.</span></label>
    </div>
    <div class="err" id="pErr">${esc(error || "")}</div>
    <div class="foot">
      ${pd.id ? `<button class="btn danger" id="pDelete">Delete game</button>` : "<span></span>"}
      <span class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pSave">Save</button></span>
    </div>`);
  $("addDepot").onclick = () => { readProject(); pd.depots.push({ id: "", path: "", exclude: [] }); drawProject(); };
  $$("[data-rm]").forEach((b) => { b.onclick = () => { readProject(); pd.depots.splice(+b.dataset.rm, 1); drawProject(); }; });
  $$("[data-pcolor]").forEach((b) => { b.onclick = () => { readProject(); pd.color = b.dataset.pcolor; drawProject(); }; });
  $$("[data-unity]").forEach((b) => { b.onclick = () => {
    readProject();
    const d = pd.depots[+b.dataset.unity];
    UNITY_EXCLUDES.forEach((x) => { if (!d.exclude.includes(x)) d.exclude.push(x); });
    drawProject();
  }; });
  $$("[data-browse]").forEach((b) => { b.onclick = async () => {
    const field = b.dataset.browse;
    const r = await call("pickFolder", { start: $(field).value || undefined, title: field === "pRepo" ? "Choose the source folder" : "Choose the build folder" });
    if (r.path) $(field).value = r.path;
  }; });
  $("pSave").onclick = async () => {
    readProject();
    try {
      const r = await call("saveProject", pd);
      S = r.state; remember(r.id); delete drafts[r.id]; delete scans[r.id]; delete suggests[r.id];
      view = "project";
      closeModal(); render(); loadScan();
    } catch (e) { $("pErr").textContent = e.message; }
  };
  if ($("pDelete")) $("pDelete").onclick = () => confirmBox(`Delete "${pd.name}"?`, "The game is removed from this tool. Its history entries and the builds on Steam stay as they are.", "Delete game", async () => { S = await call("deleteProject", { id: pd.id }); remember(""); render(); loadScan(); });
}

async function openLog(id) {
  const r = await call("log", { id });
  openModal(`<h2>steamcmd log</h2><div class="log" style="max-height:60vh">${esc(r.text || "No log for this entry.")}</div><div class="foot"><span></span><button class="btn primary" data-close>Close</button></div>`);
}

// ---- start ----------------------------------------------------------------
$("settingsBtn").onclick = () => (view === "settings" ? (view = "project", render(), loadScan()) : openSettings());
$("loginBtn").onclick = steamLogin;
$("addProjectBtn").onclick = () => openProject(null);
$("overlay").addEventListener("mousedown", (e) => { if (e.target === $("overlay")) closeModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("overlay").hidden) closeModal();
  else if (e.ctrlKey && e.key === ",") { e.preventDefault(); openSettings(); }
  else if (e.ctrlKey && e.key.toLowerCase() === "n" && $("overlay").hidden) { e.preventDefault(); openProject(null); }
});
// Steam Core may have been changed in its own tab: check again when this tab comes back.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshSteam(); });
window.addEventListener("focus", () => refreshSteam());

window.uploader.on("job", onJob);
window.uploader.on("started", onStarted);
window.uploader.on("finished", onFinished);
window.uploader.on("toast", (t) => toast(t, 7000));
window.uploader.on("steam", (s) => setSteam(s));
window.uploader.on("settings", (s) => { if (S) { S.settings = s; applyLook(s); } });
window.uploader.on("nav:project", (id) => { view = "project"; remember(id); closeModal(); render(); loadScan(); });

(async function init() {
  try { sel = localStorage.getItem("spu.sel") || ""; } catch { sel = ""; }
  S = await call("state");
  if (!S.projects.length) {
    try { migration = await call("migrationSources"); } catch { migration = []; }
  }
  if (S.running) {
    const e = S.history.find((x) => x.id === S.runningEntry);
    if (e) {
      job = newJob({ entryId: e.id }, { projectId: e.projectId, version: e.version, preview: e.preview });
      loaderOpen = true;
      remember(e.projectId);
      resync();
    }
  }
  render();
  loadScan();
  refreshSteam(true);
})();
