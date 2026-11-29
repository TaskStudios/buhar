// Kurulum paketi ayarlari. Guncelleme deposu tek yerde tutulur:
// src/main/update-config.json (uygulama da ayni dosyayi okur).
const repo = require("./src/main/update-config.json");

module.exports = {
  appId: "com.buhar.app",
  productName: "Buhar",
  copyright: "Buhar",
  directories: { output: "dist", buildResources: "build" },
  files: ["src/**/*", "package.json", "!**/*.map"],
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "build/icon.ico",
  },
  nsis: {
    oneClick: true,
    perMachine: false,           // AppData\Local\Programs\Buhar, yonetici izni istemez
    allowElevation: false,
    deleteAppDataOnUninstall: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "Buhar",
    artifactName: "Buhar-Setup-${version}.${ext}",
  },
  publish: [{ provider: "github", owner: repo.owner, repo: repo.repo, private: !!repo.private, releaseType: "release" }],
};
