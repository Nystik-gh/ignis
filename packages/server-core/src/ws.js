const { WebSocketServer } = require("ws");
const url = require("url");
const watcher = require("./watcher");

// Null / undefined / empty array means no Origin check.
function toOriginSet(list) {
  return Array.isArray(list) && list.length > 0 ? new Set(list) : null;
}

const HEARTBEAT_INTERVAL_MS = 30000;
const SSE_HEARTBEAT_INTERVAL_MS = 25000;

// Pings each live client every sweep so the connection stays warm through idle-timeout proxies.
// A client that did not pong since the previous sweep is treated as dead and terminated.
function heartbeatSweep(clients) {
  for (const ws of clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }

    ws.isAlive = false;
    ws.ping();
  }
}

function refuse(ws, code, reason) {
  // A refused socket can still receive frames, so needs an error handler.
  ws.on("error", () => {});
  ws.close(code, reason);
}

// Shared transport interface:
//   { isOpen(), send(payload), close(code, reason) }
// WebSocket and SSE both register through attachTransport(), so broadcasts,
// watcher listeners, channel subscriptions, and cleanup live in one place.
function setupWebSocket(server, opts = {}) {
  const { getVaultPath, originAllowlist, hostAllowlist } = opts;

  if (typeof getVaultPath !== "function") {
    throw new Error("setupWebSocket: opts.getVaultPath is required");
  }

  const originSet = toOriginSet(originAllowlist);

  const wss = new WebSocketServer({ server, path: "/ws" });

  // Global message handlers: type -> handler(msg, transport).
  wss.messageHandlers = new Map();

  // Channel-scoped message handlers: channel -> Map<type, handler>.
  const channelHandlers = new Map();

  // Connected transports per vault, for outbound broadcasts.
  const clientsByVault = new Map();

  // SSE transports kept for shutdown; WebSocket clients are on wss.clients.
  const sseTransports = new Set();

  // Per-transport channel subscriptions, populated by inbound subscribe-channel messages.
  // The broadcast layer uses this to gate channel-scoped broadcasts to only the transports that asked for them.
  const channelSubsByTransport = new WeakMap();

  function clientHasChannel(transport, channelName) {
    return channelSubsByTransport.get(transport)?.has(channelName) === true;
  }

  function addClientChannel(transport, channelName) {
    let set = channelSubsByTransport.get(transport);

    if (!set) {
      set = new Set();
      channelSubsByTransport.set(transport, set);
    }

    set.add(channelName);
  }

  function removeClientChannel(transport, channelName) {
    channelSubsByTransport.get(transport)?.delete(channelName);
  }

  // Registers a transport on a vault and returns a detach function.
  function attachTransport(vaultId, transport) {
    if (!clientsByVault.has(vaultId)) {
      clientsByVault.set(vaultId, new Set());
    }

    const clients = clientsByVault.get(vaultId);
    clients.add(transport);

    const vaultPath = getVaultPath(vaultId);
    watcher.startWatching(vaultId, vaultPath);

    // Per-transport listener that forwards file events.
    const listener = (event) => {
      if (transport.isOpen()) {
        transport.send(JSON.stringify(event));
      }
    };

    watcher.addListener(vaultId, listener);

    return function detach() {
      try {
        watcher.removeListener(vaultId, listener);
      } catch {
        // Watcher already gone.
      }

      const set = clientsByVault.get(vaultId);

      if (set) {
        set.delete(transport);

        if (set.size === 0) {
          clientsByVault.delete(vaultId);
        }
      }

      channelSubsByTransport.delete(transport);
    };
  }

  function isAuthorized(req, { strictOrigin = false } = {}) {
    if (hostAllowlist && !hostAllowlist.allows(req.headers.host)) {
      return false;
    }

    if (originSet) {
      const origin = req.headers.origin;

      if (strictOrigin) {
        if (!origin || !originSet.has(origin)) {
          return false;
        }
      } else if (origin) {
        // Same-origin EventSource GETs may omit Origin; validate when present.
        if (!originSet.has(origin)) {
          return false;
        }
      } else {
        const fetchSite = req.headers["sec-fetch-site"];

        if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
          return false;
        }
      }
    }

    return true;
  }

  function dispatchIncoming(msg, transport) {
    if (msg === null || typeof msg !== "object") {
      return;
    }

    // Built-in channel-subscription tracking. Plugins don't register handlers for these types.
    if (msg.type === "subscribe-channel" && typeof msg.channel === "string") {
      addClientChannel(transport, msg.channel);
      return;
    }

    if (
      msg.type === "unsubscribe-channel" &&
      typeof msg.channel === "string"
    ) {
      removeClientChannel(transport, msg.channel);
      return;
    }

    try {
      if (msg.channel) {
        const handler = channelHandlers.get(msg.channel)?.get(msg.type);

        if (handler) {
          handler(msg, transport);
        }
      } else {
        const handler = wss.messageHandlers.get(msg.type);

        if (handler) {
          handler(msg, transport);
        }
      }
    } catch (e) {
      console.warn(
        `[ws] handler for ${msg.channel ? msg.channel + ":" : ""}${msg.type} threw:`,
        e.message,
      );
    }
  }

  wss.broadcastToVault = function (vaultId, message) {
    const clients = clientsByVault.get(vaultId);

    if (!clients) {
      return;
    }

    const payload = JSON.stringify(message);

    for (const transport of clients) {
      if (transport.isOpen()) {
        transport.send(payload);
      }
    }
  };

  wss.closeVaultSockets = function (vaultId) {
    const clients = clientsByVault.get(vaultId);

    if (!clients) {
      return;
    }

    for (const transport of Array.from(clients)) {
      transport.close(4002, "Vault changed");
    }
  };

  wss.channel = function (name) {
    return {
      on(type, handler) {
        if (!channelHandlers.has(name)) {
          channelHandlers.set(name, new Map());
        }

        channelHandlers.get(name).set(type, handler);
      },

      off(type) {
        channelHandlers.get(name)?.delete(type);
      },

      // Sends a channel-scoped message only to transports that subscribed to this channel.
      broadcastToVault(vaultId, message) {
        const clients = clientsByVault.get(vaultId);

        if (!clients) {
          return;
        }

        const payload = JSON.stringify({ channel: name, ...message });

        for (const transport of clients) {
          if (!transport.isOpen()) {
            continue;
          }

          if (!clientHasChannel(transport, name)) {
            continue;
          }

          transport.send(payload);
        }
      },
    };
  };

  // Downstream-only SSE transport for networks that reject `Upgrade: websocket`.
  // Shares attachTransport() and the broadcast paths with WebSocket.
  wss.attachSse = function attachSse(req, res) {
    if (!isAuthorized(req)) {
      res.statusCode = 403;
      res.end("Forbidden");
      return null;
    }

    const params = new url.URL(req.url, "http://localhost").searchParams;
    const vaultId = params.get("vault");

    if (!vaultId || !getVaultPath(vaultId)) {
      res.statusCode = 404;
      res.end("Invalid or missing vault ID");
      return null;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    });

    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    function sseWrite(payload) {
      try {
        const body =
          typeof payload === "string" ? payload : JSON.stringify(payload);

        res.write(`data: ${body}\n\n`);
      } catch {
        // Client vanished mid-write; the close handler does the cleanup.
      }
    }

    const transport = {
      isOpen() {
        return !res.writableEnded && !res.destroyed;
      },
      send: sseWrite,
      close() {
        try {
          res.end();
        } catch {
          // Already closed.
        }
      },
    };

    const detach = attachTransport(vaultId, transport);
    sseTransports.add(transport);

    // The stream is downstream-only, so the client cannot send subscribe-channel.
    // Subscribe it to all known channels so channel-scoped broadcasts still reach it.
    for (const name of channelHandlers.keys()) {
      addClientChannel(transport, name);
    }

    // Comment frames open the stream immediately and keep intermediaries from
    // reaping an idle connection.
    res.write(": connected\n\n");

    const heartbeat = setInterval(() => {
      try {
        res.write(": hb\n\n");
      } catch {
        // Ignored; close handler stops the timer.
      }
    }, SSE_HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) {
        return;
      }

      cleaned = true;
      clearInterval(heartbeat);
      detach();
      sseTransports.delete(transport);
      transport.close();
    };

    req.on("close", cleanup);
    res.on("close", cleanup);

    console.log(`[sse] Client connected to vault: ${vaultId}`);

    return transport;
  };

  wss.on("connection", (ws, req) => {
    if (!isAuthorized(req, { strictOrigin: true })) {
      refuse(ws, 4003, "Host or Origin not allowed");
      return;
    }

    const params = new url.URL(req.url, "http://localhost").searchParams;
    const vaultId = params.get("vault");

    if (!vaultId || !getVaultPath(vaultId)) {
      refuse(ws, 4001, "Invalid or missing vault ID");
      return;
    }

    console.log(`[ws] Client connected to vault: ${vaultId}`);

    // isAlive is reset by each pong; the heartbeat sweep terminates sockets that miss one.
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });

    const transport = {
      isOpen() {
        return ws.readyState === ws.OPEN;
      },
      send(payload) {
        ws.send(payload);
      },
      close(code, reason) {
        ws.close(code, reason);
      },
    };

    const detach = attachTransport(vaultId, transport);

    // Dispatch incoming messages to registered handlers.
    ws.on("message", (data) => {
      let msg;

      try {
        msg = JSON.parse(data);
      } catch (e) {
        console.warn("[ws] failed to parse incoming message:", e.message);
        return;
      }

      dispatchIncoming(msg, transport);
    });

    ws.on("error", (e) => {
      console.warn(`[ws] Socket error on vault "${vaultId}":`, e.message);
    });

    ws.on("close", () => {
      console.log(`[ws] Client disconnected from vault: ${vaultId}`);
      detach();
    });
  });

  // Heartbeat keeps sockets alive through idle-timeout proxies, and terminates any that stop responding.
  const heartbeat = setInterval(
    () => heartbeatSweep(wss.clients),
    HEARTBEAT_INTERVAL_MS,
  );
  heartbeat.unref?.();

  wss.on("close", () => {
    clearInterval(heartbeat);
    for (const transport of sseTransports) {
      transport.close();
    }
  });

  return wss;
}

module.exports = { setupWebSocket, heartbeatSweep };
