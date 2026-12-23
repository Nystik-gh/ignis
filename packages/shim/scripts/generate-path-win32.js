const fs = require("fs");
const path = require("path");

const [, , sourcePath, nodeVersion] = process.argv;

if (!sourcePath || !/^v\d+\.\d+\.\d+$/.test(nodeVersion || "")) {
  console.error(
    "usage: node generate-path-win32.js <lib/path.js from the Node.js source> <its version, like v24.22.1>",
  );
  process.exit(1);
}

const outPath = path.join(__dirname, "..", "src", "path-win32.js");
const lines = fs.readFileSync(sourcePath, "utf8").split("\n");

const license = lines.slice(0, 20).join("\n");
const firstHelper = lines.findIndex((l) =>
  l.startsWith("function isPathSeparator"),
);
const posixStart = lines.findIndex((l) => l.startsWith("const posixCwd"));
let body = lines.slice(firstHelper, posixStart).join("\n");

const METHODS = {
  ArrayPrototypeIncludes: "includes",
  ArrayPrototypeJoin: "join",
  ArrayPrototypePush: "push",
  ArrayPrototypeSlice: "slice",
  StringPrototypeCharCodeAt: "charCodeAt",
  StringPrototypeIncludes: "includes",
  StringPrototypeIndexOf: "indexOf",
  StringPrototypeLastIndexOf: "lastIndexOf",
  StringPrototypeRepeat: "repeat",
  StringPrototypeReplace: "replace",
  StringPrototypeSlice: "slice",
  StringPrototypeSplit: "split",
  StringPrototypeToLowerCase: "toLowerCase",
  StringPrototypeToUpperCase: "toUpperCase",
};

function splitTopLevelArgs(text) {
  const args = [];
  let depth = 0;
  let quote = null;
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (quote) {
      if (c === "\\") {
        i++;
      } else if (c === quote) {
        quote = null;
      }

      continue;
    }

    if (c === "'" || c === '"' || c === "`") {
      quote = c;
    } else if (c === "(" || c === "[" || c === "{") {
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      depth--;
    } else if (c === "," && depth === 0) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }

  args.push(text.slice(start).trim());

  return args;
}

function findCallEnd(text, openIndex) {
  let depth = 0;
  let quote = null;

  for (let i = openIndex; i < text.length; i++) {
    const c = text[i];

    if (quote) {
      if (c === "\\") {
        i++;
      } else if (c === quote) {
        quote = null;
      }

      continue;
    }

    if (c === "'" || c === '"' || c === "`") {
      quote = c;
    } else if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;

      if (depth === 0) {
        return i;
      }
    }
  }

  throw new Error("unbalanced call");
}

const pattern = new RegExp(`\\b(${Object.keys(METHODS).join("|")})\\(`);

for (;;) {
  let last = null;
  const scan = new RegExp(pattern.source, "g");
  let m;

  while ((m = scan.exec(body))) {
    last = m;
  }

  if (!last) {
    break;
  }

  const open = last.index + last[0].length - 1;
  const close = findCallEnd(body, open);
  const [receiver, ...rest] = splitTopLevelArgs(body.slice(open + 1, close));
  const simple = /^[\w.$]+(\[[\w.$ +-]+\])?$/.test(receiver);
  const target = simple ? receiver : `(${receiver})`;
  const call = `${target}.${METHODS[last[1]]}(${rest.join(", ")})`;

  body = body.slice(0, last.index) + call + body.slice(close + 1);
}

function replaceOnce(from, to) {
  if (!body.includes(from)) {
    throw new Error(`not found: ${from}`);
  }

  body = body.replace(from, to);
}

replaceOnce(
  `          if (!isWindows) {
            path = path.replace(forwardSlashRegExp, '\\\\');
          }
`,
  `          path = path.replace(forwardSlashRegExp, '\\\\');
`,
);
replaceOnce(
  `
  matchesGlob(path, pattern) {
    return lazyMatchGlobPattern()(path, pattern, true);
  },
`,
  "",
);
replaceOnce(
  "format: FunctionPrototypeBind(_format, null, '\\\\'),",
  "format: _format.bind(null, '\\\\'),",
);
replaceOnce(
  `function isPosixPathSeparator(code) {
  return code === CHAR_FORWARD_SLASH;
}
`,
  `function isPosixPathSeparator(code) {
  return code === CHAR_FORWARD_SLASH;
}

function invalidArgumentType(name, expected, value) {
  const received = value === null ? "null" : typeof value;
  const e = new TypeError(
    \`The "\${name}" argument must be of type \${expected}. Received \${received}\`,
  );

  e.code = "ERR_INVALID_ARG_TYPE";

  return e;
}

function validateString(value, name) {
  if (typeof value !== "string") {
    throw invalidArgumentType(name, "string", value);
  }
}

function validateObject(value, name) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw invalidArgumentType(name, "object", value);
  }
}
`,
);

body = body.replace(/\bprocess\.(cwd|env)\b/g, "processShim.$1");

for (const name of Object.keys(METHODS).concat([
  "FunctionPrototypeBind",
  "isWindows",
  "lazyMatchGlobPattern",
  "primordials",
])) {
  if (new RegExp(`\\b${name}\\b`).test(body)) {
    throw new Error(`left over: ${name}`);
  }
}

const header = `${license}

// The win32 half of lib/path.js from Node.js ${nodeVersion}.
// Differences from the Node.js source:
// - primordials are ordinary method calls.
// - process.cwd() and process.env come from the process shim.
// - validateString and validateObject are defined in this file.
// - matchesGlob is omitted.

import { processShim } from "./process.js";

const CHAR_UPPERCASE_A = 65;
const CHAR_LOWERCASE_A = 97;
const CHAR_UPPERCASE_Z = 90;
const CHAR_LOWERCASE_Z = 122;
const CHAR_DOT = 46;
const CHAR_FORWARD_SLASH = 47;
const CHAR_BACKWARD_SLASH = 92;
const CHAR_COLON = 58;
const CHAR_QUESTION_MARK = 63;

`;

const footer = `
win32.win32 = win32;
win32._makeLong = win32.toNamespacedPath;

export { win32 };
`;

fs.writeFileSync(outPath, header + body.trimEnd() + "\n" + footer);
