'use strict';

require('dotenv').config();

const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

function toBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on', 'sim'].includes(String(value).trim().toLowerCase());
}

function toInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * `trust proxy` do Express: false (padrão), número de hops, ou um IP/sub-rede.
 * Evita o valor `true`, que permite burlar o rate limit por IP.
 */
function toTrustProxy(value) {
  if (value === undefined || value === null || value === '') return false;
  const text = String(value).trim().toLowerCase();
  if (text === 'false' || text === '0') return false;
  if (/^\d+$/.test(text)) return Number(text);
  if (text === 'true') return 1;
  return text; // ex.: "loopback", "10.0.0.0/8"
}

const env = process.env.NODE_ENV || 'development';

const config = {
  env,
  isProduction: env === 'production',
  rootDir: ROOT_DIR,

  server: {
    host: process.env.HOST || '0.0.0.0',
    port: toInt(process.env.PORT, 3000),
    bodyLimit: process.env.BODY_LIMIT || '1mb',
    trustProxy: toTrustProxy(process.env.TRUST_PROXY),
  },

  /**
   * Quando API_KEY está vazia a autenticação fica desativada (útil em dev).
   * Em produção, sempre defina uma chave.
   */
  auth: {
    apiKey: String(process.env.API_KEY || '').trim(),
    headerName: 'x-api-key',
  },

  whatsapp: {
    session: process.env.SESSION_NAME || 'api-wpp',
    tokensDir: path.resolve(ROOT_DIR, process.env.TOKENS_DIR || 'tokens'),
    autoConnect: toBool(process.env.AUTO_CONNECT, true),
    headless: toBool(process.env.HEADLESS, true),
    useChrome: toBool(process.env.USE_CHROME, true),
    useInsecureChromiumArgs: toBool(process.env.INSECURE_CHROMIUM_ARGS, false),
    chromePath: String(process.env.CHROME_PATH || '').trim() || undefined,
    waVersion: String(process.env.WA_VERSION || '').trim() || undefined,
    logQR: toBool(process.env.LOG_QR, true),
    // Baixa o Chrome for Testing automaticamente quando não há Chrome no sistema.
    autoInstallChrome: toBool(process.env.AUTO_INSTALL_CHROME, true),
    // Quando true, repassa o stdout/stderr do Chrome para o log da aplicação.
    debugBrowser: toBool(process.env.DEBUG_BROWSER, false),
    autoReconnect: toBool(process.env.AUTO_RECONNECT, true),
    maxReconnectAttempts: toInt(process.env.MAX_RECONNECT_ATTEMPTS, 5),
    defaultCountryCode: String(process.env.DEFAULT_COUNTRY_CODE ?? '55').replace(/\D/g, ''),
    connectTimeoutMs: toInt(process.env.CONNECT_TIMEOUT_MS, 45000),
    sendTimeoutMs: toInt(process.env.SEND_TIMEOUT_MS, 30000),
  },

  rateLimit: {
    windowMs: toInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
    max: toInt(process.env.RATE_LIMIT_MAX, 60),
  },

  logLevel: String(process.env.LOG_LEVEL || 'info').toLowerCase(),
};

if (!Number.isFinite(config.server.port) || config.server.port <= 0 || config.server.port > 65535) {
  config.server.port = 3000;
}

module.exports = config;
module.exports.toBool = toBool;
module.exports.toInt = toInt;
