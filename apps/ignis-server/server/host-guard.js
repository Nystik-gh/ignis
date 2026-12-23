const MAX_LOGGED_HOSTS = 100;
const LOGGABLE_HOST = /^[A-Za-z0-9.:[\]_-]{1,255}$/;

function createHostGuard(hostAllowlist) {
  const loggedHosts = new Set();

  function logRefusal(hostHeader) {
    if (
      typeof hostHeader !== "string" ||
      !LOGGABLE_HOST.test(hostHeader) ||
      loggedHosts.has(hostHeader) ||
      loggedHosts.size >= MAX_LOGGED_HOSTS
    ) {
      return;
    }

    loggedHosts.add(hostHeader);
    console.warn(
      `[ignis] Refused a request for host "${hostHeader}", which is not in ALLOWED_HOSTS`,
    );
  }

  return function hostGuard(req, res, next) {
    if (hostAllowlist.allows(req.headers.host)) {
      next();

      return;
    }

    logRefusal(req.headers.host);
    res.status(403).json({
      error: "This host name is not in ALLOWED_HOSTS",
      code: "HOST_NOT_ALLOWED",
    });
  };
}

module.exports = { createHostGuard };
