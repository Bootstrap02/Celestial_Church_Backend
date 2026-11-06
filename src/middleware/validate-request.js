export function validateRequest(schema, property = 'body') {
  return (request, _response, next) => {
    const result = schema.safeParse(request[property]);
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
