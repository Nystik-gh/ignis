import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

const express = require("express");
const { createRouter } = require("./async-router");
const { errorHandler } = require("./error-handler");

let server;

afterEach(() => {
  if (server) {
    server.close();
    server = null;
  }

  vi.restoreAllMocks();
});

async function serve(router) {
  const app = express();

  app.use("/r", router);
  app.use(errorHandler);

  server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  return `http://127.0.0.1:${server.address().port}/r`;
}

describe("createRouter", () => {
  it("answers 500 when an async handler rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const unhandled = vi.fn();
    const router = createRouter();

    process.once("unhandledRejection", unhandled);
    router.get("/rejects", async () => {
      throw Object.assign(new Error("boom"), { code: "EBOOM" });
    });

    const res = await fetch(`${await serve(router)}/rejects`);

    process.removeListener("unhandledRejection", unhandled);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "EBOOM", code: "EBOOM" });
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("answers 500 when an async handler in a list rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const router = createRouter();

    router.post(
      "/list",
      (req, res, next) => next(),
      async () => {
        throw new Error("second handler");
      },
    );

    const res = await fetch(`${await serve(router)}/list`, { method: "POST" });

    expect(res.status).toBe(500);
  });

  it("leaves a handler that answers untouched", async () => {
    const router = createRouter();

    router.get("/ok", async (req, res) => {
      res.json({ ok: true });
    });
    router.delete("/sync", (req, res) => {
      res.json({ deleted: true });
    });

    const base = await serve(router);

    expect(await (await fetch(`${base}/ok`)).json()).toEqual({ ok: true });
    expect(
      await (await fetch(`${base}/sync`, { method: "DELETE" })).json(),
    ).toEqual({ deleted: true });
  });
});
