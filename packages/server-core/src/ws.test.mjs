import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createRequire } from "module";
import http from "http";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);
const { setupWebSocket, heartbeatSweep } = require("./ws.js");
const { createHostAllowlist } = require("./host-allowlist.js");
const { WebSocket } = require("ws");
const watcher = require("./watcher.js");

function fakeSocket(isAlive) {
  return { isAlive, ping: vi.fn(), terminate: vi.fn() };
}

describe("ws heartbeat sweep", () => {
  it("terminates a socket that has not ponged since the last sweep", () => {
    const dead = fakeSocket(false);

    heartbeatSweep([dead]);

    expect(dead.terminate).toHaveBeenCalledTimes(1);
    expect(dead.ping).not.toHaveBeenCalled();
  });

  it("pings a live socket and marks it pending until its next pong", () => {
    const alive = fakeSocket(true);

    heartbeatSweep([alive]);

    expect(alive.ping).toHaveBeenCalledTimes(1);
    expect(alive.terminate).not.toHaveBeenCalled();
    expect(alive.isAlive).toBe(false);
  });

  it("terminates the dead and pings the live in the same sweep", () => {
    const dead = fakeSocket(false);
    const alive = fakeSocket(true);

    heartbeatSweep(new Set([dead, alive]));

    expect(dead.terminate).toHaveBeenCalledTimes(1);
    expect(dead.ping).not.toHaveBeenCalled();
    expect(alive.ping).toHaveBeenCalledTimes(1);
    expect(alive.terminate).not.toHaveBeenCalled();
    expect(alive.isAlive).toBe(false);
  });
});

describe("closeVaultSockets", () => {
  let server;
  let wss;
  let base;
  let tmpDir;

  function connect(vaultId) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${base}/ws?vault=${vaultId}`);

      ws.on("open", () => resolve(ws));
      ws.on("error", reject);
    });
  }

  function closeCode(ws) {
    return new Promise((resolve) => ws.on("close", (code) => resolve(code)));
  }

  beforeAll(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ws-test-"));

    for (const name of ["vault-a", "vault-b"]) {
      await fs.promises.mkdir(path.join(tmpDir, name));
    }

    server = http.createServer();
    wss = setupWebSocket(server, {
      getVaultPath: (vaultId) => {
        const vaultPath = path.join(tmpDir, vaultId);

        return fs.existsSync(vaultPath) ? vaultPath : null;
      },
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `ws://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await watcher._reset();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it("closes every client of the vault and leaves other vaults connected", async () => {
    const a1 = await connect("vault-a");
    const a2 = await connect("vault-a");
    const b1 = await connect("vault-b");

    const closed = Promise.all([closeCode(a1), closeCode(a2)]);

    wss.closeVaultSockets("vault-a");

    expect(await closed).toEqual([4002, 4002]);
    expect(b1.readyState).toBe(WebSocket.OPEN);

    const bClosed = closeCode(b1);
    b1.close();
    await bClosed;
  });

  it("does nothing for a vault with no clients", () => {
    expect(() => wss.closeVaultSockets("vault-never-connected")).not.toThrow();
  });

  it("ignores a message that is not an object", async () => {
    const ws = await connect("vault-a");
    const ponged = new Promise((resolve) => ws.on("pong", resolve));

    ws.send("null");
    ws.ping();
    await ponged;

    expect(ws.readyState).toBe(WebSocket.OPEN);

    const closed = closeCode(ws);
    ws.close();
    await closed;
  });

  it("survives a refused client sending an invalid frame", async () => {
    const refused = new WebSocket(`${base}/ws?vault=missing`);
    const refusedClosed = closeCode(refused);

    refused.on("open", () =>
      refused._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff])),
    );
    await refusedClosed;

    const fresh = await connect("vault-a");

    expect(fresh.readyState).toBe(WebSocket.OPEN);

    const freshClosed = closeCode(fresh);
    fresh.close();
    await freshClosed;
  });

  it("survives a client sending an invalid frame", async () => {
    const bad = await connect("vault-a");
    const badClosed = closeCode(bad);

    bad._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff]));
    await badClosed;

    const fresh = await connect("vault-a");

    expect(fresh.readyState).toBe(WebSocket.OPEN);

    const freshClosed = closeCode(fresh);
    fresh.close();
    await freshClosed;
  });
});

describe("host allowlist", () => {
  let server;
  let wss;
  let port;
  let tmpDir;

  function connect(host) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?vault=vault-a`, {
        headers: { Host: host },
      });

      ws.on("open", () => resolve(ws));
      ws.on("error", reject);
    });
  }

  function closeCode(ws) {
    return new Promise((resolve) => ws.on("close", (code) => resolve(code)));
  }

  beforeAll(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ws-host-"));
    await fs.promises.mkdir(path.join(tmpDir, "vault-a"));

    server = http.createServer();
    wss = setupWebSocket(server, {
      getVaultPath: (vaultId) => path.join(tmpDir, vaultId),
      hostAllowlist: createHostAllowlist(["notes.example.com"]),
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  afterAll(async () => {
    await watcher._reset();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it("closes a connection for a host that is not listed", async () => {
    const ws = await connect("evil.example:8080");

    expect(await closeCode(ws)).toBe(4003);
  });

  it("keeps a connection for a listed host", async () => {
    const ws = await connect("notes.example.com:8080");

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(ws.readyState).toBe(WebSocket.OPEN);

    const closed = closeCode(ws);

    ws.close();
    await closed;
  });
});

describe("SSE fallback transport", () => {
  let server;
  let wss;
  let port;
  let tmpDir;
  const streams = [];

  function openSse(path, headers = {}) {
    return new Promise((resolve, reject) => {
      const req = http.get(
        { host: "127.0.0.1", port, path, headers },
        (res) => {
          let buffer = "";
          const waiters = [];

          const check = () => {
            for (let i = waiters.length - 1; i >= 0; i--) {
              if (buffer.includes(waiters[i].needle)) {
                waiters[i].resolve();
                waiters.splice(i, 1);
              }
            }
          };

          res.on("data", (chunk) => {
            buffer += chunk.toString();
            check();
          });

          const handle = {
            res,
            req,
            get buffer() {
              return buffer;
            },
            waitFor(needle) {
              if (buffer.includes(needle)) {
                return Promise.resolve();
              }

              return new Promise((done, fail) => {
                const timer = setTimeout(
                  () => fail(new Error(`SSE did not receive ${needle}`)),
                  2000,
                );
                waiters.push({
                  needle,
                  resolve: () => {
                    clearTimeout(timer);
                    done();
                  },
                });
              });
            },
          };

          streams.push(handle);
          resolve(handle);
        },
      );

      req.on("error", reject);
    });
  }

  function connectWs(vaultId) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?vault=${vaultId}`);
      ws.on("open", () => resolve(ws));
      ws.on("error", reject);
    });
  }

  beforeAll(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "sse-test-"));
    await fs.promises.mkdir(path.join(tmpDir, "vault-a"));

    server = http.createServer((req, res) => {
      if (req.url.startsWith("/api/events")) {
        wss.attachSse(req, res);
        return;
      }

      res.statusCode = 404;
      res.end();
    });

    wss = setupWebSocket(server, {
      getVaultPath: (vaultId) => {
        const vaultPath = path.join(tmpDir, vaultId);

        return fs.existsSync(vaultPath) ? vaultPath : null;
      },
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  afterAll(async () => {
    for (const stream of streams) {
      stream.req.destroy();
    }

    await watcher._reset();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it("opens a downstream-only stream with anti-buffering headers", async () => {
    const stream = await openSse("/api/events?vault=vault-a");

    expect(stream.res.statusCode).toBe(200);
    expect(stream.res.headers["content-type"]).toContain("text/event-stream");
    expect(stream.res.headers["x-accel-buffering"]).toBe("no");
    await stream.waitFor(": connected");
    stream.req.destroy();
  });

  it("shares the broadcast path with WebSocket clients", async () => {
    const sse = await openSse("/api/events?vault=vault-a");
    const ws = await connectWs("vault-a");
    await sse.waitFor(": connected");

    const payload = '{"type":"created","path":"note.md"}';
    const wsReceived = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("ws missed broadcast")), 2000);
      ws.on("message", (data) => {
        if (data.toString() === payload) {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    wss.broadcastToVault("vault-a", { type: "created", path: "note.md" });

    await Promise.all([sse.waitFor(`data: ${payload}`), wsReceived]);

    ws.close();
    sse.req.destroy();
  });

  it("delivers channel-scoped broadcasts to SSE without upstream messages", async () => {
    wss.channel("metadata").on("revision", () => {});

    const sse = await openSse("/api/events?vault=vault-a");
    await sse.waitFor(": connected");

    wss.channel("metadata").broadcastToVault("vault-a", {
      type: "revision",
      etag: '"a-1"',
    });

    await sse.waitFor('"channel":"metadata","type":"revision"');
    sse.req.destroy();
  });

  it("closes SSE streams along with sockets on vault change", async () => {
    const sse = await openSse("/api/events?vault=vault-a");
    await sse.waitFor(": connected");

    const ended = new Promise((resolve) => sse.res.on("end", resolve));
    wss.closeVaultSockets("vault-a");
    await ended;
  });

  it("rejects unknown vaults and disallowed hosts", async () => {
    const missing = await openSse("/api/events?vault=nope");

    expect(missing.res.statusCode).toBe(404);
    missing.req.destroy();
  });

  it("applies the host allowlist to SSE", async () => {
    const hostServer = http.createServer((req, res) => {
      if (req.url.startsWith("/api/events")) {
        hostWss.attachSse(req, res);
        return;
      }

      res.statusCode = 404;
      res.end();
    });
    const hostWss = setupWebSocket(hostServer, {
      getVaultPath: (vaultId) => path.join(tmpDir, vaultId),
      hostAllowlist: createHostAllowlist(["notes.example.com"]),
    });

    await new Promise((resolve) => hostServer.listen(0, "127.0.0.1", resolve));
    const hostPort = hostServer.address().port;

    const status = await new Promise((resolve, reject) => {
      http
        .get(
          {
            host: "127.0.0.1",
            port: hostPort,
            path: "/api/events?vault=vault-a",
            headers: { Host: "evil.example:8080" },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        )
        .on("error", reject);
    });

    expect(status).toBe(403);

    hostWss.close();
    await new Promise((resolve) => hostServer.close(resolve));
  });
});
