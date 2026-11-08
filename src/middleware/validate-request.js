export function validateRequest(schema, property = 'body') {
  return (request, _response, next) => {
    const input = request[property] ?? (property === 'body' ? {} : undefined);
    const result = schema.safeParse(input);
    if (!result.success) {
      const error = new Error('Request validation failed.');
      error.status = 400;
      error.code = 'VALIDATION_ERROR';
      error.details = result.error.issues.map(({ path, message }) => ({ path, message }));
      return next(error);
    }
    request[property === 'query' ? 'validatedQuery' : property] = result.data;
    return next();
  };
}
