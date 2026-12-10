'use strict';

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Rota não encontrada: ${req.method} ${req.originalUrl}`,
      hint: 'Consulte GET / para ver os endpoints disponíveis.',
    },
  });
}

function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return function handleError(err, req, res, next) {
    let statusCode = err.statusCode || err.status || 500;
    let code = err.code || 'INTERNAL_ERROR';
    let message = err.message || 'Erro interno no servidor.';
    let details = err.details;

    // Erros de JSON malformado gerados pelo express.json()
    if (err instanceof SyntaxError && 'body' in err) {
      statusCode = 400;
      code = 'INVALID_JSON';
      message = 'O corpo da requisição não é um JSON válido.';
      details = undefined;
    }

    if (err.type === 'entity.too.large') {
      statusCode = 413;
      code = 'PAYLOAD_TOO_LARGE';
      message = 'O corpo da requisição excede o tamanho máximo permitido.';
    }

    if (err.name === 'TimeoutError') {
      statusCode = 504;
      code = 'TIMEOUT';
    }

    if (typeof statusCode !== 'number' || statusCode < 400 || statusCode > 599) {
      statusCode = 500;
    }

    if (statusCode >= 500) {
      logger.error(`${req.method} ${req.originalUrl} -> ${statusCode} (${code})`, err.stack || message);
    } else {
      logger.warn(`${req.method} ${req.originalUrl} -> ${statusCode} (${code}): ${message}`);
    }

    const payload = {
      success: false,
      error: {
        code,
        message: statusCode >= 500 && !err.expose ? 'Erro interno no servidor.' : message,
      },
    };

    if (details !== undefined && details !== null) payload.error.details = details;

    res.status(statusCode).json(payload);
  };
}

module.exports = { notFoundHandler, errorHandler };
