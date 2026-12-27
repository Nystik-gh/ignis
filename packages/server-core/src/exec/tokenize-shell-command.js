const { ShellRefused } = require("./errors");

const UNQUOTED_WORD_CHAR = /^[\p{L}\p{N}_.,:/=+@%-]$/u;
const DOUBLE_QUOTE_ESCAPES = ['"', "\\", "$", "`"];

function readSingleQuoted(chars, i) {
  const end = chars.indexOf("'", i + 1);

  if (end === -1) {
    throw new ShellRefused();
  }

  const text = chars.slice(i + 1, end).join("");

  if (/[\r\n]/.test(text)) {
    throw new ShellRefused();
  }

  return [text, end + 1];
}

function readDoubleQuoted(chars, i) {
  let text = "";
  let j = i + 1;

  while (chars[j] !== '"') {
    const c = chars[j];
    const next = chars[j + 1];

    if (c === undefined || c === "$" || c === "`" || c === "\n" || c === "\r") {
      throw new ShellRefused();
    }

    if (c === "\\" && (next === undefined || next === "\n" || next === "\r")) {
      throw new ShellRefused();
    }

    if (c === "\\" && DOUBLE_QUOTE_ESCAPES.includes(next)) {
      text += next;
      j += 2;
      continue;
    }

    text += c;
    j += 1;
  }

  return [text, j + 1];
}

function readEscaped(chars, i) {
  const next = chars[i + 1];

  if (next === undefined || next === "\n" || next === "\r") {
    throw new ShellRefused();
  }

  return [next, i + 2];
}

function readWordPart(chars, i) {
  const c = chars[i];

  if (c === "'") {
    return readSingleQuoted(chars, i);
  }

  if (c === '"') {
    return readDoubleQuoted(chars, i);
  }

  if (c === "\\") {
    return readEscaped(chars, i);
  }

  if (UNQUOTED_WORD_CHAR.test(c)) {
    return [c, i + 1];
  }

  throw new ShellRefused();
}

function tokenizeShellCommand(command) {
  if (command.includes("\0")) {
    throw new ShellRefused();
  }

  const chars = Array.from(command);
  const tokens = [];
  let word = null;
  let i = 0;

  while (i < chars.length) {
    if (chars[i] === " " || chars[i] === "\t") {
      if (word !== null) {
        tokens.push(word);
        word = null;
      }

      i += 1;
      continue;
    }

    const [text, next] = readWordPart(chars, i);
    word = (word ?? "") + text;
    i = next;
  }

  if (word !== null) {
    tokens.push(word);
  }

  if (tokens.length > 0 && tokens[0].includes("=")) {
    throw new ShellRefused();
  }

  return tokens;
}

module.exports = { tokenizeShellCommand };
