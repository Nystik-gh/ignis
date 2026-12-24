// Downstream-only SSE transport with one long-lived connection per origin + vault.
// HTTP/1.1 caps concurrent connections per origin (typically 6). If every tab
// opened its own event stream, a few tabs would starve ordinary API requests.
// A leader tab owns the EventSource and relays events to follower tabs over
// BroadcastChannel; a lease in localStorage handles leader failover.

const LEADER_KEY_PREFIX = "ignis:sse-leader:";
const CHANNEL_NAME = "ignis:sse";
const LEASE_MS = 5000;
const RENEW_MS = 1500;
const CLAIM_RETRY_MS = 2500;

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

export function createSseTransport({ vaultId, onOpen, onMessage, onClose } = {}) {
  const id = makeId();
  const leaderKey = `${LEADER_KEY_PREFIX}${vaultId}`;
  let closed = false;
  let leader = false;
  let source = null;
  let renewTimer = null;
  let claimTimer = null;
  let channel = null;
  let storage = null;

  try {
    storage = globalThis.localStorage ?? null;
  } catch {
    storage = null;
  }

  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch {
    channel = null;
  }

  function post(message) {
    channel?.postMessage({ ...message, from: id, vaultId });
  }

  function readLeader() {
    if (!storage) {
      return null;
    }

    try {
      const raw = storage.getItem(leaderKey);
      const entry = raw ? JSON.parse(raw) : null;

      if (
        !entry ||
        typeof entry.id !== "string" ||
        typeof entry.ts !== "number" ||
        Date.now() - entry.ts > LEASE_MS
      ) {
        return null;
      }

      return entry;
    } catch {
      return null;
    }
  }

  function writeLeader() {
    if (!storage) {
      return false;
    }

    try {
      storage.setItem(leaderKey, JSON.stringify({ id, ts: Date.now() }));
      return true;
    } catch {
      return false;
    }
  }

  function clearLeaderIfMine() {
    const current = readLeader();

    if (current && current.id === id) {
      try {
        storage.removeItem(leaderKey);
      } catch {
        // Storage may be unavailable during unload.
      }
    }
  }

  function deliver(data) {
    let msg;

    try {
      msg = JSON.parse(data);
    } catch (e) {
      console.error("[sse] failed to parse message:", e);
      return;
    }

    onMessage?.(msg);
  }

  function stopClaiming() {
    if (claimTimer) {
      clearInterval(claimTimer);
      claimTimer = null;
    }
  }

  function startClaiming() {
    if (closed || leader || claimTimer || !storage) {
      return;
    }

    claimTimer = setInterval(() => {
      if (!readLeader()) {
        stopClaiming();
        becomeLeader();
      }
    }, CLAIM_RETRY_MS);
  }

  function closeSource() {
    if (source) {
      source.close();
      source = null;
    }
  }

  function stepDown() {
    if (!leader) {
      return;
    }

    leader = false;
    clearInterval(renewTimer);
    renewTimer = null;
    closeSource();
    startClaiming();
  }

  function becomeLeader() {
    if (closed) {
      return;
    }

    leader = true;
    stopClaiming();
    writeLeader();
    post({ type: "leader" });

    clearInterval(renewTimer);
    renewTimer = setInterval(() => {
      if (!storage) {
        return;
      }

      const current = readLeader();

      if (!current || current.id !== id) {
        stepDown();
        return;
      }

      writeLeader();
    }, RENEW_MS);

    const url = `/api/events?vault=${encodeURIComponent(vaultId)}`;
    source = new EventSource(url);

    source.onopen = () => {
      if (!leader) {
        return;
      }

      console.log("[sse] connected");
      onOpen?.();
      post({ type: "open" });
    };

    source.onmessage = (event) => {
      if (!leader) {
        return;
      }

      deliver(event.data);
      post({ type: "event", data: event.data });
    };

    source.onerror = () => {
      if (!leader) {
        return;
      }

      onClose?.();
      post({ type: "close" });
    };
  }

  function onChannelMessage(event) {
    if (closed) {
      return;
    }

    const msg = event.data;

    if (!msg || msg.from === id || msg.vaultId !== vaultId) {
      return;
    }

    if (msg.type === "leader" || msg.type === "release") {
      if (!leader && !readLeader()) {
        stopClaiming();
        becomeLeader();
      }

      return;
    }

    if (leader) {
      return;
    }

    if (msg.type === "open") {
      onOpen?.();
    } else if (msg.type === "event") {
      deliver(msg.data);
    } else if (msg.type === "close") {
      onClose?.();
    }
  }

  function start() {
    if (channel) {
      channel.onmessage = onChannelMessage;
    }

    const current = readLeader();

    if (current && current.id !== id) {
      startClaiming();
    } else {
      becomeLeader();
    }

    globalThis.addEventListener?.("pagehide", stop);
  }

  function stop() {
    if (closed) {
      return;
    }

    closed = true;
    clearInterval(renewTimer);
    renewTimer = null;
    stopClaiming();
    closeSource();
    globalThis.removeEventListener?.("pagehide", stop);

    if (leader) {
      clearLeaderIfMine();
      post({ type: "release" });
      leader = false;
    }

    channel?.close();
    channel = null;
  }

  return {
    // Downstream-only: upstream messages are a no-op until the maintainer
    // decides how SSE should carry them.
    isUpstream() {
      return false;
    },
    start,
    close: stop,
  };
}
