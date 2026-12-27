import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";

const require = createRequire(import.meta.url);
const INDEX_HTML_ID = require.resolve("./index-html.js");

const tempDirs = [];

let config;

function makeTempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);

  return dir;
}

beforeAll(() => {
  delete process.env.BASE_PATH;
  process.env.VAULT_ROOT = makeTempDir("index-html-vaults-");
  process.env.DATA_ROOT = makeTempDir("index-html-data-");
  process.env.OBSIDIAN_TERMS_STRING = "terms";
  config = require("../config");
});

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function buildHtml(obsidianIndexHtml, basePath = "") {
  const originalBasePath = config.basePath;
  const originalObsidianAssetsPath = config.obsidianAssetsPath;
  const dir = makeTempDir("index-html-assets-");
  fs.writeFileSync(path.join(dir, "index.html"), obsidianIndexHtml);

  try {
    config.basePath = basePath;
    config.obsidianAssetsPath = dir;
    delete require.cache[INDEX_HTML_ID];

    return require("./index-html.js").buildIndexHtml();
  } finally {
    config.basePath = originalBasePath;
    config.obsidianAssetsPath = originalObsidianAssetsPath;
    delete require.cache[INDEX_HTML_ID];
  }
}

function servedScripts(obsidianIndexHtml) {
  const html = buildHtml(obsidianIndexHtml);
  const match = /var scripts = (\[.*?\]);/.exec(html);

  return JSON.parse(match[1]);
}

describe("the Obsidian scripts in the served page", () => {
  it("keeps app.js once when Obsidian's page loads it with a script tag", () => {
    const scripts = servedScripts(
      '<script defer src="enhance.js"></script>' +
        '<script defer src="app.js"></script>',
    );

    expect(scripts).toEqual(["enhance.js", "app.js"]);
  });

  it("adds app.js last when Obsidian's page has no script tag for it", () => {
    const scripts = servedScripts(
      '<link href="app.js" rel="preload" as="script"/>' +
        '<script defer src="enhance.js"></script>' +
        '<script defer src="i18n.js"></script>',
    );

    expect(scripts).toEqual(["enhance.js", "i18n.js", "app.js"]);
  });
});

describe("the base path", () => {
  it("prefixes generated asset URLs and exposes the base path to the client", () => {
    const html = buildHtml(
      '<script defer src="enhance.js"></script>',
      "/ignis",
    );

    expect(html).toContain('window.__ignisBasePath = "/ignis";');
    expect(html).toContain('href="/ignis/favicon.png"');
    expect(html).toContain('src="/ignis/favicon.png"');
    expect(html).toContain('href="/ignis/manifest.webmanifest"');
    expect(html).toContain('href="/ignis/assets/apple-touch-icon.png"');
    expect(html).toContain('href="/ignis/assets/overrides.css"');
    expect(html).toContain('href="/ignis/app.css"');
    expect(html).toContain('src="/ignis/ignis-ui.js?v=');
    expect(html).toContain('src="/ignis/shim-loader.js?v=');
    expect(html).toContain(
      'var scripts = ["/ignis/enhance.js","/ignis/app.js"];',
    );
    expect(html).not.toContain("__IGNIS_BASE_PATH_JSON__");
    expect(html).not.toContain("__BASE_PATH__");
  });

  it("keeps root assets at the root and clears the base path", () => {
    const html = buildHtml('<script defer src="enhance.js"></script>');

    expect(html).toContain('window.__ignisBasePath = "";');
    expect(html).toContain('href="/favicon.png"');
    expect(html).toContain('src="/favicon.png"');
    expect(html).toContain('href="/manifest.webmanifest"');
    expect(html).toContain('href="/assets/apple-touch-icon.png"');
    expect(html).toContain('href="/assets/overrides.css"');
    expect(html).toContain('href="app.css"');
    expect(html).toContain('src="ignis-ui.js?v=');
    expect(html).toContain('src="shim-loader.js?v=');
    expect(html).toContain('var scripts = ["enhance.js","app.js"];');
    expect(html).not.toContain("__IGNIS_BASE_PATH_JSON__");
    expect(html).not.toContain("__BASE_PATH__");
  });
});
