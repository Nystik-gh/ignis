const fs = require("fs");
const { spawnGated, killProcessGroup } = require("./spawn-gated");
const { createEnvRules, checkEnvRules, buildChildEnv } = require("./child-env");
const { resolveBinary } = require("./resolve-binary");
const { confineCwd } = require("./confine-cwd");
const { parseRequest } = require("./parse-request");
const {
  PolicyDenied,
  ConcurrencyError,
  VaultNotFound,
  BrokerClosed,
} = require("./errors");

const DEFAULT_LIMITS = {
  timeoutMs: 60000,
  syncTimeoutMs: 30000,
  maxTimeoutMs: 300000,
  killGraceMs: 2000,
  maxBufferBytes: 1048576,
  maxMaxBufferBytes: 16777216,
  maxInputBytes: 4194304,
  maxEnvValueBytes: 4096,
  maxArgs: 256,
  maxArgBytes: 8192,
  maxCommandBytes: 16384,
  maxConcurrent: 8,
};

function clampTimeout(timeout, sync, limits) {
  const requested = typeof timeout === "number" && timeout > 0 ? timeout : 0;
  const fallback = sync ? limits.syncTimeoutMs : limits.timeoutMs;
  return Math.min(requested || fallback, limits.maxTimeoutMs);
}

function clampMaxBuffer(maxBuffer, limits) {
  const requested =
    typeof maxBuffer === "number" && maxBuffer > 0 ? maxBuffer : 0;
  return Math.min(requested || limits.maxBufferBytes, limits.maxMaxBufferBytes);
}

function createExecBroker({ isAllowed, getVaultPath, homeDir, limits, env }) {
  if (typeof isAllowed !== "function") {
    throw new Error("createExecBroker: isAllowed is required");
  }

  if (typeof getVaultPath !== "function") {
    throw new Error("createExecBroker: getVaultPath is required");
  }

  if (typeof homeDir !== "string" || homeDir === "") {
    throw new Error("createExecBroker: homeDir is required");
  }

  const bounds = { ...DEFAULT_LIMITS, ...limits };
  const envRules = createEnvRules(env);
  const running = new Set();
  const livePgids = new Set();
  let closed = false;

  function ensureHomeDir() {
    fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(homeDir, 0o700);
  }

  function resolveVaultRoot(vault) {
    if (vault == null) {
      return null;
    }

    const vaultRoot = getVaultPath(vault);

    if (!vaultRoot) {
      throw new VaultNotFound();
    }

    return vaultRoot;
  }

  async function run(request) {
    if (closed) {
      throw new BrokerClosed();
    }

    const { argv0, argv } = parseRequest(request, bounds);

    checkEnvRules(request.env, envRules);

    const vaultRoot = resolveVaultRoot(request.vault);

    if (running.size >= bounds.maxConcurrent) {
      throw new ConcurrencyError();
    }

    const cwd =
      request.cwd == null ? homeDir : confineCwd(vaultRoot, request.cwd);
    const binaryPath = resolveBinary(argv0, { PATH: process.env.PATH });

    if (!isAllowed(binaryPath)) {
      throw new PolicyDenied();
    }

    ensureHomeDir();

    let pgid = null;
    const pending = spawnGated(binaryPath, argv, {
      cwd,
      env: buildChildEnv(request.env, homeDir, envRules),
      timeout: clampTimeout(request.timeout, request.sync === true, bounds),
      maxBuffer: clampMaxBuffer(request.maxBuffer, bounds),
      killSignal: request.killSignal ?? "SIGTERM",
      killGraceMs: bounds.killGraceMs,
      input:
        request.input == null ? null : Buffer.from(request.input, "base64"),
      onSpawn: (id) => {
        pgid = id;
        livePgids.add(id);
      },
    });
    running.add(pending);

    try {
      return await pending;
    } finally {
      running.delete(pending);

      if (pgid !== null) {
        livePgids.delete(pgid);
      }
    }
  }

  async function shutdown() {
    closed = true;

    if (running.size === 0) {
      return;
    }

    for (const pgid of livePgids) {
      killProcessGroup(pgid, "SIGTERM");
    }

    const allCompleted = Promise.allSettled(running);
    const grace = new Promise((resolve) => {
      setTimeout(resolve, bounds.killGraceMs).unref();
    });

    await Promise.race([allCompleted, grace]);

    for (const pgid of livePgids) {
      killProcessGroup(pgid, "SIGKILL");
    }

    await Promise.race([
      allCompleted,
      new Promise((resolve) => {
        setTimeout(resolve, bounds.killGraceMs).unref();
      }),
    ]);
  }

  return { run, shutdown };
}

module.exports = { createExecBroker };
