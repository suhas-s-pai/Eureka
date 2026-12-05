import { ZodError } from 'zod';
import { sendError } from '../utils/apiResponse.js';

const SCHEMA_MISMATCH_CODES = new Set([
  'PGRST200',
  'PGRST202',
  'PGRST204',
  'PGRST205',
  '42P01',
  '42703',
  '42883',
]);

const OFFICIAL_ROLES = new Set([
  'government_admin',
  'department_officer',
  'engineer',
  'field_inspector',
  'contractor',
  'maintenance_supervisor',
  'auditor',
]);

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

  const correlationId = req.requestId || null;
  const isSchemaError = Boolean(err?.code && SCHEMA_MISMATCH_CODES.has(err.code));
  const statusCode = isSchemaError && (!err.statusCode || err.statusCode >= 500) ? 503 : err.statusCode || 500;
  const isOfficial = OFFICIAL_ROLES.has(req.profile?.role);

  if (statusCode >= 500 || isSchemaError) {
    console.error(
      '[Kudla360 Error]',
      JSON.stringify({
        correlationId,
        route: req.originalUrl,
        method: req.method,
        statusCode,
        userRole: req.profile?.role || 'anonymous',
        operation: err?.dbOperation || null,
        code: err?.code || null,
        message: err?.message || 'Unknown error',
        details: err?.pgDetails || (typeof err?.details === 'string' ? err.details : null),
        hint: err?.hint || null,
      })
    );
  }

  if (isSchemaError && statusCode === 503) {
    const customMsg = err?.statusCode === 503 && err?.message ? err.message : null;
    const msg = isOfficial
      ? customMsg || `Database schema update required (${err.code}). Apply pending Supabase migrations.`
      : 'Service temporarily unavailable. Please try again later.';
    return sendError(res, msg, 503, isOfficial ? { code: err.code } : null, correlationId);
  }

  const message =
    statusCode >= 500
      ? isOfficial && err.statusCode === 503
        ? err.message
        : 'Internal server error'
      : err.message;
  const safeDetails = statusCode >= 500 && !isOfficial ? null : err.details || null;

  return sendError(res, message, statusCode, safeDetails, correlationId);
}
