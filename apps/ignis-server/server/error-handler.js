const { sanitizeError } = require("@ignis/server-core");

function errorStatus(err) {
  const status = err?.status ?? err?.statusCode;
  const isErrorStatus =
    Number.isInteger(status) && status >= 400 && status <= 599;

  return isErrorStatus ? status : 500;
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const status = errorStatus(err);

  if (status >= 500) {
    console.error(`[ignis] ${req.method} ${req.originalUrl} failed:`, err);
  }

  res.status(status).type("json").json(sanitizeError(err));
}

module.exports = { errorHandler };
