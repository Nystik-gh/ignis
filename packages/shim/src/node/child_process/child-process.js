import { EventEmitter } from "../events.js";
import { ReadableShim, WritableShim } from "./streams.js";
import { execAsync } from "./transport.js";
import { spawnFailure } from "./errors.js";
import { signalName } from "./signals.js";

export class ChildProcessShim extends EventEmitter {
  constructor(request, { spawnfile, spawnargs, failure = null }) {
    super();
    this.stdin = new WritableShim();
    this.stdout = new ReadableShim();
    this.stderr = new ReadableShim();
    this.stdio = [this.stdin, this.stdout, this.stderr];
    this.pid = undefined;
    this.killed = false;
    this.exitCode = null;
    this.signalCode = null;
    this.spawnfile = spawnfile;
    this.spawnargs = spawnargs;
    this.connected = false;
    this.killedBy = null;
    this._request = request;
    this._failure = failure;
    this._completed = false;
    this._abort = new AbortController();
    this._closesNeeded = 3;
    this._closesGot = 0;
    this.stdout.on("close", () => this._maybeClose());
    this.stderr.on("close", () => this._maybeClose());
    queueMicrotask(() => this._dispatch());
  }

  async _dispatch() {
    if (this._completed) {
      return;
    }

    if (this._failure) {
      this._completed = true;
      this._failSpawn(this._failure);
      return;
    }

    const input = this.stdin.takeBuffered();
    const request = input
      ? { ...this._request, input: input.toString("base64"), inputBase64: true }
      : this._request;
    let result;

    try {
      result = await execAsync(request, this._abort.signal);
    } catch (err) {
      if (this._completed) {
        return;
      }

      this._completed = true;
      this._failSpawn(spawnFailure(err, this));
      return;
    }

    if (this._completed) {
      return;
    }

    this._completed = true;
    this.pid = result.pid;
    this.exitCode = result.code;
    this.signalCode = result.signal;

    if (result.killed) {
      this.killed = true;
      this.killedBy = result.timedOut ? "timeout" : "output";
    }

    this.emit("spawn");
    this.stdout.push(result.stdout);
    this.stdout.end();
    this.stderr.push(result.stderr);
    this.stderr.end();
    this._exit(result.code, result.signal);
  }

  _exit(code, signal) {
    this.emit("exit", code, signal);
    this.stdout.resume();
    this.stderr.resume();
    this._maybeClose();
  }

  _maybeClose() {
    this._closesGot += 1;

    if (this._closesGot === this._closesNeeded) {
      this.emit("close", this.exitCode, this.signalCode);
    }
  }

  _failSpawn(err) {
    if (typeof err.errno === "number") {
      this.exitCode = err.errno;
    }

    if (this.listenerCount("error") === 0) {
      console.error("[ignis:child_process] unhandled spawn failure:", err);
    }

    this.emit("error", err);
    this.stdout.destroy();
    this.stderr.destroy();
    this._maybeClose();
  }

  kill(signal = "SIGTERM") {
    const name = signal === 0 ? null : signalName(signal);

    if (this._completed) {
      return false;
    }

    this.killed = true;

    if (name === null) {
      return true;
    }

    this._completed = true;
    this.killedBy = "caller";
    this.signalCode = name;
    this._abort.abort();

    queueMicrotask(() => {
      this.stdout.end();
      this.stderr.end();
      this._exit(null, name);
    });

    return true;
  }

  ref() {}

  unref() {}
}
