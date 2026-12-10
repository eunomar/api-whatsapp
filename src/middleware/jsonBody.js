'use strict';

const { AppError } = require('../utils/errors');

const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true });

function decoderFor(label) {
  try {
    return new TextDecoder(label);
  } catch {
    return null;
  }
}

// Fallback para o caso clássico de terminais Windows (CP1252 / Latin-1).
const WINDOWS_1252 = decoderFor('windows-1252');

function parseSize(value) {
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/i.exec(String(value ?? '').trim());
  if (!match) return 1024 * 1024;
  const amount = Number(match[1]);
  const unit = (match[2] || 'b').toLowerCase();
  const factor = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[unit] || 1;
  return Math.floor(amount * factor);
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isJsonContentType(value) {
  const type = String(value || '');
  return /^application\/(?:[\w.+-]+\+)?json\b/i.test(type) || /\+json\b/i.test(type);
}

/**
 * Decodifica o corpo como UTF-8 e, se os bytes forem inválidos em UTF-8,
 * reinterpreta como Windows-1252 (Latin-1). Isso corrige acentos enviados por
 * terminais Windows que não estão em UTF-8 (ex.: "Olá" chegando como "OlÃ¡"/"Ol�").
 */
function decodeBody(buffer, contentType) {
  const charsetMatch = /charset=([\w-]+)/i.exec(String(contentType || ''));
  const charset = charsetMatch ? charsetMatch[1].toLowerCase() : null;

  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    const decoder = decoderFor(charset);
    if (decoder) return { text: decoder.decode(buffer), converted: true, charset };
  }

  try {
    return { text: UTF8_STRICT.decode(buffer), converted: false, charset: 'utf-8' };
  } catch {
    const text = WINDOWS_1252 ? WINDOWS_1252.decode(buffer) : buffer.toString('latin1');
    return { text, converted: true, charset: 'windows-1252' };
  }
}

/**
 * Parser JSON tolerante a charset (substitui o express.json padrão).
 */
function createJsonBodyParser({ limit = '1mb', logger = null } = {}) {
  const maxBytes = parseSize(limit);

  return function jsonBodyParser(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (!isJsonContentType(req.headers['content-type'])) return next();
    if (req.body !== undefined) return next();

    const chunks = [];
    let size = 0;
    let finished = false;

    const fail = (error) => {
      if (finished) return;
      finished = true;
      next(error);
    };

    req.on('data', (chunk) => {
      if (finished) return;
      size += chunk.length;
      if (size > maxBytes) {
        return fail(
          new AppError(`O corpo da requisição excede o limite de ${limit}.`, {
            statusCode: 413,
            code: 'PAYLOAD_TOO_LARGE',
          }),
        );
      }
      chunks.push(chunk);
    });

    req.on('error', (error) => fail(error));
    req.on('aborted', () => fail(new AppError('Requisição abortada.', { statusCode: 400, code: 'REQUEST_ABORTED' })));

    req.on('end', () => {
      if (finished) return;
      finished = true;

      const buffer = Buffer.concat(chunks);

      if (!buffer.length) {
        req.body = {};
        return next();
      }

      const { text, converted, charset } = decodeBody(buffer, req.headers['content-type']);

      if (converted && logger) {
        logger.warn(
          `Corpo JSON recebido em ${charset} (não UTF-8) — convertido automaticamente. ` +
            'Envie o payload em UTF-8 para evitar esse aviso.',
        );
      }

      try {
        req.body = JSON.parse(stripBom(text));
      } catch {
        const error = new SyntaxError('O corpo da requisição não é um JSON válido.');
        error.body = text;
        error.status = 400;
        error.type = 'entity.parse.failed';
        return next(error);
      }

      return next();
    });
  };
}

module.exports = { createJsonBodyParser, decodeBody };
