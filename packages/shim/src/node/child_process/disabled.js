import { DOCS_URL, spawnFailure } from "./errors.js";

let warned = false;

export function childProcessEnabled() {
  return window.__ignis?.flags?.childProcess === true;
}

function warnOnce() {
  if (warned) {
    return;
  }

  warned = true;
  console.warn(
    `[ignis] Command execution is off on this server, child_process calls will fail. See ${DOCS_URL}`,
  );
}

export function notInstalledError(spawnfile, spawnargs, syscall) {
  warnOnce();

  return spawnFailure(
    { message: `${syscall} ${spawnfile} ENOENT`, code: "ENOENT" },
    { spawnfile, spawnargs, syscall },
  );
}
