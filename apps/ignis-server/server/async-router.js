const express = require("express");

const ROUTE_METHODS = ["all", "get", "post", "put", "patch", "delete"];

function forwardRejection(handler) {
  return function (req, res, next) {
    const result = handler.call(this, req, res, next);

    if (result && typeof result.catch === "function") {
      result.catch(next);
    }

    return result;
  };
}

function createRouter(options) {
  const router = express.Router(options);

  for (const method of ROUTE_METHODS) {
    const addRoute = router[method].bind(router);

    router[method] = (path, ...handlers) =>
      addRoute(path, ...handlers.map(forwardRejection));
  }

  return router;
}

module.exports = { createRouter };
