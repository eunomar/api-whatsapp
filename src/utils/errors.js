'use strict';

class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', details = null, expose = true } = {}) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    // Erros intencionais (validação, sessão não conectada, etc.) podem expor a mensagem.
    this.expose = expose;
  }
}

class ValidationError extends AppError {
  constructor(message, details = null) {
    super(message, { statusCode: 400, code: 'VALIDATION_ERROR', details });
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'Chave de API ausente ou inválida.') {
    super(message, { statusCode: 401, code: 'UNAUTHORIZED' });
  }
}

module.exports = { AppError, ValidationError, UnauthorizedError };
