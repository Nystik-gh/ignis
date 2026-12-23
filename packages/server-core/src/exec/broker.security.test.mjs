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
  EnvDenied,
  ConcurrencyError,
  VaultNotFound,
  CwdRejected,
  BrokerClosed,
} = require("./errors.js");

const isWin32 = process.platform === "win32";
const node = process.execPath;
const nodeRealpath = fs.realpathSync(node);

const SECRET_NAMES = [
  "IGNIS_TEST_SECRET",
  "AUTH_TOKEN",
  "AWS_SECRET_ACCESS_KEY",
  "DATABASE_URL",
  "NODE_OPTIONS",
  "HEADLESS_SYNC_TOKEN",
];

let tmpDir;
let homeDir;
let vaultRoot;
let isAllowed;
let brokers;
let spawnSpy;

beforeEach(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "exec-attack-"));
  homeDir = path.join(tmpDir, "exec-home", "browser");
  vaultRoot = path.join(tmpDir, "vaults", "notes");
  fs.mkdirSync(path.join(vaultRoot, "sub"), { recursive: true });
  fs.writeFileSync(path.join(vaultRoot, "note.md"), "x");
  isAllowed = vi.fn(() => true);
  brokers = [];
  spawnSpy = vi.spyOn(childProcess, "spawn");
});

afterEach(async () => {
  for (const broker of brokers) {
    await broker.shutdown();
  }

  for (const [, , options] of spawnSpy.mock.calls) {
    expect(options && options.shell).not.toBe(true);
  }

  vi.restoreAllMocks();

  for (const name of SECRET_NAMES) {
    delete process.env[name];
  }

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

function spawnedChildren() {
  return spawnSpy.mock.results.filter((r) => r.type === "return").length;
}

function writeExecutable(dest, variant) {
  fs.writeFileSync(dest, `#!/bin/sh\necho ${variant}\n`, { mode: 0o755 });
  return dest;
}

function ranVariant(result) {
  return decode(result.stdoutBase64).trim();
}

const isAbsolutePathShaped = (text) =>
  /(^|[\s"'`(])(\/|[A-Za-z]:\\)/.test(text);

describe.skipIf(isWin32)("attack: caller env", () => {
  it.each([
    "LD_PRELOAD",
    "DYLD_INSERT_LIBRARIES",
    "GCONV_PATH",
    "NODE_OPTIONS",
    "BASH_ENV",
    "GIT_SSH_COMMAND",
    "GIT_CONFIG_GLOBAL",
    "XDG_CONFIG_HOME",
    "HOME",
    "PATH",
    "http_proxy",
  ])(
    "refuses caller env %s loudly, before the binary is checked and before any spawn",
    async (name) => {
      const err = await makeBroker()
        .run(nodeRequest("", { env: { [name]: "/evil" } }))
        .catch((e) => e);

      expect(err).toBeInstanceOf(EnvDenied);
      expect(err.message).toContain(name);
      expect(isAllowed).not.toHaveBeenCalled();
      expect(spawnSpy).not.toHaveBeenCalled();
    },
  );

  it("does not let an inherited or non-enumerable property smuggle a variable past the allowlist", async () => {
    const inherited = Object.create({ LD_PRELOAD: "/evil.so" });
    inherited.TZ = "UTC";
    const hidden = { TZ: "UTC" };
    Object.defineProperty(hidden, "LD_PRELOAD", {
      value: "/evil.so",
      enumerable: false,
    });

    for (const env of [inherited, hidden]) {
      const result = await makeBroker().run(
        nodeRequest("process.stdout.write(JSON.stringify(process.env))", {
          env,
        }),
      );
      const childEnv = JSON.parse(decode(result.stdoutBase64));

      expect(childEnv.LD_PRELOAD).toBeUndefined();
      expect(childEnv.TZ).toBe("UTC");
    }
  }, 30000);

  it("refuses a JSON-shaped own __proto__ key, whose value is not a string", async () => {
    const env = JSON.parse('{"__proto__": {"LD_PRELOAD": "/evil.so"}}');

    await expect(
      makeBroker().run(nodeRequest("", { env })),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("never starts a child when an allowlisted value carries a NUL-spliced second variable", async () => {
    await expect(
      makeBroker().run(
        nodeRequest("", { env: { TZ: "UTC\0LD_PRELOAD=/evil.so" } }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(spawnedChildren()).toBe(0);
  });

  it("keeps server secrets, NODE_OPTIONS, and the server HOME out of the child", async () => {
    for (const name of SECRET_NAMES) {
      process.env[name] = "hunter2";
    }

    const result = await makeBroker().run(
      nodeRequest("process.stdout.write(JSON.stringify(process.env))"),
    );
    const childEnv = JSON.parse(decode(result.stdoutBase64));

    for (const name of SECRET_NAMES) {
      expect(childEnv[name]).toBeUndefined();
    }

    expect(JSON.stringify(childEnv)).not.toContain("hunter2");
    expect(childEnv.PATH).toBe(process.env.PATH);
    expect(childEnv.HOME).not.toBe(process.env.HOME);
  });

  it("gives a caller no way to set PATH, so argv0 resolves against the server PATH only", async () => {
    const evilBin = path.join(tmpDir, "evil-bin");
    fs.mkdirSync(evilBin);
    writeExecutable(path.join(evilBin, "node"), "b");

    await expect(
      makeBroker().run(
        nodeRequest("", { binary: "node", env: { PATH: evilBin } }),
      ),
    ).rejects.toBeInstanceOf(EnvDenied);
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});

describe.skipIf(isWin32)("attack: home folder", () => {
  it("sets HOME to the home folder, outside every vault, and runs there when cwd is omitted", async () => {
    const result = await makeBroker().run(
      nodeRequest(
        "process.stdout.write(JSON.stringify({ home: process.env.HOME, cwd: process.cwd() }))",
        { vault: undefined },
      ),
    );
    const { home, cwd } = JSON.parse(decode(result.stdoutBase64));

    expect(home).toBe(homeDir);
    expect(fs.realpathSync(cwd)).toBe(fs.realpathSync(homeDir));
    expect(fs.realpathSync(home).startsWith(fs.realpathSync(vaultRoot))).toBe(
      false,
    );
  });
});

describe.skipIf(isWin32)("attack: binary identity", () => {
  it("checks a symlink by its target's realpath, and denies once the link points elsewhere", async () => {
    const real = writeExecutable(path.join(tmpDir, "real.exe"), "a");
    const other = writeExecutable(path.join(tmpDir, "other.exe"), "b");
    const link = path.join(tmpDir, "link.exe");
    fs.symlinkSync(real, link, "file");
    isAllowed.mockImplementation(
      (binaryPath) => binaryPath === fs.realpathSync(real),
    );
    const broker = makeBroker();

    const result = await broker.run(
      nodeRequest("", { binary: link, argv: [] }),
    );
    expect(ranVariant(result)).toBe("a");
    expect(spawnSpy.mock.calls[0][0]).toBe(fs.realpathSync(real));

    fs.unlinkSync(link);
    fs.symlinkSync(other, link, "file");

    await expect(
      broker.run(nodeRequest("", { binary: link, argv: [] })),
    ).rejects.toBeInstanceOf(PolicyDenied);
    expect(isAllowed).toHaveBeenLastCalledWith(fs.realpathSync(other));
    expect(spawnedChildren()).toBe(1);
  });

  it("presents a hard link under its own path, so an allowed path does not transfer", async () => {
    const real = writeExecutable(path.join(tmpDir, "real.exe"), "a");
    const hard = path.join(tmpDir, "hard.exe");
    fs.linkSync(real, hard);
    isAllowed.mockImplementation(
      (binaryPath) => binaryPath === fs.realpathSync(real),
    );

    await expect(
      makeBroker().run(nodeRequest("", { binary: hard, argv: [] })),
    ).rejects.toBeInstanceOf(PolicyDenied);
    expect(isAllowed).toHaveBeenCalledWith(fs.realpathSync(hard));
  });

  it("residual: the broker does not itself refuse a binary that lives inside a vault; that refusal is isAllowed's", async () => {
    const inVault = writeExecutable(path.join(vaultRoot, "dropped.exe"), "a");

    const result = await makeBroker().run(
      nodeRequest("", { binary: inVault, argv: [] }),
    );

    expect(ranVariant(result)).toBe("a");
    expect(isAllowed).toHaveBeenCalledWith(fs.realpathSync(inVault));
  });

  it.each([
    ["NUL byte", (dir) => path.join(dir, "tool\0.exe")],
    ["directory", (dir) => dir],
    ["relative with separator", () => "./tool.exe"],
    ["parent traversal", () => "../tool.exe"],
    ["empty", () => ""],
  ])(
    "treats a %s binary as not found and never spawns",
    async (label, make) => {
      const err = await makeBroker()
        .run(nodeRequest("", { binary: make(tmpDir), argv: [] }))
        .catch((e) => e);

      expect(err.code === "ENOENT" || err instanceof ValidationError).toBe(
        true,
      );
      expect(spawnSpy).not.toHaveBeenCalled();
    },
  );

  it("treats a character device as not found", async () => {
    await expect(
      makeBroker().run(nodeRequest("", { binary: "/dev/zero", argv: [] })),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(isAllowed).not.toHaveBeenCalled();
  });

  it("residual: ENOENT versus PolicyDenied tells a caller whether an executable exists", async () => {
    isAllowed.mockReturnValue(false);
    const broker = makeBroker();

    await expect(
      broker.run(nodeRequest("", { binary: path.join(tmpDir, "absent.exe") })),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(broker.run(nodeRequest(""))).rejects.toBeInstanceOf(
      PolicyDenied,
    );
  });
});

describe.skipIf(isWin32)("attack: sizes", () => {
  it.each([
    ["argv over the count cap", { argv: Array(300).fill("x") }],
    ["one argument over the byte cap", { argv: ["-e", "x".repeat(9000)] }],
    ["command plus argv over 16 KiB", { argv: ["-e", "x".repeat(17000)] }],
    ["env value over the cap", { env: { TZ: "x".repeat(5000) } }],
    ["env as an array", { env: ["TZ=UTC"] }],
    ["argv as a string", { argv: "-e 1" }],
    ["input as a Buffer", { input: Buffer.from("x") }],
    ["timeout Infinity", { timeout: Infinity }],
    ["timeout NaN", { timeout: NaN }],
    ["timeout negative", { timeout: -1 }],
    ["timeout string", { timeout: "5" }],
    ["maxBuffer negative", { maxBuffer: -1 }],
    ["killSignal number", { killSignal: 9 }],
    ["killSignal unknown", { killSignal: "SIGNOPE" }],
    ["killSignal prototype name", { killSignal: "constructor" }],
    ["vault with separator", { vault: "../notes" }],
    ["vault with backslash", { vault: "..\\notes" }],
    ["cwd without vault", { vault: undefined, cwd: "sub" }],
  ])(
    "rejects %s with ValidationError before any spawn",
    async (label, extra) => {
      await expect(
        makeBroker().run(nodeRequest("", extra)),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(spawnSpy).not.toHaveBeenCalled();
    },
  );

  it("clamps an astronomically large timeout under the server ceiling", async () => {
    const result = await makeBroker({ limits: { maxTimeoutMs: 200 } }).run(
      nodeRequest("setInterval(() => {}, 1000)", { timeout: 1e308 }),
    );

    expect(result.timedOut).toBe(true);
    expect(result.killed).toBe(true);
  });
});

describe.skipIf(isWin32)("attack: concurrency", () => {
  it("refuses at the cap without consuming a slot for the refusal", async () => {
    const broker = makeBroker({ limits: { maxConcurrent: 1 } });
    const first = broker.run(nodeRequest("setTimeout(() => {}, 400)"));

    await sleep(50);

    for (let i = 0; i < 5; i++) {
      const err = await broker.run(nodeRequest("")).catch((e) => e);
      expect(err).toBeInstanceOf(ConcurrencyError);
    }

    await first;
    await expect(broker.run(nodeRequest(""))).resolves.toMatchObject({
      code: 0,
    });
  });

  it.each([
    ["an unresolvable binary", { binary: "definitely-not-on-path-xyz" }],
    ["a rejected cwd", { cwd: "../" }],
    ["a denied binary", {}],
  ])("releases the slot after %s", async (label, extra) => {
    if (label === "a denied binary") {
      isAllowed.mockReturnValueOnce(false);
    }

    const broker = makeBroker({ limits: { maxConcurrent: 1 } });

    await expect(broker.run(nodeRequest("", extra))).rejects.toBeTruthy();
    await expect(broker.run(nodeRequest(""))).resolves.toMatchObject({
      code: 0,
    });
  });

  it("releases the slot when the home folder cannot be created", async () => {
    fs.mkdirSync(path.dirname(homeDir), { recursive: true });
    fs.writeFileSync(homeDir, "not a directory");
    const broker = makeBroker({ limits: { maxConcurrent: 1 } });

    const first = await broker.run(nodeRequest("")).catch((e) => e);
    const second = await broker.run(nodeRequest("")).catch((e) => e);

    expect(first).toBeInstanceOf(Error);
    expect(second).not.toBeInstanceOf(ConcurrencyError);
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});

describe.skipIf(isWin32)("attack: run outcomes never throw", () => {
  it("returns a 200-shaped result with partial output on timeout, with the requested kill signal", async () => {
    const result = await makeBroker().run(
      nodeRequest("process.stdout.write('p'); setInterval(() => {}, 1000)", {
        timeout: 3000,
        killSignal: "SIGKILL",
      }),
    );

    expect(result.killed).toBe(true);
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
    expect(decode(result.stdoutBase64)).toBe("p");
    expect(result.signal).toBe("SIGKILL");
  });

  it("counts stdout and stderr against one maxBuffer and returns a killed result rather than throwing", async () => {
    const result = await makeBroker().run(
      nodeRequest(
        "process.stdout.write('o'.repeat(600)); process.stderr.write('e'.repeat(600)); setInterval(() => {}, 1000)",
        { maxBuffer: 1000 },
      ),
    );

    expect(result.killed).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.code).toBeNull();
    expect(
      decode(result.stdoutBase64).length + decode(result.stderrBase64).length,
    ).toBe(1000);
  });

  it("caps maxBuffer under the server ceiling even when the caller asks for more", async () => {
    const result = await makeBroker({ limits: { maxMaxBufferBytes: 500 } }).run(
      nodeRequest("process.stdout.write('o'.repeat(5000))", {
        maxBuffer: 1e9,
      }),
    );

    expect(result.killed).toBe(true);
    expect(decode(result.stdoutBase64).length).toBe(500);
  });
});

describe.skipIf(isWin32)("attack: cwd", () => {
  it.each([
    ["parent", "../"],
    ["bare parent", ".."],
    ["nested escape", "sub/../.."],
    ["absolute", "/etc"],
    ["NUL byte", "sub\0"],
    ["file", "note.md"],
    ["missing", "nope"],
    ["home folder by traversal", "../../exec-home"],
  ])("fails closed on cwd %s", async (label, cwd) => {
    await expect(
      makeBroker().run(nodeRequest("", { cwd })),
    ).rejects.toBeInstanceOf(CwdRejected);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("fails closed on an in-vault symlink that points outside the vault", async () => {
    const outside = path.join(tmpDir, "outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(vaultRoot, "escape"), "dir");

    await expect(
      makeBroker().run(nodeRequest("", { cwd: "escape" })),
    ).rejects.toBeInstanceOf(CwdRejected);
    expect(spawnSpy).not.toHaveBeenCalled();
  });
});

describe.skipIf(isWin32)("attack: spawn call shape", () => {
  it("spawns with shell false, all-pipe stdio, no uid or gid, and the home folder, in both request modes", async () => {
    const broker = makeBroker();

    await broker.run(nodeRequest(""));
    await broker.run({ shell: true, command: `"${node}" -e 1` });

    expect(spawnSpy).toHaveBeenCalledTimes(2);

    for (const [binary, , options] of spawnSpy.mock.calls) {
      expect(binary).toBe(nodeRealpath);
      expect(options.shell).toBe(false);
      expect(options.stdio).toEqual(["pipe", "pipe", "pipe"]);
      expect(options.uid).toBeUndefined();
      expect(options.gid).toBeUndefined();
      expect(options.argv0).toBeUndefined();
      expect(options.detached).toBe(true);
      expect(options.env.HOME).toBe(homeDir);
      expect(fs.realpathSync(options.cwd)).toBe(fs.realpathSync(homeDir));
    }
  });
});

describe.skipIf(isWin32)("attack: refusal messages", () => {
  it("never carries the resolved path or any absolute path in a structural refusal", async () => {
    const busy = makeBroker({ limits: { maxConcurrent: 1 } });
    const running = busy.run(nodeRequest("setTimeout(() => {}, 400)"));
    await sleep(50);
    const closed = makeBroker();
    await closed.shutdown();
    const denying = makeBroker({ isAllowed: () => false });

    const attempts = [
      makeBroker().run(nodeRequest("", { vault: "nope" })),
      denying.run(nodeRequest("")),
      makeBroker().run({ shell: true, command: `"${node}" -e 1 | x` }),
      makeBroker().run(nodeRequest("", { cwd: "../" })),
      makeBroker().run(nodeRequest("", { cwd: "note.md" })),
      makeBroker().run(
        nodeRequest("", { binary: path.join(tmpDir, "absent.exe") }),
      ),
      makeBroker().run(nodeRequest("", { binary: "" })),
      makeBroker().run(nodeRequest("", { argv: Array(300).fill("x") })),
      makeBroker().run(nodeRequest("", { input: "A".repeat(6000000) })),
      makeBroker().run(nodeRequest("", { env: { TZ: 1 } })),
      makeBroker().run(nodeRequest("", { killSignal: "SIGNOPE" })),
      makeBroker().run(nodeRequest("", { uid: 0 })),
      busy.run(nodeRequest("")),
      closed.run(nodeRequest("")),
    ];
    const errors = await Promise.all(attempts.map((p) => p.catch((e) => e)));
    await running;

    expect(errors).toHaveLength(14);

    for (const err of errors) {
      expect(err).toBeInstanceOf(Error);
      expect(err.message).not.toContain(nodeRealpath);
      expect(err.message).not.toContain(tmpDir);
      expect(isAbsolutePathShaped(err.message)).toBe(false);
    }

    const classes = errors.map((e) => e.constructor);
    expect(classes).toContain(VaultNotFound);
    expect(classes).toContain(PolicyDenied);
    expect(classes).toContain(ShellRefused);
    expect(classes).toContain(CwdRejected);
    expect(classes).toContain(ConcurrencyError);
    expect(classes).toContain(BrokerClosed);
    expect(classes).toContain(ValidationError);
  });

  it("note: the env-name refusal reflects the caller's own name, bounded to 64 characters", async () => {
    const err = await makeBroker()
      .run(nodeRequest("", { env: { ["/".repeat(200)]: "x" } }))
      .catch((e) => e);

    expect(err).toBeInstanceOf(EnvDenied);
    expect(err.message).toContain("/".repeat(64));
    expect(err.message).not.toContain("/".repeat(65));
  });
});
