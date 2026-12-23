import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);
const childProcess = require("child_process");
const { createExecBroker } = require("./broker.js");
const {
  ValidationError,
  ShellRefused,
  PolicyDenied,
  ConcurrencyError,
  VaultNotFound,
  CwdRejected,
  BrokerClosed,
} = require("./errors.js");

const isWin32 = process.platform === "win32";
const node = process.execPath;
const nodeRealpath = fs.realpathSync(node);
const quotedNode = `"${node}"`;

let tmpDir;
let homeDir;
let vaultRoot;
let isAllowed;
let brokers;

beforeEach(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "exec-broker-"));
  homeDir = path.join(tmpDir, "exec-home", "browser");
  vaultRoot = path.join(tmpDir, "vaults", "notes");
  fs.mkdirSync(path.join(vaultRoot, "sub"), { recursive: true });
  isAllowed = vi.fn(() => true);
  brokers = [];
});

afterEach(async () => {
  for (const broker of brokers) {
    await broker.shutdown();
  }

  vi.restoreAllMocks();
  await fs.promises.rm(tmpDir, { recursive: true, force: true });
});

function makeBroker(overrides = {}) {
  const broker = createExecBroker({
    isAllowed,
    limits: { killGraceMs: 300, ...overrides.limits },
    getVaultPath: (id) => (id === "notes" ? vaultRoot : null),
    homeDir,
    ...overrides,
  });
  brokers.push(broker);
  return broker;
}

function nodeRequest(script, extra = {}) {
  return {
    binary: node,
    argv: ["-e", script],
    vault: "notes",
    ...extra,
  };
}

function decode(b64) {
  return Buffer.from(b64, "base64").toString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe.skipIf(isWin32)("createExecBroker factory", () => {
  it("requires isAllowed, getVaultPath, and homeDir", () => {
    expect(() =>
      createExecBroker({ getVaultPath: () => null, homeDir: "/x" }),
    ).toThrow(/isAllowed/);
    expect(() => createExecBroker({ isAllowed, homeDir: "/x" })).toThrow(
      /getVaultPath/,
    );
    expect(() =>
      createExecBroker({ isAllowed, getVaultPath: () => null }),
    ).toThrow(/homeDir/);
  });
});

describe.skipIf(isWin32)("broker.run happy path", () => {
  it("runs an allowed binary and returns the ExecResult", async () => {
    const result = await makeBroker().run(
      nodeRequest("process.stdout.write('hi')"),
    );

    expect(result.code).toBe(0);
    expect(result.killed).toBe(false);
    expect(decode(result.stdoutBase64)).toBe("hi");
  });

  it("resolves argv0 once and hands the same realpath to isAllowed and to spawn", async () => {
    const spy = vi.spyOn(childProcess, "spawn");

    await makeBroker().run(nodeRequest(""));

    expect(isAllowed).toHaveBeenCalledTimes(1);
    expect(isAllowed).toHaveBeenCalledWith(nodeRealpath);
    expect(spy.mock.calls[0][0]).toBe(nodeRealpath);
  });

  it("resolves a bare name against PATH", async () => {
    const original = process.env.PATH;
    process.env.PATH = path.dirname(nodeRealpath);

    try {
      const result = await makeBroker().run(
        nodeRequest("process.stdout.write('bare')", { binary: "node" }),
      );

      expect(decode(result.stdoutBase64)).toBe("bare");
      expect(isAllowed).toHaveBeenCalledWith(nodeRealpath);
    } finally {
      process.env.PATH = original;
    }
  });

  it("runs in the home folder, with HOME set to it, when cwd is omitted", async () => {
    const result = await makeBroker().run(
      nodeRequest(
        "process.stdout.write(JSON.stringify({ home: process.env.HOME, cwd: process.cwd() }))",
        { vault: undefined },
      ),
    );
    const { home, cwd } = JSON.parse(decode(result.stdoutBase64));

    expect(home).toBe(homeDir);
    expect(fs.realpathSync(cwd)).toBe(fs.realpathSync(homeDir));
  });

  it("confines cwd to the resolved vault root", async () => {
    const result = await makeBroker().run(
      nodeRequest("process.stdout.write(process.cwd())", { cwd: "sub" }),
    );

    expect(fs.realpathSync(decode(result.stdoutBase64))).toBe(
      fs.realpathSync(path.join(vaultRoot, "sub")),
    );
    await expect(
      makeBroker().run(nodeRequest("", { cwd: "../" })),
    ).rejects.toBeInstanceOf(CwdRejected);
  });

  it("decodes base64 input into one-shot stdin", async () => {
    const result = await makeBroker().run(
      nodeRequest(
        "let d=[];process.stdin.on('data',c=>d.push(c));process.stdin.on('end',()=>process.stdout.write(Buffer.concat(d)))",
        {
          input: Buffer.from("stdin bytes").toString("base64"),
          inputBase64: true,
        },
      ),
    );

    expect(decode(result.stdoutBase64)).toBe("stdin bytes");
  });

  it("uses the sync default timeout when a request marked sync gives none", async () => {
    const result = await makeBroker({
      limits: { syncTimeoutMs: 200, timeoutMs: 60000 },
    }).run(nodeRequest("setInterval(() => {}, 1000)", { sync: true }));

    expect(result.timedOut).toBe(true);
  });

  it("uses the async default timeout when a request gives none", async () => {
    const result = await makeBroker({
      limits: { timeoutMs: 200 },
    }).run(nodeRequest("setInterval(() => {}, 1000)", { timeout: 0 }));

    expect(result.timedOut).toBe(true);
  });
});

describe.skipIf(isWin32)("broker.run home folder", () => {
  it("creates the home folder with mode 0700", async () => {
    await makeBroker().run(nodeRequest(""));

    expect(fs.statSync(homeDir).mode & 0o777).toBe(0o700);
  });
});

describe.skipIf(isWin32)("broker.run structural refusals", () => {
  it("throws VaultNotFound for an unknown vault", async () => {
    await expect(
      makeBroker().run(nodeRequest("", { vault: "nope" })),
    ).rejects.toBeInstanceOf(VaultNotFound);
    expect(isAllowed).not.toHaveBeenCalled();
  });

  it("throws PolicyDenied and never spawns when isAllowed refuses", async () => {
    isAllowed.mockReturnValue(false);
    const spy = vi.spyOn(childProcess, "spawn");

    await expect(makeBroker().run(nodeRequest(""))).rejects.toBeInstanceOf(
      PolicyDenied,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects an unresolvable binary with an ENOENT-coded error", async () => {
    await expect(
      makeBroker().run(
        nodeRequest("", { binary: path.join(tmpDir, "missing") }),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(isAllowed).not.toHaveBeenCalled();
  });

  it("rejects a relative binary path", async () => {
    await expect(
      makeBroker().run(nodeRequest("", { binary: "./node" })),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a command plus args over 16 KiB before resolving anything", async () => {
    await expect(
      makeBroker().run(nodeRequest("x".repeat(17000))),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(isAllowed).not.toHaveBeenCalled();
  });

  it("rejects oversized input before decoding it", async () => {
    const fromSpy = vi.spyOn(Buffer, "from");
    const broker = makeBroker({ limits: { maxInputBytes: 1000 } });

    await expect(
      broker.run(
        nodeRequest("", { input: "A".repeat(2000), inputBase64: true }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(isAllowed).not.toHaveBeenCalled();
    expect(
      fromSpy.mock.calls.some(([, encoding]) => encoding === "base64"),
    ).toBe(false);
  });

  it("refuses input that is not marked inputBase64 rather than decoding it as base64", async () => {
    const spy = vi.spyOn(childProcess, "spawn");
    const input = Buffer.from("raw").toString("base64");

    for (const extra of [{ input }, { input, inputBase64: false }]) {
      await expect(
        makeBroker().run(nodeRequest("", extra)),
      ).rejects.toMatchObject({
        constructor: ValidationError,
        message: expect.stringContaining("inputBase64"),
      });
    }

    expect(spy).not.toHaveBeenCalled();
  });

  it.each(["ab!!cd==", "abc", "ab=c"])(
    "refuses input %j, which is not valid base64",
    async (input) => {
      await expect(
        makeBroker().run(nodeRequest("", { input, inputBase64: true })),
      ).rejects.toMatchObject({
        constructor: ValidationError,
        message: "input is not valid base64",
      });
      expect(isAllowed).not.toHaveBeenCalled();
    },
  );

  it("refuses binary or argv beside a shell command instead of ignoring them", async () => {
    for (const extra of [{ binary: node }, { argv: ["-e", "1"] }]) {
      await expect(
        makeBroker().run({
          shell: true,
          command: `${quotedNode} -e 1`,
          ...extra,
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    }

    expect(isAllowed).not.toHaveBeenCalled();
  });

  it("refuses a command beside binary and argv instead of ignoring it", async () => {
    await expect(
      makeBroker().run(nodeRequest("", { command: "git push" })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(isAllowed).not.toHaveBeenCalled();
  });

  it.each([
    ["binary", { binary: `${node}\0` }],
    ["argv", { argv: ["-e", "1\0"] }],
  ])(
    "refuses a NUL in %s as a ValidationError before resolving anything",
    async (label, extra) => {
      const spy = vi.spyOn(childProcess, "spawn");

      await expect(
        makeBroker().run(nodeRequest("", extra)),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(isAllowed).not.toHaveBeenCalled();
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it("refuses an unknown killSignal before resolving anything", async () => {
    await expect(
      makeBroker().run(nodeRequest("", { killSignal: "SIGNOPE" })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(isAllowed).not.toHaveBeenCalled();
  });

  it("applies the operator's env rules from its env option", async () => {
    const broker = makeBroker({
      env: {
        allowed: ["IGNIS_TEST_ALLOWED"],
        set: { IGNIS_TEST_SET: "on" },
      },
    });
    const result = await broker.run(
      nodeRequest(
        "process.stdout.write(process.env.IGNIS_TEST_ALLOWED + ' ' + process.env.IGNIS_TEST_SET)",
        { env: { IGNIS_TEST_ALLOWED: "yes", IGNIS_TEST_SET: "on" } },
      ),
    );

    expect(decode(result.stdoutBase64)).toBe("yes on");
    await expect(
      broker.run(nodeRequest("", { env: { IGNIS_TEST_OTHER: "x" } })),
    ).rejects.toThrow(/IGNIS_TEST_OTHER/);
  });

  it("refuses to build with env rules that name a server-owned variable", () => {
    expect(() => makeBroker({ env: { allowed: ["PATH"] } })).toThrow(/PATH/);
    expect(() => makeBroker({ env: { set: { HOME: "/x" } } })).toThrow(/HOME/);
  });

  it("refuses a request field it does not read before resolving anything", async () => {
    const spy = vi.spyOn(childProcess, "spawn");

    for (const extra of [
      { homeDir: tmpDir },
      { principal: { subject: "x", actor: "browser" } },
      { uid: 0 },
      { shellPath: "/bin/sh" },
      JSON.parse('{"__proto__": {"homeDir": "/"}}'),
    ]) {
      await expect(
        makeBroker().run(nodeRequest("", extra)),
      ).rejects.toMatchObject({
        constructor: ValidationError,
        code: "EXEC_INVALID",
      });
    }

    expect(isAllowed).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it("bounds the echoed name of a refused request field", async () => {
    const err = await makeBroker()
      .run(nodeRequest("", { ["x".repeat(500)]: 1 }))
      .catch((e) => e);

    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe(`request field ${"x".repeat(64)} is not allowed`);
  });

  it("refuses a cwd outside the vault without asking isAllowed or spawning", async () => {
    const spawnSpy = vi.spyOn(childProcess, "spawn");

    await expect(
      makeBroker().run(nodeRequest("", { cwd: "../" })),
    ).rejects.toBeInstanceOf(CwdRejected);
    expect(isAllowed).not.toHaveBeenCalled();
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});

describe.skipIf(isWin32)("broker.run shell mode", () => {
  it("parses argv0 from a quote-aware tokenize, checks it, and keeps a quoted argument whole", async () => {
    const command = `${quotedNode} -e "process.stdout.write(JSON.stringify(process.argv.slice(1)))" "a b" c`;
    const result = await makeBroker().run({
      shell: true,
      command,
      vault: "notes",
    });

    expect(isAllowed).toHaveBeenCalledWith(nodeRealpath);
    expect(JSON.parse(decode(result.stdoutBase64))).toEqual(["a b", "c"]);
  });

  it("refuses a shell string the tokenizer refuses, before resolving or spawning", async () => {
    const spy = vi.spyOn(childProcess, "spawn");

    await expect(
      makeBroker().run({ shell: true, command: `${quotedNode} -e 1 | x` }),
    ).rejects.toBeInstanceOf(ShellRefused);
    expect(isAllowed).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it("applies the argv count and per-argument size caps to the tokens of a shell command", async () => {
    const spy = vi.spyOn(childProcess, "spawn");
    const broker = makeBroker({ limits: { maxArgs: 2 } });

    await expect(
      broker.run({ shell: true, command: `${quotedNode} -e 1 extra` }),
    ).rejects.toMatchObject({
      constructor: ValidationError,
      message: expect.stringContaining("argv has more than 2"),
    });
    await expect(
      broker.run({ shell: true, command: `${quotedNode} ${"y".repeat(9000)}` }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe.skipIf(isWin32)("broker concurrency", () => {
  it("throws ConcurrencyError at the cap and runs again once a slot frees", async () => {
    const broker = makeBroker({ limits: { maxConcurrent: 1 } });
    const first = broker.run(nodeRequest("setTimeout(() => {}, 400)"));

    await sleep(50);

    const err = await broker.run(nodeRequest("")).catch((e) => e);
    expect(err).toBeInstanceOf(ConcurrencyError);
    expect(err.code).toBe("EXEC_BUSY");

    await first;
    await expect(broker.run(nodeRequest(""))).resolves.toMatchObject({
      code: 0,
    });
  });

  it("releases the slot after a spawn throw", async () => {
    const broker = makeBroker({ limits: { maxConcurrent: 1 } });
    vi.spyOn(childProcess, "spawn").mockImplementationOnce(() => {
      throw new Error("spawn exploded");
    });

    await expect(broker.run(nodeRequest(""))).rejects.toThrow("spawn exploded");
    await expect(broker.run(nodeRequest(""))).resolves.toMatchObject({
      code: 0,
    });
  });
});

describe.skipIf(isWin32)("broker.shutdown", () => {
  it("group-kills a live run and refuses new runs afterwards", async () => {
    const broker = makeBroker();
    const sentinel = path.join(tmpDir, "up");
    const running = broker.run(
      nodeRequest(
        `process.stdout.write('up', () => require('fs').writeFileSync(${JSON.stringify(sentinel)}, '')); setInterval(() => {}, 1000)`,
        { timeout: 60000 },
      ),
    );

    for (let i = 0; i < 200 && !fs.existsSync(sentinel); i++) {
      await sleep(50);
    }

    await broker.shutdown();

    const result = await running;
    expect(decode(result.stdoutBase64)).toBe("up");

    expect(result.signal).toBe("SIGTERM");

    await expect(broker.run(nodeRequest(""))).rejects.toBeInstanceOf(
      BrokerClosed,
    );
  });
});
