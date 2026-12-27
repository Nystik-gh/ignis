import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);
const { resolveAllowedBinaries } = require("./allowed-binaries");

const isWin32 = process.platform === "win32";
const nodeRealpath = fs.realpathSync(process.execPath);

let tmpDir;
let logSpy;
let warnSpy;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "allowed-binaries-"));
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe.skipIf(isWin32)("resolveAllowedBinaries", () => {
  it("resolves an absolute entry to its realpath and logs the resolution", () => {
    expect(resolveAllowedBinaries([process.execPath])).toEqual(
      new Set([nodeRealpath]),
    );
    expect(logSpy.mock.calls.flat().join("\n")).toContain(nodeRealpath);
  });

  it("resolves a bare name against PATH", () => {
    const original = process.env.PATH;
    process.env.PATH = path.dirname(nodeRealpath);

    try {
      expect(resolveAllowedBinaries([path.basename(nodeRealpath)])).toEqual(
        new Set([nodeRealpath]),
      );
    } finally {
      process.env.PATH = original;
    }
  });

  it("skips and logs an entry that does not resolve, keeping the others", () => {
    const missing = path.join(tmpDir, "no-such-binary");

    expect(
      resolveAllowedBinaries([missing, "sub/relative", process.execPath]),
    ).toEqual(new Set([nodeRealpath]));

    const warnings = warnSpy.mock.calls.flat().join("\n");

    expect(warnings).toContain(missing);
    expect(warnings).toContain("sub/relative");
  });
});
