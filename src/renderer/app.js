"use strict";

const call = (method, body) => window.buhar.call(method, body);

let S = null;            // ana surecten gelen durum
let U = { state: "idle" }; // guncelleme durumu
let sel = "";            // secili oyun
let view = "project";    // project | settings
let tab = "general";     // ayarlar sekmesi
let job = null;          // ekranda gosterilen calisma
let legacy = [];         // ice aktarilabilecek eski Buhar verileri
let sdk = null;          // Steamworks SDK ve steamcmd surum bilgisi
let sdkBusy = "";        // "" | steamcmd | zip
let sdkArm = false;      // zip kurulumu icin ikinci tik bekleniyor
const drafts = {};       // oyun basina form taslagi
const scans = {};        // oyun basina klasor ozeti
const suggests = {};     // oyun basina surum onerisi
const filters = {};      // oyun basina gecmis aramasi
let loaderOpen = false;
let loaderLog = false;

const THEMES = [
  ["system", "Sistem", null],
  ["buhar", "Buhar", ["#0e1116", "#161b22", "#62b0ff", "#29313c"]],
  ["mor", "Mor", ["#120e17", "#1a1422", "#e670b6", "#34283f"]],
  ["orman", "Orman", ["#0c1310", "#131c17", "#63d28d", "#27362d"]],
  ["gece", "Gece", ["#050506", "#0d0d10", "#f5a524", "#222228"]],
  ["kum", "Kum", ["#f3efe7", "#fbf8f2", "#b4561f", "#ddd4c4"]],
  ["acik", "Açık", ["#f4f5f7", "#ffffff", "#1668c4", "#dde1e7"]],
];
const ACCENTS = ["#62b0ff", "#7c8cff", "#b18cff", "#e670b6", "#ff6b6b", "#f5a524", "#e8c547", "#63d28d", "#2ec4b6"];
const PROJECT_COLORS = ["", "#62b0ff", "#b18cff", "#e670b6", "#ff6b6b", "#f5a524", "#63d28d", "#2ec4b6"];
const KIND = { patch: "Düzeltme", minor: "Yeni içerik", major: "Büyük sürüm", unity: "Unity'deki", first: "" };
const STAGES = ["Hazırlanıyor", "Steam'e bağlanılıyor", "Dosyalar taranıyor", "Değişen dosyalar yükleniyor", "Tamamlanıyor"];
const UNITY_EXCLUDES = ["*.pdb", "*_BurstDebugInformation_DoNotShip*", "*_BackUpThisFolder_ButDontShipItWithYourGame*"];

const $ = (id) => document.getElementById(id);
const $$ = (q, root = document) => Array.from(root.querySelectorAll(q));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function toast(text, ms) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, ms || 4500);
}

function remember(id) {
  sel = id;
  try { localStorage.setItem("buhar.sel", id); } catch { /* onemli degil */ }
}

// ---- bicimlendirme --------------------------------------------------------
function fmtBytes(n) {
  if (!n) return "0 MB";
  if (n >= 1073741824) return (n / 1073741824).toFixed(2).replace(".", ",") + " GB";
  if (n >= 1048576) return (n / 1048576).toFixed(1).replace(".", ",") + " MB";
  return Math.max(1, Math.round(n / 1024)) + " KB";
}
const fmtCount = (n) => Number(n || 0).toLocaleString("tr-TR");
const fmtDate = (t) => new Date(t * 1000).toLocaleString("tr-TR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
function fmtDuration(s) {
  s = Math.round(s || 0);
  return s >= 60 ? Math.floor(s / 60) + " dk " + (s % 60) + " sn" : s + " sn";
}
// Kalan sure: kaba ve sakin ("yaklasik 4 dk"), saniye saniye zıplamaz.
function fmtEta(s) {
  if (s == null) return "";
  if (s < 45) return "1 dakikadan az";
  const m = Math.round(s / 60);
  return m < 60 ? "yaklaşık " + m + " dk" : "yaklaşık " + Math.floor(m / 60) + " sa " + (m % 60) + " dk";
}
const fmtMB = (mb) => (mb >= 1024 ? (mb / 1024).toFixed(2).replace(".", ",") + " GB" : Math.round(mb) + " MB");

// Asamanin ayrintisi: "Taranan 4,10 / 6,40 GB · 75 MB/sn"
function phaseDetail(j) {
  if (!j.phase || j.percent == null || j.mb == null) return "";
  const total = j.percent > 0 ? j.mb * 100 / j.percent : null;
  const what = j.phase === "scan" ? "Taranan" : "Yüklenen";
  return `${what} ${fmtMB(j.mb)}${total ? " / " + fmtMB(total) : ""}${j.rate ? " · " + String(j.rate).replace(".", ",") + " MB/sn" : ""}`;
}

// Kalan sure cumlesi. Henuz baslamamis yukleme suresi onceki build'den tahmin edilir.
function etaText(j) {
  if (j.status !== "running") return "";
  if (j.eta != null) return fmtEta(j.eta) + " kaldı";
  if (j.phase === "scan" && j.etaScan != null) return "Tarama " + fmtEta(j.etaScan).replace("yaklaşık ", "~") + " · yükleme süresi tarama bitince belli olur";
  return "Kalan süre hesaplanıyor…";
}

function fmtAgo(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "az önce";
  if (s < 3600) return Math.floor(s / 60) + " dk önce";
  return Math.floor(s / 3600) + " sa önce";
}

// ---- gorunum --------------------------------------------------------------
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.36 ? "#0b0f14" : "#ffffff";
}

function applyLook(s) {
  const root = document.documentElement;
  const theme = s.theme === "system" ? (darkQuery.matches ? "buhar" : "acik") : (s.theme || "buhar");
  root.dataset.theme = theme;
  root.dataset.density = s.density || "normal";
  root.dataset.font = s.font || "system";
  root.style.setProperty("--r", (s.radius == null ? 10 : s.radius) + "px");
  if (s.accent) {
    root.style.setProperty("--accent", s.accent);
    root.style.setProperty("--accent-ink", inkFor(s.accent));
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--accent-ink");
  }
}
darkQuery.addEventListener("change", () => S && applyLook(S.settings));

// ---- surum onerisi ----------------------------------------------------------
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

// ---- ana cizim ------------------------------------------------------------
function render() {
  $("appVersion").textContent = "v" + S.version;
  applyLook(S.settings);
  const pill = $("cmdPill");
  if (!S.steamcmd) { pill.className = "pill bad"; pill.textContent = "steamcmd bulunamadı"; }
  else if (!S.settings.username) { pill.className = "pill bad"; pill.textContent = "Steam kullanıcı adı yok"; }
  else { pill.className = "pill ok"; pill.textContent = S.settings.username; }
  pill.title = S.steamcmd || "";
  $("updateDot").hidden = !["available", "downloading", "ready"].includes(U.state);
  $("settingsBtn").classList.toggle("active", view === "settings");
  drawBanner();

  if (!project() && S.projects.length) remember(S.projects[0].id);
  drawSidebar();

  if (view === "settings") { $("main").innerHTML = settingsView(); bindSettings(); return; }
  const p = project();
  $("main").innerHTML = p ? projectView(p) : welcomeView();
  if (p) bindProject(p); else bindWelcome();
}

function drawSidebar() {
  const runningId = job && job.status === "running" ? job.projectId : "";
  $("projectList").innerHTML = S.projects.map((p) =>
    `<button class="proj ${p.id === sel && view === "project" ? "active" : ""}" data-id="${esc(p.id)}" draggable="true" ${p.color ? `style="--pc:${esc(p.color)}"` : ""}>
      <i class="pdot"></i><span class="ptxt"><b>${esc(p.name)}</b><span class="sub">${esc(p.appId)}${p.lastVersion ? " · v" + esc(p.lastVersion) : ""}</span></span>
      ${p.id === runningId ? `<i class="live" title="Yükleniyor"></i>` : ""}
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

function drawBanner() {
  const el = $("banner");
  if (U.state === "ready") {
    el.innerHTML = `<span>Buhar <b>v${esc(U.version)}</b> indirildi.</span><span class="grow"></span><button class="btn small ghost" id="bnLater">Sonra</button><button class="btn small primary" id="bnInstall">Yeniden başlat ve kur</button>`;
    el.hidden = !!drawBanner.dismissed;
    $("bnLater").onclick = () => { drawBanner.dismissed = true; el.hidden = true; };
    $("bnInstall").onclick = installUpdate;
  } else {
    el.hidden = true;
  }
}

async function installUpdate() {
  const r = await call("updateInstall");
  if (r && r.error) toast(r.error);
}

function welcomeView() {
  const cmd = S.steamcmd ? `<span class="done">Bulundu ✓</span>` : `<button class="btn small" data-act="steamcmd">Yolunu göster</button>`;
  const user = S.settings.username ? `<span class="done">${esc(S.settings.username)} ✓</span>` : `<button class="btn small" data-act="settings">Gir</button>`;
  const imp = legacy.length ? `<div class="note info" style="margin-bottom:18px">Eski Buhar verilerin bulundu: <code>${esc(legacy[0])}</code><div class="row" style="margin-top:8px"><button class="btn small primary" data-act="import" data-dir="${esc(legacy[0])}">Oyunları ve geçmişi içe aktar</button></div></div>` : "";
  return `<div class="welcome">
    <h1>Steam'e yüklemeye hazırlanalım</h1>
    <p>Üç adım var. Bittiğinde her yükleme tek tık ve her sürüm kayıt altında olur.</p>
    ${imp}
    <ul class="steps">
      <li><span>1. steamcmd (Steamworks SDK içinde gelir)</span>${cmd}</li>
      <li><span>2. Steam kullanıcı adın</span>${user}</li>
      <li><span>3. Oyununu ekle (App ID, Depot ID, build klasörü)</span><button class="btn small primary" data-act="add">Oyun ekle</button></li>
    </ul>
  </div>`;
}

function bindWelcome() {
  $$("[data-act=settings]").forEach((b) => { b.onclick = () => openSettings("general"); });
  $$("[data-act=steamcmd]").forEach((b) => { b.onclick = pickSteamcmd; });
  $$("[data-act=add]").forEach((b) => { b.onclick = () => openProject(null); });
  $$("[data-act=import]").forEach((b) => { b.onclick = () => importLegacy(b.dataset.dir); });
}

async function importLegacy(dir) {
  try {
    const r = await call("importLegacy", { dir });
    S = r.state;
    legacy = legacy.filter((d) => d !== dir);
    toast(`${r.projects} oyun ve ${r.entries} geçmiş kaydı içe aktarıldı.`);
    render();
    loadScan();
  } catch (e) { toast(e.message, 7000); }
}

async function pickSteamcmd() {
  const r = await call("pickFile", { title: "steamcmd.exe dosyasını seç", exe: true, start: S.steamcmd || undefined });
  if (!r.path) return;
  try { S = await call("saveSettings", { steamcmdPath: r.path }); render(); toast("steamcmd yolu kaydedildi."); }
  catch (e) { toast(e.message); }
}

function scanLine(p) {
  const sc = scans[p.id];
  if (!sc) return "";
  const missing = sc.depots.filter((d) => !d.exists);
  if (missing.length) return `<span style="color:var(--bad)">Klasör bulunamadı: depot ${esc(missing.map((d) => d.id).join(", "))}</span>`;
  const files = sc.depots.reduce((a, d) => a + d.files, 0);
  const bytes = sc.depots.reduce((a, d) => a + d.bytes, 0);
  const more = sc.depots.some((d) => d.partial) ? "+" : "";
  return `<span>${fmtCount(files)}${more} dosya · ${fmtBytes(bytes)}${more}</span>` + (sc.commit ? `<span>git <code>${esc(sc.commit)}</code></span>` : "");
}

function projectView(p) {
  const d = draftFor(p);
  const branches = p.branches || [];
  const opts = [`<option value="">Sadece yükle, canlıya alma</option>`]
    .concat(branches.map((b) => `<option value="${esc(b)}" ${d.branch === b ? "selected" : ""}>${esc(b)} dalında canlıya al</option>`)).join("");
  const sg = suggestionFor(p);
  const chips = sg.options.map((o) => `<button class="chip ${o.version === sg.pick ? "pick" : ""}" data-v="${esc(o.version)}">${KIND[o.kind] ? `<small>${esc(KIND[o.kind])}</small>` : ""}${esc(o.version)}</button>`).join("");
  const fill = sg.commits.length ? `<button class="linkbtn" id="fillNotes">Son ${sg.commits.length} commit'ten doldur</button>` : "";
  return `<div class="wrap">
    <div class="head">
      <div>
        <h1>${esc(p.name)}</h1>
        <div class="meta"><span>App ID <code>${esc(p.appId)}</code></span><span>${p.depots.length} depot</span><span id="scanLine" style="display:contents">${scanLine(p)}</span></div>
      </div>
      <div class="actions">
        <button class="btn ghost" id="openFolder" title="Build klasörünü Gezgin'de aç">Klasörü aç</button>
        <a class="btn ghost" href="https://partner.steamgames.com/apps/builds/${esc(p.appId)}" target="_blank" rel="noopener">Steamworks'te aç ↗</a>
        <button class="btn" id="editBtn">Düzenle</button>
      </div>
    </div>

    <section class="card">
      <h2>Yeni yükleme</h2>
      <div class="card-body">
        <div class="grid">
          <label class="f">Sürüm
            <input type="text" id="fVersion" value="${esc(d.version)}" placeholder="1.0.0" spellcheck="false">
            <span class="chips">${chips}</span>
            <span class="help">${esc(sg.reason)}</span>
          </label>
          <label class="f">Yüklendikten sonra
            <select id="fBranch" ${d.preview ? "disabled" : ""}>${opts}</select>
            <span class="help">Oyuncuların gördüğü <b>default</b> dalını Steam yalnızca Steamworks panelinden değiştirtir.</span>
          </label>
          <label class="f full"><span class="row" style="justify-content:space-between"><span>Bu sürümde ne değişti?</span>${fill}</span>
            <textarea id="fNotes" placeholder="İlk satır Steamworks'teki build açıklamasına yazılır">${esc(d.notes)}</textarea>
          </label>
        </div>
        <div class="foot">
          <label class="check"><input type="checkbox" id="fPreview" ${d.preview ? "checked" : ""}> Önizleme: hiçbir şey yüklenmez, yalnızca kontrol edilir</label>
          <button class="btn primary" id="uploadBtn" ${S.running ? "disabled" : ""}>${d.preview ? "Önizlemeyi çalıştır" : "Steam'e yükle"}</button>
        </div>
        <div class="err" id="uploadErr"></div>
      </div>
      <div id="runBox"></div>
    </section>

    <section class="card">
      <h2>Sürüm geçmişi</h2>
      ${S.history.some((e) => e.projectId === p.id) ? `<div class="filter"><input type="text" id="hFilter" placeholder="Sürüm, not ya da BuildID ara" value="${esc(filters[p.id] || "")}" spellcheck="false"></div>` : ""}
      <div id="historyBox">${historyView(p)}</div>
    </section>
  </div>`;
}

function statusBadge(e) {
  if (e.status === "running") return `<span class="badge live">Sürüyor</span>`;
  if (e.status === "success") return e.preview ? `<span class="badge">Önizleme tamam</span>` : `<span class="badge ok">Yüklendi</span>`;
  if (e.status === "cancelled") return `<span class="badge warn">İptal edildi</span>`;
  if (e.status === "interrupted") return `<span class="badge warn">Yarıda kaldı</span>`;
  return `<span class="badge bad">Başarısız</span>`;
}

function historyView(p) {
  const all = S.history.filter((e) => e.projectId === p.id);
  if (!all.length) return `<div class="empty">Henüz yükleme yok. İlk yüklemeden sonra her sürüm burada listelenir.</div>`;
  // "canli" rozeti filtreden bagimsiz hesaplanir.
  const liveIds = new Set();
  const seen = {};
  for (const e of all) if (e.branch && e.status === "success" && !seen[e.branch]) { seen[e.branch] = true; liveIds.add(e.id); }
  const q = (filters[p.id] || "").toLowerCase().trim();
  const rows = q ? all.filter((e) => [e.version, e.notes, e.buildId, e.branch, e.commit].join(" ").toLowerCase().includes(q)) : all;
  if (!rows.length) return `<div class="empty">Aramaya uyan kayıt yok.</div>`;
  const body = rows.map((e) => {
    let branch = `<span class="sub">—</span>`;
    if (e.branch && e.status === "success") {
      branch = liveIds.has(e.id) ? `<span class="badge live" title="Bu araçla bu dala alınan son build">${esc(e.branch)} · canlı</span>` : `<span class="badge">${esc(e.branch)}</span>`;
    } else if (e.branch) branch = `<span class="badge">${esc(e.branch)}</span>`;
    const sub = [e.notes ? esc(e.notes.split("\n")[0]) : "", e.commit ? `git <code>${esc(e.commit)}</code>` : ""].filter(Boolean).join(" · ");
    const diff = e.summary ? `<div class="sub">${esc(e.summary)}</div>` : "";
    const fail = e.status === "failed" && e.hint ? `<div class="sub" style="color:var(--bad)">${esc(e.hint)}</div>` : "";
    return `<tr>
      <td class="ver">v${esc(e.version)}</td>
      <td>${statusBadge(e)}${sub ? `<div class="sub">${sub}</div>` : ""}${diff}${fail}</td>
      <td>${branch}</td>
      <td class="num">${e.buildId ? esc(e.buildId) : `<span class="sub">—</span>`}</td>
      <td class="num">${fmtBytes(e.bytes)}<div class="sub">${fmtCount(e.files)} dosya</div></td>
      <td class="num">${fmtDate(e.startedAt)}<div class="sub">${e.status === "running" ? "" : fmtDuration(e.duration)}</div></td>
      <td class="tools">${e.status === "running" ? "" : `<button class="btn small ghost" data-log="${esc(e.id)}">Günlük</button> <button class="btn small ghost danger" data-del="${esc(e.id)}">Sil</button>`}</td>
    </tr>`;
  }).join("");
  return `<div class="table-wrap"><table>
    <thead><tr><th>Sürüm</th><th>Durum</th><th>Dal</th><th>BuildID</th><th>Boyut</th><th>Tarih</th><th></th></tr></thead>
    <tbody>${body}</tbody></table></div>`;
}

function bindHistory(p) {
  $$("[data-log]").forEach((b) => { b.onclick = () => openLog(b.dataset.log); });
  $$("[data-del]").forEach((b) => { b.onclick = () => confirmBox("Bu kayıt geçmişten silinsin mi?", "Steam'deki build'e dokunulmaz; yalnızca buradaki kayıt silinir.", "Kaydı sil", async () => { S = await call("deleteEntry", { id: b.dataset.del }); render(); }); });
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
  } catch { /* ozet gosterilemese de olur */ }
  try {
    suggests[p.id] = await call("suggest", { projectId: p.id });
    const d = draftFor(p);
    if (!d.touched) d.version = suggests[p.id].pick;
    const typing = [$("fNotes"), $("fVersion"), $("hFilter")].includes(document.activeElement);
    if (view === "project" && project() && project().id === p.id && $("overlay").hidden && !typing) render();
  } catch { /* yerel tahmin kalir */ }
}

// ---- yukleme --------------------------------------------------------------
function newJob(snap, extra) {
  return { entryId: snap.entryId, status: "running", lines: [], next: 0, stage: 0, percent: null, elapsed: 0, overall: null, eta: null, phase: "", mb: null, rate: null, ...extra };
}

async function startUpload(p) {
  const d = draftFor(p);
  $("uploadErr").textContent = "";
  $("uploadBtn").disabled = true;
  try {
    const res = await call("upload", { projectId: p.id, version: d.version, notes: d.notes, branch: d.branch, preview: d.preview });
    job = newJob(res, { projectId: p.id, version: d.version.replace(/^[vV]/, ""), preview: d.preview });
    loaderOpen = true;
    loaderLog = false;
    S = await call("state");
    render();
  } catch (e) {
    $("uploadErr").textContent = e.message;
    $("uploadBtn").disabled = false;
  }
}

// Ana surecten gelen ilerleme olayi. Satirlar parca parca gelir (from..next).
function onJob(snap) {
  if (!job || job.entryId !== snap.entryId) {
    const e = S && S.history.find((x) => x.id === snap.entryId);
    if (!e) return;
    job = newJob(snap, { projectId: e.projectId, version: e.version, preview: e.preview });
  }
  if (snap.from > job.next) { resync(); return; }   // arada satir kacti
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
  if (job.status === "success") return `<div class="note ok">${job.preview ? "Önizleme sorunsuz bitti. Hiçbir şey yüklenmedi." : "v" + esc(job.version) + " Steam'e yüklendi" + (job.buildId ? " (BuildID " + esc(job.buildId) + ")." : ".")}</div>`;
  if (job.status === "cancelled") return `<div class="note warn">Yükleme iptal edildi.</div>`;
  return `<div class="note bad">${esc(job.hint || "Yükleme başarısız oldu.")}${job.needsLogin ? ` <button class="btn small" data-login>Steam girişi</button>` : ""}</div>`;
}

const WAIT = "steamcmd başlatılıyor… İlk çalıştırmada kendini güncellemesi birkaç dakika sürebilir.";

// Tam ekran yukleme ekrani. Yuzde ancak steamcmd bildirirse gosterilir.
function drawLoader() {
  const el = $("loader");
  if (!job || !loaderOpen) { el.hidden = true; el.innerHTML = ""; return; }
  const p = S.projects.find((x) => x.id === job.projectId);
  const sc = scans[job.projectId];
  const size = sc ? fmtBytes(sc.depots.reduce((a, d) => a + d.bytes, 0)) : "";
  const running = job.status === "running";
  const stages = STAGES.map((label, i) => ({ label, i })).filter((s) => !(job.preview && s.i === 3));
  if (job.preview) stages[2].label = "Dosyalar kontrol ediliyor";
  const list = stages.map((s) => {
    const done = !running ? job.status === "success" : s.i < job.stage;
    const now = running && s.i === job.stage;
    return `<li class="${done ? "done" : now ? "now" : ""}">${esc(s.label)}${now && job.percent != null ? " · %" + Math.round(job.percent) : ""}</li>`;
  }).join("");
  let ring, title, bar, actions, note = "";
  if (running) {
    ring = `<div class="ring"></div>`;
    title = job.preview ? "Önizleme çalışıyor" : "v" + esc(job.version) + " Steam'e yükleniyor";
    const detail = phaseDetail(job);
    bar = (job.overall != null && job.stage >= 1
      ? `<div class="bar big"><i style="width:${Math.max(2, Math.min(100, job.overall))}%"></i></div>`
      : `<div class="bar big indet"><i></i></div>`)
      + `<div class="eta"><b>${job.overall != null && job.stage >= 1 ? "%" + job.overall : ""}</b><span>${esc(etaText(job))}</span></div>`
      + (detail ? `<div class="help eta-detail">${esc(detail)}</div>` : "");
    actions = `<button class="btn" id="ldHide">Arka planda sürdür</button><button class="btn danger" id="ldCancel">İptal et</button>`;
  } else {
    const kind = job.status === "success" ? "ok" : job.status === "cancelled" ? "warn" : "bad";
    ring = `<div class="ring ${kind}">${kind === "ok" ? "✓" : kind === "warn" ? "–" : "!"}</div>`;
    title = job.status === "success" ? (job.preview ? "Önizleme tamam" : "v" + esc(job.version) + " yüklendi") : job.status === "cancelled" ? "İptal edildi" : "Yükleme başarısız";
    bar = `<div class="bar"><i style="width:${job.status === "success" ? 100 : 0}%"></i></div>`;
    actions = `<button class="btn primary" id="ldHide">Kapat</button>`;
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
    ${job.summary ? `<div class="help">Önceki build'e göre: ${esc(job.summary)}</div>` : running && job.stage === 2 ? `<div class="help">Steam yalnızca değişen dosyaları yükler; önce tüm klasör taranır, büyük oyunlarda bu birkaç dakika sürer.</div>` : ""}
    ${note}
    <details ${loaderLog ? "open" : ""} id="ldDetails"><summary>steamcmd günlüğü</summary><div class="log" id="ldLog">${esc(job.lines.join("\n") || WAIT)}</div></details>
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
    const eta = job.eta != null ? " · " + fmtEta(job.eta) + " kaldı" : "";
    head = `<b><span class="spin"></span>${job.preview ? "Önizleme" : "v" + esc(job.version) + " yükleniyor"}… <span class="help">${esc(STAGES[job.stage] || "")}${job.overall != null && job.stage >= 1 ? " · %" + job.overall : ""}${eta} · ${fmtDuration(job.elapsed)}</span></b><span class="row"><button class="btn small" id="showLoader">Tam ekran</button><button class="btn small danger" id="cancelBtn">İptal et</button></span>`;
  } else {
    head = `<b>Son çalışma</b><button class="btn small ghost" id="closeRun">Kapat</button>`;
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
    const r = await call("login");
    if (r.opened) toast("Açılan pencerede şifreni ve Steam Guard kodunu gir. İşlem bitince pencereyi kapat; oturum hatırlanır.", 9000);
    else openModal(`<h2>Steam girişi</h2><p>Bir terminalde şu komutu çalıştırıp şifreni ve Steam Guard kodunu gir. Oturum hatırlanır.</p><div class="log" style="margin-top:12px">${esc(r.command)}</div><div class="foot"><span></span><button class="btn primary" data-close>Tamam</button></div>`);
  } catch (e) { toast(e.message); }
}

// ---- ayarlar sayfasi ----------------------------------------------------------
function openSettings(t) {
  view = "settings";
  if (t) tab = t;
  closeModal();
  render();
}

const TABS = [["general", "Genel"], ["look", "Görünüm"], ["system", "Sistem"], ["update", "Güncellemeler"]];

function settingsView() {
  const tabs = TABS.map(([id, name]) => `<button class="tab ${tab === id ? "on" : ""}" data-tab="${id}">${name}${id === "update" && ["available", "ready"].includes(U.state) ? `<span class="dot"></span>` : ""}</button>`).join("");
  const pane = { general: generalPane, look: lookPane, system: systemPane, update: updatePane }[tab]();
  return `<div class="settings"><nav class="tabs"><h1>Ayarlar</h1>${tabs}<button class="tab" id="backBtn" style="margin-top:12px">← Oyunlara dön</button></nav><div class="pane">${pane}</div></div>`;
}

const toggle = (key, on) => `<label class="toggle"><input type="checkbox" data-set="${key}" ${on ? "checked" : ""}><i></i></label>`;
const setrow = (title, help, ctl, cls = "") => `<div class="setrow ${cls}"><div class="lbl"><b>${title}</b>${help ? `<span class="help">${help}</span>` : ""}</div><div class="ctl">${ctl}</div></div>`;
const seg = (key, value, items) => `<div class="seg">${items.map(([v, n]) => `<button data-seg="${key}" data-v="${v}" class="${value === v ? "on" : ""}">${n}</button>`).join("")}</div>`;

function generalPane() {
  const s = S.settings;
  return `<section class="card"><h2>Steam</h2><div class="card-body">
      <div class="grid">
        <label class="f full">Steam kullanıcı adı (giriş adın, görünen adın değil)
          <span class="row"><input type="text" id="sUser" value="${esc(s.username)}" spellcheck="false" autocomplete="off"><button class="btn" id="sUserSave">Kaydet</button></span>
          <span class="help">Şifre burada sorulmaz ve saklanmaz. Girişi "Steam girişi" ile steamcmd penceresinde bir kez sen yaparsın.</span>
        </label>
        <label class="f full">steamcmd yolu
          <span class="row"><input type="text" id="sCmd" value="${esc(s.steamcmdPath)}" placeholder="${esc(S.steamcmd || "…\\sdk\\tools\\ContentBuilder\\builder\\steamcmd.exe")}" spellcheck="false"><button class="btn" id="sCmdPick">Gözat…</button><button class="btn" id="sCmdSave">Kaydet</button></span>
          <span class="help">${S.steamcmd ? "Kullanılan: " + esc(S.steamcmd) : "Otomatik bulunamadı. Steamworks SDK içindeki tools/ContentBuilder/builder klasöründedir."}</span>
        </label>
      </div>
      <div class="err" id="sErr"></div>
    </div></section>
    <section class="card" id="sdkCard">${sdkCard()}</section>
    <section class="card"><h2>Veriler</h2>
      ${setrow("Eski Buhar'dan içe aktar", "Python sürümünün <code>data</code> klasörünü seç; oyunlar, geçmiş ve günlükler kopyalanır. Var olan kayıtlar korunur.", `<button class="btn" id="sImport">Klasör seç…</button>`)}
      ${setrow("Veri klasörü", `<code>${esc(S.dataDir)}</code>`, `<button class="btn" id="sData">Gezgin'de aç</button>`)}
    </section>`;
}

// "23th July 2026" -> "23 Temmuz 2026"
const AYLAR = { january: "Ocak", february: "Şubat", march: "Mart", april: "Nisan", may: "Mayıs", june: "Haziran", july: "Temmuz", august: "Ağustos", september: "Eylül", october: "Ekim", november: "Kasım", december: "Aralık" };
function trDate(d) {
  const m = /(\d{1,2})\w*\s+([A-Za-z]+)\s+(\d{4})/.exec(d || "");
  return m && AYLAR[m[2].toLowerCase()] ? `${+m[1]} ${AYLAR[m[2].toLowerCase()]} ${m[3]}` : d || "";
}

function sdkCard() {
  if (!sdk) return `<h2>Steamworks SDK</h2><div class="card-body help">Okunuyor…</div>`;
  const cmd = sdk.steamcmd;
  const busy = sdkBusy || sdk.busy;
  const sdkText = sdk.version
    ? `<b>v${esc(sdk.version)}</b>${sdk.date ? " · " + esc(trDate(sdk.date)) : ""}<br><code>${esc(sdk.root)}</code>`
    : "Kurulu SDK bulunamadı. steamcmd, Steamworks SDK klasörünün içinde (tools/ContentBuilder/builder) olmalı.";
  const zipBtn = sdk.root
    ? `<button class="btn ${sdkArm ? "primary" : ""}" id="sdkZip" ${busy ? "disabled" : ""}>${busy === "zip" ? "Kuruluyor…" : sdkArm ? "Zip'i seç ve kur" : "İndirilen zip'ten güncelle"}</button>`
    : "";
  return `<h2>Steamworks SDK</h2>
    ${setrow("Kurulu SDK", sdkText,
      `<button class="btn" id="sdkPage">Yeni sürümü indir ↗</button>${zipBtn}`)}
    ${sdkArm ? `<div class="help" style="padding:0 18px 12px">Steamworks'ten indirdiğin <code>steamworks_sdk_XXX.zip</code> dosyasını seç. Dosyalar SDK klasörüne kopyalanır; <code>tools/ContentBuilder</code> içindeki mevcut dosyalara (Steam girişin, betikler, çıktılar) dokunulmaz.</div>` : ""}
    ${setrow("steamcmd", cmd
      ? `Sürüm <b>${esc(cmd.build)}</b> · son çalışma ${esc(cmd.seenAt)}<br>Her yüklemenin başında kendini zaten günceller.`
      : "Henüz çalıştırılmamış.",
      `<button class="btn" id="sdkCmd" ${busy ? "disabled" : ""}>${busy === "steamcmd" ? "Güncelleniyor…" : "Şimdi güncelle"}</button>`)}
    <div class="err" id="sdkErr" style="padding:0 18px 12px;margin:0"></div>`;
}

async function loadSdk() {
  try { sdk = await call("sdkInfo"); } catch { sdk = { version: "", steamcmd: null, root: "" }; }
  drawSdk();
}

function drawSdk(error) {
  const el = $("sdkCard");
  if (!el) return;
  el.innerHTML = sdkCard();
  if (error) $("sdkErr").textContent = error;
  $("sdkPage").onclick = () => call("openExternal", { url: sdk.downloadPage });
  if ($("sdkCmd")) $("sdkCmd").onclick = async () => {
    sdkBusy = "steamcmd"; drawSdk();
    try {
      const r = await call("sdkUpdateSteamcmd");
      sdk = r.info; sdkBusy = ""; drawSdk();
      toast(r.changed ? "steamcmd güncellendi: " + r.build : "steamcmd zaten güncel (" + r.build + ").");
    } catch (e) { sdkBusy = ""; drawSdk(e.message); }
  };
  if ($("sdkZip")) $("sdkZip").onclick = async () => {
    if (!sdkArm) { sdkArm = true; drawSdk(); return; }
    const pick = await call("pickFile", { title: "Steamworks SDK zip dosyasını seç", zip: true });
    if (!pick.path) return;
    sdkArm = false; sdkBusy = "zip"; drawSdk();
    try {
      const r = await call("sdkInstallZip", { path: pick.path });
      sdk = r.info; sdkBusy = ""; drawSdk();
      toast(`SDK v${r.version} kuruldu: ${r.copied} dosya güncellendi, ContentBuilder'daki ${r.kept} dosya korundu.`, 6000);
    } catch (e) { sdkBusy = ""; drawSdk(e.message); }
  };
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
  return `<section class="card"><h2>Tema</h2><div class="themes">${themes}</div></section>
    <section class="card"><h2>Renk ve biçim</h2>
      ${setrow("Vurgu rengi", "Düğmeler, seçili öğeler ve ilerleme çubuğu bu rengi kullanır.", `<div class="accents"><button class="btn small ghost ${!s.accent ? "on" : ""}" data-accent="">Temanınki</button>${accents}<label class="acc custom ${custom ? "on" : ""}" title="Özel renk"><input type="color" id="accCustom" value="${esc(s.accent || "#62b0ff")}"></label></div>`)}
      ${setrow("Yazı boyutu", "Tüm arayüzü büyütür ya da küçültür.", `<input type="range" min="80" max="140" step="5" data-range="fontScale" value="${s.fontScale}"><span class="rangeval" id="rv-fontScale">%${s.fontScale}</span>`)}
      ${setrow("Köşeler", "Kartların ve düğmelerin ne kadar yuvarlak olacağı.", `<input type="range" min="0" max="18" step="1" data-range="radius" value="${s.radius}"><span class="rangeval" id="rv-radius">${s.radius}px</span>`)}
      ${setrow("Yoğunluk", "Satır aralıkları ve iç boşluklar.", seg("density", s.density, [["compact", "Sıkı"], ["normal", "Normal"], ["comfy", "Ferah"]]))}
      ${setrow("Yazı tipi", "", seg("font", s.font, [["system", "Segoe UI"], ["bahnschrift", "Bahnschrift"], ["mono", "Monospace"]]))}
      <div class="setrow"><span></span><div class="ctl"><button class="btn small ghost" id="lookReset">Varsayılana dön</button></div></div>
    </section>`;
}

function systemPane() {
  const s = S.settings;
  return `<section class="card"><h2>Pencere ve tepsi</h2>
      ${setrow("Kapatınca tepsiye küçült", "Pencereyi kapattığında Buhar saat yanındaki tepside çalışmaya devam eder.", toggle("closeToTray", s.closeToTray))}
      ${setrow("Windows ile başlat", "Bilgisayar açılınca Buhar tepside sessizce başlar.", toggle("startWithWindows", s.startWithWindows))}
      ${setrow("Tepside başlat", "Açılışta pencereyi gösterme.", toggle("startMinimized", s.startMinimized))}
      ${setrow("Genel kısayol", "Buhar'ı her yerden göster/gizle. Tıkla ve tuşlara bas; silmek için Backspace.", `<button class="btn kbdbox" id="kbd">${s.globalShortcut ? s.globalShortcut.split("+").map((k) => `<kbd>${esc(k)}</kbd>`).join(" + ") : "Yok"}</button>`)}
    </section>
    <section class="card"><h2>Bildirimler</h2>
      ${setrow("Masaüstü bildirimi", "Yükleme bitince ya da başarısız olunca, Buhar ön planda değilse bildirim gösterir.", toggle("notifications", s.notifications))}
      ${setrow("Sesli uyarı", "Yükleme bitince ses çal.", toggle("soundOnDone", s.soundOnDone))}
    </section>`;
}

function updateStateView() {
  const st = U.state;
  const map = {
    idle: ["↻", "Güncellemeler henüz denetlenmedi.", ""],
    checking: ["↻", "Denetleniyor…", ""],
    latest: ["✓", "Buhar güncel.", U.checkedAt ? "Son denetim " + fmtAgo(U.checkedAt) : ""],
    available: ["↓", `Yeni sürüm var: v${esc(U.version)}`, "İndirmek için düğmeye bas."],
    downloading: ["↓", `v${esc(U.version || "")} indiriliyor… %${U.percent || 0}`, ""],
    ready: ["★", `v${esc(U.version)} kurulmaya hazır`, "Yeniden başlatınca kurulur; yükleme sürerken beklenir."],
    error: ["!", "Güncelleme denetlenemedi", esc(U.message || "")],
    dev: ["⚙", "Geliştirici kipi", "Güncelleme yalnızca kurulu (paketlenmiş) uygulamada çalışır."],
    unconfigured: ["⚙", "Güncelleme deposu ayarlanmamış", "<code>src/main/update-config.json</code> dosyasına GitHub kullanıcı adını yazıp yeniden derle."],
    needToken: ["🔑", "GitHub token'ı gerekli", "Depo gizli; aşağıya okuma izni olan bir token gir."],
  }[st] || ["?", st, ""];
  let btn = `<button class="btn" id="uCheck" ${st === "checking" || st === "downloading" ? "disabled" : ""}>Şimdi denetle</button>`;
  if (st === "available") btn = `<button class="btn primary" id="uDownload">İndir</button>`;
  if (st === "ready") btn = `<button class="btn primary" id="uInstall">Yeniden başlat ve kur</button>`;
  const bar = st === "downloading" ? `<div class="bar thin"><i style="width:${U.percent || 0}%"></i></div>` : st === "checking" ? `<div class="bar thin indet"><i></i></div>` : "";
  const notes = (st === "available" || st === "ready") && U.notes ? `<div class="log" style="margin:0 18px 18px;max-height:180px">${esc(U.notes)}</div>` : "";
  return `<div class="upd"><div class="ic">${map[0]}</div><div class="grow"><b>${map[1]}</b><div class="help">${map[2]}</div>${bar}</div>${btn}</div>${notes}`;
}

function updatePane() {
  const s = S.settings;
  return `<section class="card"><h2>Buhar v${esc(S.version)}</h2><div id="updBox">${updateStateView()}</div></section>
    <section class="card"><h2>Ayarlar</h2>
      ${setrow("Otomatik güncelle", "Açılışta ve 4 saatte bir denetler, yeni sürümü arka planda indirir.", toggle("autoUpdate", s.autoUpdate))}
      ${U.privateRepo === false && !s.hasUpdateToken ? "" : setrow("GitHub token'ı (gizli depo için)", s.hasUpdateToken ? "Kayıtlı ✓ — Windows'un şifreleme kasasında saklanıyor." : "GitHub → Settings → Developer settings → Fine-grained token: yalnızca Buhar deposu, <i>Contents: Read-only</i>.",
        `<input type="password" id="uToken" placeholder="${s.hasUpdateToken ? "••••••••••••" : "github_pat_…"}" style="width:220px" autocomplete="off"><button class="btn" id="uTokenSave">Kaydet</button>${s.hasUpdateToken ? `<button class="btn ghost danger" id="uTokenDel">Sil</button>` : ""}`)}
      <div class="err" id="uErr" style="padding:0 18px 12px;margin:0"></div>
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
    const err = (e) => { $("sErr").textContent = e ? e.message : ""; };
    $("sUserSave").onclick = async () => { try { S = await call("saveSettings", { username: $("sUser").value }); err(); render(); toast("Kaydedildi."); } catch (e) { err(e); } };
    $("sUser").onkeydown = (e) => { if (e.key === "Enter") $("sUserSave").click(); };
    $("sCmdSave").onclick = async () => { try { S = await call("saveSettings", { steamcmdPath: $("sCmd").value }); err(); render(); toast("Kaydedildi."); } catch (e) { err(e); } };
    $("sCmdPick").onclick = pickSteamcmd;
    $("sImport").onclick = async () => {
      const r = await call("pickFolder", { title: "Eski Buhar'ın data klasörünü seç", start: legacy[0] });
      if (r.path) importLegacy(r.path);
    };
    $("sData").onclick = () => call("openDataDir");
    if (sdk) drawSdk(); else loadSdk();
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
        $("rv-" + key).textContent = key === "fontScale" ? "%" + v : v + "px";
        if (key === "radius") applyLook({ ...S.settings, radius: v });
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveSetting({ [key]: v }, false), 250);
      };
    });
    $("lookReset").onclick = () => saveSetting({ theme: "buhar", accent: "", fontScale: 100, radius: 10, density: "normal", font: "system" });
  }

  if (tab === "system") bindShortcutRecorder();

  if (tab === "update") {
    bindUpdateBox();
    if ($("uTokenSave")) $("uTokenSave").onclick = async () => {
      const v = $("uToken").value.trim();
      if (!v) return;
      try { S = await call("saveSettings", { updateToken: v }); render(); toast("Token kaydedildi."); call("updateCheck"); }
      catch (e) { $("uErr").textContent = e.message; }
    };
    if ($("uTokenDel")) $("uTokenDel").onclick = () => saveSetting({ updateToken: "" });
  }
}

function bindUpdateBox() {
  if ($("uCheck")) $("uCheck").onclick = () => call("updateCheck");
  if ($("uDownload")) $("uDownload").onclick = () => call("updateDownload");
  if ($("uInstall")) $("uInstall").onclick = installUpdate;
}

function bindShortcutRecorder() {
  const btn = $("kbd");
  btn.onclick = () => {
    btn.classList.add("rec");
    btn.textContent = "Tuşlara bas…";
    const onKey = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return;
      document.removeEventListener("keydown", onKey, true);
      btn.classList.remove("rec");
      if (e.key === "Escape") { render(); return; }
      if (e.key === "Backspace" || e.key === "Delete") { saveSetting({ globalShortcut: "" }); return; }
      const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
      let key = e.code.startsWith("Key") ? e.code.slice(3) : e.code.startsWith("Digit") ? e.code.slice(5) : /^F\d{1,2}$/.test(e.code) ? e.code : e.code === "Space" ? "Space" : "";
      if (!key || !mods.length) { toast("En az bir değiştirici (Ctrl, Alt, Shift) ile bir harf, rakam ya da F tuşu kullan."); render(); return; }
      saveSetting({ globalShortcut: [...mods, key].join("+") });
    };
    document.addEventListener("keydown", onKey, true);
  };
}

// ---- pencereler -----------------------------------------------------------
function openModal(html) {
  $("modal").innerHTML = html;
  $("overlay").hidden = false;
  $$("[data-close]").forEach((b) => { b.onclick = closeModal; });
  const first = $("modal").querySelector("input[type=text]");
  if (first) first.focus();
}
function closeModal() { $("overlay").hidden = true; $("modal").innerHTML = ""; }

function confirmBox(title, text, action, fn) {
  openModal(`<h2>${esc(title)}</h2><p class="help" style="font-size:13px">${esc(text)}</p><div class="foot"><button class="btn" data-close>Vazgeç</button><button class="btn danger" id="okBtn">${esc(action)}</button></div>`);
  $("okBtn").onclick = async () => { closeModal(); try { await fn(); } catch (e) { toast(e.message); } };
}

let pd = null; // duzenlenen oyun taslagi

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
      <label class="f">Build klasörü (oyunun .exe dosyasının olduğu klasör)
        <span class="row"><input type="text" id="dPath${i}" value="${esc(d.path)}" spellcheck="false"><button class="btn" data-browse="dPath${i}">Seç…</button></span>
      </label>
      <label class="f full">Yüklenmeyecek dosyalar (virgülle ayır)
        <span class="row"><input type="text" id="dEx${i}" value="${esc((d.exclude || []).join(", "))}" placeholder="*.pdb" spellcheck="false"><button class="btn" data-unity="${i}" title="Unity'nin gönderilmemesi gereken klasörlerini ekler">Unity önerisi</button>${pd.depots.length > 1 ? `<button class="btn danger" data-rm="${i}">Kaldır</button>` : ""}</span>
      </label>
    </div>`).join("");
  const colors = PROJECT_COLORS.map((c) => `<button class="acc ${pd.color === c ? "on" : ""}" data-pcolor="${c}" style="background:${c || "var(--accent)"}" title="${c ? c : "Vurgu rengi"}"></button>`).join("");
  openModal(`<h2>${pd.id ? "Oyunu düzenle" : "Oyun ekle"}</h2>
    <div class="grid">
      <label class="f">Oyunun adı<input type="text" id="pName" value="${esc(pd.name)}"></label>
      <label class="f">App ID<input type="text" id="pApp" value="${esc(pd.appId)}" placeholder="480" spellcheck="false"></label>
      <div class="f full">Kenar çubuğundaki renk<div class="colors">${colors}</div></div>
    </div>
    <div class="side-title" style="padding:18px 0 8px">Depotlar</div>
    ${depots}
    <button class="btn dashed" id="addDepot">+ Depot ekle</button>
    <div class="grid" style="margin-top:16px">
      <label class="f">Beta dalları (virgülle ayır)<input type="text" id="pBranches" value="${esc((pd.branches || []).join(", "))}" placeholder="beta, test" spellcheck="false">
        <span class="help">Dalı önce Steamworks'te oluşturmuş olman gerekir.</span></label>
      <label class="f">Kaynak kod klasörü (isteğe bağlı)
        <span class="row"><input type="text" id="pRepo" value="${esc(pd.repoPath)}" spellcheck="false"><button class="btn" data-browse="pRepo">Seç…</button></span>
        <span class="help">Git deposuysa her yüklemeye commit kimliği yazılır; Unity projesiyse sürüm oradan önerilir.</span></label>
    </div>
    <div class="err" id="pErr">${esc(error || "")}</div>
    <div class="foot">
      ${pd.id ? `<button class="btn danger" id="pDelete">Oyunu sil</button>` : "<span></span>"}
      <span class="row"><button class="btn" data-close>Vazgeç</button><button class="btn primary" id="pSave">Kaydet</button></span>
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
    const r = await call("pickFolder", { start: $(field).value || undefined, title: field === "pRepo" ? "Kaynak kod klasörünü seç" : "Build klasörünü seç" });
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
  if ($("pDelete")) $("pDelete").onclick = () => confirmBox(`"${pd.name}" silinsin mi?`, "Oyun bu araçtan kaldırılır. Sürüm geçmişi kayıtları ve Steam'deki build'ler olduğu gibi kalır.", "Oyunu sil", async () => { S = await call("deleteProject", { id: pd.id }); remember(""); render(); loadScan(); });
}

async function openLog(id) {
  const r = await call("log", { id });
  openModal(`<h2>steamcmd günlüğü</h2><div class="log" style="max-height:60vh">${esc(r.text || "Bu kayıt için günlük yok.")}</div><div class="foot"><span></span><button class="btn primary" data-close>Kapat</button></div>`);
}

// ---- baslangic ------------------------------------------------------------
$("wMin").onclick = () => window.buhar.win("minimize");
$("wMax").onclick = () => window.buhar.win("maximize");
$("wClose").onclick = () => window.buhar.win("close");
$("settingsBtn").onclick = () => (view === "settings" ? (view = "project", render(), loadScan()) : openSettings());
$("loginBtn").onclick = steamLogin;
$("addProjectBtn").onclick = () => openProject(null);
$("overlay").addEventListener("mousedown", (e) => { if (e.target === $("overlay")) closeModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("overlay").hidden) closeModal();
  else if (e.ctrlKey && e.key === ",") { e.preventDefault(); openSettings(); }
  else if (e.ctrlKey && e.key.toLowerCase() === "n" && $("overlay").hidden) { e.preventDefault(); openProject(null); }
  else if (e.key === "F12") window.buhar.win("devtools");
});
// Basit odak: baslik cubuguna cift tiklayinca buyut/kucult.
document.querySelector(".titlebar .drag").addEventListener("dblclick", () => window.buhar.win("maximize"));

window.buhar.on("job", onJob);
window.buhar.on("finished", onFinished);
window.buhar.on("toast", (t) => toast(t, 7000));
window.buhar.on("settings", (s) => { if (S) { S.settings = s; applyLook(s); } });
window.buhar.on("win:state", (w) => document.body.classList.toggle("maximized", !!w.maximized));
window.buhar.on("nav:project", (id) => { view = "project"; remember(id); closeModal(); render(); loadScan(); });
window.buhar.on("nav:settings", (t) => openSettings(t));
window.buhar.on("update", (st) => {
  const was = U.state;
  U = st;
  if (st.state === "ready" && was !== "ready") drawBanner.dismissed = false;
  if (!S) return;
  if (view === "settings" && tab === "update" && $("updBox")) { $("updBox").innerHTML = updateStateView(); bindUpdateBox(); }
  $("updateDot").hidden = !["available", "downloading", "ready"].includes(U.state);
  drawBanner();
});

(async function init() {
  try { sel = localStorage.getItem("buhar.sel") || ""; } catch { sel = ""; }
  S = await call("state");
  U = await call("updateStatus");
  if (!S.projects.length) legacy = await call("legacyCandidates");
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
})();
