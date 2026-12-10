'use strict';

const { ValidationError } = require('./errors');

const CHAT_SUFFIX = '@c.us';
const ALLOWED_SUFFIXES = new Set(['@c.us', '@g.us', '@lid', '@broadcast', '@s.whatsapp.net', '@newsletter']);
const MIN_DIGITS = 8;
const MAX_DIGITS = 15; // E.164

/**
 * Normaliza um número/JID do WhatsApp.
 *
 * Formatos aceitos:
 *  - 5511999999999        (com DDI)
 *  - +55 (11) 99999-9999  (com DDI e máscara)
 *  - (11) 99999-9999      (sem DDI -> recebe DEFAULT_COUNTRY_CODE)
 *  - 11999999999          (sem DDI -> recebe DEFAULT_COUNTRY_CODE)
 *  - 5511999999999@c.us   (JID completo)
 *  - 1203630...-16...@g.us (grupo)
 *
 * @returns {{ jid: string, phone: string|null, isGroup: boolean }}
 */
function normalizeWhatsAppId(input, { defaultCountryCode = '55' } = {}) {
  if (input === undefined || input === null) {
    throw new ValidationError('O campo "number" é obrigatório.');
  }

  const raw = String(input).trim();
  if (!raw) {
    throw new ValidationError('O campo "number" é obrigatório.');
  }

  // JID completo (ex.: 5511...@c.us, 1203...@g.us, 123@lid)
  if (raw.includes('@')) {
    const atIndex = raw.lastIndexOf('@');
    const user = raw.slice(0, atIndex).trim();
    const domain = `@${raw.slice(atIndex + 1).trim().toLowerCase()}`;

    if (!user) {
      throw new ValidationError(`Número inválido: "${input}".`);
    }
    if (!ALLOWED_SUFFIXES.has(domain)) {
      throw new ValidationError(
        `Sufixo "${domain}" não suportado. Use "@c.us" para contatos ou "@g.us" para grupos.`,
      );
    }

    if (domain === '@g.us' || domain === '@lid' || domain === '@broadcast' || domain === '@newsletter') {
      return { jid: `${user}${domain}`, phone: null, isGroup: domain === '@g.us' };
    }

    const digits = user.replace(/\D/g, '');
    const normalized = withCountryCode(digits, defaultCountryCode, input);
    return { jid: `${normalized}${CHAT_SUFFIX}`, phone: normalized, isGroup: false };
  }

  const digits = raw.replace(/\D/g, '');
  const normalized = withCountryCode(digits, defaultCountryCode, input);
  return { jid: `${normalized}${CHAT_SUFFIX}`, phone: normalized, isGroup: false };
}

function withCountryCode(digits, defaultCountryCode, original) {
  let number = String(digits || '').replace(/^0+/, '');

  if (!number) {
    throw new ValidationError(`Número inválido: "${original}".`);
  }

  const countryCode = String(defaultCountryCode || '').replace(/\D/g, '');

  // Números "locais" (DDD + assinante) recebem o DDI padrão.
  if (countryCode && number.length <= 11 && !number.startsWith(countryCode + '0')) {
    number = `${countryCode}${number}`;
  }

  if (number.length < MIN_DIGITS || number.length > MAX_DIGITS) {
    throw new ValidationError(
      `Número inválido: "${original}". Informe entre ${MIN_DIGITS} e ${MAX_DIGITS} dígitos (padrão: 5511999999999).`,
    );
  }

  return number;
}

module.exports = { normalizeWhatsAppId, CHAT_SUFFIX };
