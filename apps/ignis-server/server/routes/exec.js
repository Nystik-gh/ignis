const { createRouter } = require("../async-router");
const { sanitizeError } = require("@ignis/server-core");
const config = require("../config");
const { broker } = require("../exec/broker");

const router = createRouter();

const STATUS_BY_CODE = {
  EXEC_INVALID: 400,
  EXEC_SHELL_REFUSED: 400,
  EXEC_DENIED: 403,
  EXEC_ENV_DENIED: 403,
  EXEC_CWD_REJECTED: 403,
  EXEC_VAULT_NOT_FOUND: 404,
  EXEC_BUSY: 429,
  EXEC_SHUTDOWN: 503,
};

const DISABLED = {
  error: "command execution is not enabled on this server",
  code: "EXEC_DISABLED",
};

const loggedEnvRefusals = new Set();

function logEnvRefusal(name) {
  if (loggedEnvRefusals.has(name)) {
    return;
  }

  loggedEnvRefusals.add(name);
  console.warn(
    `[exec] Refused environment variable ${name}; allow it with EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV`,
  );
}

router.post("/", async (req, res) => {
  if (!config.childProcessEnabled) {
    return res.status(403).json(DISABLED);
  }

  try {
    res.json(await broker.run(req.body));
  } catch (e) {
    const status = STATUS_BY_CODE[e.code];

    if (status === undefined) {
      return res.status(e.code === "ENOENT" ? 404 : 500).json(sanitizeError(e));
    }

    // leak-allow
    const body = { error: e.message, code: e.code };

    if (e.code === "EXEC_ENV_DENIED") {
      logEnvRefusal(e.variable);
      body.variable = e.variable;
    }

    return res.status(status).json(body);
  }
});

module.exports = router;
