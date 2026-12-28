import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

const APP_SCRIPT = "https://ignis.example/app.js?v=1.15.1";

let readPlatform;

function browser({ userAgent, script = APP_SCRIPT }) {
  vi.stubGlobal("navigator", { userAgent });
  vi.stubGlobal("document", {
    currentScript: script ? { src: script } : null,
  });
}

function read(times) {
  return Array.from({ length: times }, () => readPlatform());
}

beforeEach(async () => {
  vi.resetModules();
  ({ readPlatform } = await import("./platform.js"));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readPlatform", () => {
  it("leaves only the hotkey read of app.js empty on a Mac", () => {
    browser({ userAgent: MAC });

    expect(read(4)).toEqual(["linux", "", "linux", "linux"]);
  });

  it.each([
    ["Windows", WINDOWS],
    ["an iPhone", IPHONE],
  ])("answers linux to app.js on %s", (_, userAgent) => {
    browser({ userAgent });

    expect(read(3)).toEqual(["linux", "linux", "linux"]);
  });

  it("answers linux outside app.js without using up its reads", () => {
    browser({
      userAgent: MAC,
      script: "https://ignis.example/lib/codemirror/codemirror.js",
    });
    expect(read(3)).toEqual(["linux", "linux", "linux"]);

    browser({ userAgent: MAC, script: null });
    expect(read(3)).toEqual(["linux", "linux", "linux"]);

    browser({ userAgent: MAC });
    expect(read(3)).toEqual(["linux", "", "linux"]);
  });
});
