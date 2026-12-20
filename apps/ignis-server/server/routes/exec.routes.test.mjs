import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);

const isWin32 = process.platform === "win32";
const VAULT_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "exec-route-vaults-"));
const DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "exec-route-data-"));
const BIN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "exec-route-bin-"));

process.env.VAULT_ROOT = VAULT_ROOT;
process.env.DATA_ROOT = DATA_ROOT;
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS =
  "i-accept-remote-code-execution";
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_BINARIES = process.execPath;
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV =
  "IGNIS_TEST_ALLOWED";
process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_IGNIS_TEST_SET = "on";

const VAULT_ID = "v";
const vaultDir = path.join(VAULT_ROOT, VAULT_ID);
fs.mkdirSync(path.join(vaultDir, "sub"), { recursive: true });

const config = require("../config");
config.refreshVaults();
const settings = require("../settings");
const quiet = vi.spyOn(console, "log").mockImplementation(() => {});
const { broker } = require("../exec/broker");
quiet.mockRestore();
const execRouter = require("./exec");
const express = require("express");

const node = process.execPath;
const nodeRealpath = fs.realpathSync(node);
const MISSING_BINARY = path.join(BIN_DIR, "no-such-binary");
const UNLISTED = path.join(BIN_DIR, "unlisted");

let server;
let base;

beforeAll(async () => {
  fs.copyFileSync(nodeRealpath, UNLISTED);

  const app = express();
  app.use(express.json({ limit: settings.MAX_BODY_BACKSTOP }));
  app.use("/api/exec", execRouter);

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
  fs.rmSync(VAULT_ROOT, { recursive: true, force: true });
  fs.rmSync(DATA_ROOT, { recursive: true, force: true });
  fs.rmSync(BIN_DIR, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const post = (body) =>
  fetch(`${base}/api/exec/`, {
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

async function refusal(body) {
  const res = await post(body);
  return { status: res.status, body: await res.json() };
}

describe.skipIf(isWin32)("POST /api/exec runs", () => {
  it("answers a completed run with its ExecResult", async () => {
    const res = await post(nodeRequest("process.stdout.write('hi')"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      code: 0,
      signal: null,
      killed: false,
      timedOut: false,
      stderrBase64: "",
    });
    expect(typeof body.pid).toBe("number");
    expect(decode(body.stdoutBase64)).toBe("hi");
  });

  it("writes out buffered writes to the vault before the program runs", async () => {
    const { writeCoalescer } = require("@ignis/server-core");
    const note = path.join(vaultDir, "buffered.md");

    writeCoalescer.configure({ writeCoalesceMs: 60000 });

    try {
      await writeCoalescer.writeCoalesced(note, "first", "utf-8");
      await writeCoalescer.writeCoalesced(note, "second", "utf-8");
      expect(writeCoalescer.getPending(note)).not.toBeNull();

      const res = await post(
        nodeRequest(
          `process.stdout.write(require('fs').readFileSync(${JSON.stringify(note)}, 'utf8'))`,
        ),
      );
      const body = await res.json();

      expect(decode(body.stderrBase64)).toBe("");
      expect(decode(body.stdoutBase64)).toBe("second");
    } finally {
      writeCoalescer._reset();
      writeCoalescer.configure({ writeCoalesceMs: 0 });
    }
  });

  it("runs in the requested vault-relative cwd", async () => {
    const res = await post(
      nodeRequest("process.stdout.write(process.cwd())", { cwd: "sub" }),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fs.realpathSync(decode(body.stdoutBase64))).toBe(
      fs.realpathSync(path.join(vaultDir, "sub")),
    );
  });

  it("gives the program the operator-set variables and an allowed variable from the request", async () => {
    const res = await post(
      nodeRequest(
        "process.stdout.write(process.env.IGNIS_TEST_SET + ' ' + process.env.IGNIS_TEST_ALLOWED)",
        { env: { IGNIS_TEST_ALLOWED: "yes" } },
      ),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(decode(body.stdoutBase64)).toBe("on yes");
  });
});

describe.skipIf(isWin32)("POST /api/exec refusals", () => {
  it("denies an unlisted binary with a generic 403", async () => {
    const { status, body } = await refusal(
      nodeRequest("1", { binary: UNLISTED }),
    );

    expect(status).toBe(403);
    expect(body).toEqual({
      error: "binary is not approved for execution",
      code: "EXEC_DENIED",
    });
  });

  it("refuses an environment variable the operator has not allowed with 403 and its name", async () => {
    const { status, body } = await refusal(
      nodeRequest("1", { env: { LD_PRELOAD: "/x.so" } }),
    );

    expect(status).toBe(403);
    expect(body).toEqual({
      error: "environment variable LD_PRELOAD is not allowed",
      code: "EXEC_ENV_DENIED",
      variable: "LD_PRELOAD",
    });
  });

  it("logs a refused environment variable once per name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    for (let i = 0; i < 3; i++) {
      await post(nodeRequest("1", { env: { IGNIS_TEST_REFUSED: "x" } }));
    }

    const lines = warn.mock.calls
      .flat()
      .filter((line) => line.includes("IGNIS_TEST_REFUSED"));

    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV");
  });

  it("does not log a refused name that is not a valid variable name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await post(nodeRequest("1", { env: { "A\n[exec] forged": "x" } }));

    expect(warn).not.toHaveBeenCalled();
  });

  it("rejects a request with no binary", async () => {
    const { status, body } = await refusal({ vault: VAULT_ID });

    expect(status).toBe(400);
    expect(body).toEqual({ error: "binary is required", code: "EXEC_INVALID" });
  });

  it("refuses shell features", async () => {
    const { status, body } = await refusal({
      shell: true,
      command: `"${node}" -e 1 && echo x`,
      vault: VAULT_ID,
    });

    expect(status).toBe(400);
    expect(body.code).toBe("EXEC_SHELL_REFUSED");
  });

  it("rejects a cwd that escapes the vault", async () => {
    const { status, body } = await refusal(nodeRequest("1", { cwd: "../.." }));

    expect(status).toBe(403);
    expect(body).toEqual({
      error: "working directory is not allowed",
      code: "EXEC_CWD_REJECTED",
    });
  });

  it("answers an unknown vault with 404", async () => {
    const { status, body } = await refusal(nodeRequest("1", { vault: "nope" }));

    expect(status).toBe(404);
    expect(body.code).toBe("EXEC_VAULT_NOT_FOUND");
  });

  it("answers a missing binary with 404 and no path", async () => {
    const { status, body } = await refusal(
      nodeRequest("1", { binary: MISSING_BINARY }),
    );

    expect(status).toBe(404);
    expect(body).toEqual({ error: "ENOENT", code: "ENOENT" });
  });

  it("answers a spawn-level ENOENT with 404 and drops its message, which names the path", async () => {
    const spawnError = new Error(`spawn ${MISSING_BINARY} ENOENT`);
    spawnError.code = "ENOENT";
    vi.spyOn(broker, "run").mockRejectedValue(spawnError);

    const { status, body } = await refusal(nodeRequest("1"));

    expect(status).toBe(404);
    expect(body).toEqual({ error: "ENOENT", code: "ENOENT" });
  });

  it("answers any other unexpected failure with 500 and only its code", async () => {
    const failure = new Error(`EACCES: permission denied, open ${BIN_DIR}`);
    failure.code = "EACCES";
    vi.spyOn(broker, "run").mockRejectedValue(failure);

    const { status, body } = await refusal(nodeRequest("1"));

    expect(status).toBe(500);
    expect(body).toEqual({ error: "EACCES", code: "EACCES" });
  });

  it("answers the request past the cap of 8 with 429", async () => {
    const results = await Promise.all(
      Array.from({ length: 9 }, () =>
        post(nodeRequest("setTimeout(() => {}, 1500)", { timeout: 5000 })),
      ),
    );
    const statuses = results.map((r) => r.status).sort();

    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 429]);
    expect((await results.find((r) => r.status === 429).json()).code).toBe(
      "EXEC_BUSY",
    );
  }, 20000);
});

describe.skipIf(isWin32)("after shutdown", () => {
  it("answers 503 once the broker is shut down", async () => {
    await broker.shutdown();

    const { status, body } = await refusal(nodeRequest("1"));

    expect(status).toBe(503);
    expect(body.code).toBe("EXEC_SHUTDOWN");
  });
});
