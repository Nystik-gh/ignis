import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);
const { resolveBinary } = require("./resolve-binary.js");

const isWin32 = process.platform === "win32";

let tmpDir;

beforeEach(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "resolve-binary-"));
});

afterEach(async () => {
  await fs.promises.rm(tmpDir, { recursive: true, force: true });
});

function writeIn(dir, name, mode) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, "#!/bin/sh\n", { mode });
  return file;
}

describe.skipIf(isWin32)("resolveBinary", () => {
  it("resolves a bare name to the first executable file on PATH", () => {
    const first = path.join(tmpDir, "first");
    const second = path.join(tmpDir, "second");
    fs.mkdirSync(first);
    fs.mkdirSync(second);
    writeIn(first, "tool", 0o644);
    const tool = writeIn(second, "tool", 0o755);

    expect(
      resolveBinary("tool", { PATH: [first, second].join(path.delimiter) }),
    ).toBe(fs.realpathSync(tool));
  });

  it("refuses an absolute path to a file without the execute bit", () => {
    const file = writeIn(tmpDir, "plain", 0o644);

    expect(() => resolveBinary(file, {})).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("resolves a symlink to its target's realpath", () => {
    const target = writeIn(tmpDir, "target", 0o755);
    const link = path.join(tmpDir, "link");
    fs.symlinkSync(target, link);

    expect(resolveBinary(link, {})).toBe(fs.realpathSync(target));
  });
});
