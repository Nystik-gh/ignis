import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentCache } from "./content-cache.js";
import { MetadataCache } from "./metadata-cache.js";
import { createFsPromises } from "./promises.js";
import { createFsSync } from "./sync.js";
import { _reset as resetCoalescer } from "./write-coalescer.js";
import { _reset as resetDurability } from "./write-durability.js";

function makeFs() {
  const metadataCache = new MetadataCache();
  const contentCache = new ContentCache();
  const transport = {
    writeFile: vi.fn(async () => ({ mtime: 2, size: 1 })),
  };

  return {
    fs: createFsSync(metadataCache, contentCache, transport),
    fsp: createFsPromises(metadataCache, contentCache, transport),
    metadataCache,
    transport,
  };
}

afterEach(() => {
  resetCoalescer();
  resetDurability();
});

describe("writeFile creation precondition", () => {
  it("marks an asynchronous cache-miss write as expected absent", async () => {
    const { fsp, transport } = makeFs();

    await fsp.writeFile("new.md", "new", "utf8");

    expect(transport.writeFile).toHaveBeenCalledWith(
      "new.md",
      "new",
      "utf8",
      { expectedAbsent: true },
    );
  });

  it("does not mark an asynchronous overwrite as expected absent", async () => {
    const { fsp, metadataCache, transport } = makeFs();
    metadataCache.set("existing.md", { type: "file", size: 3, mtime: 1 });

    await fsp.writeFile("existing.md", "new", "utf8");

    expect(transport.writeFile).toHaveBeenCalledWith(
      "existing.md",
      "new",
      "utf8",
    );
  });

  it("marks a synchronous cache-miss write as expected absent", async () => {
    const { fs, transport } = makeFs();

    fs.writeFileSync("new.md", "new", "utf8");
    await vi.waitFor(() => expect(transport.writeFile).toHaveBeenCalled());

    expect(transport.writeFile).toHaveBeenCalledWith(
      "new.md",
      "new",
      "utf8",
      { expectedAbsent: true },
    );
  });
});
