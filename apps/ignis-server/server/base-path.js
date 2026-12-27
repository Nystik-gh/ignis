const config = require("./config");

function withBasePath(path) {
  const base = config.basePath;

  if (!base) {
    return path;
  }

  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

module.exports = { withBasePath };
