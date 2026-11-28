import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {} }));

let installTabTitle;
let serverSettings;

class FakeApp {
  constructor(note) {
    this.title = " - Obsidian 1.14.4";
    this.workspace = {
      updateTitle: () => {
        document.title = this.getAppTitle(note);
      },
    };
  }

  getAppTitle(note) {
    return note ? `${note} - ${this.title}` : this.title;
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
  serverSettings = await import("./settings/server-settings.js");
  ({ installTabTitle } = await import("./tab-title.js"));
});

afterEach(() => {
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.fetch;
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
});
