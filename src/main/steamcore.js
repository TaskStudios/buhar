"use strict";
// Link to the Steam Core module (a hard dependency). Steam Core owns everything about the Steam
// connection: the Steam username, steamcmd (found or configured), the Steamworks SDK and the
// Steam login terminal. This file only calls its exports and turns its errors into messages for
// the user. It has no Vice dependency: the backend passes vice.modules.call / isAvailable in,
// the tests pass stubs.

const { ApiError } = require("./errors");

const STEAM_CORE = "steam-core";

const SETUP_HINT = "Open Steam Core settings to set it up.";

// Steam Core / Vice error code -> what the user should do.
const MESSAGES = {
  MODULE_UNAVAILABLE: "Steam Core is not installed or is turned off. Turn it on in Vice → Modules.",
  NO_EXPORT: "This Steam Core version is too old. Update Steam Core in Vice → Modules.",
  FORBIDDEN: "Steam Core refused the request. Reinstall SteamPipe Uploader so Vice registers its dependency on Steam Core.",
  TIMEOUT: "Steam Core did not answer in time. Try again.",
  NO_USERNAME: "No Steam username is set. " + SETUP_HINT,
  NO_STEAMCMD: "steamcmd was not found. " + SETUP_HINT,
  INVALID_ARGS: "The Steam username in Steam Core has invalid characters. " + SETUP_HINT,
  BUSY: "Steam Core is updating steamcmd or the SDK. Wait until it has finished.",
};

/** Turns an error from vice.modules.call into an ApiError with a clear message. */
function explain(err) {
  if (err instanceof ApiError) return err;
  const code = err && err.code;
  const out = new ApiError(MESSAGES[code] || (err && err.message) || String(err));
  out.code = code || "ERROR";
  return out;
}

class SteamLink {
  /**
   * @param {object} opts
   * @param {(id: string, name: string, args?: unknown[], options?: {timeoutMs?: number}) => Promise<any>} opts.call
   * @param {(id: string) => boolean} [opts.isAvailable]
   */
  constructor(opts) {
    this._call = opts.call;
    this._isAvailable = opts.isAvailable || (() => true);
  }

  available() {
    try { return !!this._isAvailable(STEAM_CORE); } catch { return false; }
  }

  async call(name, args = [], options) {
    if (!this.available()) throw explain({ code: "MODULE_UNAVAILABLE" });
    try { return await this._call(STEAM_CORE, name, args, options); }
    catch (err) { throw explain(err); }
  }

  /**
   * Steam setup as the UI shows it. Never throws:
   * { available, error, username, steamcmdPath, steamcmdFound, sdk: { version, date, root, steamcmdBuild, busy } }
   */
  async status() {
    const base = { available: this.available(), error: "", username: "", steamcmdPath: "", steamcmdFound: false, sdk: null };
    if (!base.available) return { ...base, error: MESSAGES.MODULE_UNAVAILABLE };
    try {
      const c = (await this.call("config")) || {};
      return {
        ...base,
        username: String(c.username || ""),
        steamcmdPath: String(c.steamcmdPath || ""),
        steamcmdFound: !!(c.steamcmdFound && c.steamcmdPath),
        sdk: c.sdk || null,
      };
    } catch (err) {
      return { ...base, error: err.message };
    }
  }

  /** What an upload needs: { steamcmd, username }. Throws an ApiError the user can act on. */
  async forUpload() {
    const c = (await this.call("config")) || {};
    if (!c.username) throw explain({ code: "NO_USERNAME" });
    if (c.sdk && c.sdk.busy) throw explain({ code: "BUSY" });
    const steamcmd = await this.call("steamcmd.resolve");
    if (!steamcmd) throw explain({ code: "NO_STEAMCMD" });
    return { steamcmd: String(steamcmd), username: String(c.username) };
  }

  /** Opens the Vice terminal tab "Steam login" (steamcmd +login <username> +quit). */
  openLogin() { return this.call("steamcmd.openLogin"); }
}

module.exports = { SteamLink, explain, STEAM_CORE, MESSAGES };
