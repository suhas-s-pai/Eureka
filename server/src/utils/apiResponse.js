export function sendSuccess(res, message, data = {}, statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

export function sendError(res, message, statusCode = 400, details = null, requestId = null) {
  const payload = {
    success: false,
    message,
  };
  const resolvedRequestId = requestId || res?.req?.requestId || null;
  if (resolvedRequestId && statusCode >= 500) {
    payload.request_id = resolvedRequestId;
  }
  if (details) {
    payload.details = details;
  }
  return res.status(statusCode).json(payload);
}

export class AppError extends Error {
  constructor(message, statusCode = 400, details = null, dbOperation = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.dbOperation = dbOperation;
  }
}
