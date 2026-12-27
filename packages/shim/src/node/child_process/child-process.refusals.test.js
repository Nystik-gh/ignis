import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { exec, execFile } from "./exec.js";
import { spawn, fork } from "./spawn.js";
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
const DOCS = "https://ignis.thiefling.com/docs/";

const REFUSALS = [
  [400, { error: "cwd is malformed", code: "EINVAL" }, -22],
  [403, { error: "Command not allowed", code: "EACCES" }, -13],
  [404, { error: "Command not found", code: "ENOENT" }, -2],
  [429, { error: "Too many commands" }, -11],
];

function refusalMessage(syscall, body) {
  return body.code ? `${syscall} tool ${body.code}` : body.error;
}

function caught(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }

  return undefined;
}

beforeEach(() => {
  installWindow();
});

afterEach(() => {
  removeWindow();
});

describe("fork", () => {
  it("throws the branded unsupported error with a docs link", () => {
    let thrown;

    try {
      fork("worker.js");
    } catch (err) {
      thrown = err;
    }

    expect(thrown.message).toContain("child_process.fork()");
    expect(thrown.message).toContain(BRAND);
    expect(thrown.message).toContain(DOCS);
    expect(thrown.code).toBe("ERR_IGNIS_UNSUPPORTED");
  });
});

describe("interactive stdin", () => {
  it("throws branded on a write after dispatch", async () => {
    stubFetch(() => ({ status: 200, body: execResult() }));
    const child = spawn("cat");

    child.stdin.write("before");
    await once(child, "close");

    expect(() => child.stdin.write("after")).toThrow(BRAND);
    expect(() => child.stdin.write("after")).toThrow(DOCS);
  });

  it("does not throw on a bare end() after dispatch", async () => {
    stubFetch(() => ({ status: 200, body: execResult() }));
    const child = spawn("cat");

    await once(child, "close");

    expect(() => child.stdin.end()).not.toThrow();
  });
});

describe(">= 400 surfaces as a branded error per family, never as empty success", () => {
  for (const [status, body, errno] of REFUSALS) {
    describe(`status ${status}`, () => {
      it("exec / execFile: callback error with the server message, stdout an empty string", async () => {
        stubFetch(() => ({ status, body }));
        const a = deferredCallback();
        const b = deferredCallback();

        exec("tool", a.cb);
        execFile("tool", ["x"], { encoding: "buffer" }, b.cb);
        const [ra, rb] = await Promise.all([a.done, b.done]);

        expect(ra.err).not.toBeNull();
        expect(ra.err.message).toBe(refusalMessage("spawn", body));
        expect(ra.err.cmd).toBe("tool");
        expect(ra.stdout).toBe("");
        expect(ra.stderr).toBe("");
        expect(rb.err.message).toBe(refusalMessage("spawn", body));
        expect(window.Buffer.isBuffer(rb.stdout)).toBe(true);
        expect(rb.stdout.length).toBe(0);
      });

      it("spawn: error then close(errno, null), no exit, no data, no spawn", async () => {
        stubFetch(() => ({ status, body }));
        const child = spawn("tool");
        const events = [];

        child.on("spawn", () => events.push("spawn"));
        child.stdout.on("data", () => events.push("data"));
        child.stdout.on("end", () => events.push("stdout:end"));
        child.on("error", (err) =>
          events.push(["error", err.message, err.errno]),
        );
        child.on("exit", () => events.push("exit"));
        child.on("close", (code, signal) =>
          events.push(["close", code, signal]),
        );
        await once(child, "close");

        expect(events).toEqual([
          ["error", refusalMessage("spawn", body), errno],
          ["close", errno, null],
        ]);
        expect(child.exitCode).toBe(errno);
        expect(child.signalCode).toBeNull();
        expect(child.pid).toBeUndefined();
      });

      it("execSync / execFileSync: throw carrying the message, status null, output null", () => {
        stubXhr(() => ({ status, body }));

        for (const run of [
          () => execSync("tool"),
          () => execFileSync("tool", ["x"]),
        ]) {
          const err = caught(run);

          expect(err).toBeDefined();
          expect(err.message).toBe(refusalMessage("spawnSync", body));
          expect(err.status).toBeNull();
          expect(err.signal).toBeNull();
          expect(err.output).toBeNull();
          expect(err.stdout).toBeUndefined();
          expect(err.stderr).toBeUndefined();
          expect(err.error).toBe(err);
          expect(err.pid).toBe(0);
          expect(err.errno).toBe(errno);
        }
      });

      it("spawnSync: never throws, result.error carries the message, output is null", () => {
        stubXhr(() => ({ status, body }));

        const result = spawnSync("tool", ["x"]);

        expect(result.error).toBeDefined();
        expect(result.error.message).toBe(refusalMessage("spawnSync", body));
        expect(result.error.errno).toBe(errno);
        expect(result.error.syscall).toBe("spawnSync tool");
        expect(result.error.path).toBe("tool");
        expect(result.error.spawnargs).toEqual(["x"]);
        expect(result.status).toBeNull();
        expect(result.signal).toBeNull();
        expect(result.output).toBeNull();
        expect(result.stdout).toBeUndefined();
        expect(result.stderr).toBeUndefined();
        expect(result.pid).toBe(0);
        expect(Object.keys(result)).toEqual([
          "error",
          "status",
          "signal",
          "output",
          "pid",
          "stdout",
          "stderr",
        ]);
      });
    });
  }

  it("a refusal body cannot smuggle output into stdout", async () => {
    const smuggled = {
      error: "Command not allowed",
      code: "EACCES",
      stdoutBase64: base64("leak"),
      stderrBase64: base64("leak"),
      pid: 1,
      exitCode: 0,
    };
    stubFetch(() => ({ status: 403, body: smuggled }));
    stubXhr(() => ({ status: 403, body: smuggled }));
    const { cb, done } = deferredCallback();

    exec("tool", cb);
    const { err, stdout } = await done;

    expect(err.code).toBe("EACCES");
    expect(stdout).toBe("");
    expect(spawnSync("tool").stdout).toBeUndefined();
    expect(caught(() => execSync("tool")).stdout).toBeUndefined();
  });
});

describe("shell metacharacters (refused server-side, surfaced per family)", () => {
  const refusal = {
    status: 400,
    body: {
      error: "shell features aren't supported",
      code: "EXEC_SHELL_REFUSED",
    },
  };

  it("exec passes the branded message through the callback error", async () => {
    stubFetch(() => refusal);
    const { cb, done } = deferredCallback();

    exec("a | b", cb);
    const { err, stdout } = await done;

    expect(err.message).toBe("shell features aren't supported");
    expect(err.code).toBe("EINVAL");
    expect(err.ignisCode).toBe("EXEC_SHELL_REFUSED");
    expect(err.cmd).toBe("a | b");
    expect(stdout).toBe("");
  });

  it("spawnSync folds the branded message into result.error", () => {
    stubXhr(() => refusal);

    const result = spawnSync("a", [">", "out"], { shell: true });

    expect(result.error.message).toBe("shell features aren't supported");
    expect(result.error.code).toBe("EINVAL");
    expect(result.error.ignisCode).toBe("EXEC_SHELL_REFUSED");
  });
});

describe("denied binary (never empty output)", () => {
  const denial = {
    status: 403,
    body: {
      error: "binary is not approved for execution",
      code: "EXEC_DENIED",
    },
  };

  it("spawn emits error with the branded message", async () => {
    stubFetch(() => denial);
    const child = spawn("evil");
    const [err] = await once(child, "error");

    expect(err.message).toBe("binary is not approved for execution");
    expect(err.code).toBe("EACCES");
    expect(err.ignisCode).toBe("EXEC_DENIED");
  });

  it("exec and execFile pass the denial to the callback", async () => {
    stubFetch(() => denial);
    const a = deferredCallback();
    const b = deferredCallback();

    exec("evil", a.cb);
    execFile("evil", ["x"], b.cb);
    const [ra, rb] = await Promise.all([a.done, b.done]);

    expect(ra.err.message).toBe("binary is not approved for execution");
    expect(rb.err.message).toBe("binary is not approved for execution");
    expect(rb.err.spawnargs).toEqual(["x"]);
  });

  it("execSync and execFileSync throw the denial with a null status", () => {
    stubXhr(() => denial);

    for (const run of [() => execSync("evil"), () => execFileSync("evil")]) {
      let thrown;

      try {
        run();
      } catch (err) {
        thrown = err;
      }

      expect(thrown.message).toBe("binary is not approved for execution");
      expect(thrown.code).toBe("EACCES");
      expect(thrown.status).toBeNull();
      expect(thrown.output).toBeNull();
    }
  });

  it("spawnSync returns the denial as result.error", () => {
    stubXhr(() => denial);

    const result = spawnSync("evil");

    expect(result.error.message).toBe("binary is not approved for execution");
    expect(result.error.code).toBe("EACCES");
    expect(result).toMatchObject({
      pid: 0,
      status: null,
      signal: null,
      output: null,
    });
  });
});

describe("refusal codes", () => {
  const missing = {
    status: 404,
    body: { error: "ENOENT", code: "ENOENT" },
  };

  it("maps broker codes to the errno of the same failure class, passes errno codes through, and falls back to EIO", async () => {
    const cases = [
      [400, "EXEC_INVALID", "EINVAL"],
      [403, "EXEC_CWD_REJECTED", "EACCES"],
      [404, "EXEC_VAULT_NOT_FOUND", "ENOENT"],
      [429, "EXEC_BUSY", "EAGAIN"],
      [503, "EXEC_SHUTDOWN", "EAGAIN"],
      [500, "ENOENT", "ENOENT"],
      [500, undefined, "EIO"],
    ];

    for (const [status, code, errno] of cases) {
      stubXhr(() => ({ status, body: { error: "refused", code } }));

      const { error } = spawnSync("tool");

      expect(error.code).toBe(errno);
      expect(error.ignisCode).toBe(code === errno ? undefined : code);
    }
  });

  it("keeps the server message and the status errno for a code named like an Object property", () => {
    stubXhr(() => ({
      status: 403,
      body: { error: "refused", code: "constructor" },
    }));

    const { error } = spawnSync("git");

    expect(error.message).toBe("refused");
    expect(error.code).toBe("EACCES");
  });

  it("a server ENOENT reaches spawn as Node's missing-binary error", async () => {
    stubFetch(() => missing);
    const [err] = await once(spawn("git", ["status"]), "error");

    expect(err.message).toBe("spawn git ENOENT");
    expect(err.code).toBe("ENOENT");
    expect(err.errno).toBe(-2);
    expect(err.syscall).toBe("spawn git");
    expect(err.path).toBe("git");
    expect(err.spawnargs).toEqual(["status"]);
    expect(err.ignisCode).toBeUndefined();
  });
});

describe("refused environment variable", () => {
  function envRefusal(variable) {
    return {
      status: 403,
      body: {
        error: `environment variable ${variable} is not allowed`,
        code: "EXEC_ENV_DENIED",
        variable,
      },
    };
  }

  it("reaches the caller as EACCES with the server message", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    stubXhr(() => envRefusal("LD_PRELOAD"));

    const { error } = spawnSync("tool", [], { env: { LD_PRELOAD: "/x.so" } });

    expect(error.code).toBe("EACCES");
    expect(error.ignisCode).toBe("EXEC_ENV_DENIED");
    expect(error.message).toBe(
      "environment variable LD_PRELOAD is not allowed",
    );
  });

  it("logs the variable and the setting that allows it once per name", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let variable = "IGNIS_TEST_FIRST";
    stubXhr(() => envRefusal(variable));

    spawnSync("tool");
    spawnSync("tool");
    variable = "IGNIS_TEST_SECOND";
    spawnSync("tool");

    const lines = warn.mock.calls
      .flat()
      .filter((line) => String(line).includes("IGNIS_TEST_"));

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("IGNIS_TEST_FIRST");
    expect(lines[0]).toContain("EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV");
    expect(lines[1]).toContain("IGNIS_TEST_SECOND");
  });
});
