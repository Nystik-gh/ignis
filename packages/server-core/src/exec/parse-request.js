const os = require("os");
const { ValidationError } = require("./errors");
const { checkEnv } = require("./child-env");
const { tokenizeShellCommand } = require("./tokenize-shell-command");

const MAX_VAULT_ID_LENGTH = 255;
const MAX_PATH_LENGTH = 4096;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function isBoolean(value) {
  return typeof value === "boolean";
}

function isString(value) {
  return typeof value === "string";
}

function isNonEmptyString(value) {
  return typeof value === "string" && value !== "";
}

function isNonNegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isKnownSignal(value) {
  return (
    typeof value === "string" && Object.hasOwn(os.constants.signals, value)
  );
}

function isVaultId(value) {
  return (
    typeof value === "string" &&
    value !== "" &&
    value.length <= MAX_VAULT_ID_LENGTH &&
    !/[/\\]/.test(value)
  );
}

function isCwd(value) {
  return typeof value === "string" && value.length <= MAX_PATH_LENGTH;
}

function isPlainObject(value) {
  return typeof value === "object" && !Array.isArray(value);
}

const REQUEST_FIELDS = {
  shell: [isBoolean, "must be a boolean"],
  sync: [isBoolean, "must be a boolean"],
  inputBase64: [isBoolean, "must be a boolean"],
  command: [isNonEmptyString, "must be a non-empty string"],
  binary: [isNonEmptyString, "must be a non-empty string"],
  argv: [Array.isArray, "must be an array"],
  vault: [isVaultId, "is malformed"],
  cwd: [isCwd, "is malformed"],
  env: [isPlainObject, "must be an object"],
  timeout: [isNonNegativeNumber, "must be a non-negative number"],
  maxBuffer: [isNonNegativeNumber, "must be a non-negative number"],
  killSignal: [isKnownSignal, "is not a known signal"],
  input: [isString, "must be a base64 string"],
};

function checkFields(request) {
  if (request === null || typeof request !== "object") {
    throw new ValidationError("request must be an object");
  }

  for (const [key, value] of Object.entries(request)) {
    if (!Object.hasOwn(REQUEST_FIELDS, key)) {
      throw new ValidationError(
        `request field ${key.slice(0, 64)} is not allowed`,
      );
    }

    const [isValid, problem] = REQUEST_FIELDS[key];

    if (value != null && !isValid(value)) {
      throw new ValidationError(`${key} ${problem}`);
    }
  }
}

function parseCommand(request) {
  if (request.shell === true) {
    if (request.binary != null || request.argv != null) {
      throw new ValidationError(
        "binary and argv are not accepted when shell is true",
      );
    }

    if (request.command == null) {
      throw new ValidationError("command is required when shell is true");
    }

    const [argv0, ...argv] = tokenizeShellCommand(request.command);

    if (argv0 === undefined) {
      throw new ValidationError("command is empty");
    }

    return { argv0, argv };
  }

  if (request.command != null) {
    throw new ValidationError("command is accepted only when shell is true");
  }

  if (request.binary == null) {
    throw new ValidationError("binary is required");
  }

  return { argv0: request.binary, argv: request.argv ?? [] };
}

function checkCommand({ argv0, argv }, limits) {
  if (argv0.includes("\0")) {
    throw new ValidationError("binary must not contain NUL");
  }

  if (argv.length > limits.maxArgs) {
    throw new ValidationError(`argv has more than ${limits.maxArgs} entries`);
  }

  let bytes = Buffer.byteLength(argv0);

  for (const arg of argv) {
    if (typeof arg !== "string") {
      throw new ValidationError("argv entries must be strings");
    }

    if (arg.includes("\0")) {
      throw new ValidationError("argv entries must not contain NUL");
    }

    const argBytes = Buffer.byteLength(arg);

    if (argBytes > limits.maxArgBytes) {
      throw new ValidationError(
        `an argument is longer than ${limits.maxArgBytes} bytes`,
      );
    }

    bytes += argBytes + 1;
  }

  if (bytes > limits.maxCommandBytes) {
    throw new ValidationError(
      `command and arguments exceed ${limits.maxCommandBytes} bytes`,
    );
  }
}

function getDecodedBase64Length(text) {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

function checkInput({ input, inputBase64 }, limits) {
  if (input == null) {
    return;
  }

  const tooLarge = `input is larger than ${limits.maxInputBytes} bytes`;

  if (input.length > Math.ceil(limits.maxInputBytes / 3) * 4) {
    throw new ValidationError(tooLarge);
  }

  if (inputBase64 !== true) {
    throw new ValidationError("inputBase64 must be true when input is present");
  }

  if (input.length % 4 !== 0 || !BASE64_PATTERN.test(input)) {
    throw new ValidationError("input is not valid base64");
  }

  if (getDecodedBase64Length(input) > limits.maxInputBytes) {
    throw new ValidationError(tooLarge);
  }
}

function parseRequest(request, limits) {
  checkFields(request);

  const command = parseCommand(request);

  checkCommand(command, limits);

  if (request.cwd != null && request.vault == null) {
    throw new ValidationError("cwd requires a vault");
  }

  checkEnv(request.env, limits);
  checkInput(request, limits);

  return command;
}

module.exports = { parseRequest };
