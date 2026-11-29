"use strict";
// SteamPipe build betiklerini (.vdf) uretir.
// Bicim, Steamworks SDK icindeki tools/ContentBuilder/scripts orneklerini izler.

const path = require("path");

// VDF degerine konamayacak karakterleri temizler (tirnak, satir sonu).
function clean(value) {
  return String(value).replace(/"/g, "'").replace(/[\r\n]/g, " ").trim();
}

// [anahtar, deger] listesini VDF metnine cevirir. Deger dizi ise ic ice blok olur.
// Ayni anahtar birden fazla kez kullanilabilir (ornegin FileExclusion).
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

// steamcmd LocalPath'in ContentRoot'a gore goreli olmasini sart kosar; bu yuzden
// her depot kendi ContentRoot'unu tam yol olarak verir ve LocalPath hep "*" olur.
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
