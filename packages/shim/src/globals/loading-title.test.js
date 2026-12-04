import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { installLoadingTitle } from "./loading-title.js";

class FakeDocument {
  shown = "Obsidian";

  get title() {
    return this.shown;
  }

  set title(value) {
    this.shown = value;
  }
}

beforeEach(() => {
  globalThis.document = new FakeDocument();
  globalThis.window = { __ignis: {} };
});

afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
});

describe("the loading title", () => {
  it("ignores a title written while it is installed", () => {
    installLoadingTitle();

    document.title = "Index -  - Obsidian 1.14.4";

    expect(document.shown).toBe("Ignis");
    expect(document.title).toBe("Ignis");
  });

  it("lets a title through once it is removed", () => {
    installLoadingTitle();

    window.__ignis.removeLoadingTitle();
    document.title = "Index - Notes";

    expect(document.shown).toBe("Index - Notes");
    expect(document.title).toBe("Index - Notes");
  });
});
