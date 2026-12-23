// Path shim. delegates to path-browserify (bundled via esbuild alias)
// Configured for posix mode since vault paths are normalized to forward slashes.

import pathBrowserify from "path";
import { win32 } from "./path-win32.js";

const _origBasename = pathBrowserify.basename;

const posix = { ...pathBrowserify, win32 };

export const pathShim = {
  ...posix,
  posix,
  basename(p, ext) {
    // Vault root "/" should return the vault name for display purposes
    if (p === "/" && window.__currentVaultId) {
      return window.__currentVaultId;
    }

    return _origBasename(p, ext);
  },
};

posix.posix = posix;
win32.posix = posix;
