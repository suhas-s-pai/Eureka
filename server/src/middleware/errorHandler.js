import { ZodError } from 'zod';
import { sendError } from '../utils/apiResponse.js';

export function notFoundHandler(req, res) {
  return sendError(res, `Route not found: ${req.method} ${req.originalUrl}`, 404);
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return sendError(
      res,
      'Validation failed',
      400,
      err.errors.map((e) => ({ field: e.path.join('.'), message: e.message }))
    );
  }

  const statusCode = err.statusCode || 500;
  const message = statusCode >= 500 ? 'Internal server error' : err.message;

  if (statusCode >= 500) {
    console.error('[Kudla360 Error]', err);
  }

  return sendError(res, message, statusCode, err.details || null);
}
