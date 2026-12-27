export function withBasePath(path) {
  const base =
    typeof window !== "undefined" ? window.__ignisBasePath || "" : "";

  if (!base) {
    return path;
  }

  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}
