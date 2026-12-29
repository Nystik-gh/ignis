import { describe, it, expect, vi } from "vitest";
import { createFsPromises } from "./promises.js";
import { MetadataCache } from "./metadata-cache.js";
import { ContentCache } from "./content-cache.js";

function setup({ cached = [], onServer = [] }) {
  const metadataCache = new MetadataCache();

  for (const path of cached) {
    metadataCache.set(path, { type: "file" });
  }

  const transport = {
    access: vi.fn(async (path) => {
      if (!onServer.includes(path)) {
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      }
    }),
  };

  return {
    transport,
    fs: createFsPromises(metadataCache, new ContentCache(), transport),
  };
}

describe("promises access", () => {
  it("finds a trashed file the cache does not know", async () => {
    const { fs } = setup({ onServer: [".trash/x.md"] });

    await expect(fs.access("/.trash/x.md")).resolves.toBeUndefined();
  });

  it("rejects with ENOENT when the server has no such trashed file", async () => {
    const { fs } = setup({});

    await expect(fs.access("/.trash/x.md")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("answers from the cache outside the trash", async () => {
    const { fs, transport } = setup({
      cached: ["x.md"],
      onServer: ["missing.md"],
    });

    await expect(fs.access("/x.md")).resolves.toBeUndefined();
    await expect(fs.access("/missing.md")).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(transport.access).not.toHaveBeenCalled();
  });
});
