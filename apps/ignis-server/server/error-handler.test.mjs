import { describe, it, expect, vi, afterAll } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

const express = require("express");
const { errorHandler } = require("./error-handler");

const SERVER_PATH = "/app/apps/ignis-server/server/index.js";

let server;

afterAll(() => {
  if (server) {
    server.close();
  }
});

describe("a route that throws", () => {
  it("answers the sanitized error without a stack trace or path", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const app = express();
    app.get("/throws", (req, res) => {
      res.set("Content-Type", "text/html; charset=utf-8");
      throw Object.assign(new Error(`ENOENT: open '${SERVER_PATH}'`), {
        code: "ENOENT",
      });
    });
    app.use(errorHandler);

    server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });

    const res = await fetch(`http://127.0.0.1:${server.address().port}/throws`);
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(JSON.parse(text)).toEqual({ error: "ENOENT", code: "ENOENT" });
    expect(text).not.toContain(SERVER_PATH);
  });
});
