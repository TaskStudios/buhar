"use strict";
// Suggests the next version number from three sources: the last uploaded version, the version
// in the Unity project settings and the git commits since the last upload.
// (Feature keywords include Turkish words too: commit messages may be in either language.)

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
    if (u) return { pick: fmt(u), reason: "Using the version from the Unity project settings.", options: [{ kind: "unity", version: fmt(u) }] };
    return {
      pick: "0.1.0",
      reason: "First upload with this tool. If the game already has a version, type it.",
      options: [{ kind: "first", version: "0.1.0" }, { kind: "first", version: "1.0.0" }],
    };
  }
  const [a, b, c] = base;
  const bumps = { patch: fmt([a, b, c + 1]), minor: fmt([a, b + 1, 0]), major: fmt([a + 1, 0, 0]) };
  const options = ["patch", "minor", "major"].map((kind) => ({ kind, version: bumps[kind] }));

  if (u && greater(u, base) > 0) {
    options.unshift({ kind: "unity", version: fmt(u) });
    return { pick: fmt(u), reason: `Unity is set to version ${fmt(u)}; the last upload was v${fmt(base)}.`, options };
  }
  let kind = "patch";
  let reason = `Last upload was v${fmt(base)}; suggesting a patch bump.`;
  if (commits.length) {
    kind = classify(commits);
    const why = { patch: "looks like fixes only", minor: "new content or features", major: "a breaking change is marked" }[kind];
    reason = `${commits.length} commit${commits.length === 1 ? "" : "s"} since the last upload: ${why}.`;
  }
  return { pick: bumps[kind], reason, options };
}

module.exports = { parse, classify, suggest };
