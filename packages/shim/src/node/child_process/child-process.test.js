import { describe, it, expect, beforeEach, afterEach } from "vitest";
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

beforeEach(() => {
  installWindow();
});

afterEach(() => {
  removeWindow();
});

function ok(overrides) {
  return { status: 200, body: execResult(overrides) };
}

describe("exec and execFile", () => {
  it("exec delivers Buffers under encoding: buffer", async () => {
    stubFetch(() => ok({ stdoutBase64: base64("hi") }));
    const { cb, done } = deferredCallback();

    exec("tool", { encoding: "buffer" }, cb);
    const { stdout } = await done;

    expect(typeof stdout).not.toBe("string");
    expect(window.Buffer.isBuffer(stdout)).toBe(true);
    expect(stdout.toString()).toBe("hi");
  });

  it("exec sends the raw string as a shell command", async () => {
    const fetchMock = stubFetch(() => ok());
    const { cb, done } = deferredCallback();

    exec('tool "a b" c', cb);
    await done;

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.shell).toBe(true);
    expect(body.command).toBe('tool "a b" c');
    expect(body.binary).toBeUndefined();
  });

  it("execFile passes argv with no shell", async () => {
    const fetchMock = stubFetch(() => ok());
    const { cb, done } = deferredCallback();

    execFile("git", ["status", "--short"], { cwd: "/notes" }, cb);
    await done;

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.shell).toBe(false);
    expect(body.binary).toBe("git");
    expect(body.argv).toEqual(["status", "--short"]);
    expect(body.command).toBeUndefined();
    expect(body.cwd).toBe("notes");
  });

  it("exec reports a non-zero exit through the callback error", async () => {
    stubFetch(() => ok({ code: 3, stderrBase64: base64("bad") }));
    const { cb, done } = deferredCallback();

    exec("tool", cb);
    const { err, stdout, stderr } = await done;

    expect(err.message).toBe("Command failed: tool\nbad");
    expect(err.code).toBe(3);
    expect(err.killed).toBe(false);
    expect(err.signal).toBeNull();
    expect(err.cmd).toBe("tool");
    expect(stdout).toBe("");
    expect(stderr).toBe("bad");
  });

  it("exec is promisify-aware and resolves { stdout, stderr }", async () => {
    stubFetch(() => ok({ stdoutBase64: base64("out") }));
    const custom = Symbol.for("nodejs.util.promisify.custom");

    await expect(exec[custom]("tool")).resolves.toEqual({
      stdout: "out",
      stderr: "",
    });
  });
});

describe("spawn event sequence", () => {
  it("emits data, end, exit, close in Node order with Buffer chunks", async () => {
    stubFetch(() =>
      ok({
        pid: 77,
        code: 0,
        stdoutBase64: base64("abc"),
        stderrBase64: base64("e"),
      }),
    );
    const events = [];
    const child = spawn("tool", ["x"]);

    child.on("spawn", () => events.push("spawn"));
    child.stdout.on("data", (chunk) => events.push(["stdout", chunk]));
    child.stdout.on("end", () => events.push("stdout:end"));
    child.stderr.on("data", (chunk) => events.push(["stderr", chunk]));
    child.on("exit", (code, signal) => events.push(["exit", code, signal]));
    child.on("close", (code, signal) => events.push(["close", code, signal]));

    expect(child.pid).toBeUndefined();
    await once(child, "close");

    expect(events[0]).toBe("spawn");
    expect(events[1][0]).toBe("stdout");
    expect(window.Buffer.isBuffer(events[1][1])).toBe(true);
    expect(events[1][1].toString()).toBe("abc");
    expect(events[2]).toBe("stdout:end");
    expect(events[3][0]).toBe("stderr");
    expect(events[4]).toEqual(["exit", 0, null]);
    expect(events[5]).toEqual(["close", 0, null]);
    expect(child.pid).toBe(77);
    expect(child.exitCode).toBe(0);
    expect(child.signalCode).toBeNull();
  });

  it("delivers a non-zero exit code with the output and the pid", async () => {
    stubFetch(() => ok({ pid: 8, code: 4, stdoutBase64: base64("o") }));
    const child = spawn("x");
    let data = "";

    child.stdout.on("data", (chunk) => {
      data += chunk;
    });
    const [code] = await once(child, "exit");

    expect(code).toBe(4);
    expect(data).toBe("o");
    expect(child.pid).toBe(8);
  });

  it("delivers strings after setEncoding", async () => {
    stubFetch(() => ok({ stdoutBase64: base64("héllo") }));
    const child = spawn("tool");
    const chunks = [];

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    await once(child, "close");

    expect(chunks).toEqual(["héllo"]);
  });

  it("kill(sig) synthesizes exit(null, sig) then close(null, sig) and ignores the late response", async () => {
    let release;
    const fetchMock = stubFetch(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve(ok({ code: 0, stdoutBase64: base64("late") }));
        }),
    );
    const events = [];
    const child = spawn("sleeper");

    child.stdout.on("data", (chunk) => events.push(["data", chunk]));
    child.on("exit", (code, signal) => events.push(["exit", code, signal]));
    child.on("close", (code, signal) => events.push(["close", code, signal]));

    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(child.kill("SIGKILL")).toBe(true);
    expect(child.killed).toBe(true);
    expect(child.signalCode).toBe("SIGKILL");
    expect(events).toEqual([]);
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);

    await once(child, "close");
    expect(events).toEqual([
      ["exit", null, "SIGKILL"],
      ["close", null, "SIGKILL"],
    ]);

    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events.length).toBe(2);
    expect(child.kill()).toBe(false);
  });

  it("kill() defaults to SIGTERM and maps numeric signals", async () => {
    stubFetch(() => new Promise(() => {}));
    const a = spawn("x");
    const b = spawn("y");

    a.kill();
    b.kill(9);
    const [[, sigA], [, sigB]] = await Promise.all([
      once(a, "exit"),
      once(b, "exit"),
    ]);

    expect(sigA).toBe("SIGTERM");
    expect(sigB).toBe("SIGKILL");
  });

  it("kill() rejects an unknown signal with ERR_UNKNOWN_SIGNAL and leaves the run alone", async () => {
    stubFetch(() => ok({ code: 0 }));
    const child = spawn("x");

    let thrown;

    try {
      child.kill("SIGBOGUS");
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(TypeError);
    expect(thrown.code).toBe("ERR_UNKNOWN_SIGNAL");
    expect(thrown.message).toBe("Unknown signal: SIGBOGUS");
    expect(child.killed).toBe(false);

    const [code] = await once(child, "close");
    expect(code).toBe(0);
  });

  it("a data listener attached after close gets nothing, as after Node's exit flush", async () => {
    stubFetch(() => ok({ stdoutBase64: base64("gone") }));
    const child = spawn("x");
    const chunks = [];

    await once(child, "close");
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(chunks).toEqual([]);
  });

  it("stdout and stderr are async-iterable", async () => {
    stubFetch(() =>
      ok({ stdoutBase64: base64("ab"), stderrBase64: base64("cd") }),
    );
    const child = spawn("x");

    child.stdout.setEncoding("utf8");

    async function collect(stream) {
      const chunks = [];

      for await (const chunk of stream) {
        chunks.push(chunk.toString());
      }

      return chunks;
    }

    const [out, err] = await Promise.all([
      collect(child.stdout),
      collect(child.stderr),
    ]);

    expect(out).toEqual(["ab"]);
    expect(err).toEqual(["cd"]);
  });

  it("pipes stdout into a destination and ends it unless end is false", async () => {
    stubFetch(() => ok({ stdoutBase64: base64("abc") }));

    function destination() {
      return {
        written: [],
        ended: false,
        write(chunk) {
          this.written.push(chunk.toString());
        },
        end() {
          this.ended = true;
        },
      };
    }

    const ending = destination();
    const open = destination();
    const child = spawn("x");

    expect(child.stdout.pipe(ending)).toBe(ending);
    child.stdout.pipe(open, { end: false });
    await once(child, "close");

    expect(ending.written).toEqual(["abc"]);
    expect(ending.ended).toBe(true);
    expect(open.written).toEqual(["abc"]);
    expect(open.ended).toBe(false);
  });

  it("sends no input when stdin was never written", async () => {
    const fetchMock = stubFetch(() => ok());
    const child = spawn("tool");

    await once(child, "close");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.input).toBeUndefined();
    expect(body.inputBase64).toBeUndefined();
  });

  it("spawn with shell: true joins file and args into a shell command", async () => {
    const fetchMock = stubFetch(() => ok());
    const child = spawn("tool", ["a", "b"], { shell: true });

    await once(child, "close");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ shell: true, command: "tool a b" });
  });
});

describe("killed runs (timeout / maxBuffer) delivered as 200 results", () => {
  it("exec receives partial stdout plus killed and signal on a timeout", async () => {
    stubFetch(() =>
      ok({
        code: null,
        signal: "SIGTERM",
        killed: true,
        timedOut: true,
        stdoutBase64: base64("partial"),
      }),
    );
    const { cb, done } = deferredCallback();

    exec("slow", { timeout: 10 }, cb);
    const { err, stdout } = await done;

    expect(stdout).toBe("partial");
    expect(err.killed).toBe(true);
    expect(err.signal).toBe("SIGTERM");
    expect(err.code).toBeNull();
    expect(err.message).toBe("Command failed: slow\n");
  });

  it("exec renders an output-cap kill as Node's maxBuffer RangeError", async () => {
    stubFetch(() =>
      ok({
        code: null,
        signal: "SIGTERM",
        killed: true,
        stdoutBase64: base64("big"),
      }),
    );
    const { cb, done } = deferredCallback();

    exec("noisy", cb);
    const { err, stdout } = await done;

    expect(stdout).toBe("big");
    expect(err).toBeInstanceOf(RangeError);
    expect(err.code).toBe("ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
    expect(err.message).toBe("stdout maxBuffer length exceeded");
    expect(err.cmd).toBe("noisy");
    expect(err.killed).toBeUndefined();
    expect(err.signal).toBeUndefined();
  });
});

describe("execSync / execFileSync", () => {
  it("returns stdout only, as a Buffer by default", () => {
    const sent = stubXhr(() =>
      ok({ stdoutBase64: base64("out"), stderrBase64: base64("err") }),
    );

    const out = execSync("tool --x");

    expect(window.Buffer.isBuffer(out)).toBe(true);
    expect(out.toString()).toBe("out");
    expect(sent[0].request).toMatchObject({
      shell: true,
      command: "tool --x",
      vault: "v",
    });
  });

  it("returns a string under an encoding", () => {
    stubXhr(() => ok({ stdoutBase64: base64("out") }));

    expect(execFileSync("tool", ["a"], { encoding: "utf8" })).toBe("out");
  });

  it("throws with status, signal, output, pid, stdout and stderr on a non-zero exit", () => {
    stubXhr(() =>
      ok({
        pid: 9,
        code: 2,
        stdoutBase64: base64("o"),
        stderrBase64: base64("e"),
      }),
    );

    let thrown;

    try {
      execSync("tool");
    } catch (err) {
      thrown = err;
    }

    expect(thrown.message).toBe("Command failed: tool\ne");
    expect(thrown.status).toBe(2);
    expect(thrown.signal).toBeNull();
    expect(thrown.pid).toBe(9);
    expect(thrown.output.length).toBe(3);
    expect(thrown.output[0]).toBeNull();
    expect(thrown.output[1].toString()).toBe("o");
    expect(thrown.output[2].toString()).toBe("e");
    expect(thrown.stdout.toString()).toBe("o");
    expect(thrown.stderr.toString()).toBe("e");
  });

  it("omits the stderr line from the message when stderr is empty, as Node does", () => {
    stubXhr(() => ok({ code: 3 }));

    expect(() => execSync("tool")).toThrow(/^Command failed: tool$/);
  });

  it("throws ETIMEDOUT with a null status and partial output on a timeout kill", () => {
    stubXhr(() =>
      ok({
        code: null,
        signal: "SIGTERM",
        killed: true,
        timedOut: true,
        stdoutBase64: base64("p"),
      }),
    );

    let thrown;

    try {
      execFileSync("slow", []);
    } catch (err) {
      thrown = err;
    }

    expect(thrown.code).toBe("ETIMEDOUT");
    expect(thrown.status).toBeNull();
    expect(thrown.signal).toBe("SIGTERM");
    expect(thrown.stdout.toString()).toBe("p");
  });

  it("execFileSync sends argv with no shell", () => {
    const sent = stubXhr(() => ok());

    execFileSync("git", ["log", "-1"]);

    expect(sent[0].request).toMatchObject({
      shell: false,
      binary: "git",
      argv: ["log", "-1"],
    });
  });
});

describe("spawnSync never throws", () => {
  it("folds a non-zero exit into status", () => {
    stubXhr(() => ok({ pid: 5, code: 1, stderrBase64: base64("e") }));

    const result = spawnSync("tool", ["a"]);

    expect(result.status).toBe(1);
    expect(result.signal).toBeNull();
    expect(result.pid).toBe(5);
    expect(result.error).toBeUndefined();
    expect(result.output[2].toString()).toBe("e");
    expect(result.stderr.toString()).toBe("e");
    expect(Object.keys(result)).toEqual([
      "status",
      "signal",
      "output",
      "pid",
      "stdout",
      "stderr",
    ]);
  });

  it("folds an output-cap kill into an ENOBUFS error", () => {
    stubXhr(() => ok({ code: null, signal: "SIGTERM", killed: true }));

    expect(spawnSync("noisy").error.code).toBe("ENOBUFS");
  });

  it("applies the encoding to stdout, stderr and output", () => {
    stubXhr(() => ok({ stdoutBase64: base64("o"), stderrBase64: base64("e") }));

    const result = spawnSync("tool", { encoding: "utf8" });

    expect(result.stdout).toBe("o");
    expect(result.output).toEqual([null, "o", "e"]);
  });
});

describe("bytes and stdin", () => {
  it("{ input } reaches the request as base64", () => {
    const sent = stubXhr(() => ok());

    execSync("cat", { input: "stdin text" });
    spawnSync("cat", [], { input: window.Buffer.from([1, 2, 3]) });

    expect(sent[0].request.inputBase64).toBe(true);
    expect(window.Buffer.from(sent[0].request.input, "base64").toString()).toBe(
      "stdin text",
    );
    expect(
      Array.from(window.Buffer.from(sent[1].request.input, "base64")),
    ).toEqual([1, 2, 3]);
  });

  it("encodes a string input with the caller's encoding", () => {
    const sent = stubXhr(() => ok());

    spawnSync("cat", [], { input: "é", encoding: "latin1" });
    spawnSync("cat", [], { input: "é" });
    spawnSync("cat", [], { input: "é", encoding: "buffer" });

    const bytes = sent.map((s) =>
      Array.from(window.Buffer.from(s.request.input, "base64")),
    );
    expect(bytes).toEqual([[0xe9], [0xc3, 0xa9], [0xc3, 0xa9]]);
  });

  it("drops an Infinity timeout or maxBuffer instead of sending JSON null", () => {
    const sent = stubXhr(() => ok());

    spawnSync("tool", [], { timeout: Infinity, maxBuffer: Infinity });

    expect("timeout" in sent[0].request).toBe(false);
    expect("maxBuffer" in sent[0].request).toBe(false);
  });

  it("passes cwd, env, timeout, maxBuffer and killSignal through", () => {
    const sent = stubXhr(() => ok());

    spawnSync("tool", [], {
      cwd: "/",
      env: { TZ: "UTC" },
      timeout: 100,
      maxBuffer: 2048,
      killSignal: "SIGINT",
    });

    expect(sent[0].request).toMatchObject({
      cwd: ".",
      env: { TZ: "UTC" },
      timeout: 100,
      maxBuffer: 2048,
      killSignal: "SIGINT",
    });
  });

  it("sends arguments as strings", () => {
    const sent = stubXhr(() => ok());

    spawnSync("tool", [1, true, "a"]);

    expect(sent[0].request.argv).toEqual(["1", "true", "a"]);
  });

  it("sends env values as strings, leaving out undefined ones and including inherited keys, as Node builds them", () => {
    const sent = stubXhr(() => ok());
    const env = Object.create({ INHERITED: "yes" });
    Object.assign(env, { COLUMNS: 80, FLAG: true, SKIPPED: undefined });

    spawnSync("tool", [], { env });

    expect(sent[0].request.env).toEqual({
      COLUMNS: "80",
      FLAG: "true",
      INHERITED: "yes",
    });
  });
});

describe("spawn bounds", () => {
  const CEILINGS = { timeout: 300000, maxBuffer: 16 * 1024 * 1024 };

  async function spawnedRequest(options) {
    const fetchMock = stubFetch(() => ok());
    await once(spawn("tool", [], options), "close");

    return JSON.parse(fetchMock.mock.calls[0][1].body);
  }

  it("asks for the server ceilings when the caller sets no timeout", async () => {
    expect(await spawnedRequest()).toMatchObject(CEILINGS);
  });

  it("treats a timeout of 0 or Infinity as none, as Node does", async () => {
    expect(await spawnedRequest({ timeout: 0 })).toMatchObject(CEILINGS);
    expect(await spawnedRequest({ timeout: Infinity })).toMatchObject(CEILINGS);
  });

  it("keeps the caller's timeout", async () => {
    expect(await spawnedRequest({ timeout: 100 })).toMatchObject({
      timeout: 100,
      maxBuffer: CEILINGS.maxBuffer,
    });
  });

  it("ignores a maxBuffer, which Node's spawn does not read", async () => {
    expect(await spawnedRequest({ maxBuffer: 2048 })).toMatchObject({
      maxBuffer: CEILINGS.maxBuffer,
    });
  });

  it("leaves exec and execFile to the server defaults", async () => {
    const fetchMock = stubFetch(() => ok());
    const a = deferredCallback();
    const b = deferredCallback();

    exec("tool", a.cb);
    execFile("tool", [], b.cb);
    await Promise.all([a.done, b.done]);

    for (const call of fetchMock.mock.calls) {
      const body = JSON.parse(call[1].body);

      expect("timeout" in body).toBe(false);
      expect("maxBuffer" in body).toBe(false);
    }
  });
});
