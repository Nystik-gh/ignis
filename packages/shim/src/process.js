import { readPlatform } from "./util/platform.js";

function nowNanoseconds() {
  return Math.floor(performance.now() * 1e6);
}

function hrtime(previous) {
  let elapsed = nowNanoseconds();

  if (previous) {
    elapsed -= previous[0] * 1e9 + previous[1];
  }

  return [Math.floor(elapsed / 1e9), elapsed % 1e9];
}

hrtime.bigint = function () {
  return BigInt(nowNanoseconds());
};

export const processShim = {
  get platform() {
    return readPlatform();
  },
  version: "v24.22.1",
  versions: {
    electron: "43.8.9",
    node: "24.22.1",
    chrome: "150.0.7871.250",
  },
  env: {},
  execPath: "/opt/Obsidian/obsidian",
  cwd: () => "/",
  nextTick: (fn, ...args) => setTimeout(() => fn(...args), 0),
  hrtime,
  argv: [],
  type: "renderer",
  resourcesPath: "/",
  stdout: { write: (s) => console.log(s) },
  stderr: { write: (s) => console.error(s) },
  on: () => processShim,
  once: () => processShim,
  addListener: () => processShim,
  removeListener: () => processShim,
};
