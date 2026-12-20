const childProcess = require("child_process");

function killProcessGroup(pgid, signal) {
  try {
    process.kill(-pgid, signal);
  } catch {}
}

function spawnGated(binary, argv, opts) {
  const {
    cwd,
    env,
    timeout,
    maxBuffer,
    killSignal,
    killGraceMs,
    input,
    onSpawn,
  } = opts;

  return new Promise((resolve, reject) => {
    let child;

    try {
      child = childProcess.spawn(binary, argv, {
        cwd,
        env,
        detached: true,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (e) {
      reject(e);
      return;
    }

    let completed = false;
    let timeoutTimer = null;
    let graceTimer = null;
    let deadlineTimer = null;

    function clearTimers() {
      clearTimeout(timeoutTimer);
      clearTimeout(graceTimer);
      clearTimeout(deadlineTimer);
    }

    child.on("error", (err) => {
      clearTimers();

      if (!completed) {
        completed = true;
        reject(err);
      }
    });

    if (child.pid === undefined) {
      return;
    }

    if (typeof onSpawn === "function") {
      onSpawn(child.pid);
    }

    const stdoutChunks = [];
    const stderrChunks = [];
    let captured = 0;
    let killed = false;
    let timedOut = false;
    let signalSent = null;
    let exited = false;
    let exitCode = null;
    let exitSignal = null;

    function completeResult() {
      clearTimers();

      if (completed) {
        return;
      }

      completed = true;
      resolve({
        pid: child.pid,
        code: killed ? null : exitCode,
        signal: killed ? exitSignal || signalSent : exitSignal,
        killed,
        timedOut,
        stdoutBase64: Buffer.concat(stdoutChunks).toString("base64"),
        stderrBase64: Buffer.concat(stderrChunks).toString("base64"),
      });
    }

    function completeAfterGracePeriod() {
      if (deadlineTimer !== null) {
        return;
      }

      deadlineTimer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        completeResult();
      }, killGraceMs);
      deadlineTimer.unref();
    }

    function sendSignal(signal) {
      signalSent = signal;
      killProcessGroup(child.pid, signal);
    }

    function kill(reason) {
      if (killed || exited) {
        return;
      }

      killed = true;
      timedOut = reason === "timeout";
      sendSignal(killSignal);
      graceTimer = setTimeout(() => {
        sendSignal("SIGKILL");
        completeAfterGracePeriod();
      }, killGraceMs);
      graceTimer.unref();
    }

    function capture(chunks, chunk) {
      const room = maxBuffer - captured;

      if (chunk.length > room) {
        if (room > 0) {
          chunks.push(chunk.subarray(0, room));
          captured = maxBuffer;
        }

        kill("maxBuffer");
        return;
      }

      chunks.push(chunk);
      captured += chunk.length;
    }

    child.stdout.on("data", (chunk) => capture(stdoutChunks, chunk));
    child.stderr.on("data", (chunk) => capture(stderrChunks, chunk));

    child.stdin.on("error", () => {});

    if (input != null) {
      child.stdin.end(input);
    } else {
      child.stdin.end();
    }

    child.on("exit", (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      killProcessGroup(child.pid, "SIGKILL");
      completeAfterGracePeriod();
    });

    child.on("close", completeResult);

    timeoutTimer = setTimeout(() => kill("timeout"), timeout);
    timeoutTimer.unref();
  });
}

module.exports = { spawnGated, killProcessGroup };
