import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  installWindow,
  removeWindow,
  execResult,
  stubFetch,
  stubXhr,
  once,
  deferredCallback,
} from "./test-stubs.js";

const DOCS = "https://ignis.thiefling.com/docs/server/command-execution/";

let cp;
let fetchMock;
let xhrSent;
let warn;
let error;

beforeEach(async () => {
  installWindow();
  window.__ignis.flags.childProcess = false;
  fetchMock = stubFetch(() => ({ status: 200, body: execResult() }));
  xhrSent = stubXhr(() => ({ status: 200, body: execResult() }));
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  cp = (await import("./index.js")).childProcessShim;
});

afterEach(() => {
  vi.restoreAllMocks();
  removeWindow();
});

function caught(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }

  return undefined;
}

function expectNotInstalled(err, { syscall, path, spawnargs }) {
  expect(err).toBeInstanceOf(Error);
  expect(err.message).toBe(`${syscall} ${path} ENOENT`);
  expect(err.code).toBe("ENOENT");
  expect(err.errno).toBe(-2);
  expect(err.syscall).toBe(`${syscall} ${path}`);
  expect(err.path).toBe(path);
  expect(err.spawnargs).toEqual(spawnargs);
  expect(err.ignisCode).toBeUndefined();
}

function expectNoRequest() {
  expect(fetchMock).not.toHaveBeenCalled();
  expect(xhrSent).toHaveLength(0);
}

function recordUntilClose(child) {
  const events = [];

  for (const name of ["spawn", "exit", "error"]) {
    child.on(name, (...args) => events.push([name, ...args]));
  }

  const closed = new Promise((resolve) => {
    child.on("close", (...args) => {
      events.push(["close", ...args]);
      resolve(events);
    });
  });

  return closed;
}

describe("spawn with the feature off", () => {
  it("emits error asynchronously, then close(-2, null), with no spawn or exit", async () => {
    const child = cp.spawn("git", ["status"]);
    let errorSeen = false;
    child.on("error", () => {
      errorSeen = true;
    });
    const closed = recordUntilClose(child);

    expect(errorSeen).toBe(false);
    expect(child.pid).toBeUndefined();

    const events = await closed;

    expect(events.map(([name]) => name)).toEqual(["error", "close"]);
    expectNotInstalled(events[0][1], {
      syscall: "spawn",
      path: "git",
      spawnargs: ["status"],
    });
    expect(events[1]).toEqual(["close", -2, null]);
    expect(child.exitCode).toBe(-2);
    expect(child.pid).toBeUndefined();
    expectNoRequest();
  });

  it("answers ENOENT under shell: true", async () => {
    const child = cp.spawn("git", ["status"], { shell: true });
    const [err] = await once(child, "error");

    expectNotInstalled(err, {
      syscall: "spawn",
      path: "git",
      spawnargs: ["status"],
    });
    expectNoRequest();
  });
});

describe("execFile / exec with the feature off", () => {
  it("execFile passes the ENOENT with cmd and empty string output to its callback", async () => {
    const { cb, done } = deferredCallback();
    let called = false;

    cp.execFile("git", ["--version"], (...args) => {
      called = true;
      cb(...args);
    });

    expect(called).toBe(false);

    const { err, stdout, stderr } = await done;

    expectNotInstalled(err, {
      syscall: "spawn",
      path: "git",
      spawnargs: ["--version"],
    });
    expect(err.cmd).toBe("git --version");
    expect(stdout).toBe("");
    expect(stderr).toBe("");
    expectNoRequest();
  });

  it("execFile hands empty Buffers under encoding: buffer", async () => {
    const { cb, done } = deferredCallback();

    cp.execFile("git", [], { encoding: "buffer" }, cb);
    const { err, stdout, stderr } = await done;

    expect(err.code).toBe("ENOENT");
    expect(window.Buffer.isBuffer(stdout)).toBe(true);
    expect(stdout.length).toBe(0);
    expect(window.Buffer.isBuffer(stderr)).toBe(true);
  });

  it("exec passes the ENOENT for the command string to its callback", async () => {
    const { cb, done } = deferredCallback();

    cp.exec("git --version", cb);
    const { err, stdout, stderr } = await done;

    expectNotInstalled(err, {
      syscall: "spawn",
      path: "git --version",
      spawnargs: [],
    });
    expect(err.cmd).toBe("git --version");
    expect(stdout).toBe("");
    expect(stderr).toBe("");
    expectNoRequest();
  });

  it("exec returns a child that emits error then close(-2, null)", async () => {
    const child = cp.exec("git --version");
    const events = await recordUntilClose(child);

    expect(events.map(([name]) => name)).toEqual(["error", "close"]);
    expect(events[1]).toEqual(["close", -2, null]);
  });

  it("promisified exec and execFile reject with the ENOENT", async () => {
    const { promisify } = await import("../util.js");

    const execErr = await promisify(cp.exec)("git status").catch((e) => e);
    const execFileErr = await promisify(cp.execFile)("git", ["status"]).catch(
      (e) => e,
    );

    expect(execErr.code).toBe("ENOENT");
    expect(execErr.stdout).toBe("");
    expect(execFileErr.code).toBe("ENOENT");
    expect(execFileErr.syscall).toBe("spawn git");
    expectNoRequest();
  });
});

describe("fork with the feature off", () => {
  it("returns a child whose ENOENT names the executable, with the module as an argument", async () => {
    const child = cp.fork("worker.js", ["a"]);
    const events = await recordUntilClose(child);

    expect(events.map(([name]) => name)).toEqual(["error", "close"]);
    expectNotInstalled(events[0][1], {
      syscall: "spawn",
      path: "/opt/Obsidian/obsidian",
      spawnargs: ["worker.js", "a"],
    });
    expectNoRequest();
  });

  it("uses options.execPath and execArgv when given", async () => {
    const child = cp.fork("worker.js", {
      execPath: "/usr/bin/node",
      execArgv: ["--x"],
    });
    const [err] = await once(child, "error");

    expect(err.path).toBe("/usr/bin/node");
    expect(err.spawnargs).toEqual(["--x", "worker.js"]);
  });
});

describe("sync families with the feature off", () => {
  it("spawnSync returns Node's missing-program result and never throws", () => {
    const result = cp.spawnSync("git", ["status"]);

    expect(Object.keys(result)).toEqual([
      "error",
      "status",
      "signal",
      "output",
      "pid",
      "stdout",
      "stderr",
    ]);
    expect(result.status).toBeNull();
    expect(result.signal).toBeNull();
    expect(result.output).toBeNull();
    expect(result.pid).toBe(0);
    expect(result.stdout).toBeUndefined();
    expect(result.stderr).toBeUndefined();
    expectNotInstalled(result.error, {
      syscall: "spawnSync",
      path: "git",
      spawnargs: ["status"],
    });
    expectNoRequest();
  });

  it("execFileSync throws the ENOENT with the result copied onto it", () => {
    const err = caught(() => cp.execFileSync("git", ["--version"]));

    expectNotInstalled(err, {
      syscall: "spawnSync",
      path: "git",
      spawnargs: ["--version"],
    });
    expect(err.error).toBe(err);
    expect(err.status).toBeNull();
    expect(err.signal).toBeNull();
    expect(err.output).toBeNull();
    expect(err.pid).toBe(0);
    expect(err.stdout).toBeUndefined();
    expect(err.stderr).toBeUndefined();
    expectNoRequest();
  });

  it("execSync throws the ENOENT for the command string", () => {
    const err = caught(() => cp.execSync("git --version"));

    expectNotInstalled(err, {
      syscall: "spawnSync",
      path: "git --version",
      spawnargs: [],
    });
    expect(err.error).toBe(err);
    expectNoRequest();
  });
});

describe("the feature-off console line", () => {
  it("is logged once across every family, naming the feature and the docs", async () => {
    caught(() => cp.execSync("git --version"));
    caught(() => cp.execFileSync("git"));
    cp.spawnSync("git");
    await new Promise((resolve) => cp.exec("git", resolve));
    await new Promise((resolve) => cp.execFile("git", resolve));
    await once(
      cp.spawn("git").on("error", () => {}),
      "close",
    );
    await once(
      cp.fork("worker.js").on("error", () => {}),
      "close",
    );

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(
      /^\[ignis\] Command execution is off/,
    );
    expect(warn.mock.calls[0][0]).toContain(DOCS);
    expect(error).not.toHaveBeenCalled();
    expectNoRequest();
  });

  it("is not logged before the first call", () => {
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("reading the flag", () => {
  it("treats a missing __ignis as off", () => {
    delete window.__ignis;

    expect(cp.spawnSync("git").error.code).toBe("ENOENT");
    expectNoRequest();
  });

  it("treats a non-boolean flag as off", () => {
    window.__ignis.flags.childProcess = "true";

    expect(cp.spawnSync("git").error.code).toBe("ENOENT");
    expectNoRequest();
  });

  it("reads the flag at call time", () => {
    expect(cp.spawnSync("git").error.code).toBe("ENOENT");

    window.__ignis.flags.childProcess = true;
    const result = cp.spawnSync("git");

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(xhrSent).toHaveLength(1);
  });
});

describe("a server refusal of EXEC_DISABLED with the flag on", () => {
  const disabled = {
    status: 403,
    body: { error: "Command execution is disabled", code: "EXEC_DISABLED" },
  };

  beforeEach(() => {
    window.__ignis.flags.childProcess = true;
  });

  it("reaches spawn as an ENOENT pointing at the docs", async () => {
    stubFetch(() => disabled);
    const [err] = await once(cp.spawn("git", ["status"]), "error");

    expect(err.code).toBe("ENOENT");
    expect(err.errno).toBe(-2);
    expect(err.ignisCode).toBe("EXEC_DISABLED");
    expect(err.message).toContain(DOCS);
  });

  it("reaches execSync and spawnSync the same way", () => {
    stubXhr(() => disabled);

    const thrown = caught(() => cp.execSync("git status"));
    const result = cp.spawnSync("git");

    expect(thrown.code).toBe("ENOENT");
    expect(thrown.ignisCode).toBe("EXEC_DISABLED");
    expect(thrown.message).toContain(DOCS);
    expect(result.error.message).toContain(DOCS);
  });
});
