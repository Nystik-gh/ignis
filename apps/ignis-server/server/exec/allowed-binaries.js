const { resolveBinary } = require("@ignis/server-core");

function resolveAllowedBinaries(names) {
  const allowed = new Set();

  for (const name of names) {
    let realpath;

    try {
      realpath = resolveBinary(name, { PATH: process.env.PATH });
    } catch {
      console.warn(`[exec] Binary "${name}" did not resolve; not allowed`);
      continue;
    }

    allowed.add(realpath);
    console.log(`[exec] Binary "${name}" resolved to ${realpath}`);
  }

  return allowed;
}

module.exports = { resolveAllowedBinaries };
