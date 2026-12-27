const fs = require("fs");
const { resolveVaultPath } = require("../path-utils");
const { CwdRejected } = require("./errors");

function confineCwd(vaultRoot, cwd) {
  if (typeof cwd !== "string" || typeof vaultRoot !== "string") {
    throw new CwdRejected();
  }

  const resolved = resolveVaultPath(vaultRoot, cwd);

  if (resolved === null) {
    throw new CwdRejected();
  }

  let stat;

  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new CwdRejected();
  }

  if (!stat.isDirectory()) {
    throw new CwdRejected();
  }

  return resolved;
}

module.exports = { confineCwd };
