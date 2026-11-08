import { buildAuditEntry } from '../services/audit-classify.js';
import { writeAuditEntry } from '../services/audit.service.js';

/**
 * Records every successful change once the response has been sent, in one place, so no route can
 * forget. Mount it before the routers. Reads and failed requests are not recorded.
 */
export function auditTrail(request, response, next) {
  if (request.method === 'GET' || request.method === 'OPTIONS' || request.method === 'HEAD')
    return next();

  let responseData;
  const json = response.json.bind(response);
  response.json = (payload) => {
    responseData = payload?.data;
    return json(payload);
  };

  response.on('finish', () => {
    const path = request.originalUrl.replace(/^\/api\/v1/, '');
    const entry = buildAuditEntry({
      method: request.method,
      path,
      status: response.statusCode,
      // Reset-password is public: the actor is unknown, so it is recorded without one.
      actor: request.user,
      body: request.body,
      responseData,
      requestId: request.id,
      ip: request.ip,
    });
    if (entry) writeAuditEntry(entry);
  });
  return next();
}
