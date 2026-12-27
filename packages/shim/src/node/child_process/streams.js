import { EventEmitter } from "../events.js";
import { interactiveStdinError } from "./errors.js";

export class ReadableShim extends EventEmitter {
  constructor() {
    super();
    this.readable = true;
    this._encoding = null;
    this._chunks = [];
    this._flowing = false;
    this._flushQueued = false;
    this._endPending = false;
    this._ended = false;
  }

  on(event, listener) {
    super.on(event, listener);

    if (event === "data") {
      this.resume();
    }

    return this;
  }

  setEncoding(encoding) {
    this._encoding = encoding || null;
    return this;
  }

  push(chunk) {
    if (this._ended) {
      return false;
    }

    if (chunk.length === 0) {
      return true;
    }

    if (this._flowing && this._chunks.length === 0) {
      this.emit("data", this._decode(chunk));
      return true;
    }

    this._chunks.push(chunk);

    return true;
  }

  end() {
    if (this._ended || this._endPending) {
      return;
    }

    this._endPending = true;
    this._finishIfDrained();
  }

  resume() {
    this._flowing = true;

    if (this._chunks.length > 0 && !this._flushQueued) {
      this._flushQueued = true;
      queueMicrotask(() => this._flush());
    }

    return this;
  }

  pause() {
    this._flowing = false;
    return this;
  }

  _flush() {
    this._flushQueued = false;

    while (this._flowing && this._chunks.length > 0) {
      this.emit("data", this._decode(this._chunks.shift()));
    }

    this._finishIfDrained();
  }

  _finishIfDrained() {
    if (!this._endPending || this._ended || this._chunks.length > 0) {
      return;
    }

    this._ended = true;
    this.readable = false;
    this.emit("end");
    this.emit("close");
  }

  _decode(chunk) {
    return this._encoding ? chunk.toString(this._encoding) : chunk;
  }

  destroy() {
    if (this._ended) {
      return this;
    }

    this._ended = true;
    this.readable = false;
    this._chunks = [];
    this.emit("close");
    return this;
  }

  pipe(destination, options) {
    this.on("data", (chunk) => destination.write(chunk));

    if (!options || options.end !== false) {
      this.on("end", () => destination.end());
    }

    return destination;
  }

  unpipe() {
    return this;
  }

  async *[Symbol.asyncIterator]() {
    const chunks = [];
    let done = this._ended;
    let wake = null;
    const notify = () => {
      if (wake) {
        const resolve = wake;
        wake = null;
        resolve();
      }
    };

    this.on("data", (chunk) => {
      chunks.push(chunk);
      notify();
    });
    this.on("close", () => {
      done = true;
      notify();
    });

    for (;;) {
      if (chunks.length > 0) {
        yield chunks.shift();
        continue;
      }

      if (done) {
        return;
      }

      await new Promise((resolve) => {
        wake = resolve;
      });
    }
  }
}

export class WritableShim extends EventEmitter {
  constructor() {
    super();
    this.writable = true;
    this._chunks = [];
    this._ended = false;
    this._dispatched = false;
  }

  write(chunk, encoding, callback) {
    if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }

    if (this._dispatched) {
      throw interactiveStdinError();
    }

    if (this._ended) {
      const err = new Error("write after end");
      err.code = "ERR_STREAM_WRITE_AFTER_END";
      throw err;
    }

    this._chunks.push(
      typeof chunk === "string"
        ? window.Buffer.from(chunk, encoding)
        : window.Buffer.from(chunk),
    );

    if (callback) {
      queueMicrotask(callback);
    }

    return true;
  }

  end(chunk, encoding, callback) {
    if (typeof chunk === "function") {
      callback = chunk;
      chunk = undefined;
    } else if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }

    if (chunk !== undefined && chunk !== null) {
      this.write(chunk, encoding);
    }

    if (!this._ended) {
      this._ended = true;
      this.writable = false;
      this.emit("finish");
    }

    if (callback) {
      queueMicrotask(callback);
    }

    return this;
  }

  takeBuffered() {
    this._dispatched = true;
    this.writable = false;

    if (this._chunks.length === 0) {
      return null;
    }

    return window.Buffer.concat(this._chunks);
  }

  destroy() {
    this.writable = false;
    return this;
  }
}
