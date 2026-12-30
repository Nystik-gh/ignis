const { createRouter } = require("../async-router");
const fs = require("fs");
const path = require("path");
const archiver = require("archiver");
const config = require("../config");
const {
  writeCoalescer,
  watcher,
  encodeContentDispositionFilename,
  resolveVaultPath,
  toVaultRel,
  sanitizeError,
  creationTime,
} = require("@ignis/server-core");
const {
  writeCoalesced,
  getPending,
  estimateSize,
  pendingBuffer,
  flushPending,
  flushPendingSubtree,
  supersedePending,
  supersedePendingSubtree,
} = writeCoalescer;
const bootstrapCache = require("../cache");

const router = createRouter();

// Resolve the vault root for a request. Reads vault ID from query or body.
function getVaultRoot(req, res) {
  const vaultId = req.query.vault || req.body?.vault || config.defaultVaultId;
  const vaultPath = config.getVaultPath(vaultId);

  if (!vaultPath) {
    res
      .status(404)
      .json({ error: "Vault not found", code: "ENOVAULT", id: vaultId });
    return null;
  }

  req._vaultId = vaultId;
  return vaultPath;
}

function toRelative(vaultRoot, resolved) {
  return toVaultRel(path.relative(vaultRoot, resolved));
}

function isInTrash(p) {
  return p === ".trash" || p.startsWith(".trash/");
}

function isUntracked(p) {
  // .trash is always tracked.
  return watcher.isIgnoredPath(p) && !isInTrash(p);
}

function isApplicable(event) {
  return (
    !isUntracked(event.path) && !(event.toPath && isUntracked(event.toPath))
  );
}

// notify rename to or from untracked directory
async function renameEvent(fromPath, toPath, toResolved) {
  const fromUntracked = isUntracked(fromPath);
  const toUntracked = isUntracked(toPath);

  if (fromUntracked === toUntracked) {
    return { type: "rename", path: fromPath, toPath };
  }

  if (toUntracked) {
    return { type: "deleted", path: fromPath };
  }

  const stat = await fs.promises.stat(toResolved).catch(() => null);

  if (!stat) {
    return [];
  }

  return stat.isDirectory()
    ? { type: "folder-created", path: toPath }
    : { type: "created", path: toPath };
}

async function applyToTree(req, events) {
  if (!req._vaultId) {
    return;
  }

  const vaultId = req._vaultId;
  let batch = null;

  try {
    batch = [].concat(await events).filter(isApplicable);

    if (batch.length === 0) {
      return;
    }

    await bootstrapCache.applyMutation(vaultId, batch);
  } catch (e) {
    const paths = batch ? batch.map((event) => event.path).join(", ") : "";

    console.warn(
      `[bootstrap] route apply failed on vault ${vaultId}${paths ? ` for ${paths}` : ""}:`,
      e.message,
    );
  }
}

async function bufferedWriteEvent(resolved, rel, result) {
  const diskStat = await fs.promises.stat(resolved).catch(() => null);

  return {
    type: "modified",
    path: rel,
    stat: {
      size: result.size,
      mtime: result.mtime,
      ctime: diskStat ? creationTime(diskStat) : result.mtime,
    },
  };
}

function guardPath(req, res, source = "query") {
  const vaultRoot = getVaultRoot(req, res);

  if (!vaultRoot) {
    return null;
  }

  const p = source === "body" ? req.body?.path : req.query.path;

  if (p === undefined || p === null) {
    res.status(400).json({ error: "Missing path parameter", code: "EINVAL" });
    return null;
  }

  if (typeof p !== "string") {
    res.status(400).json({ error: "Invalid path parameter", code: "EINVAL" });
    return null;
  }

  // Empty string = vault root, which is valid
  const resolved = resolveVaultPath(vaultRoot, p);

  if (!resolved) {
    res.status(403).json({ error: "Path traversal rejected", code: "EACCES" });
    return null;
  }

  req._vaultRoot = vaultRoot;
  return resolved;
}

function fsError(code, message) {
  return Object.assign(new Error(message), { code });
}

async function preserveTimes(dest, stat) {
  await fs.promises.utimes(dest, stat.atime, stat.mtime).catch(() => {});
}

async function copyEntryCrossDevice(src, dest, stat) {
  if (stat.isDirectory()) {
    await fs.promises.mkdir(dest);

    for (const name of await fs.promises.readdir(src)) {
      const child = path.join(src, name);

      await copyEntryCrossDevice(
        child,
        path.join(dest, name),
        await fs.promises.lstat(child),
      );
    }

    await preserveTimes(dest, stat);
    return;
  }

  if (stat.isSymbolicLink()) {
    await fs.promises.symlink(await fs.promises.readlink(src), dest);
    return;
  }

  if (stat.isFile()) {
    await fs.promises.copyFile(src, dest);
    await preserveTimes(dest, stat);
    return;
  }

  throw fsError("ENOTSUP", `Cannot move special file across filesystems: ${src}`);
}

// fs.rename fails with EXDEV across filesystems such as an rclone FUSE mount.
// Fall back to copying the entry, then removing the source, matching rename's
// behavior for files, directories, and existing destinations.
async function moveAcrossDevices(src, dest) {
  const srcStat = await fs.promises.lstat(src);
  const destStat = await fs.promises.lstat(dest).catch((e) => {
    if (e.code === "ENOENT") {
      return null;
    }

    throw e;
  });

  if (srcStat.isDirectory()) {
    if (destStat && !destStat.isDirectory()) {
      throw fsError(
        "ENOTDIR",
        `ENOTDIR: not a directory, rename '${src}' -> '${dest}'`,
      );
    }

    if (destStat) {
      const entries = await fs.promises.readdir(dest);

      if (entries.length > 0) {
        throw fsError(
          "ENOTEMPTY",
          `ENOTEMPTY: directory not empty, rename '${src}' -> '${dest}'`,
        );
      }

      await fs.promises.rmdir(dest);
    }

    try {
      await copyEntryCrossDevice(src, dest, srcStat);
    } catch (e) {
      await fs.promises
        .rm(dest, { recursive: true, force: true })
        .catch(() => {});
      throw e;
    }
  } else {
    if (destStat?.isDirectory()) {
      throw fsError(
        "EISDIR",
        `EISDIR: illegal operation on a directory, rename '${src}' -> '${dest}'`,
      );
    }

    if (srcStat.isSymbolicLink()) {
      if (destStat) {
        await fs.promises.unlink(dest);
      }

      await fs.promises.symlink(await fs.promises.readlink(src), dest);
    } else if (srcStat.isFile()) {
      try {
        await fs.promises.copyFile(src, dest);
        await preserveTimes(dest, srcStat);
      } catch (e) {
        if (!destStat) {
          await fs.promises.unlink(dest).catch(() => {});
        }

        throw e;
      }
    } else {
      throw fsError(
        "ENOTSUP",
        `Cannot move special file across filesystems: ${src}`,
      );
    }
  }

  await fs.promises.rm(src, { recursive: true, force: false });
}

async function renameEntry(oldPath, newPath) {
  try {
    await fs.promises.rename(oldPath, newPath);
  } catch (e) {
    if (e.code !== "EXDEV") {
      throw e;
    }

    await moveAcrossDevices(oldPath, newPath);
  }
}

// GET /api/fs/stat?path=...
router.get("/stat", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    // If a coalesced write is pending, report its size instead of stale disk data
    const buffered = getPending(resolved);

    if (buffered) {
      const diskStat = await fs.promises.stat(resolved).catch(() => null);
      const size = estimateSize(buffered.data, buffered.encoding);

      res.json({
        type: "file",
        size,
        mtime: Date.now(),
        ctime: diskStat ? creationTime(diskStat) : Date.now(),
      });

      return;
    }

    const stat = await fs.promises.stat(resolved);

    res.json({
      type: stat.isDirectory() ? "directory" : "file",
      size: stat.size,
      mtime: stat.mtimeMs,
      ctime: creationTime(stat),
    });
  } catch (e) {
    res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
  }
});

// GET /api/fs/readFile?path=...&encoding=...
router.get("/readFile", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    const stat = await fs.promises.stat(resolved);

    if (stat.isDirectory()) {
      return res.status(400).json({
        error: "EISDIR: illegal operation on a directory",
        code: "EISDIR",
      });
    }

    // Serve buffered content if a coalesced write is pending for this path
    const buffered = getPending(resolved);

    if (buffered) {
      const encoding = req.query.encoding;

      if (encoding === "utf8" || encoding === "utf-8") {
        res.type("text/plain").send(buffered.data);
      } else {
        res.type("application/octet-stream").send(buffered.data);
      }

      return;
    }

    const encoding = req.query.encoding;

    if (encoding === "utf8" || encoding === "utf-8") {
      const data = await fs.promises.readFile(resolved, "utf-8");

      res.type("text/plain").send(data);
    } else {
      const data = await fs.promises.readFile(resolved);

      res.type("application/octet-stream").send(data);
    }
  } catch (e) {
    res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
  }
});

// POST /api/fs/writeFile { path, content, encoding?, base64?, vault? }
router.post("/writeFile", async (req, res) => {
  const resolved = guardPath(req, res, "body");

  if (!resolved) {
    return;
  }

  const hasEncoding = req.body.encoding != null;

  if (
    typeof req.body.content !== "string" ||
    (hasEncoding && typeof req.body.encoding !== "string")
  ) {
    return res
      .status(400)
      .json({ error: "Invalid content parameter", code: "EINVAL" });
  }

  try {
    // Ensure parent directory exists
    const dir = path.dirname(resolved);
    await fs.promises.mkdir(dir, { recursive: true });

    const encoding = req.body.encoding || "utf-8";
    let data = req.body.content;

    if (req.body.base64) {
      data = Buffer.from(req.body.content, "base64");
    }

    const result = await writeCoalesced(resolved, data, encoding);
    const rel = toRelative(req._vaultRoot, resolved);
    const buffered = getPending(resolved) !== null;

    res.json({ ok: true, mtime: result.mtime, size: result.size, buffered });

    applyToTree(
      req,
      buffered
        ? bufferedWriteEvent(resolved, rel, result)
        : { type: "modified", path: rel },
    );
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// POST /api/fs/appendFile { path, content, base64?, vault? }
router.post("/appendFile", async (req, res) => {
  const resolved = guardPath(req, res, "body");

  if (!resolved) {
    return;
  }

  if (typeof req.body.content !== "string") {
    return res
      .status(400)
      .json({ error: "Invalid content parameter", code: "EINVAL" });
  }

  try {
    const data = req.body.base64
      ? Buffer.from(req.body.content, "base64")
      : req.body.content;

    await flushPending(resolved);
    await fs.promises.appendFile(resolved, data, "utf-8");

    const rel = toRelative(req._vaultRoot, resolved);

    res.json({ ok: true });

    applyToTree(req, { type: "modified", path: rel });
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// POST /api/fs/mkdir { path, recursive?, vault? }
router.post("/mkdir", async (req, res) => {
  const resolved = guardPath(req, res, "body");

  if (!resolved) {
    return;
  }

  try {
    await supersedePending(resolved, () =>
      fs.promises.mkdir(resolved, { recursive: !!req.body.recursive }),
    );

    const rel = toRelative(req._vaultRoot, resolved);

    res.json({ ok: true });

    applyToTree(req, { type: "folder-created", path: rel });
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// POST /api/fs/rename { oldPath, newPath, vault? }
router.post("/rename", async (req, res) => {
  const vaultRoot = getVaultRoot(req, res);

  if (!vaultRoot) {
    return;
  }

  if (!req.body?.oldPath || !req.body?.newPath) {
    return res
      .status(400)
      .json({ error: "Missing oldPath or newPath", code: "EINVAL" });
  }

  if (
    typeof req.body.oldPath !== "string" ||
    typeof req.body.newPath !== "string"
  ) {
    return res
      .status(400)
      .json({ error: "Invalid oldPath or newPath", code: "EINVAL" });
  }

  const oldResolved = resolveVaultPath(vaultRoot, req.body.oldPath);
  const newResolved = resolveVaultPath(vaultRoot, req.body.newPath);

  if (!oldResolved || !newResolved) {
    return res.status(403).json({ error: "Invalid path", code: "EACCES" });
  }

  try {
    await flushPendingSubtree(oldResolved);
    // Drop the destination's buffer so a stale write cannot land on the renamed file.
    await supersedePending(newResolved, () =>
      renameEntry(oldResolved, newResolved),
    );

    res.json({ ok: true });

    applyToTree(
      req,
      renameEvent(
        toRelative(vaultRoot, oldResolved),
        toRelative(vaultRoot, newResolved),
        newResolved,
      ),
    );
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// POST /api/fs/copyFile { src, dest, vault? }
router.post("/copyFile", async (req, res) => {
  const vaultRoot = getVaultRoot(req, res);

  if (!vaultRoot) {
    return;
  }

  if (!req.body?.src || !req.body?.dest) {
    return res
      .status(400)
      .json({ error: "Missing src or dest", code: "EINVAL" });
  }

  if (typeof req.body.src !== "string" || typeof req.body.dest !== "string") {
    return res
      .status(400)
      .json({ error: "Invalid src or dest", code: "EINVAL" });
  }

  const srcResolved = resolveVaultPath(vaultRoot, req.body.src);
  const destResolved = resolveVaultPath(vaultRoot, req.body.dest);

  if (!srcResolved || !destResolved) {
    return res.status(403).json({ error: "Invalid path", code: "EACCES" });
  }

  try {
    await flushPending(srcResolved);
    await supersedePending(destResolved, () =>
      fs.promises.copyFile(srcResolved, destResolved),
    );

    res.json({ ok: true });

    applyToTree(req, {
      type: "modified",
      path: toRelative(vaultRoot, destResolved),
    });
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// DELETE /api/fs/unlink?path=...
router.delete("/unlink", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  const rel = toRelative(req._vaultRoot, resolved);

  try {
    await supersedePending(resolved, () =>
      fs.promises.unlink(resolved).catch((e) => {
        // already gone counts as deleted
        if (e.code !== "ENOENT") {
          throw e;
        }
      }),
    );

    res.json({ ok: true });

    applyToTree(req, { type: "deleted", path: rel });
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// DELETE /api/fs/rmdir?path=...
router.delete("/rmdir", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    await supersedePendingSubtree(resolved, () => fs.promises.rmdir(resolved));

    const rel = toRelative(req._vaultRoot, resolved);

    res.json({ ok: true });

    applyToTree(req, { type: "deleted", path: rel });
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// DELETE /api/fs/rm?path=...&recursive=true
router.delete("/rm", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    const recursive = req.query.recursive === "true";
    const remove = () => fs.promises.rm(resolved, { recursive });

    if (recursive) {
      await supersedePendingSubtree(resolved, remove);
    } else {
      await supersedePending(resolved, remove);
    }

    const rel = toRelative(req._vaultRoot, resolved);

    res.json({ ok: true });

    applyToTree(req, { type: "deleted", path: rel });
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

router.get("/access", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    await fs.promises.access(resolved);

    res.json({ ok: true });
  } catch (e) {
    res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
  }
});

// POST /api/fs/utimes { path, atime, mtime, vault? }
router.post("/utimes", async (req, res) => {
  const resolved = guardPath(req, res, "body");

  if (!resolved) {
    return;
  }

  try {
    await flushPending(resolved);
    await fs.promises.utimes(
      resolved,
      req.body.atime / 1000,
      req.body.mtime / 1000,
    );

    const stat = await fs.promises.stat(resolved);

    if (stat.isDirectory()) {
      res.json({ type: "directory" });
      return;
    }

    const times = {
      size: stat.size,
      mtime: stat.mtimeMs,
      ctime: creationTime(stat),
    };

    res.json({ type: "file", ...times });

    applyToTree(req, {
      type: "modified",
      path: toRelative(req._vaultRoot, resolved),
      stat: times,
    });
  } catch (e) {
    res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
  }
});

// POST /api/fs/batch-read { paths, vault } - bulk read text file contents
// Used by the indexer pre-fetcher to avoid N round trips during startup.
router.post("/batch-read", async (req, res) => {
  const vaultRoot = getVaultRoot(req, res);

  if (!vaultRoot) {
    return;
  }

  const paths = Array.isArray(req.body?.paths) ? req.body.paths : [];

  // The indexer prefetcher (the only caller) batches at 50, so a much larger list is not legitimate.
  if (paths.length > 1000) {
    return res
      .status(400)
      .json({ error: "too many paths in batch-read", code: "EINVAL" });
  }

  if (paths.some((relPath) => typeof relPath !== "string")) {
    return res
      .status(400)
      .json({ error: "Invalid path in batch-read", code: "EINVAL" });
  }

  if (paths.length === 0) {
    return res.json({ files: {} });
  }

  const files = {};

  await Promise.all(
    paths.map(async (relPath) => {
      const resolved = resolveVaultPath(vaultRoot, relPath);

      if (!resolved) {
        return;
      }

      try {
        const buffered = getPending(resolved);

        if (buffered) {
          if (typeof buffered.data === "string") {
            files[relPath] = buffered.data;
          } else if (
            buffered.encoding === "utf8" ||
            buffered.encoding === "utf-8"
          ) {
            files[relPath] = buffered.data.toString("utf-8");
          }
          return;
        }

        const data = await fs.promises.readFile(resolved, "utf-8");
        files[relPath] = data;
      } catch {
        // Skip unreadable files silently. The client falls back to a
        // normal readFile when a path isn't in the response.
      }
    }),
  );

  res.json({ files });
});

// GET /api/fs/tree?vault=... returns the full recursive file tree with metadata
router.get("/tree", async (req, res) => {
  const vaultRoot = getVaultRoot(req, res);

  if (!vaultRoot) {
    return;
  }

  try {
    // grab the tree from the bootstrap cache.
    const entry = await bootstrapCache.getOrBuild(req._vaultId);

    if (!entry) {
      return res
        .status(404)
        .json({ error: "Vault not found", code: "ENOVAULT" });
    }

    res.setHeader("Cache-Control", "no-store");
    res.setHeader("ETag", entry.etag);

    if (req.headers["if-none-match"] === entry.etag) {
      return res.status(304).end();
    }

    res.json(entry.response.tree);
  } catch (e) {
    res.status(500).json(sanitizeError(e));
  }
});

// GET /api/fs/download?path=...&vault=...
router.get("/download", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    const filename = path.basename(resolved);
    const buffered = getPending(resolved);

    if (buffered) {
      const body = pendingBuffer(buffered.data, buffered.encoding);

      res.setHeader(
        "Content-Disposition",
        encodeContentDispositionFilename(filename),
      );
      res.setHeader("Content-Type", "application/octet-stream");
      return res.send(body);
    }

    const stat = await fs.promises.stat(resolved);

    if (stat.isDirectory()) {
      return res
        .status(400)
        .json({ error: "Use /download-zip for directories", code: "EISDIR" });
    }

    res.setHeader(
      "Content-Disposition",
      encodeContentDispositionFilename(filename),
    );
    res.sendFile(resolved);
  } catch (e) {
    res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
  }
});

// GET /api/fs/download-zip?path=...&vault=...
router.get("/download-zip", async (req, res) => {
  const resolved = guardPath(req, res);

  if (!resolved) {
    return;
  }

  try {
    const stat = await fs.promises.stat(resolved);

    if (!stat.isDirectory()) {
      return res
        .status(400)
        .json({ error: "Not a directory", code: "ENOTDIR" });
    }

    // Persist buffered writes under the directory so archiver reads current bytes from disk.
    await flushPendingSubtree(resolved);

    const folderName = path.basename(resolved);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      encodeContentDispositionFilename(folderName + ".zip"),
    );

    const archive = archiver("zip", { zlib: { level: 5 } });

    archive.on("error", (err) => {
      res.status(500).end();
    });

    archive.pipe(res);
    // Skip symlinked entries so the zip cannot carry a link that escapes the vault on extraction.
    archive.directory(resolved, folderName, (entry) =>
      entry.stats && entry.stats.isSymbolicLink() ? false : entry,
    );
    archive.finalize();
  } catch (e) {
    res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
  }
});

module.exports = router;
