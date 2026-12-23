import { DOCS_URL } from "./errors.js";
import { forgetSentOps } from "../../fs/echo-guard.js";

const API_URL = "/api/exec";
const warnedEnvRefusals = new Set();

function endpoint() {
  return new URL(API_URL, window.location.origin).toString();
}

function requestBody(request) {
  const body = { ...request };

  if (window.__currentVaultId) {
    body.vault = window.__currentVaultId;
  }

  return body;
}

function parseBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function warnEnvRefusal(name) {
  if (warnedEnvRefusals.has(name)) {
    return;
  }

  warnedEnvRefusals.add(name);
  console.warn(
    `[ignis] The server refused the environment variable ${name}. It can be allowed with EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV. See ${DOCS_URL}`,
  );
}

export function refusalError(status, body) {
  if (body && body.code === "EXEC_ENV_DENIED") {
    warnEnvRefusal(body.variable);
  }

  const err = new Error((body && body.error) || "Request failed: " + status);
  err.status = status;
  err.code = body && body.code ? body.code : undefined;
  return err;
}

function malformedResponse() {
  return { error: "malformed exec response", code: "EIO" };
}

const NON_BASE64_CHAR = /[^A-Za-z0-9+/=]/;

function isBase64(value) {
  if (
    typeof value !== "string" ||
    value.length % 4 !== 0 ||
    NON_BASE64_CHAR.test(value)
  ) {
    return false;
  }

  const pad = value.indexOf("=");

  return pad === -1 || ["=", "=="].includes(value.slice(pad));
}

function decodeResult(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }

  const { pid, code, signal, killed, stdoutBase64, stderrBase64 } = body;

  if (
    typeof pid !== "number" ||
    (code !== null && typeof code !== "number") ||
    (signal !== null && typeof signal !== "string") ||
    typeof killed !== "boolean" ||
    !isBase64(stdoutBase64) ||
    !isBase64(stderrBase64)
  ) {
    return null;
  }

  return {
    ...body,
    stdout: window.Buffer.from(stdoutBase64, "base64"),
    stderr: window.Buffer.from(stderrBase64, "base64"),
  };
}

export async function execAsync(request, signal) {
  let res;

  forgetSentOps();

  try {
    res = await fetch(endpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody(request)),
      signal,
    });
  } catch (err) {
    throw refusalError(0, { error: err.message });
  } finally {
    forgetSentOps();
  }

  const body = parseBody(await res.text());

  if (res.status !== 200) {
    throw refusalError(res.status, body);
  }

  const result = decodeResult(body);

  if (result === null) {
    throw refusalError(0, malformedResponse());
  }

  return result;
}

export function execSyncRaw(request) {
  const xhr = new XMLHttpRequest();
  xhr.open("POST", endpoint(), false);
  xhr.setRequestHeader("Content-Type", "application/json");
  forgetSentOps();

  try {
    xhr.send(JSON.stringify({ ...requestBody(request), sync: true }));
  } catch (err) {
    return { status: 0, body: { error: err.message } };
  }

  const body = parseBody(xhr.responseText);

  if (xhr.status !== 200) {
    return { status: xhr.status, body };
  }

  const result = decodeResult(body);

  if (result === null) {
    return { status: 0, body: malformedResponse() };
  }

  return { status: 200, body: result };
}
