import { vi } from "vitest";
import { installBuffer } from "../../globals/buffer.js";

export function installWindow() {
  globalThis.window = {
    location: { origin: "http://localhost" },
    __currentVaultId: "v",
    __ignis: { flags: { childProcess: true } },
  };
  installBuffer();
}

export function removeWindow() {
  delete globalThis.window;
  delete globalThis.fetch;
  delete globalThis.XMLHttpRequest;
}

export function base64(text) {
  return window.Buffer.from(text, "utf8").toString("base64");
}

export function execResult(overrides = {}) {
  return {
    pid: 4242,
    code: 0,
    signal: null,
    killed: false,
    timedOut: false,
    stdoutBase64: "",
    stderrBase64: "",
    ...overrides,
  };
}

export function stubFetch(responder) {
  const fetchMock = vi.fn(async (url, init) => {
    if (init.signal && init.signal.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }

    const out = await responder(JSON.parse(init.body), init);

    return {
      status: out.status,
      ok: out.status < 400,
      text: async () => JSON.stringify(out.body),
    };
  });

  globalThis.fetch = fetchMock;

  return fetchMock;
}

export function stubXhr(responder) {
  const sent = [];

  class FakeXhr {
    open(method, url, async) {
      this._open = { method, url, async };
      this.headers = {};
    }

    setRequestHeader(name, value) {
      this.headers[name] = value;
    }

    send(body) {
      const request = JSON.parse(body);
      const out = responder(request);
      this.status = out.status;
      this.responseText =
        typeof out.body === "string" ? out.body : JSON.stringify(out.body);
      sent.push({ ...this._open, headers: this.headers, request });
    }
  }

  globalThis.XMLHttpRequest = FakeXhr;

  return sent;
}

export function once(emitter, event) {
  return new Promise((resolve) =>
    emitter.once(event, (...args) => resolve(args)),
  );
}

export function deferredCallback() {
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  return {
    cb: (err, stdout, stderr) => resolveDone({ err, stdout, stderr }),
    done,
  };
}
