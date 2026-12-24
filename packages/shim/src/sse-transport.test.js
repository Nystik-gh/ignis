import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSseTransport } from "./sse-transport.js";

let sources;
let channels;

beforeEach(() => {
  sources = [];
  channels = new Map();

  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.closed = false;
      sources.push(this);
    }
    close() {
      this.closed = true;
    }
  }

  const store = new Map();

  globalThis.EventSource = FakeEventSource;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.BroadcastChannel = class {
    constructor(name) {
      this.name = name;
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
    }
    postMessage(data) {
      for (const peer of channels.get(this.name)) {
        if (peer !== this) peer.onmessage?.({ data });
      }
    }
    close() {
      channels.get(this.name)?.delete(this);
    }
  };

  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  delete globalThis.EventSource;
  delete globalThis.localStorage;
  delete globalThis.BroadcastChannel;
});

describe("sse-transport leader coordination", () => {
  it("uses one stream per vault and relays events to follower tabs", () => {
    const leaderOnOpen = vi.fn();
    const leaderOnMessage = vi.fn();
    const followerOnOpen = vi.fn();
    const followerOnMessage = vi.fn();

    const first = createSseTransport({
      vaultId: "v1",
      onOpen: leaderOnOpen,
      onMessage: leaderOnMessage,
    });
    first.start();

    const second = createSseTransport({
      vaultId: "v1",
      onOpen: followerOnOpen,
      onMessage: followerOnMessage,
    });
    second.start();

    expect(sources).toHaveLength(1);
    expect(sources[0].url).toBe("/api/events?vault=v1");
    expect(first.isUpstream()).toBe(false);
    expect(second.isUpstream()).toBe(false);

    sources[0].onopen();
    expect(leaderOnOpen).toHaveBeenCalledTimes(1);
    expect(followerOnOpen).toHaveBeenCalledTimes(1);

    const data = JSON.stringify({ type: "created", path: "note.md" });
    sources[0].onmessage({ data });
    expect(leaderOnMessage).toHaveBeenCalledWith({
      type: "created",
      path: "note.md",
    });
    expect(followerOnMessage).toHaveBeenCalledWith({
      type: "created",
      path: "note.md",
    });

    first.close();
    second.close();
  });

  it("promotes a follower when the leader tab closes", () => {
    const first = createSseTransport({ vaultId: "v1" });
    first.start();

    const secondOnOpen = vi.fn();
    const second = createSseTransport({
      vaultId: "v1",
      onOpen: secondOnOpen,
    });
    second.start();

    expect(sources).toHaveLength(1);

    first.close();
    expect(sources).toHaveLength(2);
    expect(sources[1].url).toBe("/api/events?vault=v1");

    sources[1].onopen();
    expect(secondOnOpen).toHaveBeenCalledTimes(1);

    second.close();
  });

  it("keeps streams for different vaults independent", () => {
    const a = createSseTransport({ vaultId: "v1" });
    const b = createSseTransport({ vaultId: "v2" });
    a.start();
    b.start();

    expect(sources).toHaveLength(2);
    expect(sources.map((s) => s.url)).toEqual([
      "/api/events?vault=v1",
      "/api/events?vault=v2",
    ]);

    a.close();
    b.close();
  });
});
