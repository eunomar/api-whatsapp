'use strict';

const { UnauthorizedError } = require('../utils/errors');

/**
 * Autenticação por chave de API.
 * Aceita: header `x-api-key`, `Authorization: Bearer <chave>` ou `?apiKey=<chave>`.
 * Se API_KEY não estiver definida no .env, a autenticação fica desativada.
 */
function createAuthMiddleware(config) {
  const { apiKey, headerName } = config.auth;

  return function authenticate(req, res, next) {
    if (!apiKey) return next();

    const headerKey = req.get(headerName);
    const bearer = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const queryKey = typeof req.query.apiKey === 'string' ? req.query.apiKey : undefined;

    const provided = headerKey || bearer || queryKey;

    if (provided && provided === apiKey) return next();

    return next(new UnauthorizedError());
  };
}

module.exports = { createAuthMiddleware };
