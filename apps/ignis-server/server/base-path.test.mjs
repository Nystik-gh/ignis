import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const config = require("./config");
const { withBasePath } = require("./base-path.js");
const originalBasePath = config.basePath;

beforeEach(() => {
  config.basePath = "";
});

afterEach(() => {
  config.basePath = originalBasePath;
});

describe("withBasePath", () => {
  it("prefixes root-relative paths with the configured base path", () => {
    config.basePath = "/ignis";

    expect(withBasePath("/api/fs")).toBe("/ignis/api/fs");
    expect(withBasePath("app.js")).toBe("/ignis/app.js");
  });

  it("leaves paths unchanged at the root", () => {
    expect(withBasePath("/api/fs")).toBe("/api/fs");
    expect(withBasePath("app.js")).toBe("app.js");
  });
});
