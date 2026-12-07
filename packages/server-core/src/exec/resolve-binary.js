const fs = require("fs");
const path = require("path");

function createNotFoundError() {
  const err = new Error("binary not found");
  err.code = "ENOENT";
  err.syscall = "spawn";
  return err;
}

function isExecutableFile(candidate) {
  try {
    if (!fs.statSync(candidate).isFile()) {
      return false;
    }

    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function buildCandidatePaths(name, envPath) {
  if (path.isAbsolute(name)) {
    return [name];
  }

  if (name.includes("/")) {
    return [];
  }

  return String(envPath || "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, name));
}

function resolveBinary(name, env) {
  for (const candidate of buildCandidatePaths(name, env && env.PATH)) {
    if (!isExecutableFile(candidate)) {
      continue;
    }

    try {
      return fs.realpathSync(candidate);
    } catch {
      continue;
    }
  }

  throw createNotFoundError();
}

module.exports = { resolveBinary };
