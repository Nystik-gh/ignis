import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execAsync, execSyncRaw } from "./transport.js";
import { spawnSync } from "./spawn-sync.js";
import { isRecentSentOp, markSentOp } from "../../fs/echo-guard.js";
import {
  installWindow,
  removeWindow,
  execResult,
  stubFetch,
  stubXhr,
} from "./test-stubs.js";

beforeEach(() => {
  installWindow();
});

afterEach(() => {
  removeWindow();
});

describe("execAsync", () => {
  it("posts JSON to /api/exec with the request and the current vault", async () => {
    const fetchMock = stubFetch(() => ({ status: 200, body: execResult() }));

    await execAsync({ binary: "git", argv: ["status"], shell: false });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost/api/exec");
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");

    const body = JSON.parse(init.body);
    expect(body).toEqual({
      vault: "v",
      binary: "git",
      argv: ["status"],
      shell: false,
    });
    expect("sync" in body).toBe(false);
  });

  it("omits vault from the body when no vault is open", async () => {
    window.__currentVaultId = "";
    const fetchMock = stubFetch(() => ({ status: 200, body: execResult() }));

    await execAsync({ binary: "git", argv: [], shell: false });

    expect("vault" in JSON.parse(fetchMock.mock.calls[0][1].body)).toBe(false);
  });

  it("rejects a 200 whose body is not an ExecResult as a status-0 EIO refusal", async () => {
    const bodies = [{ ok: true }, [], "text", 7, null];
    const malformed = [];

    for (const body of bodies) {
      stubFetch(() => ({ status: 200, body }));

      await execAsync({ binary: "x", argv: [] }).then(
        () => malformed.push(null),
        (err) => malformed.push([err.status, err.code, err.message]),
      );
    }

    expect(malformed).toEqual(
      bodies.map(() => [0, "EIO", "malformed exec response"]),
    );
  });

  it("rejects a 200 whose base64 is malformed the same way", async () => {
    for (const stdoutBase64 of ["@@@not base64@@@", "ab=c"]) {
      stubFetch(() => ({
        status: 200,
        body: execResult({ stdoutBase64 }),
      }));

      await expect(execAsync({ binary: "x", argv: [] })).rejects.toMatchObject({
        status: 0,
        code: "EIO",
      });
    }
  });
});

describe("sent file operations around a program run", () => {
  it("execAsync forgets operations sent before the request", async () => {
    let recentDuringRun;

    stubFetch(() => {
      recentDuringRun = isRecentSentOp("a.md");

      return { status: 200, body: execResult() };
    });
    markSentOp("a.md");

    await execAsync({ binary: "git", argv: [] });

    expect(recentDuringRun).toBe(false);
  });

  it("execAsync forgets operations sent while the program runs", async () => {
    stubFetch(() => {
      markSentOp("a.md");

      return { status: 200, body: execResult() };
    });

    await execAsync({ binary: "git", argv: [] });

    expect(isRecentSentOp("a.md")).toBe(false);
  });

  it("execAsync forgets them when the request fails", async () => {
    stubFetch(() => {
      markSentOp("a.md");
      throw new Error("network down");
    });

    await expect(execAsync({ binary: "git", argv: [] })).rejects.toThrow();

    expect(isRecentSentOp("a.md")).toBe(false);
  });

  it("execSyncRaw forgets operations sent before the request", () => {
    stubXhr(() => ({ status: 200, body: execResult() }));
    markSentOp("a.md");

    execSyncRaw({ binary: "git", argv: [] });

    expect(isRecentSentOp("a.md")).toBe(false);
  });
});

describe("execSyncRaw", () => {
  it("opens a synchronous POST to /api/exec with a JSON content type", () => {
    const sent = stubXhr(() => ({ status: 200, body: execResult() }));

    execSyncRaw({ binary: "x", argv: [] });

    expect(sent[0]).toMatchObject({
      method: "POST",
      url: "http://localhost/api/exec",
      async: false,
      headers: { "Content-Type": "application/json" },
      request: { vault: "v", binary: "x", argv: [] },
    });
  });

  it("omits vault from the body when no vault is open", () => {
    window.__currentVaultId = "";
    const sent = stubXhr(() => ({ status: 200, body: execResult() }));

    execSyncRaw({ binary: "x", argv: [] });

    expect("vault" in sent[0].request).toBe(false);
  });

  it("keeps the real status with a null body on an unparseable >= 400 response", () => {
    stubXhr(() => ({ status: 502, body: "<html>bad gateway</html>" }));

    expect(execSyncRaw({ binary: "x", argv: [] })).toEqual({
      status: 502,
      body: null,
    });

    const { error } = spawnSync("x");
    expect(error.message).toBe("Request failed: 502");
    expect(error.code).toBe("EIO");
  });

  it("returns a status-0 EIO body on a 200 that is not an ExecResult", () => {
    for (const body of [{ ok: true }, "<html>login</html>", [], null]) {
      stubXhr(() => ({ status: 200, body }));

      expect(execSyncRaw({ binary: "x", argv: [] })).toEqual({
        status: 0,
        body: { error: "malformed exec response", code: "EIO" },
      });
    }
  });

  it("returns a status-0 EIO body on a 200 whose base64 is malformed", () => {
    for (const stderrBase64 of ["@@@", "ab=c"]) {
      stubXhr(() => ({
        status: 200,
        body: execResult({ stderrBase64 }),
      }));

      expect(execSyncRaw({ binary: "x", argv: [] }).status).toBe(0);
    }
  });
});
