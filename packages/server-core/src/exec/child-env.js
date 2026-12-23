const { ValidationError, EnvDenied } = require("./errors");

const BASE_ENV_KEYS = [
  "PATH",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "TEMP",
  "TMP",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
];

const CALLER_ENV_KEYS = [
  "TZ",
  "TERM",
  "NO_COLOR",
  "FORCE_COLOR",
  "COLUMNS",
  "LINES",
];

const PROTECTED_ENV_KEYS = ["HOME", "PATH"];

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

function checkEnvName(name) {
  if (typeof name !== "string" || !ENV_NAME_PATTERN.test(name)) {
    throw new Error(`environment variable ${name} is not a valid name`);
  }

  if (PROTECTED_ENV_KEYS.includes(name)) {
    throw new Error(`environment variable ${name} is set by the server`);
  }
}

function createEnvRules({ allowed = [], set = {} } = {}) {
  for (const name of [...allowed, ...Object.keys(set)]) {
    checkEnvName(name);
  }

  for (const value of Object.values(set)) {
    if (typeof value !== "string" || value.includes("\0")) {
      throw new Error(
        "environment variable values must be strings without NUL",
      );
    }
  }

  return {
    allowed: new Set(allowed),
    set: new Map(Object.entries(set)),
  };
}

function checkEnvRules(env, rules) {
  if (env == null) {
    return;
  }

  for (const [name, value] of Object.entries(env)) {
    if (CALLER_ENV_KEYS.includes(name) || rules.allowed.has(name)) {
      continue;
    }

    if (rules.set.get(name) === value) {
      continue;
    }

    throw new EnvDenied(name);
  }
}

function checkEnv(env, limits) {
  if (env == null) {
    return;
  }

  for (const value of Object.values(env)) {
    if (typeof value !== "string") {
      throw new ValidationError("env values must be strings");
    }

    if (value.includes("\0")) {
      throw new ValidationError("env values must not contain NUL");
    }

    if (Buffer.byteLength(value) > limits.maxEnvValueBytes) {
      throw new ValidationError("env value is too long");
    }
  }
}

function buildChildEnv(callerEnv, homeDir, rules) {
  const env = new Map();

  for (const key of BASE_ENV_KEYS) {
    if (process.env[key] !== undefined) {
      env.set(key, process.env[key]);
    }
  }

  for (const [name, value] of rules.set) {
    env.set(name, value);
  }

  for (const [name, value] of Object.entries(callerEnv || {})) {
    env.set(name, value);
  }

  env.set("HOME", homeDir);

  return Object.fromEntries(env);
}

module.exports = {
  BASE_ENV_KEYS,
  checkEnvName,
  createEnvRules,
  checkEnvRules,
  checkEnv,
  buildChildEnv,
};
