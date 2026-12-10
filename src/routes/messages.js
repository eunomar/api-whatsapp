'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');

const { ValidationError } = require('../utils/errors');
const { normalizeWhatsAppId } = require('../utils/phone');

const MAX_MESSAGE_LENGTH = 65_536;
const NUMBER_FIELDS = ['number', 'phone', 'to', 'numero', 'telefone'];
const MESSAGE_FIELDS = ['message', 'text', 'msg', 'mensagem'];

function pickField(body, fields) {
  for (const field of fields) {
    if (body[field] !== undefined && body[field] !== null) return body[field];
  }
  return undefined;
}

function validateMessage(input) {
  if (input === undefined || input === null) {
    throw new ValidationError('O campo "message" é obrigatório.');
  }
  if (typeof input !== 'string') {
    throw new ValidationError('O campo "message" deve ser um texto.');
  }
  if (!input.trim()) {
    throw new ValidationError('O campo "message" não pode estar vazio.');
  }
  if (input.length > MAX_MESSAGE_LENGTH) {
    throw new ValidationError(`O campo "message" excede o limite de ${MAX_MESSAGE_LENGTH} caracteres.`);
  }
  return input;
}

function createMessagesRouter({ session, config, logger }) {
  const router = express.Router();

  const limiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: `Limite de ${config.rateLimit.max} mensagens por ${Math.round(config.rateLimit.windowMs / 1000)}s excedido.`,
        },
      });
    },
  });

  /**
   * POST /api/messages/send
   * Body: { "number": "5511999999999", "message": "Olá!" }
   */
  router.post('/send', limiter, async (req, res, next) => {
    try {
      const body = req.body || {};

      const numberInput = pickField(body, NUMBER_FIELDS);
      const messageInput = pickField(body, MESSAGE_FIELDS);

      const { jid, phone, isGroup } = normalizeWhatsAppId(numberInput, {
        defaultCountryCode: config.whatsapp.defaultCountryCode,
      });

      const message = validateMessage(messageInput);

      logger.info(`Enviando mensagem para ${jid} (${message.length} caracteres)`);

      const result = await session.sendText(jid, message);

      res.status(200).json({
        success: true,
        data: {
          to: result.to,
          phone,
          isGroup,
          messageId: result.messageId,
          ack: result.ack,
          timestamp: result.timestamp,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

module.exports = { createMessagesRouter, MAX_MESSAGE_LENGTH };
