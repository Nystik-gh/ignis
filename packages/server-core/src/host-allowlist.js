const PORT_SUFFIX = /^:\d+$/;
const HOST_CHARACTERS = /^[a-z0-9._:[\]-]+$/;

function hostnameOf(value) {
  if (typeof value !== "string") {
    return null;
  }

  let host = value.trim().toLowerCase();

  if (!HOST_CHARACTERS.test(host)) {
    return null;
  }

  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    const rest = host.slice(end + 1);

    if (end === -1 || (rest !== "" && !PORT_SUFFIX.test(rest))) {
      return null;
    }

    host = host.slice(1, end);
  } else if (host.split(":").length === 2) {
    host = host.split(":")[0];
  }

  if (host.endsWith(".")) {
    host = host.slice(0, -1);
  }

  return host || null;
}

function createHostAllowlist(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }

  const hostnames = new Set(list.map(hostnameOf).filter(Boolean));

  function allows(hostHeader) {
    const hostname = hostnameOf(hostHeader);

    return hostname !== null && hostnames.has(hostname);
  }

  return { allows, hostnames: [...hostnames] };
}

module.exports = { createHostAllowlist };
