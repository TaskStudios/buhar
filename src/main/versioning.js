"use strict";
// Siradaki surum numarasini onerir. Uc kaynaga bakar: son yuklenen surum,
// Unity proje ayarlarindaki surum ve son yuklemeden beri atilan git commit'leri.

const BREAKING = /BREAKING|^\w+(\([^)]*\))?!:/m;
const FEATURE = /(^|[^\p{L}\p{N}_])(feat|feature|add|added|new|yeni|ekle\p{L}*|eklen\p{L}*)(?![\p{L}\p{N}_])/iu;

function parse(version) {
  const m = /^[vV]?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(version || "").trim());
  return m ? [+m[1], +(m[2] || 0), +(m[3] || 0)] : null;
}

const fmt = (p) => p.join(".");
const greater = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function classify(commits) {
  const text = commits.join("\n");
  if (BREAKING.test(text)) return "major";
  if (FEATURE.test(text)) return "minor";
  return "patch";
}

function suggest(last, unity = "", commits = []) {
  const base = parse(last);
  const u = parse(unity);
  if (!base) {
    if (u) return { pick: fmt(u), reason: "Unity proje ayarlarındaki sürüm kullanıldı.", options: [{ kind: "unity", version: fmt(u) }] };
    return {
      pick: "0.1.0",
      reason: "Bu araçla ilk yükleme. Oyunun mevcut sürümünü biliyorsan onu yaz.",
      options: [{ kind: "first", version: "0.1.0" }, { kind: "first", version: "1.0.0" }],
    };
  }
  const [a, b, c] = base;
  const bumps = { patch: fmt([a, b, c + 1]), minor: fmt([a, b + 1, 0]), major: fmt([a + 1, 0, 0]) };
  const options = ["patch", "minor", "major"].map((kind) => ({ kind, version: bumps[kind] }));

  if (u && greater(u, base) > 0) {
    options.unshift({ kind: "unity", version: fmt(u) });
    return { pick: fmt(u), reason: `Unity'de sürüm ${fmt(u)} olarak ayarlanmış; son yüklenen v${fmt(base)}.`, options };
  }
  let kind = "patch";
  let reason = `Son yüklenen v${fmt(base)}; küçük artış önerildi.`;
  if (commits.length) {
    kind = classify(commits);
    const why = { patch: "yalnızca düzeltme gibi görünüyor", minor: "yeni içerik ya da özellik var", major: "geriye uyumsuz değişiklik işaretlenmiş" }[kind];
    reason = `Son yüklemeden beri ${commits.length} commit, ${why}.`;
  }
  return { pick: bumps[kind], reason, options };
}

module.exports = { parse, classify, suggest };
