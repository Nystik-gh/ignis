const express = require("express");
const path = require("path");
const config = require("../config");
const { writeCoalescer, resolveVaultPath } = require("@ignis/server-core");

const SCRIPTABLE_TYPE = /^text\/html$|[/+]xml$/;

// Omit allow-same-origin, so scripts can't access Ignis.
const SCRIPTABLE_CSP =
  "sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads";

function sandboxIfScriptable(res, filePath) {
  if (SCRIPTABLE_TYPE.test(express.static.mime.lookup(filePath))) {
    res.setHeader("Content-Security-Policy", SCRIPTABLE_CSP);
  }
}

function vaultPathFor(segment) {
  try {
    return config.getVaultPath(decodeURIComponent(segment));
  } catch {
    return null;
  }
}

function resolveRequestedPath(vaultPath, segments) {
  try {
    const relPath = segments.map(decodeURIComponent).join("/");

    return resolveVaultPath(vaultPath, relPath);
  } catch {
    return null;
  }
}

// Serve vault files for resource URLs (images, attachments, etc.)
// Vault ID is the first path segment: /vault-files/<vault-id>/path/to/file
function serveVaultFile(req, res, next) {
  // Extract vault ID from the first path segment
  const parts = req.path.split("/").filter(Boolean);

  if (parts.length === 0) {
    return res.status(400).json({ error: "Missing vault ID" });
  }

  const vaultPath = vaultPathFor(parts[0]);

  if (!vaultPath) {
    return res.status(404).json({ error: "Vault not found" });
  }

  const segments = parts.slice(1);
  const resolved = resolveRequestedPath(vaultPath, segments);

  if (!resolved) {
    return res
      .status(403)
      .json({ error: "Path traversal rejected", code: "EACCES" });
  }

  const buffered = writeCoalescer.getPending(resolved);

  // Serve buffered content if exists.
  if (buffered) {
    const body = writeCoalescer.pendingBuffer(buffered.data, buffered.encoding);

    const ext = path.extname(resolved);

    if (ext) {
      res.type(ext);
    }

    sandboxIfScriptable(res, resolved);

    return res.send(body);
  }

  // Rewrite req.url to strip the vault ID prefix, then serve statically
  req.url = "/" + segments.join("/");
  // don't serve index.html for directories
  express.static(vaultPath, {
    index: false,
    setHeaders: sandboxIfScriptable,
  })(req, res, next);
}

module.exports = serveVaultFile;
