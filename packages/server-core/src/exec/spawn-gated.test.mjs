import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import { EventEmitter } from "events";
import { PassThrough } from "stream";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);
const childProcess = require("child_process");
const { spawnGated } = require("./spawn-gated.js");

const isWin32 = process.platform === "win32";
const node = process.execPath;

let tmpDir;

beforeEach(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "spawn-gated-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.promises.rm(tmpDir, { recursive: true, force: true });
});

function options(overrides = {}) {
  return {
    cwd: tmpDir,
    env: { PATH: process.env.PATH, HOME: tmpDir },
    timeout: 30000,
    maxBuffer: 1048576,
    killSignal: "SIGTERM",
    killGraceMs: 300,
    input: null,
    ...overrides,
  };
}

function run(script, overrides) {
  return spawnGated(node, ["-e", script], options(overrides));
}

function decode(b64) {
  return Buffer.from(b64, "base64");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(isWin32)("spawnGated result shape", () => {
  it("returns stdout, stderr, and a zero code for a clean exit", async () => {
    const result = await run(
      "process.stdout.write('out'); process.stderr.write('err');",
    );

    expect(result.code).toBe(0);
    expect(result.signal).toBeNull();
    expect(result.killed).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(typeof result.pid).toBe("number");
    expect(decode(result.stdoutBase64).toString()).toBe("out");
    expect(decode(result.stderrBase64).toString()).toBe("err");
  });

  it("returns a non-zero code without throwing", async () => {
    const result = await run("process.exit(3)");

    expect(result.code).toBe(3);
    expect(result.killed).toBe(false);
  });

  it("round-trips stdout bytes >= 0x80 through base64", async () => {
    const result = await run(
      "process.stdout.write(Buffer.from([0xff, 0x80, 0x00, 0x41]))",
    );

    expect([...decode(result.stdoutBase64)]).toEqual([0xff, 0x80, 0x00, 0x41]);
  });

  it("delivers one-shot stdin", async () => {
    const result = await run(
      "let d=[];process.stdin.on('data',c=>d.push(c));process.stdin.on('end',()=>process.stdout.write(Buffer.concat(d)))",
      { input: Buffer.from("hello stdin") },
    );

    expect(decode(result.stdoutBase64).toString()).toBe("hello stdin");
  });

  it("rejects with an ENOENT-coded error when the binary does not exist", async () => {
    await expect(
      spawnGated(path.join(tmpDir, "missing-binary"), [], options()),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe.skipIf(isWin32)("spawnGated kill", () => {
  it("timeout kills and returns a killed result with partial output", async () => {
    const result = await run(
      "process.stdout.write('partial'); setInterval(() => {}, 1000)",
      { timeout: 3000 },
    );

    expect(result.killed).toBe(true);
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
    expect(result.signal).toBeTruthy();
    expect(decode(result.stdoutBase64).toString()).toBe("partial");
  });

  it("escalates SIGTERM to SIGKILL and the group kill reaches a grandchild", async () => {
    const script = `
        process.on('SIGTERM', () => {});
        const { spawn } = require('child_process');
        const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
        process.stdout.write(String(g.pid));
        setInterval(() => {}, 1000);
      `;
    const result = await run(script, { timeout: 300 });
    const grandchildPid = Number(decode(result.stdoutBase64).toString());

    expect(result.killed).toBe(true);
    expect(result.signal).toBe("SIGKILL");
    expect(grandchildPid).toBeGreaterThan(0);

    await sleep(200);
    expect(() => process.kill(grandchildPid, 0)).toThrow();
  });

  it("kills a child that ignores SIGTERM when the program itself dies on it", async () => {
    const script = `
        const { spawn } = require('child_process');
        const g = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
        process.stdout.write(String(g.pid));
        setInterval(() => {}, 1000);
      `;
    const result = await run(script, { timeout: 1000 });
    const childPid = Number(decode(result.stdoutBase64).toString());

    expect(result.timedOut).toBe(true);
    expect(childPid).toBeGreaterThan(0);

    await sleep(200);
    expect(isAlive(childPid)).toBe(false);
  });

  it("kills a child the program leaves running when it exits", async () => {
    const script = `
        const { spawn } = require('child_process');
        const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
        g.unref();
        process.stdout.write(String(g.pid));
      `;
    const result = await run(script);
    const childPid = Number(decode(result.stdoutBase64).toString());

    expect(result.code).toBe(0);
    expect(result.killed).toBe(false);
    expect(childPid).toBeGreaterThan(0);

    await sleep(200);
    expect(isAlive(childPid)).toBe(false);
  });

  it("rejects when the program cannot be started and has no output streams", async () => {
    const failed = Object.assign(new EventEmitter(), { pid: undefined });
    vi.spyOn(childProcess, "spawn").mockReturnValue(failed);

    const pending = spawnGated(node, [], options());
    failed.emit(
      "error",
      Object.assign(new Error("spawn EMFILE"), { code: "EMFILE" }),
    );

    await expect(pending).rejects.toMatchObject({ code: "EMFILE" });
  });

  it("maxBuffer overrun kills, flags killed, and cuts the crossing chunk to the cap", async () => {
    const result = await run(
      "process.stdout.write('a'.repeat(100000)); setInterval(() => {}, 1000)",
      { maxBuffer: 1000 },
    );

    expect(result.killed).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(decode(result.stdoutBase64).length).toBe(1000);
  });

  it("completes a killed run as killed when the program never exits", async () => {
    const stuck = Object.assign(new EventEmitter(), {
      pid: 999999,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
    });
    vi.spyOn(childProcess, "spawn").mockReturnValue(stuck);
    vi.spyOn(process, "kill").mockImplementation(() => true);
    stuck.stdout.write("p");

    const result = await spawnGated(
      node,
      [],
      options({ timeout: 200, killGraceMs: 200 }),
    );

    expect(result.killed).toBe(true);
    expect(result.timedOut).toBe(true);
    expect(result.code).toBeNull();
    expect(decode(result.stdoutBase64).toString()).toBe("p");
  });

  it("completes a clean exit within the grace period when an escaped descendant holds the pipes open", async () => {
    const script = `
      const { spawn } = require('child_process');
      const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true, cwd: require('os').tmpdir() });
      g.unref();
      process.stdout.write(String(g.pid));
    `;
    const started = Date.now();
    const result = await run(script, { timeout: 20000 });
    const elapsed = Date.now() - started;
    const grandchildPid = Number(decode(result.stdoutBase64));

    try {
      expect(result.code).toBe(0);
      expect(result.killed).toBe(false);
      expect(result.timedOut).toBe(false);
      expect(elapsed).toBeLessThan(10000);
    } finally {
      try {
        process.kill(grandchildPid, "SIGKILL");
      } catch {}

      for (let i = 0; i < 20 && isAlive(grandchildPid); i++) {
        await sleep(50);
      }
    }
  });
});

describe.skipIf(isWin32)("spawnGated spawn call", () => {
  it("executes the binary as given, with no shell, and the env and cwd it is handed", async () => {
    const spy = vi.spyOn(childProcess, "spawn");

    await run("");

    expect(spy).toHaveBeenCalledTimes(1);
    const [binary, , spawnOptions] = spy.mock.calls[0];
    expect(binary).toBe(node);
    expect(spawnOptions.shell).toBe(false);
    expect(spawnOptions.detached).toBe(true);
    expect(spawnOptions.cwd).toBe(tmpDir);
    expect(spawnOptions.env.HOME).toBe(tmpDir);
  });

  it("reports the pid through onSpawn", async () => {
    const onSpawn = vi.fn();
    const result = await run("", { onSpawn });

    expect(onSpawn).toHaveBeenCalledWith(result.pid);
  });
});
