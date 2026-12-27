import { spawn, fork } from "./spawn.js";
import { exec, execFile } from "./exec.js";
import { execSync, execFileSync, spawnSync } from "./spawn-sync.js";

export const childProcessShim = {
  spawn,
  fork,
  exec,
  execFile,
  execSync,
  execFileSync,
  spawnSync,
};
