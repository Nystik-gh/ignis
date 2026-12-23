import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";
import http from "http";

const require = createRequire(import.meta.url);

const express = require("express");
const { createHostAllowlist } = require("@ignis/server-core");
const { createHostGuard } = require("./host-guard");

let server;

afterEach(() => {
  if (server) {
    server.close();
    server = null;
  }

  vi.restoreAllMocks();
});

async function serve(allowedHosts) {
  const app = express();
  const handled = vi.fn();

  app.use(createHostGuard(createHostAllowlist(allowedHosts)));
  app.use(express.json());
  app.all("*", (req, res) => {
    handled(req.method, req.path);
    res.json({ ok: true });
  });

  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  return handled;
}

function request({ method = "GET", path = "/", host, body }) {
  return new Promise((resolve, reject) => {
    const headers = {};

    if (host !== undefined) {
      headers.Host = host;
    }

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const req = http.request(
      { port: server.address().port, host: "127.0.0.1", method, path, headers },
      (res) => {
        let text = "";

        res.on("data", (chunk) => (text += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: JSON.parse(text) }),
        );
      },
    );

    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

describe("createHostGuard", () => {
  it("passes a request for a listed host to the routes", async () => {
    const handled = await serve(["notes.example.com"]);

    const res = await request({ host: "notes.example.com:8080" });

    expect(res).toEqual({ status: 200, body: { ok: true } });
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it("answers 403 for another host on every method, before any route runs", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const handled = await serve(["notes.example.com"]);
    const refused = {
      error: "This host name is not in ALLOWED_HOSTS",
      code: "HOST_NOT_ALLOWED",
    };

    for (const attempt of [
      { method: "GET", path: "/api/vault/list" },
      { method: "POST", path: "/api/fs/writeFile", body: { path: "a.md" } },
      { method: "POST", path: "/api/exec", body: { binary: "git" } },
      { method: "DELETE", path: "/api/vault/remove?vault=a" },
      { method: "GET", path: "/" },
    ]) {
      const res = await request({ ...attempt, host: "evil.example:8080" });

      expect(res).toEqual({ status: 403, body: refused });
    }

    expect(handled).not.toHaveBeenCalled();
  });

  it("answers 403 for the server's own address when it is not listed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const handled = await serve(["notes.example.com"]);

    const res = await request({});

    expect(res.status).toBe(403);
    expect(handled).not.toHaveBeenCalled();
  });

  it("logs a refused host once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await serve(["notes.example.com"]);
    await request({ host: "evil.example:8080" });
    await request({ host: "evil.example:8080" });
    await request({ host: "other.example" });

    expect(warn.mock.calls.map((call) => call[0])).toEqual([
      '[ignis] Refused a request for host "evil.example:8080", which is not in ALLOWED_HOSTS',
      '[ignis] Refused a request for host "other.example", which is not in ALLOWED_HOSTS',
    ]);
  });

  it("does not log a refused host that holds other characters", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await serve(["notes.example.com"]);

    const res = await request({ host: "evil.example [ignis] Server running" });

    expect(res.status).toBe(403);
    expect(warn).not.toHaveBeenCalled();
  });

  it("stops logging after 100 different hosts", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await serve(["notes.example.com"]);

    for (let i = 0; i < 105; i++) {
      await request({ host: `host-${i}.example` });
    }

    expect(warn).toHaveBeenCalledTimes(100);
  });
});
