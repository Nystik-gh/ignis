import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { exec, execFile } from "./exec.js";
import { spawn } from "./spawn.js";
import { execSync, execFileSync, spawnSync } from "./spawn-sync.js";
import {
  installWindow,
  removeWindow,
  base64,
  execResult,
  stubFetch,
  stubXhr,
  once,
  deferredCallback,
} from "./test-stubs.js";

const BRAND = "is not supported in Ignis";

const ALL_BYTES = allByteValues();

function allByteValues() {
  const bytes = new Uint8Array(256);

  for (let i = 0; i < 256; i++) {
    bytes[i] = i;
  }

  return bytes;
}

function ok(overrides) {
  return { status: 200, body: execResult(overrides) };
}

function caught(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }

  return undefined;
}

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  installWindow();
});

afterEach(() => {
  removeWindow();
  vi.restoreAllMocks();
});

describe("encoding split: exec/execFile strings, spawn Buffers", () => {
  it("exec hands the callback utf8 strings when no encoding is given", async () => {
    stubFetch(() =>
      ok({ stdoutBase64: base64("héllo\n"), stderrBase64: base64("wärn") }),
    );
    const { cb, done } = deferredCallback();

    exec("tool", cb);
    const { stdout, stderr } = await done;

    expect(typeof stdout).toBe("string");
    expect(typeof stderr).toBe("string");
    expect(stdout).toBe("héllo\n");
    expect(stderr).toBe("wärn");
  });

  it("execFile hands the callback strings by default and Buffers under buffer / null", async () => {
    stubFetch(() =>
      ok({ stdoutBase64: base64("o"), stderrBase64: base64("e") }),
    );
    const plain = deferredCallback();
    const buffer = deferredCallback();
    const nulled = deferredCallback();

    execFile("tool", ["a"], plain.cb);
    execFile("tool", ["a"], { encoding: "buffer" }, buffer.cb);
    execFile("tool", ["a"], { encoding: null }, nulled.cb);
    const [p, b, n] = await Promise.all([plain.done, buffer.done, nulled.done]);

    expect(p.stdout).toBe("o");
    expect(p.stderr).toBe("e");
    expect(window.Buffer.isBuffer(b.stdout)).toBe(true);
    expect(window.Buffer.isBuffer(b.stderr)).toBe(true);
    expect(window.Buffer.isBuffer(n.stdout)).toBe(true);
    expect(b.stdout.toString()).toBe("o");
  });

  it("exec hands the callback text in the encoding set on the stream", async () => {
    stubFetch(() =>
      ok({ stdoutBase64: base64("hi"), stderrBase64: base64("é") }),
    );
    const { cb, done } = deferredCallback();

    const child = exec("tool", cb);
    child.stdout.setEncoding("hex");
    const { err, stdout, stderr } = await done;

    expect(err).toBeNull();
    expect(stdout).toBe("6869");
    expect(stderr).toBe("é");
  });

  it("spawn emits Buffer chunks, and strings only after setEncoding", async () => {
    stubFetch(() =>
      ok({ stdoutBase64: base64("héllo"), stderrBase64: base64("é") }),
    );
    const child = spawn("tool");
    const out = [];
    const err = [];

    child.stderr.setEncoding("hex");
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    await once(child, "close");

    expect(out.length).toBe(1);
    expect(window.Buffer.isBuffer(out[0])).toBe(true);
    expect(typeof out[0]).not.toBe("string");
    expect(out[0].toString("utf8")).toBe("héllo");
    expect(err).toEqual(["c3a9"]);
  });

  it("exec under an unrecognized encoding returns a Buffer as Node does, never a mis-decoded string", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubFetch(() => ok({ stdoutBase64: base64("hi") }));
    const { cb, done } = deferredCallback();

    exec("tool", { encoding: "bogus" }, cb);
    const { stdout } = await done;

    expect(window.Buffer.isBuffer(stdout)).toBe(true);
  });

  it("exec under utf16le decodes utf16le, not utf8", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const utf16 = window.Buffer.from([0x68, 0x00, 0x69, 0x00]);
    stubFetch(() => ok({ stdoutBase64: utf16.toString("base64") }));
    const { cb, done } = deferredCallback();

    exec("tool", { encoding: "utf16le" }, cb);
    const { stdout } = await done;

    expect(stdout).toBe("hi");
  });
});

describe("killed 200 results reach the caller as errors with partial output", () => {
  let timeoutKill;
  let outputKill;

  beforeEach(() => {
    timeoutKill = {
      code: null,
      signal: "SIGTERM",
      killed: true,
      timedOut: true,
      stdoutBase64: base64("partial out"),
      stderrBase64: base64("partial err"),
    };
    outputKill = { ...timeoutKill, timedOut: false };
  });

  it("exec: timeout is an error with killed, signal, null code and BOTH partial streams", async () => {
    stubFetch(() => ok(timeoutKill));
    const { cb, done } = deferredCallback();

    exec("slow", cb);
    const { err, stdout, stderr } = await done;

    expect(err).not.toBeNull();
    expect(err.killed).toBe(true);
    expect(err.signal).toBe("SIGTERM");
    expect(err.code).toBeNull();
    expect(err.cmd).toBe("slow");
    expect(stdout).toBe("partial out");
    expect(stderr).toBe("partial err");
    expect(err.message).toBe("Command failed: slow\npartial err");
  });

  it("exec: partial output stays a Buffer under encoding: buffer", async () => {
    stubFetch(() => ok(timeoutKill));
    const { cb, done } = deferredCallback();

    exec("slow", { encoding: "buffer" }, cb);
    const { err, stdout, stderr } = await done;

    expect(err.killed).toBe(true);
    expect(window.Buffer.isBuffer(stdout)).toBe(true);
    expect(stdout.toString()).toBe("partial out");
    expect(stderr.toString()).toBe("partial err");
  });

  it("promisified exec rejects a killed run with the partial output on the error", async () => {
    stubFetch(() => ok(timeoutKill));

    let rejected;

    try {
      await exec[Symbol.for("nodejs.util.promisify.custom")]("slow");
    } catch (err) {
      rejected = err;
    }

    expect(rejected).toBeDefined();
    expect(rejected.killed).toBe(true);
    expect(rejected.stdout).toBe("partial out");
    expect(rejected.stderr).toBe("partial err");
  });

  it("spawn: a killed run is delivered as data then exit(null, sig), with killed and signalCode set", async () => {
    stubFetch(() => ok({ ...outputKill, pid: 12 }));
    const child = spawn("noisy");
    const events = [];

    child.stdout.on("data", (chunk) => events.push(["data", chunk.toString()]));
    child.on("exit", (code, signal) => events.push(["exit", code, signal]));
    child.on("close", (code, signal) => events.push(["close", code, signal]));
    await once(child, "close");

    expect(events).toEqual([
      ["data", "partial out"],
      ["exit", null, "SIGTERM"],
      ["close", null, "SIGTERM"],
    ]);
    expect(child.killed).toBe(true);
    expect(child.signalCode).toBe("SIGTERM");
    expect(child.exitCode).toBeNull();
    expect(child.pid).toBe(12);
  });

  it("execSync: the output-cap kill throws ENOBUFS with status null and the partial streams", () => {
    stubXhr(() => ok({ ...outputKill, pid: 31 }));

    const err = caught(() => execSync("noisy"));

    expect(err).toBeDefined();
    expect(err.code).toBe("ENOBUFS");
    expect(err.status).toBeNull();
    expect(err.signal).toBe("SIGTERM");
    expect(err.pid).toBe(31);
    expect(err.stdout.toString()).toBe("partial out");
    expect(err.stderr.toString()).toBe("partial err");
    expect(err.output[0]).toBeNull();
    expect(err.output[1]).toBe(err.stdout);
    expect(err.output[2]).toBe(err.stderr);
    expect(err.error).toBe(err);
  });

  it("spawnSync: a timeout kill is a populated result with error, signal and partial output, never a throw", () => {
    stubXhr(() => ok({ ...timeoutKill, pid: 5 }));

    const result = spawnSync("slow", [], { encoding: "utf8" });

    expect(result.error.code).toBe("ETIMEDOUT");
    expect(result.status).toBeNull();
    expect(result.signal).toBe("SIGTERM");
    expect(result.pid).toBe(5);
    expect(result.stdout).toBe("partial out");
    expect(result.output).toEqual([null, "partial out", "partial err"]);
  });

  it("a signal death the server did not cause (killed: false) is still a failure in every family", async () => {
    const death = { code: null, signal: "SIGKILL", killed: false };
    stubFetch(() => ok(death));
    stubXhr(() => ok(death));
    const { cb, done } = deferredCallback();

    exec("victim", cb);
    const { err } = await done;

    expect(err).not.toBeNull();
    expect(err.code).toBeNull();
    expect(err.signal).toBe("SIGKILL");
    expect(err.killed).toBe(false);

    const thrown = caught(() => execSync("victim"));
    expect(thrown.status).toBeNull();
    expect(thrown.signal).toBe("SIGKILL");

    const result = spawnSync("victim");
    expect(result.status).toBeNull();
    expect(result.signal).toBe("SIGKILL");
    expect(result.error).toBeUndefined();
  });
});

describe("a 200 response the shim cannot use", () => {
  it("a non-JSON 200 body (proxy error page) is a failure in every family", async () => {
    stubFetch(() => ({ status: 200, body: undefined }));
    stubXhr(() => ({ status: 200, body: "<html>login</html>" }));
    const { cb, done } = deferredCallback();

    exec("tool", cb);
    const { err, stdout } = await done;

    expect(err).not.toBeNull();
    expect(stdout).toBe("");
    expect(spawnSync("tool").error).toBeDefined();
    expect(caught(() => execSync("tool"))).toBeDefined();
  });

  it("a 200 whose body is not an ExecResult is a spawn failure, never an exit with an undefined code", async () => {
    const notAResult = { ok: true };
    stubFetch(() => ({ status: 200, body: notAResult }));
    stubXhr(() => ({ status: 200, body: notAResult }));
    const child = spawn("tool");
    const events = [];

    child.on("error", () => events.push("error"));
    child.on("exit", (code) => events.push(["exit", code]));
    child.on("close", () => events.push("close"));
    await once(child, "close");

    expect(events).toEqual(["error", "close"]);

    const result = spawnSync("tool");
    expect(result.error).toBeDefined();
    expect(result.status).toBeNull();
  });

  it("spawnSync never throws on a 200 whose base64 is malformed", () => {
    stubXhr(() => ok({ stdoutBase64: "@@@not base64@@@" }));

    let result;
    const thrown = caught(() => {
      result = spawnSync("tool");
    });

    expect(thrown).toBeUndefined();
    expect(result.error).toBeDefined();
  });

  it("a response the shim could not use keeps its own message", () => {
    stubXhr(() => ({ status: 200, body: { unexpected: true } }));

    expect(spawnSync("git").error.message).toBe("malformed exec response");
  });
});

describe("network failure", () => {
  it("exec / spawn: a rejected fetch is a spawn-level error with the transport message", async () => {
    globalThis.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    const { cb, done } = deferredCallback();
    const child = spawn("tool");
    const events = [];

    child.on("error", (err) => events.push(["error", err.code, err.message]));
    child.on("exit", () => events.push("exit"));
    child.on("close", (code, signal) => events.push(["close", code, signal]));
    const closed = once(child, "close");
    exec("tool", cb);
    const { err, stdout } = await done;
    await closed;

    expect(err.message).toBe("Failed to fetch");
    expect(err.code).toBe("ECONNREFUSED");
    expect(err.errno).toBe(-111);
    expect(stdout).toBe("");
    expect(events).toEqual([
      ["error", "ECONNREFUSED", "Failed to fetch"],
      ["close", -111, null],
    ]);
  });

  it("spawnSync never throws when send() throws; execSync does", () => {
    stubXhr(() => {
      throw new Error("NetworkError when attempting to fetch resource.");
    });

    const result = spawnSync("tool");

    expect(result.error.code).toBe("ECONNREFUSED");
    expect(result.error.message).toBe(
      "NetworkError when attempting to fetch resource.",
    );
    expect(result.status).toBeNull();
    expect(result.output).toBeNull();

    const thrown = caught(() => execSync("tool"));
    expect(thrown.code).toBe("ECONNREFUSED");
    expect(thrown.status).toBeNull();
  });
});

describe("execFileSync throws with the full spawnSync shape on non-zero exit", () => {
  it("carries status, signal, stdout, stderr, output[null, stdout, stderr] and pid", () => {
    stubXhr(() =>
      ok({
        pid: 77,
        code: 42,
        stdoutBase64: base64("partial"),
        stderrBase64: base64("boom"),
      }),
    );

    const err = caught(() => execFileSync("tool", ["a"], { encoding: "utf8" }));

    expect(err).toBeDefined();
    expect(err.message).toBe("Command failed: tool a\nboom");
    expect(err.status).toBe(42);
    expect(err.signal).toBeNull();
    expect(err.pid).toBe(77);
    expect(err.stdout).toBe("partial");
    expect(err.stderr).toBe("boom");
    expect(err.output).toEqual([null, "partial", "boom"]);
    expect(err.code).toBeUndefined();
  });
});

describe("one-shot stdin", () => {
  it("delivers synchronous write()/end() bytes verbatim, including bytes >= 0x80", async () => {
    const fetchMock = stubFetch(() => ok());
    const child = spawn("cat");

    child.stdin.write("héllo ");
    child.stdin.write(window.Buffer.from([0x00, 0x80, 0xff]));
    child.stdin.write("6869", "hex");
    child.stdin.end();
    await once(child, "close");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const sent = window.Buffer.from(body.input, "base64");

    expect(body.inputBase64).toBe(true);
    expect(Array.from(sent)).toEqual([
      ...Array.from(window.Buffer.from("héllo ")),
      0x00,
      0x80,
      0xff,
      0x68,
      0x69,
    ]);
  });

  it("delivers end(chunk) and exec's own stdin writes", async () => {
    const fetchMock = stubFetch(() => ok());
    const a = spawn("cat");
    const b = exec("cat", () => {});

    a.stdin.end("payload");
    b.stdin.write("from exec");
    b.stdin.end();
    await Promise.all([once(a, "close"), once(b, "close")]);

    const inputs = fetchMock.mock.calls.map((call) =>
      window.Buffer.from(JSON.parse(call[1].body).input, "base64").toString(),
    );

    expect(inputs.sort()).toEqual(["from exec", "payload"]);
  });

  it("write() and end() call their callback in every argument order, and end() emits finish once", async () => {
    const fetchMock = stubFetch(() => ok());
    const a = spawn("cat");
    const b = spawn("cat");
    const called = [];
    let finishes = 0;

    a.stdin.on("finish", () => {
      finishes += 1;
    });
    a.stdin.write("1", () => called.push("write(chunk, callback)"));
    a.stdin.write("2", "utf8", () =>
      called.push("write(chunk, encoding, callback)"),
    );
    a.stdin.end("3", "utf8", () =>
      called.push("end(chunk, encoding, callback)"),
    );
    a.stdin.end(() => called.push("end(callback)"));
    b.stdin.end("4", () => called.push("end(chunk, callback)"));
    await Promise.all([once(a, "close"), once(b, "close")]);

    const inputs = fetchMock.mock.calls.map((call) =>
      window.Buffer.from(JSON.parse(call[1].body).input, "base64").toString(),
    );

    expect(called).toEqual([
      "write(chunk, callback)",
      "write(chunk, encoding, callback)",
      "end(chunk, encoding, callback)",
      "end(callback)",
      "end(chunk, callback)",
    ]);
    expect(finishes).toBe(1);
    expect(inputs.sort()).toEqual(["123", "4"]);
  });

  it("stdin writes are the request input even when options.input was also given", async () => {
    const fetchMock = stubFetch(() => ok());
    const child = spawn("cat", [], { input: "from options" });

    child.stdin.write("from stdin");
    child.stdin.end();
    await once(child, "close");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(window.Buffer.from(body.input, "base64").toString()).toBe(
      "from stdin",
    );
  });

  it("write() and end(chunk) after dispatch throw the branded error and never reach the server", async () => {
    const fetchMock = stubFetch(() => new Promise(() => {}));
    const child = spawn("cat");

    child.stdin.write("early");
    await Promise.resolve();

    expect(() => child.stdin.write("late")).toThrow(BRAND);
    expect(() => child.stdin.end("late")).toThrow(BRAND);
    expect(() => child.stdin.write(window.Buffer.from("late"))).toThrow(BRAND);
    expect(child.stdin.writable).toBe(false);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(window.Buffer.from(body.input, "base64").toString()).toBe("early");
  });

  it("write after end() throws ERR_STREAM_WRITE_AFTER_END before dispatch", () => {
    stubFetch(() => ok());
    const child = spawn("cat");

    child.stdin.end("x");

    const err = caught(() => child.stdin.write("y"));
    expect(err.code).toBe("ERR_STREAM_WRITE_AFTER_END");
  });
});

describe("spawn-level failure and kill sequences", () => {
  const ENOENT = {
    status: 404,
    body: { error: "Command not found", code: "ENOENT" },
  };

  it("ENOENT: error then close(-2, null), never exit or spawn, on spawn's child and on the child exec returns", async () => {
    stubFetch(() => ENOENT);

    for (const start of [
      () => spawn("nope", ["a"]),
      () => exec("nope a", () => {}),
    ]) {
      const child = start();
      const events = [];

      child.on("spawn", () => events.push("spawn"));
      child.on("exit", () => events.push("exit"));
      child.on("error", (err) => events.push(["error", err.code, err.errno]));
      child.on("close", (code, signal) => events.push(["close", code, signal]));
      await once(child, "close");
      await tick();

      expect(events).toEqual([
        ["error", "ENOENT", -2],
        ["close", -2, null],
      ]);
      expect(child.exitCode).toBe(-2);
      expect(child.signalCode).toBeNull();
      expect(child.pid).toBeUndefined();
    }
  });

  it("ENOENT on the sync families: spawnSync's result.error and execSync's throw carry errno -2 with a null status", () => {
    stubXhr(() => ENOENT);

    const result = spawnSync("nope", ["a"]);

    expect(result.error.code).toBe("ENOENT");
    expect(result.error.errno).toBe(-2);
    expect(result.status).toBeNull();
    expect(result.signal).toBeNull();

    const err = caught(() => execSync("nope a"));

    expect(err.code).toBe("ENOENT");
    expect(err.errno).toBe(-2);
    expect(err.status).toBeNull();
  });

  it("spawn logs a spawn failure nobody listens for", async () => {
    stubFetch(() => ENOENT);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const child = spawn("missing");

    await once(child, "close");

    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain("[ignis:child_process]");
    error.mockRestore();
  });

  it("kill(sig) after dispatch: exit(null, sig) then close(null, sig), stdio ended, no spawn, no data", async () => {
    let release;
    stubFetch(
      () =>
        new Promise((resolve) => {
          release = () => resolve(ok({ stdoutBase64: base64("late") }));
        }),
    );
    const child = spawn("sleeper");
    const events = [];

    child.on("spawn", () => events.push("spawn"));
    child.stdout.on("data", () => events.push("data"));
    child.stdout.on("end", () => events.push("stdout:end"));
    child.on("exit", (code, signal) => events.push(["exit", code, signal]));
    child.on("close", (code, signal) => events.push(["close", code, signal]));
    await Promise.resolve();

    expect(child.kill("SIGINT")).toBe(true);
    expect(child.killed).toBe(true);
    expect(child.signalCode).toBe("SIGINT");
    expect(child.exitCode).toBeNull();
    await once(child, "close");
    release();
    await tick();

    expect(events).toEqual([
      "stdout:end",
      ["exit", null, "SIGINT"],
      ["close", null, "SIGINT"],
    ]);
    expect(child.exitCode).toBeNull();
    expect(child.kill()).toBe(false);
  });

  it("kill() before dispatch sends no request and still terminates the child", async () => {
    const fetchMock = stubFetch(() => ok());
    const child = spawn("sleeper");

    expect(child.kill()).toBe(true);
    const [code, signal] = await once(child, "close");

    expect(fetchMock).not.toHaveBeenCalled();
    expect([code, signal]).toEqual([null, "SIGTERM"]);
    expect(child.signalCode).toBe("SIGTERM");
  });

  it("exec callback after kill() is an error with killed, the signal and a null code", async () => {
    stubFetch(() => new Promise(() => {}));
    const { cb, done } = deferredCallback();
    const child = exec("sleeper", cb);

    await Promise.resolve();
    child.kill();
    const { err, stdout } = await done;

    expect(err.killed).toBe(true);
    expect(err.signal).toBe("SIGTERM");
    expect(err.code).toBeNull();
    expect(stdout).toBe("");
  });

  it("kill(0) probes liveness in Node and must not synthesize a death", async () => {
    let release;
    stubFetch(
      () =>
        new Promise((resolve) => {
          release = () => resolve(ok({ code: 0 }));
        }),
    );
    const child = spawn("alive");

    await Promise.resolve();
    expect(child.kill(0)).toBe(true);
    expect(child.killed).toBe(true);
    release();
    const [code, signal] = await once(child, "close");

    expect([code, signal]).toEqual([0, null]);
  });
});

describe("bytes >= 0x80 round-trip exactly", () => {
  function b64() {
    return window.Buffer.from(ALL_BYTES).toString("base64");
  }

  it("through execFile with encoding: buffer, on both streams", async () => {
    stubFetch(() => ok({ stdoutBase64: b64(), stderrBase64: b64() }));
    const { cb, done } = deferredCallback();

    execFile("bin", { encoding: "buffer" }, cb);
    const { stdout, stderr } = await done;

    expect(Array.from(stdout)).toEqual(Array.from(ALL_BYTES));
    expect(Array.from(stderr)).toEqual(Array.from(ALL_BYTES));
  });

  it("through spawn data chunks", async () => {
    stubFetch(() => ok({ stdoutBase64: b64() }));
    const child = spawn("bin");
    const chunks = [];

    child.stdout.on("data", (chunk) => chunks.push(chunk));
    await once(child, "close");

    expect(Array.from(window.Buffer.concat(chunks))).toEqual(
      Array.from(ALL_BYTES),
    );
  });

  it("through execSync, execFileSync and spawnSync", () => {
    stubXhr(() => ok({ stdoutBase64: b64(), stderrBase64: b64() }));

    expect(Array.from(execSync("bin"))).toEqual(Array.from(ALL_BYTES));
    expect(Array.from(execFileSync("bin", []))).toEqual(Array.from(ALL_BYTES));

    const result = spawnSync("bin");
    expect(Array.from(result.stdout)).toEqual(Array.from(ALL_BYTES));
    expect(Array.from(result.output[2])).toEqual(Array.from(ALL_BYTES));
  });

  it("through options.input on the sync path", () => {
    const sent = stubXhr(() => ok());

    execSync("cat", { input: window.Buffer.from(ALL_BYTES) });

    expect(
      Array.from(window.Buffer.from(sent[0].request.input, "base64")),
    ).toEqual(Array.from(ALL_BYTES));
  });
});

describe("request body hygiene", () => {
  const forged = {
    principal: { subject: "root", actor: "core" },
    subject: "root",
    actor: "core",
    vault: "someone-elses-vault",
    encoding: "utf8",
    uid: 0,
    gid: 0,
    detached: true,
  };
  const ALLOWED_KEYS = new Set([
    "vault",
    "shell",
    "command",
    "binary",
    "argv",
    "cwd",
    "env",
    "timeout",
    "maxBuffer",
    "killSignal",
    "input",
    "inputBase64",
    "sync",
  ]);

  it("async families send only known request fields and the current vault, whatever the options carry", async () => {
    window.__currentVaultId = "real-vault";
    const fetchMock = stubFetch(() => ok());
    const a = deferredCallback();
    const b = deferredCallback();
    const child = spawn("tool", ["x"], { ...forged });

    exec("tool", { ...forged }, a.cb);
    execFile("tool", ["x"], { ...forged }, b.cb);
    await Promise.all([a.done, b.done, once(child, "close")]);

    expect(fetchMock).toHaveBeenCalledTimes(3);

    for (const call of fetchMock.mock.calls) {
      const body = JSON.parse(call[1].body);

      expect("sync" in body).toBe(false);
      expect(body.vault).toBe("real-vault");

      for (const key of Object.keys(body)) {
        expect(ALLOWED_KEYS.has(key)).toBe(true);
      }
    }
  });

  it("sync families send only known request fields and the current vault", () => {
    window.__currentVaultId = "real-vault";
    const sent = stubXhr(() => ok());

    execSync("tool", { ...forged });
    execFileSync("tool", ["x"], { ...forged });
    spawnSync("tool", ["x"], { ...forged });

    expect(sent.length).toBe(3);

    for (const { request } of sent) {
      expect(request.vault).toBe("real-vault");
      expect(request.sync).toBe(true);

      for (const key of Object.keys(request)) {
        expect(ALLOWED_KEYS.has(key)).toBe(true);
      }
    }
  });

  it("each call sends the current vault id", async () => {
    const fetchMock = stubFetch(() => ok());
    const sent = stubXhr(() => ok());

    window.__currentVaultId = "alpha";
    const a = spawn("tool");
    const aClosed = once(a, "close");
    spawnSync("tool");
    await Promise.resolve();
    window.__currentVaultId = "beta";
    const b = spawn("tool");
    spawnSync("tool");
    await Promise.all([aClosed, once(b, "close")]);

    const vaults = fetchMock.mock.calls.map(
      (call) => JSON.parse(call[1].body).vault,
    );
    expect(vaults).toEqual(["alpha", "beta"]);
    expect(sent.map((s) => s.request.vault)).toEqual(["alpha", "beta"]);
  });

  it("a numeric killSignal is sent by name, as Node accepts it", () => {
    const sent = stubXhr(() => ok());

    spawnSync("tool", [], { killSignal: 9 });

    expect(sent[0].request.killSignal).toBe("SIGKILL");
  });
});

describe("stream consumption timing", () => {
  it("a data listener attached after an awaited spawn event still receives the output", async () => {
    stubFetch(() => ok({ stdoutBase64: base64("late") }));
    const child = spawn("tool");
    const chunks = [];

    await once(child, "spawn");
    child.stdout.on("data", (chunk) => chunks.push(chunk.toString()));
    await tick();

    expect(chunks.join("")).toBe("late");
  });
});
