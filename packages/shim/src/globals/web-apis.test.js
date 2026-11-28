import { describe, it, expect, afterEach } from "vitest";
import { installNavigationShim } from "./web-apis.js";

afterEach(() => {
  delete globalThis.window;
});

describe("installNavigationShim", () => {
  it("gives a browser without the Navigation API a navigate listener to attach to", () => {
    globalThis.window = {};

    installNavigationShim();

    expect(() =>
      window.navigation.addEventListener("navigate", () => {}),
    ).not.toThrow();
  });
});
