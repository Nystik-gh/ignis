import { describe, it, expect, vi, afterEach } from "vitest";
import { installEmulateMobile } from "./emulate-mobile.js";

function openAtWidth(innerWidth) {
  vi.stubGlobal("window", { innerWidth });
  vi.stubGlobal("localStorage", { setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
    },
  );

  installEmulateMobile();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("installEmulateMobile", () => {
  it("reports no launch url in the mobile ui", async () => {
    openAtWidth(400);

    const { getLaunchUrl } = window.Capacitor.Plugins.App;

    await expect(getLaunchUrl()).resolves.toBeUndefined();
  });

  it("leaves Capacitor undefined in the desktop ui", () => {
    openAtWidth(1200);

    expect(window.Capacitor).toBeUndefined();
  });
});
