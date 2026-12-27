import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "module";
import path from "path";
import fs from "fs";
import os from "os";

const require = createRequire(import.meta.url);

const VAULT_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "vault-files-"));
const DATA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "vault-files-data-"));
const OUTSIDE = fs.mkdtempSync(path.join(os.tmpdir(), "vault-files-outside-"));
process.env.VAULT_ROOT = VAULT_ROOT;
process.env.DATA_ROOT = DATA_ROOT;

const VAULT_ID = "v";
const LINKED_VAULT_ID = "linked";
const SPACED_VAULT_ID = "My Vault";
const VAULT = path.join(VAULT_ROOT, VAULT_ID);
fs.mkdirSync(path.join(VAULT_ROOT, SPACED_VAULT_ID));
fs.writeFileSync(path.join(VAULT_ROOT, SPACED_VAULT_ID, "c.md"), "spaced");
const LINKED_VAULT_TARGET = path.join(OUTSIDE, "vault-elsewhere");
fs.mkdirSync(LINKED_VAULT_TARGET);
fs.writeFileSync(path.join(LINKED_VAULT_TARGET, "b.md"), "elsewhere");
fs.mkdirSync(path.join(VAULT, "notes"), { recursive: true });
fs.writeFileSync(path.join(VAULT, "notes", "a.md"), "inside");
fs.writeFileSync(path.join(OUTSIDE, "secret.txt"), "outside");

const SANDBOX =
  "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads";
const POLICY_BY_FILE = {
  "page.html": SANDBOX,
  "UPPER.HTM": SANDBOX,
  "page.xhtml": SANDBOX,
  "drawing.svg": SANDBOX,
  "data.xml": SANDBOX,
  "style.xsl": SANDBOX,
  "feed.rss": SANDBOX,
  "paper.pdf": null,
  "photo.png": null,
  "sheet.docx": null,
  "note.md": null,
  "script.js": null,
  "data.unknown": null,
  noext: null,
};
fs.mkdirSync(path.join(VAULT, "types"));

for (const name of Object.keys(POLICY_BY_FILE)) {
  fs.writeFileSync(path.join(VAULT, "types", name), "typed");
}

// Symlink creation needs privilege or Developer Mode on Windows.
let canSymlink = false;

try {
  fs.symlinkSync(
    path.join(OUTSIDE, "secret.txt"),
    path.join(VAULT, "escape.txt"),
    "file",
  );
  fs.symlinkSync(OUTSIDE, path.join(VAULT, "escapedir"), "dir");
  fs.symlinkSync(
    path.join(OUTSIDE, "secret.txt"),
    path.join(VAULT, "index.html"),
    "file",
  );
  fs.symlinkSync(
    LINKED_VAULT_TARGET,
    path.join(VAULT_ROOT, LINKED_VAULT_ID),
    "dir",
  );
  canSymlink = true;
} catch {
  canSymlink = false;
}

const serveVaultFile = require("./vault-files");
const { writeCoalescer } = require("@ignis/server-core");
const express = require("express");

let server;
let base;

beforeAll(async () => {
  const app = express();
  app.use("/vault-files", serveVaultFile);

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });

  base = `http://127.0.0.1:${server.address().port}/vault-files`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));

  for (const dir of [VAULT_ROOT, DATA_ROOT, OUTSIDE]) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function fetchPolicies() {
  const policies = {};

  for (const name of Object.keys(POLICY_BY_FILE)) {
    const res = await fetch(`${base}/${VAULT_ID}/types/${name}`);

    expect(await res.text()).toBe("typed");
    policies[name] = res.headers.get("content-security-policy");
  }

  return policies;
}

describe("/vault-files", () => {
  it("serves a file inside the vault", async () => {
    const res = await fetch(`${base}/${VAULT_ID}/notes/a.md`);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("inside");
  });

  it("serves a file from a vault whose ID is percent-encoded in the URL", async () => {
    const res = await fetch(
      `${base}/${encodeURIComponent(SPACED_VAULT_ID)}/c.md`,
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("spaced");
  });

  it("serves a write that has not reached the disk yet", async () => {
    const file = path.join(VAULT, "notes", "pending.md");
    writeCoalescer.configure({ writeCoalesceMs: 60000 });
    await writeCoalescer.writeCoalesced(file, "on disk", "utf-8");
    await writeCoalescer.writeCoalesced(file, "not on disk yet", "utf-8");

    const res = await fetch(`${base}/${VAULT_ID}/notes/pending.md`);

    expect(await res.text()).toBe("not on disk yet");
    expect(fs.readFileSync(file, "utf-8")).toBe("on disk");

    await writeCoalescer.flushAll();
    writeCoalescer.configure({ writeCoalesceMs: 0 });
  });

  it("sandboxes only the types that can hold script", async () => {
    expect(await fetchPolicies()).toEqual(POLICY_BY_FILE);
  });

  it("sandboxes the same types when the write has not reached the disk yet", async () => {
    writeCoalescer.configure({ writeCoalesceMs: 60000 });

    for (const name of Object.keys(POLICY_BY_FILE)) {
      const file = path.join(VAULT, "types", name);
      await writeCoalescer.writeCoalesced(file, "on disk", "utf-8");
      await writeCoalescer.writeCoalesced(file, "typed", "utf-8");
    }

    expect(await fetchPolicies()).toEqual(POLICY_BY_FILE);

    await writeCoalescer.flushAll();
    writeCoalescer.configure({ writeCoalesceMs: 0 });
  });

  it("refuses a path that leaves the vault", async () => {
    const res = await fetch(`${base}/${VAULT_ID}/..%2F..%2Fsecret.txt`);

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "Path traversal rejected",
      code: "EACCES",
    });
  });

  it("answers not found for a vault ID with a malformed escape", async () => {
    const res = await fetch(`${base}/%E0%A4%A/notes/a.md`);

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Vault not found" });
  });

  it("refuses a path with a malformed escape", async () => {
    const res = await fetch(`${base}/${VAULT_ID}/%E0%A4%A`);

    expect(res.status).toBe(403);
  });

  it.skipIf(!canSymlink)(
    "refuses a file symlink that points outside the vault",
    async () => {
      const res = await fetch(`${base}/${VAULT_ID}/escape.txt`);

      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("outside");
    },
  );

  it.skipIf(!canSymlink)(
    "refuses a file under a directory symlink that points outside the vault",
    async () => {
      const res = await fetch(`${base}/${VAULT_ID}/escapedir/secret.txt`);

      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain("outside");
    },
  );

  it.skipIf(!canSymlink)(
    "does not serve the vault root's index.html when it is a symlink out of the vault",
    async () => {
      const res = await fetch(`${base}/${VAULT_ID}/`);

      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain("outside");
    },
  );

  it.skipIf(!canSymlink)(
    "serves a file from a vault whose folder is a symlink",
    async () => {
      const res = await fetch(`${base}/${LINKED_VAULT_ID}/b.md`);

      expect(res.status).toBe(200);
      expect(await res.text()).toBe("elsewhere");
    },
  );
});
