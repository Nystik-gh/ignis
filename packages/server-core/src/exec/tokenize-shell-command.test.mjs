import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { tokenizeShellCommand } = require("./tokenize-shell-command.js");
const { ShellRefused } = require("./errors.js");

describe("tokenizeShellCommand", () => {
  it.each([
    ["assignment prefix", `NODE_OPTIONS=--require=x tool -e 1`],
    ["chained assignment prefix", `A=1 B=2 tool -e 1`],
    ["assignment prefix before a bare name", "FOO=bar git status"],
    ["single-quoted assignment prefix", `'FOO=bar' tool -e 1`],
    ["split-quoted assignment prefix", `"FOO"=bar tool -e 1`],
    ["escaped assignment prefix", `FOO\\=bar tool -e 1`],
    ["assignment prefix after leading whitespace", ` \tFOO=bar tool -e 1`],
    ["assignment fused to argv0 by an escaped space", `FOO=bar\\ tool -e 1`],
    ["empty-value assignment prefix", `FOO= tool -e 1`],
    ["assignment with no command", "FOO=bar"],
    ["quoted assignment with no command", '"FOO=bar"'],
    ["semicolon", `tool -e 1; tool -e 2`],
    ["and-list", `tool -e 1 && tool -e 2`],
    ["or-list", `tool -e 1 || tool -e 2`],
    ["pipe", `tool -e 1 | tool -e 2`],
    ["background", `tool -e 1 &`],
    ["redirect out", `tool -e 1 > out.txt`],
    ["redirect append", `tool -e 1 >> out.txt`],
    ["redirect in", `tool -e 1 < in.txt`],
    ["command substitution", `tool -e $(id)`],
    ["backticks", `tool -e \`id\``],
    ["variable", `tool -e $HOME`],
    ["braced variable", `tool -e \${HOME}`],
    ["newline", `tool -e 1\ntool -e 2`],
    ["crlf", `tool -e 1\r\ntool -e 2`],
    ["process substitution in", `tool -e <(id)`],
    ["process substitution out", `tool -e >(id)`],
    ["glob star", `tool *`],
    ["glob question", `tool ?`],
    ["glob class", `tool [a]`],
    ["brace expansion", `tool {a,b}`],
    ["tilde", `tool ~`],
    ["comment", `tool -e 1 # x`],
    ["history", `tool !!`],
    ["line continuation", `tool -e 1 \\\n-e 2`],
    ["substitution in double quotes", `tool "$(id)"`],
    ["backticks in double quotes", `tool "\`id\`"`],
    ["variable in double quotes", `tool "$HOME"`],
    ["unterminated single quote", `tool 'a`],
    ["unterminated double quote", `tool "a`],
    ["NUL byte", `tool -e 1\0x`],
    ["line separator", `tool -e 1 x`],
    ["no-break space", `tool -e 1`],
    ["parenthesised subshell", `(tool -e 1)`],
    ["ANSI-C quoting", `tool $'\\n'`],
  ])("refuses %s with ShellRefused", (label, command) => {
    expect(() => tokenizeShellCommand(command)).toThrow(ShellRefused);
  });

  it("keeps quoted arguments whole and quoted metacharacters literal", () => {
    expect(
      tokenizeShellCommand(`tool 'a;b' "c|d" '$HOME' \\$HOME e\\ f "" 'g'"h"i`),
    ).toEqual(["tool", "a;b", "c|d", "$HOME", "$HOME", "e f", "", "ghi"]);
  });

  it("refuses only an argv0 assignment: '=' in any later word, quoted or bare, stays intact", () => {
    expect(
      tokenizeShellCommand(
        `tool -- -c "a=b" 'FOO=bar' --format=json c=d "=" x=`,
      ),
    ).toEqual([
      "tool",
      "--",
      "-c",
      "a=b",
      "FOO=bar",
      "--format=json",
      "c=d",
      "=",
      "x=",
    ]);
  });

  it("splits words on whitespace and honors backslash and quote escapes", () => {
    expect(
      tokenizeShellCommand(`git  commit -m 'it''s' "a \\"b\\"" c\\ d`),
    ).toEqual(["git", "commit", "-m", "its", 'a "b"', "c d"]);
    expect(tokenizeShellCommand("")).toEqual([]);
  });
});
