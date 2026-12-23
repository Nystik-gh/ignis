import { encodeBuffer } from "../../util/encode-buffer.js";
import { childProcessEnabled, notInstalledError } from "./disabled.js";
import { killCode, spawnFailure, syncThrow } from "./errors.js";
import { buildRequest, normalizeArgs } from "./request.js";
import { execSyncRaw, refusalError } from "./transport.js";

function spawnSyncResult({ pid, status, signal, stdout, stderr, error }) {
  const result = {};

  if (error) {
    result.error = error;
  }

  result.status = status;
  result.signal = signal;
  result.output = stdout === undefined ? null : [null, stdout, stderr];
  result.pid = pid;
  result.stdout = stdout;
  result.stderr = stderr;

  return result;
}

function notInstalledSyncResult(spawnfile, spawnargs) {
  return spawnSyncResult({
    pid: 0,
    status: null,
    signal: null,
    error: notInstalledError(spawnfile, spawnargs, "spawnSync"),
  });
}

function runSync(binary, args, options, shell) {
  const spawnfile = binary;
  const spawnargs = [binary, ...args];
  const encoding = options.encoding || "buffer";

  const { status, body } = execSyncRaw(
    buildRequest(binary, args, options, shell),
  );

  if (status !== 200) {
    return spawnSyncResult({
      pid: 0,
      status: null,
      signal: null,
      error: spawnFailure(refusalError(status, body), {
        spawnfile,
        spawnargs,
        syscall: "spawnSync",
      }),
    });
  }

  const stdout = encodeBuffer(body.stdout, encoding);
  const stderr = encodeBuffer(body.stderr, encoding);

  if (body.killed) {
    const code = killCode(body);

    return spawnSyncResult({
      pid: body.pid,
      status: null,
      signal: body.signal,
      stdout,
      stderr,
      error: spawnFailure(
        { message: `spawnSync ${spawnfile} ${code}`, code },
        { spawnfile, spawnargs, syscall: "spawnSync" },
      ),
    });
  }

  return spawnSyncResult({
    pid: body.pid,
    status: body.code,
    signal: body.signal,
    stdout,
    stderr,
  });
}

function throwingSync(binary, args, options, shell, cmd) {
  if (!childProcessEnabled()) {
    throw syncThrow({
      cmd,
      ...notInstalledSyncResult(binary, [binary, ...args]),
    });
  }

  const result = runSync(binary, args, options, shell);

  if (result.error || result.status !== 0) {
    throw syncThrow({ cmd, ...result });
  }

  return result.stdout;
}

export function execSync(command, options) {
  return throwingSync(command, [], options || {}, true, command);
}

export function execFileSync(file, args, options) {
  ({ args, options } = normalizeArgs(args, options));

  return throwingSync(
    file,
    args,
    options,
    Boolean(options.shell),
    [file, ...args].join(" "),
  );
}

export function spawnSync(command, args, options) {
  ({ args, options } = normalizeArgs(args, options));

  if (!childProcessEnabled()) {
    return notInstalledSyncResult(command, [command, ...args]);
  }

  return runSync(command, args, options, Boolean(options.shell));
}
