# Buhar

A simple SteamPipe uploader and build/version tracker for Steam games — a [Vice Terminal](https://github.com/OxygenButBeta/vice) module.

Buhar ("steam" in Turkish) puts your Steam builds behind one button: pick a game, type a version,
upload. It drives Valve's own `steamcmd` for you and keeps a record of every build. The interface
is in Turkish.

## What it does

- **Uploads builds to Steam** through `steamcmd` / SteamPipe. Buhar writes the `app_build` and
  `depot_build` scripts itself; you never edit VDF files.
- **Per-game setup:** App ID, one or more depots (Depot ID + build folder), files to exclude
  (with a one-click Unity preset), beta branches to set live, an optional source folder and a
  sidebar color.
- **Version history:** every upload is saved with its version, notes, branch, BuildID, git commit,
  file count/size, duration and the full `steamcmd` log. Uploading the same version of a game
  twice is blocked.
- **Preview builds:** run a SteamPipe preview to check what would be uploaded without creating a
  build on Steam.
- **Version suggestions:** proposes the next version from the last upload, the git commits since
  then and the Unity project's `bundleVersion`.
- **Live progress:** scan/upload phases, overall percentage and an estimated time left (learned
  from the game's previous uploads). Uploads keep running when the Buhar tab is closed; a desktop
  notification tells you when they finish.
- **Steamworks SDK / steamcmd management:** shows the installed SDK and `steamcmd` versions,
  updates `steamcmd`, and installs a newer SDK from the downloaded zip without touching your
  ContentBuilder files (login, scripts, output).
- **Looks:** several themes, accent color, corner radius, density, font and text size.

## Requirements

- [Vice Terminal](https://github.com/OxygenButBeta/vice) (Windows)
- The [Steamworks SDK](https://partner.steamgames.com/downloads/list) — Buhar uses the
  `steamcmd` inside it (`sdk/tools/ContentBuilder/builder/steamcmd.exe`)
- A Steam account with Steamworks partner access to the app you upload

## Install

In Vice: **Modules → Browse → Buhar → Install**.

Or **Modules → Add from Git URL** → `https://github.com/TaskStudios/buhar`

Buhar asks for these Vice permissions: `notifications` (upload finished/failed),
`terminal` (the Steam login tab), `shell` and `filesystem` (opening folders, picking files,
running `steamcmd`).

## First run

1. **steamcmd path** — point Buhar at `steamcmd.exe` from your Steamworks SDK.
2. **Steam username** — your login name (not your display name).
3. **Steam login** — the "Steam girişi" button opens a Vice terminal tab running
   `steamcmd +login <username> +quit`. Type your password and Steam Guard code there; `steamcmd`
   remembers the session. Buhar never asks for, sees or stores your password.
4. **Add your game** — App ID, Depot ID(s) and the build folder.

## Moving from the standalone app

The standalone Buhar desktop app is discontinued; existing installs stay on 0.6.2 and receive no
more updates. When Buhar starts in Vice with no games yet and finds the standalone app's data
(`%APPDATA%\Buhar`), the start page shows an **"Eski Buhar'daki N oyunu aktar"** card. One click
copies your games, version history, logs and look settings into the module. The old folder is
left untouched; you can uninstall the standalone app afterwards.

## Data & privacy

- Everything lives in Vice's module data folder:
  `%APPDATA%\Vice Terminal\module-data\buhar\` (`config.json`, `history.json`, `logs\`, generated
  build scripts and output). Settings → Genel → Veriler opens it.
- Steam credentials stay with `steamcmd` in your Steamworks SDK folder.
- No telemetry. Buhar only talks to Steam through `steamcmd`.
- Uninstalling the module from Vice deletes its data folder.

## Development

1. Clone this repository.
2. In Vice: **Modules → Load local folder** and pick the clone. Vice runs it live from that folder;
   after editing use **Reload** on the module. The tab's DevTools show both UI and backend logs.
3. `npm test` runs the tests (Node's test runner with a fake `steamcmd`, no Electron needed).

Layout: `vice-module.json` (module manifest), `src/main/backend.js` (Vice backend, IPC),
`src/main/core.js` (app logic, no Electron/Vice dependency), `src/renderer/` (tab UI),
`src/preload.js`. When releasing, bump `version` in both `vice-module.json` and `package.json`;
Vice offers the update to users when the branch moves.

## Credits

Steam logo via [Simple Icons](https://simpleicons.org/) (CC0). Steam and the Steam logo are
trademarks of Valve Corporation; Buhar is not affiliated with Valve.
