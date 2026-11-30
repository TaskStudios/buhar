"use strict";
// Writes the SteamPipe build scripts (.vdf).
// The format follows the samples in the Steamworks SDK's tools/ContentBuilder/scripts.

const path = require("path");

// Removes characters a VDF value can't hold (quotes, line breaks).
function clean(value) {
  return String(value).replace(/"/g, "'").replace(/[\r\n]/g, " ").trim();
}

// Turns a list of [key, value] pairs into VDF text. An array value becomes a nested block.
// A key may appear more than once (for example FileExclusion).
function dump(name, pairs, level = 0) {
  const tab = "\t".repeat(level);
  const out = [`${tab}"${clean(name)}"`, tab + "{"];
  for (const [key, value] of pairs) {
    if (Array.isArray(value)) out.push(dump(key, value, level + 1));
    else out.push(`${tab}\t"${clean(key)}" "${clean(value)}"`);
  }
  out.push(tab + "}");
  return out.join("\n");
}

function withSep(p) {
  p = path.resolve(p);
  return p.endsWith(path.sep) ? p : p + path.sep;
}

const depotFileName = (id) => `depot_build_${id}.vdf`;

// steamcmd requires LocalPath to be relative to ContentRoot, so every depot sets its own
// ContentRoot as a full path and LocalPath is always "*".
function depotBuild(depot) {
  const pairs = [
    ["DepotID", String(depot.id)],
    ["ContentRoot", withSep(depot.path)],
    ["FileMapping", [["LocalPath", "*"], ["DepotPath", "."], ["recursive", "1"]]],
  ];
  for (const pattern of depot.exclude || []) {
    if (String(pattern).trim()) pairs.push(["FileExclusion", pattern]);
  }
  return dump("DepotBuild", pairs) + "\n";
}

function appBuild(appId, desc, depots, buildOutput, setLive = "", preview = false) {
  const pairs = [
    ["AppID", String(appId)],
    ["Desc", desc],
    ["Preview", preview ? "1" : "0"],
  ];
  if (setLive && !preview) pairs.push(["SetLive", setLive]);
  pairs.push(
    ["ContentRoot", withSep(depots[0].path)],
    ["BuildOutput", withSep(buildOutput)],
    ["Depots", depots.map((d) => [String(d.id), depotFileName(d.id)])],
  );
  return dump("AppBuild", pairs) + "\n";
}

module.exports = { clean, dump, depotBuild, appBuild, depotFileName };
