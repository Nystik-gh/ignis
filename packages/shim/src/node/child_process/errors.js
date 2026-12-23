export const DOCS_URL =
  "https://ignis.thiefling.com/docs/server/command-execution/";

const CODE_BY_STATUS = {
  0: "ECONNREFUSED",
  400: "EINVAL",
  403: "EACCES",
  404: "ENOENT",
  429: "EAGAIN",
};

const CODE_BY_BROKER_CODE = {
  EXEC_DISABLED: "ENOENT",
  EXEC_DENIED: "EACCES",
  EXEC_ENV_DENIED: "EACCES",
  EXEC_SHELL_REFUSED: "EINVAL",
  EXEC_INVALID: "EINVAL",
  EXEC_BUSY: "EAGAIN",
  EXEC_VAULT_NOT_FOUND: "ENOENT",
  EXEC_CWD_REJECTED: "EACCES",
  EXEC_SHUTDOWN: "EAGAIN",
};

const MESSAGE_BY_BROKER_CODE = new Map([
  [
    "EXEC_DISABLED",
    `Command execution is disabled on this server. See ${DOCS_URL}`,
  ],
]);

const ERRNO_CODE = /^E[A-Z0-9]+$/;

const ERRNO_NUMBERS = new Map([
  ["EPERM", -1],
  ["ENOENT", -2],
  ["EIO", -5],
  ["E2BIG", -7],
  ["ENOEXEC", -8],
  ["EAGAIN", -11],
  ["EACCES", -13],
  ["ENOTDIR", -20],
  ["EISDIR", -21],
  ["EINVAL", -22],
  ["ENFILE", -23],
  ["EMFILE", -24],
  ["ENAMETOOLONG", -36],
  ["ELOOP", -40],
  ["ENOBUFS", -105],
  ["ETIMEDOUT", -110],
  ["ECONNREFUSED", -111],
]);

function unsupportedError(feature) {
  const err = new Error(
    `${feature} is not supported in Ignis. See ${DOCS_URL}`,
  );
  err.code = "ERR_IGNIS_UNSUPPORTED";
  return err;
}

export function forkError() {
  return unsupportedError("child_process.fork()");
}

export function interactiveStdinError() {
  return unsupportedError(
    "Writing to a child process's stdin after it has started",
  );
}

function getErrnoCode({ code, status }) {
  if (typeof code === "string" && ERRNO_CODE.test(code)) {
    return code;
  }

  if (Object.hasOwn(CODE_BY_BROKER_CODE, code)) {
    return CODE_BY_BROKER_CODE[code];
  }

  return CODE_BY_STATUS[status] || "EIO";
}

export function spawnFailure(refusal, { spawnfile, spawnargs, syscall }) {
  const code = getErrnoCode(refusal);
  const fullSyscall = (syscall || "spawn") + " " + spawnfile;
  const isServerErrno =
    refusal.status >= 400 &&
    typeof refusal.code === "string" &&
    ERRNO_CODE.test(refusal.code);
  const message = isServerErrno
    ? `${fullSyscall} ${code}`
    : MESSAGE_BY_BROKER_CODE.get(refusal.code) || refusal.message;
  const err = new Error(message);
  err.code = code;

  if (ERRNO_NUMBERS.has(err.code)) {
    err.errno = ERRNO_NUMBERS.get(err.code);
  }

  err.syscall = fullSyscall;
  err.path = spawnfile;
  err.spawnargs = spawnargs.slice(1);

  if (refusal.code !== undefined && refusal.code !== err.code) {
    err.ignisCode = refusal.code;
  }

  return err;
}

export function killCode(result) {
  return result.timedOut ? "ETIMEDOUT" : "ENOBUFS";
}

export function execError({ cmd, code, signal, killed, stderr }) {
  const err = new Error(`Command failed: ${cmd}\n${stderr}`);
  err.code = code;
  err.killed = Boolean(killed);
  err.signal = signal === undefined ? null : signal;
  err.cmd = cmd;
  return err;
}

export function maxBufferError(cmd) {
  const err = new RangeError("stdout maxBuffer length exceeded");
  err.code = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
  err.cmd = cmd;
  return err;
}

function syncFailureMessage(cmd, stderr) {
  if (stderr && stderr.length > 0) {
    return `Command failed: ${cmd}\n${stderr}`;
  }

  return `Command failed: ${cmd}`;
}

export function syncThrow({ cmd, ...result }) {
  if (result.error) {
    return Object.assign(result.error, result);
  }

  return Object.assign(
    new Error(syncFailureMessage(cmd, result.stderr)),
    result,
  );
}
