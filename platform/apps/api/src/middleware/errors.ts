import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const status = typeof error?.status === "number" ? error.status : 500;
  const message = status >= 500 ? "Internal server error" : String(error.message || "Request failed");
  console.error(JSON.stringify({
    level: "error",
    message,
    status,
    method: req.method,
    path: req.path,
    requestId: req.headers["x-request-id"] || null,
  }));
  res.status(status).json({ error: message });
};
