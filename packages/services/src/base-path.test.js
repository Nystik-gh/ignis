import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { withBasePath } from "./base-path.js";

beforeEach(() => {
  globalThis.window = {};
});

afterEach(() => {
  delete globalThis.window;
});

describe("base path", () => {
  it("leaves paths alone at the root", () => {
    expect(withBasePath("/api/fs")).toBe("/api/fs");
    expect(withBasePath("favicon.png")).toBe("favicon.png");
  });

  it("prefixes root-relative paths with the configured base path", () => {
    window.__ignisBasePath = "/ignis";

    expect(withBasePath("/api/fs")).toBe("/ignis/api/fs");
    expect(withBasePath("/")).toBe("/ignis/");
    expect(withBasePath("api/fs")).toBe("/ignis/api/fs");
  });
});
