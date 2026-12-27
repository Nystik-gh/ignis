const fs = require("fs");
const path = require("path");
const config = require("./config");

// Runtime server settings set through UI.

const SETTINGS_FILE = path.join(config.dataRoot, "server-settings.json");

const DEFAULTS = {
  contentCacheBytes: 50 * 1024 * 1024,
  inputCacheBytes: 200 * 1024 * 1024,
  inputCacheTtlMs: 5 * 60 * 1000,
  writeCoalesceMs: 0,
  maxBodyBytes: 50 * 1024 * 1024,
  // "any" reaches any public host, "allowlist" restricts to proxyAllowlist, "disabled" blocks all proxying.
  proxyMode: "any",
  // Empty allows any public host.
  proxyAllowlist: [],
  // Hosts the browser fetches directly instead of through the proxy; they must send permissive CORS.
  directFetchHosts: [],
  wsOrigins: [],
  allowedHosts: [],
  // Private IPs/CIDRs the proxy may reach despite the SSRF guard.
  proxyAllowPrivate: [],
  ignoreRules: [
    {
      name: "System",
      patterns: [".git", ".trash", "node_modules", "@eaDir", "#recycle"],
    },
  ],
  trustedVaults: [],
  tabTitle: "note-vault",
};

const PROXY_MODES = ["any", "allowlist", "disabled"];
const TAB_TITLES = ["note-vault", "vault", "note"];

const FIXED_VALUES = {
  proxyMode: PROXY_MODES,
  tabTitle: TAB_TITLES,
};

const KEYS = Object.keys(DEFAULTS);

// Env vars only; never persisted to the settings file.
const ENV_ONLY_KEYS = ["wsOrigins", "allowedHosts", "proxyAllowPrivate"];

// Hard ceiling for request bodies.
const MAX_BODY_BACKSTOP = 500 * 1024 * 1024;

// Hard ceiling for the coalesce window.
const MAX_WRITE_COALESCE_MS = 60000;

function parseList(raw) {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function fromEnv() {
  const env = {};

  if (process.env.WRITE_COALESCE_MS !== undefined) {
    const n = parseInt(process.env.WRITE_COALESCE_MS, 10);

    if (Number.isFinite(n)) {
      env.writeCoalesceMs = n;
    }
  }

  if (process.env.WS_ORIGINS) {
    env.wsOrigins = parseList(process.env.WS_ORIGINS);
  }

  if (process.env.ALLOWED_HOSTS) {
    env.allowedHosts = parseList(process.env.ALLOWED_HOSTS);
  }

  if (process.env.PROXY_ALLOW_PRIVATE_HOSTS) {
    env.proxyAllowPrivate = parseList(process.env.PROXY_ALLOW_PRIVATE_HOSTS);
  }

  return env;
}

const envOverrides = fromEnv();

const envIgnoreLines = process.env.IGNORED_PATHS
  ? parseList(process.env.IGNORED_PATHS)
  : [];

function hasShapeOf(reference, value) {
  if (Array.isArray(reference)) {
    return Array.isArray(value);
  }

  return typeof value === typeof reference;
}

function isAllowedValue(key, value) {
  return !FIXED_VALUES[key] || FIXED_VALUES[key].includes(value);
}

function loadFile() {
  try {
    const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf-8"));
    // Keep only known keys so a stale or hand-edited file can't inject junk.
    const clean = {};

    for (const key of KEYS) {
      if (ENV_ONLY_KEYS.includes(key)) {
        continue;
      }

      const value = parsed[key];

      if (
        value !== undefined &&
        hasShapeOf(DEFAULTS[key], value) &&
        isAllowedValue(key, value)
      ) {
        clean[key] = value;
      }
    }

    return clean;
  } catch {
    return {};
  }
}

let fileOverrides = loadFile();

function getAll() {
  return { ...DEFAULTS, ...envOverrides, ...fileOverrides };
}

function get(key) {
  return getAll()[key];
}

function resolveIgnoreLines() {
  const rules = getAll().ignoreRules;
  const validRules = Array.isArray(rules)
    ? rules.filter(
        (r) =>
          r &&
          Array.isArray(r.patterns) &&
          r.patterns.every((p) => typeof p === "string"),
      )
    : [];

  return [...validRules.flatMap((r) => r.patterns), ...envIgnoreLines];
}

// Merge validated changes into the persisted file and return the new effective settings.
function update(partial) {
  const merged = { ...fileOverrides };

  for (const [key, value] of Object.entries(partial)) {
    if (KEYS.includes(key) && !ENV_ONLY_KEYS.includes(key)) {
      merged[key] = value;
    }
  }

  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  fs.writeFileSync(`${SETTINGS_FILE}.tmp`, JSON.stringify(merged, null, 2));
  fs.renameSync(`${SETTINGS_FILE}.tmp`, SETTINGS_FILE);
  fileOverrides = merged;

  return getAll();
}

module.exports = {
  DEFAULTS,
  PROXY_MODES,
  TAB_TITLES,
  MAX_BODY_BACKSTOP,
  MAX_WRITE_COALESCE_MS,
  getAll,
  get,
  resolveIgnoreLines,
  update,
};
