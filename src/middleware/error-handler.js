import { createLogger } from '../config/logger.js';

const logger = createLogger();

export function notFoundHandler(request, response) {
  response.status(404).json({
    success: false,
    message: 'Route not found.',
    error: { code: 'NOT_FOUND', requestId: request.id },
  });
}

export function errorHandler(error, request, response, _next) {
  void _next;
  const isDuplicate = error.code === 11000;
  const mappedStatus = isDuplicate
    ? 409
    : error.name === 'ValidationError' || error.name === 'CastError'
      ? 400
      : null;
  const status =
    mappedStatus ??
    (Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500);
  if (status >= 500) logger.error({ err: error, requestId: request.id }, 'Request failed');
  response.status(status).json({
    success: false,
    message:
      status >= 500
        ? 'An unexpected error occurred.'
        : isDuplicate
          ? 'A record with this unique identifier already exists.'
          : error.message,
    error: {
      code: isDuplicate ? 'DUPLICATE_RECORD' : error.code || 'INTERNAL_SERVER_ERROR',
      requestId: request.id,
      ...(error.details ? { details: error.details } : {}),
    },
  });
}
