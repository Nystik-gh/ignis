import { processShim } from "../../process.js";
import { ChildProcessShim } from "./child-process.js";
import { childProcessEnabled, notInstalledError } from "./disabled.js";
import { forkError } from "./errors.js";
import { buildRequest, normalizeArgs } from "./request.js";

const SPAWN_BOUNDS = { timeout: 300000, maxBuffer: 16 * 1024 * 1024 };

export function startChild(command, args, options) {
  const shell = Boolean(options.shell);
  const spawnargs = [command, ...args];

  if (!childProcessEnabled()) {
    return new ChildProcessShim(null, {
      spawnfile: command,
      spawnargs,
      failure: notInstalledError(command, spawnargs, "spawn"),
    });
  }

  return new ChildProcessShim(buildRequest(command, args, options, shell), {
    spawnfile: command,
    spawnargs,
  });
}

function withSpawnBounds(options) {
  const timeout =
    options.timeout > 0 && options.timeout !== Infinity
      ? options.timeout
      : SPAWN_BOUNDS.timeout;

  return { ...options, timeout, maxBuffer: SPAWN_BOUNDS.maxBuffer };
}

export function spawn(command, args, options) {
  ({ args, options } = normalizeArgs(args, options));

  return startChild(command, args, withSpawnBounds(options));
}

export function fork(modulePath, args, options) {
  if (!childProcessEnabled()) {
    ({ args, options } = normalizeArgs(args, options));
    const spawnfile = options.execPath || processShim.execPath;
    const spawnargs = [
      spawnfile,
      ...(options.execArgv || []),
      String(modulePath),
      ...args,
    ];

    return new ChildProcessShim(null, {
      spawnfile,
      spawnargs,
      failure: notInstalledError(spawnfile, spawnargs, "spawn"),
    });
  }

  throw forkError();
}
