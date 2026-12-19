import { describe, expect, it } from "vitest";
import { pathShim } from "./path.js";
import { win32 } from "./path-win32.js";

describe("win32 isAbsolute", () => {
  it.each([
    ["C:\\notes\\a.md", true],
    ["c:/notes/a.md", true],
    ["\\\\server\\share\\a.md", true],
    ["\\notes", true],
    ["/vault/a.md", true],
    ["C:", false],
    ["C:notes", false],
    ["notes\\a.md", false],
    ["notes/a.md", false],
    ["", false],
  ])("%j is %s", (path, expected) => {
    expect(win32.isAbsolute(path)).toBe(expected);
  });
});

describe("win32 normalize and join", () => {
  it("collapses dot segments and converts forward slashes", () => {
    expect(win32.normalize("C:/notes/./sub/../a.md")).toBe("C:\\notes\\a.md");
  });

  it("keeps a trailing separator", () => {
    expect(win32.normalize("C:\\notes\\\\sub\\")).toBe("C:\\notes\\sub\\");
  });

  it("joins segments with a backslash", () => {
    expect(win32.join("C:\\notes", "sub", "..", "a.md")).toBe(
      "C:\\notes\\a.md",
    );
  });

  it("joins a UNC root from separate segments", () => {
    expect(win32.join("\\\\server", "share", "a.md")).toBe(
      "\\\\server\\share\\a.md",
    );
  });
});

describe("win32 resolve and relative", () => {
  it("resolves against the last absolute path", () => {
    expect(win32.resolve("C:\\notes", "D:\\other", "a.md")).toBe(
      "D:\\other\\a.md",
    );
  });

  it("resolves a relative path against the working directory", () => {
    expect(win32.resolve("notes", "a.md")).toBe("\\notes\\a.md");
  });

  it("resolves a drive without a path to the root of the drive", () => {
    expect(win32.resolve("C:")).toBe("C:\\");
  });

  it("compares drive letters without case", () => {
    expect(win32.relative("C:\\notes\\sub", "c:\\notes\\a.md")).toBe(
      "..\\a.md",
    );
  });

  it("returns the target when the drives differ", () => {
    expect(win32.relative("C:\\notes", "D:\\other")).toBe("D:\\other");
  });
});

describe("win32 path parts", () => {
  it("splits a path on either separator", () => {
    expect(win32.dirname("C:\\notes/sub\\a.md")).toBe("C:\\notes/sub");
    expect(win32.basename("C:\\notes/sub\\a.md")).toBe("a.md");
    expect(win32.basename("C:\\notes\\a.md", ".md")).toBe("a");
    expect(win32.extname("C:\\notes\\a.tar.gz")).toBe(".gz");
  });

  it("keeps the drive root as the directory of a top-level file", () => {
    expect(win32.dirname("C:\\a.md")).toBe("C:\\");
  });

  it("parses a path into its parts", () => {
    expect(win32.parse("C:\\notes\\a.md")).toEqual({
      root: "C:\\",
      dir: "C:\\notes",
      base: "a.md",
      ext: ".md",
      name: "a",
    });
  });

  it("parses a UNC path with the share as root", () => {
    expect(win32.parse("\\\\server\\share\\a.md").root).toBe(
      "\\\\server\\share\\",
    );
  });

  it("formats parts back into a path", () => {
    expect(win32.format({ dir: "C:\\notes", name: "a", ext: "md" })).toBe(
      "C:\\notes\\a.md",
    );
  });
});

describe("win32 toNamespacedPath", () => {
  it("prefixes a drive path", () => {
    expect(win32.toNamespacedPath("C:\\notes\\a.md")).toBe(
      "\\\\?\\C:\\notes\\a.md",
    );
  });

  it("prefixes a UNC path", () => {
    expect(win32.toNamespacedPath("\\\\server\\share\\a.md")).toBe(
      "\\\\?\\UNC\\server\\share\\a.md",
    );
  });
});

describe("win32 argument validation", () => {
  it.each(["isAbsolute", "normalize", "dirname", "basename", "parse", "join"])(
    "%s rejects a path that is not a string",
    (name) => {
      expect(() => win32[name](5)).toThrowError(
        expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
      );
    },
  );
});

describe("path module layout", () => {
  it("exposes win32 on the module and on posix", () => {
    expect(pathShim.win32).toBe(win32);
    expect(pathShim.posix.win32).toBe(win32);
  });

  it("exposes posix and itself on win32", () => {
    expect(win32.posix).toBe(pathShim.posix);
    expect(win32.win32).toBe(win32);
    expect(pathShim.posix.posix).toBe(pathShim.posix);
  });

  it("has the win32 separator and delimiter", () => {
    expect(win32.sep).toBe("\\");
    expect(win32.delimiter).toBe(";");
  });
});
