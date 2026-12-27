import { encodeBuffer } from "../../util/encode-buffer.js";
import { execError, maxBufferError } from "./errors.js";
import { normalizeArgs } from "./request.js";
import { startChild } from "./spawn.js";

function collectedOutput(chunks, encoding) {
  const isText = chunks.some((chunk) => typeof chunk === "string");

  if (isText) {
    return chunks.join("");
  }

  return encodeBuffer(window.Buffer.concat(chunks), encoding);
}

function attachExecCallback(child, cmd, options, callback) {
  const encoding = options.encoding === undefined ? "utf8" : options.encoding;
  const stdoutChunks = [];
  const stderrChunks = [];
  let spawnError = null;

  child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
  child.on("error", (err) => {
    spawnError = err;
  });

  child.on("close", (code, signal) => {
    const stdout = collectedOutput(stdoutChunks, encoding);
    const stderr = collectedOutput(stderrChunks, encoding);

    if (!callback) {
      return;
    }

    if (spawnError) {
      spawnError.cmd = cmd;
      callback(spawnError, stdout, stderr);
      return;
    }

    if (child.killedBy === "output") {
      callback(maxBufferError(cmd), stdout, stderr);
      return;
    }

    if (code === 0 && signal === null) {
      callback(null, stdout, stderr);
      return;
    }

    callback(
      execError({ cmd, code, signal, killed: child.killed, stderr }),
      stdout,
      stderr,
    );
  });
}

export function execFile(file, args, options, callback) {
  if (typeof args === "function") {
    callback = args;
    args = undefined;
    options = undefined;
  } else if (typeof options === "function") {
    callback = options;
    options = undefined;
  }

  ({ args, options } = normalizeArgs(args, options));
  const child = startChild(file, args, options);
  attachExecCallback(child, [file, ...args].join(" "), options, callback);

  return child;
}

export function exec(command, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = undefined;
  }

  options = options || {};
  const child = startChild(command, [], { ...options, shell: true });
  attachExecCallback(child, command, options, callback);

  return child;
}

function promisified(fn) {
  return (...args) =>
    new Promise((resolve, reject) => {
      fn(...args, (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
          return;
        }

        resolve({ stdout, stderr });
      });
    });
}

// Define the promisified versions of exec and execFile.
exec[Symbol.for("nodejs.util.promisify.custom")] = promisified(exec);
execFile[Symbol.for("nodejs.util.promisify.custom")] = promisified(execFile);
