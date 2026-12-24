// Vault-scoped event client. Single connection per shim instance.
// Multiple consumers attach via subscribe/channel.
// WebSocket is the primary transport; SSE is a downstream-only fallback for
// networks where the WebSocket upgrade is refused. Both sit behind one
// transport interface: { isUpstream(), send(message), close() }.

import { createSseTransport } from "./sse-transport.js";

const RECONNECT_DELAY_MS = 2000;

export function createWsClient() {
  let ws = null;
  let transport = null;
  let sseTransport = null;
  let vaultId = null;
  let reconnectTimer = null;
  let manuallyClosed = false;
  let socketEverOpened = false;
  let usingSse = false;
  let state = "closed"; // "closed" | "connecting" | "open"

  const globalSubs = new Map(); // type -> Set<handler>
  const channelSubs = new Map(); // channelName -> Map<type, Set<handler>>
  const channelSubCount = new Map(); // channelName -> integer
  const stateSubs = new Set(); // handler(state)
  const openSubs = new Set(); // handler() fired on each transport open

  function setState(next) {
    if (state === next) {
      return;
    }

    state = next;

    for (const fn of stateSubs) {
      try {
        fn(state);
      } catch (e) {
        console.error("[ws] state subscriber threw:", e);
      }
    }
  }

  function postRaw(message) {
    if (transport?.isUpstream()) {
      transport.send(JSON.stringify(message));
    }
  }

  function sendSubscribeChannel(name) {
    postRaw({ type: "subscribe-channel", channel: name });
  }

  function sendUnsubscribeChannel(name) {
    postRaw({ type: "unsubscribe-channel", channel: name });
  }

  function dispatch(msg) {
    if (msg.channel) {
      const types = channelSubs.get(msg.channel);
      const handlers = types && types.get(msg.type);

      if (handlers) {
        for (const fn of handlers) {
          try {
            fn(msg);
          } catch (e) {
            console.error(
              `[ws] channel subscriber for ${msg.channel}:${msg.type} threw:`,
              e,
            );
          }
        }
      }

      return;
    }

    const handlers = globalSubs.get(msg.type);

    if (handlers) {
      for (const fn of handlers) {
        try {
          fn(msg);
        } catch (e) {
          console.error(`[ws] subscriber for ${msg.type} threw:`, e);
        }
      }
    }
  }

  function activateTransport(active) {
    transport = active;
    setState("open");

    // Re-establish channel subscriptions on the new connection (WS only;
    // the SSE stream is downstream-only).
    if (transport.isUpstream()) {
      for (const name of channelSubCount.keys()) {
        sendSubscribeChannel(name);
      }
    }

    // Fires on every transport open, including the SSE fallback, so the
    // vault resync that watches onOpen runs for either transport.
    for (const fn of openSubs) {
      try {
        fn();
      } catch (e) {
        console.error("[ws] open subscriber threw:", e);
      }
    }
  }

  function openSse() {
    usingSse = true;
    setState("connecting");

    let sharedDownstream;
    sseTransport = createSseTransport({
      vaultId,
      onOpen: () => activateTransport(sharedDownstream),
      onMessage: dispatch,
      onClose: () => {
        if (usingSse && !manuallyClosed) {
          setState("closed");
        }
      },
    });

    sharedDownstream = {
      isUpstream() {
        return false;
      },
      send() {},
      close() {
        sseTransport?.close();
      },
    };

    sseTransport.start();
  }

  function openSocket() {
    if (ws) {
      return;
    }

    setState("connecting");

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${window.location.host}/ws?vault=${encodeURIComponent(vaultId)}`;

    try {
      ws = new WebSocket(url);
    } catch (e) {
      console.error("[ws] failed to create WebSocket:", e);
      ws = null;
      setState("closed");
      scheduleReconnect();
      return;
    }

    const wsTransport = {
      isUpstream() {
        return true;
      },
      send(payload) {
        ws?.send(payload);
      },
      close() {
        ws?.close();
      },
    };

    ws.onopen = () => {
      console.log("[ws] connected");
      socketEverOpened = true;
      activateTransport(wsTransport);
    };

    ws.onmessage = (event) => {
      let msg;

      try {
        msg = JSON.parse(event.data);
      } catch (e) {
        console.error("[ws] failed to parse message:", e);
        return;
      }

      dispatch(msg);
    };

    ws.onclose = () => {
      ws = null;

      if (transport === wsTransport) {
        transport = null;
      }

      setState("closed");

      if (!manuallyClosed) {
        // A socket that never opened means the upgrade was refused, not a
        // transient drop. Switch to the downstream SSE fallback instead of
        // continuing the WebSocket retry loop.
        if (!socketEverOpened && !usingSse) {
          openSse();
        } else {
          scheduleReconnect();
        }
      }
    };

    ws.onerror = (e) => {
      console.error("[ws] error:", e);
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer || manuallyClosed) {
      return;
    }

    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      console.log("[ws] reconnecting...");
      openSocket();
    }, RECONNECT_DELAY_MS);
  }

  function connect(id) {
    if (!id) {
      console.warn("[ws] no vault id; skipping connect");
      return;
    }

    vaultId = id;
    manuallyClosed = false;
    socketEverOpened = false;
    usingSse = false;
    openSocket();
  }

  function disconnect() {
    manuallyClosed = true;

    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    if (sseTransport) {
      sseTransport.close();
      sseTransport = null;
    }

    if (ws) {
      ws.close();
      ws = null;
    }

    transport = null;
    usingSse = false;
    setState("closed");
  }

  function subscribe(type, handler) {
    if (!globalSubs.has(type)) {
      globalSubs.set(type, new Set());
    }

    globalSubs.get(type).add(handler);

    return () => {
      globalSubs.get(type)?.delete(handler);
    };
  }

  function send(type, payload) {
    postRaw({ type, ...payload });
  }

  function channel(name) {
    return {
      subscribe(type, handler) {
        if (!channelSubs.has(name)) {
          channelSubs.set(name, new Map());
        }

        const types = channelSubs.get(name);

        if (!types.has(type)) {
          types.set(type, new Set());
        }

        types.get(type).add(handler);

        // First subscriber for this channel: upgrade the server-side gate.
        const prevCount = channelSubCount.get(name) || 0;
        channelSubCount.set(name, prevCount + 1);

        if (prevCount === 0) {
          sendSubscribeChannel(name);
        }

        return () => {
          const set = types.get(type);

          if (!set || !set.has(handler)) {
            return;
          }

          set.delete(handler);

          const newCount = (channelSubCount.get(name) || 0) - 1;

          if (newCount <= 0) {
            channelSubCount.delete(name);
            sendUnsubscribeChannel(name);
          } else {
            channelSubCount.set(name, newCount);
          }
        };
      },

      send(type, payload) {
        postRaw({ channel: name, type, ...payload });
      },
    };
  }

  function isOpen() {
    return state === "open";
  }

  function onStateChange(handler) {
    stateSubs.add(handler);

    return () => {
      stateSubs.delete(handler);
    };
  }

  function onOpen(handler) {
    openSubs.add(handler);

    return () => {
      openSubs.delete(handler);
    };
  }

  return {
    connect,
    disconnect,
    subscribe,
    send,
    channel,
    isOpen,
    onStateChange,
    onOpen,
  };
}

// Singleton instance. The shim has one WebSocket per page; consumers all share it.
export const wsClient = createWsClient();
