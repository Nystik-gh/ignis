import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const CONFIG_ID = require.resolve("./config.js");
const isWin32 = process.platform === "win32";

// Symlink creation needs privilege or Developer Mode on Windows; skip those cases where it fails.
let canSymlink = false;
try {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), "ignis-symlink-probe-"));
  fs.symlinkSync(probe, path.join(probe, "l"), "dir");
  canSymlink = true;
  fs.rmSync(probe, { recursive: true, force: true });
} catch {
  canSymlink = false;
}

let root;
let target;
let dataRoot;

function loadConfig() {
  process.env.VAULT_ROOT = root;
  process.env.DATA_ROOT = dataRoot;
  delete process.env.AUTO_CREATE_DEFAULT;
  delete require.cache[CONFIG_ID];
  return require("./config.js");
}

function loadVaults() {
  return loadConfig().vaults;
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ignis-vaultroot-"));
  target = fs.mkdtempSync(path.join(os.tmpdir(), "ignis-linktarget-"));
  dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ignis-dataroot-"));

  fs.mkdirSync(path.join(root, "realvault"));
  fs.mkdirSync(path.join(root, ".hidden"));
  fs.writeFileSync(path.join(root, "notavault.md"), "x");

  if (canSymlink) {
    fs.symlinkSync(target, path.join(root, "linkvault"), "dir");
    fs.symlinkSync(
      path.join(target, "nope"),
      path.join(root, "dangling"),
      "dir",
    );
  }
});

afterAll(() => {
  for (const d of [root, target, dataRoot]) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("discoverVaults", () => {
  it("discovers a real directory and skips dotfiles and regular files", () => {
    const names = Object.keys(loadVaults());
    expect(names).toContain("realvault");
    expect(names).not.toContain(".hidden");
    expect(names).not.toContain("notavault.md");
  });

  it.skipIf(!canSymlink)("discovers a symlinked directory as a vault", () => {
    expect(Object.keys(loadVaults())).toContain("linkvault");
  });

  it.skipIf(!canSymlink)("skips a dangling symlink", () => {
    expect(Object.keys(loadVaults())).not.toContain("dangling");
  });
});

describe("getVaultPath", () => {
  it("resolves a discovered vault and rejects prototype keys", () => {
    const config = loadConfig();

    expect(config.getVaultPath("realvault")).toBe(path.join(root, "realvault"));
    expect(config.getVaultPath("constructor")).toBe(null);
    expect(config.getVaultPath("hasOwnProperty")).toBe(null);
    expect(config.getVaultPath("__proto__")).toBe(null);
  });

  it("rejects an id that is not a string", () => {
    const config = loadConfig();

    expect(config.getVaultPath(["realvault"])).toBe(null);
  });
});

describe("getVaultPathOrRescan", () => {
  it("finds a vault folder added after startup by rescanning once", () => {
    const config = loadConfig();

    expect(config.getVaultPath("added")).toBe(null);

    fs.mkdirSync(path.join(root, "added"));

    expect(config.getVaultPathOrRescan("added", 10_000)).toBe(
      path.join(root, "added"),
    );
    expect(config.getVaultPath("added")).toBe(path.join(root, "added"));
  });

  it("does not rescan twice inside the throttle window", () => {
    const config = loadConfig();

    expect(config.getVaultPathOrRescan("missing", 20_000)).toBe(null);

    fs.mkdirSync(path.join(root, "throttled"));

    expect(config.getVaultPathOrRescan("throttled", 20_500)).toBe(null);
    expect(config.getVaultPathOrRescan("throttled", 21_000)).toBe(
      path.join(root, "throttled"),
    );
  });

  it("answers a known vault without rescanning", () => {
    const config = loadConfig();

    expect(config.getVaultPathOrRescan("realvault", 30_000)).toBe(
      path.join(root, "realvault"),
    );
  });
});

describe("dev flags", () => {
  afterEach(() => {
    delete process.env.DEV_SUPPRESS_WRITE_FAILURES;
    delete process.env.DEV_FORCE_READING_VIEW;
  });

  it("are off unless the variable is exactly true", () => {
    process.env.DEV_SUPPRESS_WRITE_FAILURES = "1";
    process.env.DEV_FORCE_READING_VIEW = "yes";

    const config = loadConfig();

    expect(config.devSuppressWriteFailures).toBe(false);
    expect(config.devForceReadingView).toBe(false);
  });

  it("are on when the variable is true", () => {
    process.env.DEV_SUPPRESS_WRITE_FAILURES = "true";
    process.env.DEV_FORCE_READING_VIEW = "true";

    const config = loadConfig();

    expect(config.devSuppressWriteFailures).toBe(true);
    expect(config.devForceReadingView).toBe(true);
  });
});

describe("child process bridge", () => {
  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("EXPERIMENTAL_UNSAFE_CHILD_PROCESS")) {
        delete process.env[key];
      }
    }

    vi.restoreAllMocks();
  });

  it("is off with no binaries and no variables when nothing is set", () => {
    const config = loadConfig();

    expect(config.childProcessEnabled).toBe(false);
    expect(config.childProcessBinaries).toEqual([]);
    expect(config.childProcessEnv).toEqual({ allowed: [], set: {} });
  });

  it("stays off for any other value, logging the docs page without the enabling value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    for (const value of [
      "true",
      "1",
      "I-ACCEPT-REMOTE-CODE-EXECUTION",
      "i-accept-remote-code-execution ",
    ]) {
      process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS = value;

      expect(loadConfig().childProcessEnabled, value).toBe(false);
    }

    const warnings = warn.mock.calls.flat().join(" ");

    expect(warnings).toContain("docs/server/command-execution");
    expect(warnings).not.toContain("i-accept-remote-code-execution");
  });

  it("stays off without a log line when the variable is empty", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS = "";

    expect(loadConfig().childProcessEnabled).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it.skipIf(isWin32)("is on when the variable holds the enabling value", () => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS =
      "i-accept-remote-code-execution";

    expect(loadConfig().childProcessEnabled).toBe(true);
  });

  it.runIf(isWin32)("stays off on Windows with the enabling value", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS =
      "i-accept-remote-code-execution";

    expect(loadConfig().childProcessEnabled).toBe(false);
  });

  it("splits the binaries list on commas, trimming entries and dropping empty ones", () => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_BINARIES =
      " git , /usr/bin/ssh,,  ,node ";

    expect(loadConfig().childProcessBinaries).toEqual([
      "git",
      "/usr/bin/ssh",
      "node",
    ]);
  });

  it("reads no environment variable settings while the bridge is off", () => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV = "TZ_EXTRA";
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_SSH_ASKPASS = "none";

    expect(loadConfig().childProcessEnv).toEqual({ allowed: [], set: {} });
  });
});

describe.skipIf(isWin32)("child process environment variables", () => {
  let warnSpy;

  beforeEach(() => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS =
      "i-accept-remote-code-execution";
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("EXPERIMENTAL_UNSAFE_CHILD_PROCESS")) {
        delete process.env[key];
      }
    }

    vi.restoreAllMocks();
  });

  it("gives every program each prefixed variable, with any value", () => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_SSH_ASKPASS = "none";
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_GIT_AUTHOR_NAME =
      "Ann, B=c d";

    expect(loadConfig().childProcessEnv.set).toEqual({
      SSH_ASKPASS: "none",
      GIT_AUTHOR_NAME: "Ann, B=c d",
    });
  });

  it("splits the allowed names on commas", () => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV =
      " OBSIDIAN_GIT , GIT_TRACE,,";

    expect(loadConfig().childProcessEnv.allowed).toEqual([
      "OBSIDIAN_GIT",
      "GIT_TRACE",
    ]);
  });

  it("skips and logs a name the server owns or that is not a valid name", () => {
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV =
      "PATH,A-B,OBSIDIAN_GIT";
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_HOME = "/x";
    process.env.EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_ = "x";

    const { childProcessEnv } = loadConfig();
    const warnings = warnSpy.mock.calls.flat().join(" ");

    expect(childProcessEnv).toEqual({ allowed: ["OBSIDIAN_GIT"], set: {} });
    expect(warnings).toContain("PATH");
    expect(warnings).toContain("A-B");
    expect(warnings).toContain("HOME");
  });
});

describe("BASE_PATH", () => {
  afterEach(() => {
    delete process.env.BASE_PATH;
  });

  it("defaults to the root when unset", () => {
    delete process.env.BASE_PATH;

    expect(loadConfig().basePath).toBe("");
  });

  it.each([
    ["", ""],
    ["/", ""],
    ["/ignis", "/ignis"],
    ["/ignis/", "/ignis"],
    ["ignis", "/ignis"],
    ["//ignis//", "/ignis"],
  ])("normalizes %j to %j", (input, expected) => {
    process.env.BASE_PATH = input;

    expect(loadConfig().basePath).toBe(expected);
  });
});
