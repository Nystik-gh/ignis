import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {} }));

let installTabTitle;
let serverSettings;

let observers;

class FakeMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
    observers.push(this);
  }

  observe(target) {
    this.targets.push(target);
  }

  disconnect() {
    this.targets = [];
  }
}

class FakeApp {
  constructor(note) {
    this.title = " - Obsidian 1.14.4";
    this.note = note;
    this.leaves = [{ tabHeaderInnerTitleEl: {} }];
    this.eventRefs = new Set();
    this.workspace = {
      updateTitle: () => {
        document.title = this.getAppTitle(this.note);
      },
      iterateAllLeaves: (callback) => this.leaves.forEach(callback),
      on: (name, callback) => {
        const ref = { name, callback };
        this.eventRefs.add(ref);
        return ref;
      },
      offref: (ref) => this.eventRefs.delete(ref),
    };
  }

  getAppTitle(note) {
    return note ? `${note} - ${this.title}` : this.title;
  }

  openLeaf() {
    const leaf = { tabHeaderInnerTitleEl: {} };
    this.leaves.push(leaf);

    for (const ref of this.eventRefs) {
      if (ref.name === "layout-change") {
        ref.callback();
      }
    }

    return leaf;
  }

  renameTab(leaf, text) {
    this.note = text;

    for (const observer of observers) {
      if (observer.targets.includes(leaf.tabHeaderInnerTitleEl)) {
        observer.callback([]);
      }
    }
  }
}

async function serverHasFormat(tabTitle) {
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ tabTitle }),
  }));
  await serverSettings.refresh();
}

beforeEach(async () => {
  vi.resetModules();
  globalThis.window = {
    __currentVaultId: "Notes",
    __ignis: { removeLoadingTitle: vi.fn() },
  };
  globalThis.document = { title: "" };
  observers = [];
  globalThis.MutationObserver = FakeMutationObserver;
  serverSettings = await import("./settings/server-settings.js");
  ({ installTabTitle } = await import("./tab-title.js"));
});

afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.fetch;
  delete globalThis.MutationObserver;
});

describe("the browser tab title", () => {
  it.each([
    ["note-vault", "Index", "Index - Notes"],
    ["note-vault", "", "Notes"],
    ["vault", "Index", "Notes"],
    ["note", "Index", "Index"],
    ["note", "", "Notes"],
  ])("in the %s format with the note %j is %j", async (format, note, title) => {
    await serverHasFormat(format);

    installTabTitle(new FakeApp(note));

    expect(document.title).toBe(title);
  });

  it("removes the loading title before writing its own", () => {
    const app = new FakeApp("Index");
    let wasRemovedAtFirstWrite;
    app.workspace.updateTitle = () => {
      wasRemovedAtFirstWrite ??=
        window.__ignis.removeLoadingTitle.mock.calls.length === 1;
    };

    installTabTitle(app);

    expect(wasRemovedAtFirstWrite).toBe(true);
  });

  it("is the note and the vault before the settings have loaded", () => {
    installTabTitle(new FakeApp("Index"));

    expect(document.title).toBe("Index - Notes");
  });

  it("changes to the saved format when the settings load after it is installed", async () => {
    installTabTitle(new FakeApp("Index"));

    await serverHasFormat("vault");

    expect(document.title).toBe("Notes");
  });

  it("changes when a tab renames itself", () => {
    const app = new FakeApp("New web viewer");
    installTabTitle(app);

    app.renameTab(app.leaves[0], "example.com");

    expect(document.title).toBe("example.com - Notes");
  });

  it("changes when a tab opened after it is installed renames itself", () => {
    const app = new FakeApp("Index");
    installTabTitle(app);

    const leaf = app.openLeaf();
    app.renameTab(leaf, "example.com");

    expect(document.title).toBe("example.com - Notes");
  });

  it("ignores tab renames after it is uninstalled", () => {
    const app = new FakeApp("New web viewer");
    const uninstall = installTabTitle(app);

    uninstall();
    document.title = "unchanged";
    app.renameTab(app.leaves[0], "example.com");

    expect(document.title).toBe("unchanged");
    expect(app.eventRefs.size).toBe(0);
  });
});
