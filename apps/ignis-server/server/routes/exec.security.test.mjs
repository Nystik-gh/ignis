import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
} from "vitest";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);

const isWin32 = process.platform === "win32";
const node = process.execPath;
const nodeRealpath = fs.realpathSync(node);

const VAULT_ROOT = fs.mkdtempSync(
  path.join(os.tmpdir(), "exec-security-vaults-"),
);
const DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "exec-security-data-"));
const BIN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "exec-security-bin-"));
const UNLISTED = path.join(BIN_DIR, "unlisted");
fs.copyFileSync(nodeRealpath, UNLISTED);

process.env.VAULT_ROOT = VAULT_ROOT;
process.env.DATA_ROOT = DATA_ROOT;
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS =
  "i-accept-remote-code-execution";
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_BINARIES = node;
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV =
  "IGNIS_TEST_ALLOWED";
process.env.IGNIS_SECURITY_SECRET = "hunter2-do-not-leak";

const VAULT_ID = "v";
const vaultDir = path.join(VAULT_ROOT, VAULT_ID);
fs.mkdirSync(path.join(vaultDir, "sub"), { recursive: true });

const childProcess = require("child_process");
const config = require("../config");
config.refreshVaults();
const settings = require("../settings");
const { watcher } = require("@ignis/server-core");
const { bodyLimits } = require("../body-limits");
const { errorHandler } = require("../error-handler");
const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
const { broker } = require("../exec/broker");
quiet.mockRestore();
const execRouter = require("./exec");
const settingsRouter = require("./settings");
const express = require("express");

const MISSING_BINARY = path.join(BIN_DIR, "no-such-binary");
const HOME_DIR = path.join(DATA_ROOT, "exec-home", "browser");

let server;
let base;
let spawnSpy;

beforeAll(async () => {
  const app = express();
  app.use(bodyLimits());
  app.use("/api/settings", settingsRouter);
  app.use("/api/exec", execRouter);
  app.use(errorHandler);

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  if (server) {
    server.close();
  }

  await broker.shutdown();
  await watcher._reset();
  fs.rmSync(VAULT_ROOT, { recursive: true, force: true });
  fs.rmSync(DATA_ROOT, { recursive: true, force: true });
  fs.rmSync(BIN_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  spawnSpy = vi.spyOn(childProcess, "spawn");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  config.childProcessEnabled = true;
});

const post = (body) =>
  fetch(`${base}/api/exec/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const postJson = (url, body) =>
  fetch(`${base}${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const nodeRequest = (script, extra = {}) => ({
  binary: node,
  argv: ["-e", script],
  vault: VAULT_ID,
  ...extra,
});

const decode = (b64) => Buffer.from(b64, "base64").toString("utf8");

function expectNoLeak(body) {
  const text = JSON.stringify(body);

  for (const secret of [
    nodeRealpath,
    node,
    VAULT_ROOT,
    DATA_ROOT,
    BIN_DIR,
    os.tmpdir(),
    process.env.IGNIS_SECURITY_SECRET,
  ]) {
    expect(text).not.toContain(secret);
  }

  expect(text).not.toMatch(/\/(?:tmp|home|usr|etc|var|opt|app|root|vaults)\//);
}

async function refusal(body) {
  const res = await post(body);
  const json = await res.json();
  expectNoLeak(json);
  return { status: res.status, body: json };
}

describe.skipIf(isWin32)("security: the feature switch", () => {
  it("answers every request shape with 403 EXEC_DISABLED and reads no binary while off", async () => {
    config.childProcessEnabled = false;
    const run = vi.spyOn(broker, "run");
    const realpath = vi.spyOn(fs, "realpathSync");
    const stat = vi.spyOn(fs, "statSync");

    for (const request of [
      nodeRequest("1"),
      nodeRequest("1", { binary: UNLISTED }),
      nodeRequest("1", { binary: MISSING_BINARY }),
      nodeRequest("1", { cwd: "../.." }),
      nodeRequest("1", { env: { LD_PRELOAD: "/x.so" } }),
      { shell: true, command: `${JSON.stringify(node)} -e 1`, vault: VAULT_ID },
      { shell: true, command: "x; y", vault: VAULT_ID },
      {},
      [],
    ]) {
      const { status, body } = await refusal(request);

      expect(status, JSON.stringify(request)).toBe(403);
      expect(body).toEqual({
        error: "command execution is not enabled on this server",
        code: "EXEC_DISABLED",
      });
    }

    const touchedBinaries = [...realpath.mock.calls, ...stat.mock.calls]
      .map(([file]) => String(file))
      .filter((file) => file === node || file.startsWith(BIN_DIR));

    expect(run).not.toHaveBeenCalled();
    expect(touchedBinaries).toEqual([]);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("cannot be turned on through the settings endpoint", async () => {
    config.childProcessEnabled = false;

    for (const body of [
      { childProcessEnabled: true },
      { EXPERIMENTAL_UNSAFE_CHILD_PROCESS: "i-accept-remote-code-execution" },
      { childProcessBinaries: [UNLISTED] },
    ]) {
      await postJson("/api/settings", body);
    }

    expect(config.childProcessEnabled).toBe(false);
    expect(settings.get("childProcessEnabled")).toBeUndefined();

    const { status, body } = await refusal(nodeRequest("1"));

    expect(status).toBe(403);
    expect(body.code).toBe("EXEC_DISABLED");
  });
});

describe.skipIf(isWin32)("security: binary identity", () => {
  it("denies an allowed binary's bytes copied into a vault, the home folder, or plugin data, even under the allowed name", async () => {
    expect((await post(nodeRequest("1"))).status).toBe(200);

    const planted = [
      path.join(vaultDir, path.basename(nodeRealpath)),
      path.join(HOME_DIR, path.basename(nodeRealpath)),
      path.join(DATA_ROOT, "plugins", "headless-sync", "planted"),
    ];

    for (const file of planted) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(nodeRealpath, file);

      try {
        const { status, body } = await refusal(
          nodeRequest("1", { binary: file }),
        );

        expect(status, file).toBe(403);
        expect(body.code, file).toBe("EXEC_DENIED");
      } finally {
        fs.rmSync(file, { force: true });
      }
    }

    expect(spawnSpy).toHaveBeenCalledTimes(1);
  }, 60000);

  it("runs a vault symlink to an allowed binary as that binary's realpath", async () => {
    const link = path.join(vaultDir, "link-to-node");
    fs.symlinkSync(nodeRealpath, link, "file");

    try {
      const res = await post(nodeRequest("1", { binary: link }));

      expect(res.status).toBe(200);
      expect(spawnSpy.mock.calls[0][0]).toBe(nodeRealpath);
    } finally {
      fs.rmSync(link, { force: true });
    }
  });
});

describe.skipIf(isWin32)("security: the child's environment", () => {
  it("gives the child an allowed variable, HOME in the home folder, and no server variable", async () => {
    const res = await post({
      binary: node,
      argv: [
        "-e",
        "process.stdout.write(JSON.stringify({ env: process.env, cwd: process.cwd() }))",
      ],
      env: { IGNIS_TEST_ALLOWED: "yes", TZ: "UTC" },
    });
    const body = await res.json();
    const { env, cwd } = JSON.parse(decode(body.stdoutBase64));

    expect(res.status).toBe(200);
    expect(env.IGNIS_TEST_ALLOWED).toBe("yes");
    expect(env.TZ).toBe("UTC");
    expect(env.HOME).toBe(HOME_DIR);
    expect(fs.realpathSync(cwd)).toBe(fs.realpathSync(HOME_DIR));
    expect(JSON.stringify(env)).not.toContain(
      process.env.IGNIS_SECURITY_SECRET,
    );

    for (const key of Object.keys(env)) {
      expect(key.startsWith("EXPERIMENTAL_UNSAFE_CHILD_PROCESS"), key).toBe(
        false,
      );
    }
  });
});

describe.skipIf(isWin32)("security: refusal bodies", () => {
  it("carry only a generic error and code, never a path, stdout, or stderr", async () => {
    const probes = [
      [nodeRequest("1", { binary: UNLISTED }), 403],
      [nodeRequest("1", { binary: MISSING_BINARY }), 404],
      [nodeRequest("1", { cwd: "../" }), 403],
      [nodeRequest("1", { vault: "nope" }), 404],
      [
        {
          shell: true,
          command: `${JSON.stringify(node)} -e 1; x`,
          vault: VAULT_ID,
        },
        400,
      ],
      [{ vault: VAULT_ID }, 400],
      [nodeRequest("1", { binary: vaultDir }), 404],
    ];

    for (const [request, expected] of probes) {
      const res = await post(request);
      const body = await res.json();

      expect(res.status, JSON.stringify(request)).toBe(expected);
      expectNoLeak(body);
      expect(Object.keys(body).sort()).toEqual(["code", "error"]);
    }

    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("never echo a refused environment variable's value, only its bounded name", async () => {
    const { body } = await refusal(
      nodeRequest("1", {
        env: { ["X".repeat(500)]: process.env.IGNIS_SECURITY_SECRET },
      }),
    );

    expect(body.code).toBe("EXEC_ENV_DENIED");
    expect(body.variable).toBe("X".repeat(64));
    expect(body.error).not.toContain(process.env.IGNIS_SECURITY_SECRET);
  });

  it("stay free of absolute paths on a malformed JSON body", async () => {
    const res = await post("{not json");
    const text = await res.text();

    expect(res.status).toBe(400);
    expect(JSON.parse(text)).toEqual({ error: "internal" });
    expect(text).not.toMatch(
      /\/(?:tmp|home|usr|etc|var|opt|app|root|vaults)\//,
    );
    expect(text).not.toContain("node_modules");
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});
