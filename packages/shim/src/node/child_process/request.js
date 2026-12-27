import { normalize } from "../../util/path.js";
import { signalName } from "./signals.js";

export function normalizeArgs(args, options) {
  if (Array.isArray(args)) {
    return { args: args.map(String), options: options || {} };
  }

  if (args !== null && typeof args === "object") {
    return { args: [], options: args };
  }

  return { args: [], options: options || {} };
}

function toBuffer(data, encoding) {
  if (typeof data === "string") {
    return window.Buffer.from(data, encoding);
  }

  return window.Buffer.from(data);
}

function stringifyEnv(env) {
  const strings = {};

  for (const key in env) {
    if (env[key] !== undefined) {
      strings[key] = String(env[key]);
    }
  }

  return strings;
}

export function buildRequest(binary, args, options, shell) {
  const request = shell
    ? { shell: true, command: [binary, ...args].join(" ") }
    : { shell: false, binary, argv: args };

  if (options.cwd !== undefined && options.cwd !== null) {
    request.cwd = normalize(String(options.cwd)) || ".";
  }

  if (options.env) {
    request.env = stringifyEnv(options.env);
  }

  for (const key of ["timeout", "maxBuffer"]) {
    const value = options[key];

    if (value !== undefined && value !== Infinity) {
      request[key] = value;
    }
  }

  if (options.killSignal !== undefined) {
    request.killSignal = signalName(options.killSignal);
  }

  if (options.input !== undefined && options.input !== null) {
    const encoding =
      options.encoding === "buffer" ? undefined : options.encoding;
    request.input = toBuffer(options.input, encoding).toString("base64");
    request.inputBase64 = true;
  }

  return request;
}
