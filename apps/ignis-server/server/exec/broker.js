const path = require("path");
const { createExecBroker } = require("@ignis/server-core");
const config = require("../config");
const { resolveAllowedBinaries } = require("./allowed-binaries");

const allowedBinaries = resolveAllowedBinaries(
  config.childProcessEnabled ? config.childProcessBinaries : [],
);

const isAllowed = (binaryPath) => allowedBinaries.has(binaryPath);

const broker = createExecBroker({
  isAllowed,
  getVaultPath: config.getVaultPath,
  homeDir: path.join(config.dataRoot, "exec-home", "browser"),
  env: config.childProcessEnv,
});

module.exports = { broker, allowedBinaries };
