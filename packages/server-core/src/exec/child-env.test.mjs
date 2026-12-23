import { describe, it, expect, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  BASE_ENV_KEYS,
  createEnvRules,
  checkEnvRules,
  checkEnv,
  buildChildEnv,
} = require("./child-env.js");
const { ValidationError, EnvDenied } = require("./errors.js");

const limits = { maxEnvValueBytes: 4096 };
const homeDir = "/exec-home/browser";
const noRules = createEnvRules();

afterEach(() => {
  delete process.env.IGNIS_TEST_SECRET;
});

describe("buildChildEnv", () => {
  it("builds the child env from the base names and the home folder only", () => {
    process.env.IGNIS_TEST_SECRET = "hunter2";
    const env = buildChildEnv(undefined, homeDir, noRules);
    const allowed = new Set([...BASE_ENV_KEYS, "HOME"]);

    expect(env.IGNIS_TEST_SECRET).toBeUndefined();
    expect(env.HOME).toBe(homeDir);

    for (const key of Object.keys(env)) {
      expect(allowed.has(key)).toBe(true);
    }
  });

  it("passes a built-in caller variable through", () => {
    expect(buildChildEnv({ TZ: "UTC" }, homeDir, noRules).TZ).toBe("UTC");
  });

  it("gives every child the variables the operator sets", () => {
    const rules = createEnvRules({
      set: { IGNIS_TEST_MARKER: "on", IGNIS_TEST_COMMA: "a,b=c d" },
    });
    const env = buildChildEnv({ TZ: "UTC" }, homeDir, rules);

    expect(env.IGNIS_TEST_MARKER).toBe("on");
    expect(env.IGNIS_TEST_COMMA).toBe("a,b=c d");
  });

  it("lets a caller override an operator-set variable the operator also allows", () => {
    const rules = createEnvRules({
      allowed: ["IGNIS_TEST_MARKER"],
      set: { IGNIS_TEST_MARKER: "on" },
    });

    expect(() =>
      checkEnvRules({ IGNIS_TEST_MARKER: "off" }, rules),
    ).not.toThrow();
    expect(
      buildChildEnv({ IGNIS_TEST_MARKER: "off" }, homeDir, rules)
        .IGNIS_TEST_MARKER,
    ).toBe("off");
  });
});

describe("checkEnvRules", () => {
  it.each([
    "LD_PRELOAD",
    "GCONV_PATH",
    "HOME",
    "PATH",
    "XDG_CONFIG_HOME",
    "GIT_AUTHOR_NAME",
  ])("refuses caller env %s", (name) => {
    expect(() => checkEnvRules({ [name]: "x" }, noRules)).toThrow(
      expect.objectContaining({ constructor: EnvDenied, variable: name }),
    );
  });

  it("passes a caller variable the operator allows", () => {
    const rules = createEnvRules({ allowed: ["IGNIS_TEST_MARKER"] });

    expect(() =>
      checkEnvRules({ IGNIS_TEST_MARKER: "x" }, rules),
    ).not.toThrow();
  });

  it("accepts an operator-set variable sent back with the operator's value", () => {
    const rules = createEnvRules({ set: { IGNIS_TEST_MARKER: "on" } });

    expect(() =>
      checkEnvRules({ IGNIS_TEST_MARKER: "on", TZ: "UTC" }, rules),
    ).not.toThrow();
  });

  it("refuses an operator-set variable sent with another value", () => {
    const rules = createEnvRules({ set: { IGNIS_TEST_MARKER: "on" } });

    expect(() => checkEnvRules({ IGNIS_TEST_MARKER: "off" }, rules)).toThrow(
      EnvDenied,
    );
  });
});

describe("checkEnv", () => {
  it("refuses an oversized value", () => {
    expect(() => checkEnv({ TZ: "x".repeat(5000) }, limits)).toThrow(
      ValidationError,
    );
  });

  it("refuses a value carrying a NUL", () => {
    expect(() => checkEnv({ TZ: "UTC\0LD_PRELOAD=/evil.so" }, limits)).toThrow(
      ValidationError,
    );
  });
});

describe("createEnvRules", () => {
  it.each(["HOME", "PATH", "1BAD", "A-B", ""])(
    "refuses %j in either operator setting",
    (name) => {
      expect(() => createEnvRules({ allowed: [name] })).toThrow();
      expect(() => createEnvRules({ set: { [name]: "x" } })).toThrow();
    },
  );
});
