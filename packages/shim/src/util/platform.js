const HOST_PLATFORM = "linux";
const FOLLOW_USER_AGENT = "";

const OBSIDIAN_APP_SCRIPT = /\/app\.js(\?|$)/;
const APP_SCRIPT_READ_ORDER = ["file access", "hotkeys", "sync"];

let appScriptReads = 0;

function isAppScriptLoading() {
  return OBSIDIAN_APP_SCRIPT.test(document.currentScript?.src || "");
}

function isMacOrIpad() {
  return navigator.userAgent.includes("Macintosh");
}

export function readPlatform() {
  if (!isAppScriptLoading()) {
    return HOST_PLATFORM;
  }

  const readFor = APP_SCRIPT_READ_ORDER[appScriptReads];
  appScriptReads += 1;

  return readFor === "hotkeys" && isMacOrIpad()
    ? FOLLOW_USER_AGENT
    : HOST_PLATFORM;
}
