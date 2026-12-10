'use strict';

const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const config = require('./config');
const { createLogger } = require('./utils/logger');
const { createAuthMiddleware } = require('./middleware/auth');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { createJsonBodyParser } = require('./middleware/jsonBody');
const { createMessagesRouter } = require('./routes/messages');
const { createSessionRouter } = require('./routes/session');
const { WhatsAppSession } = require('./wpp/session');

const logger = createLogger(config.logLevel);

/** Lê o limite de memória do container (cgroup v2 ou v1). */
function readMemoryLimitMb() {
  const files = ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'];

  for (const file of files) {
    try {
      const raw = fs.readFileSync(file, 'utf8').trim();
      if (!raw || raw === 'max') continue;
      const bytes = Number(raw);
      // ignora "sem limite" (valor gigantesco do cgroup v1)
      if (Number.isFinite(bytes) && bytes > 0 && bytes < 1024 ** 5) {
        return Math.round(bytes / 1024 / 1024);
      }
    } catch {
      /* arquivo não existe nesta plataforma */
    }
  }

  return null;
}

/**
 * Diagnóstico de ambiente: é o primeiro lugar para olhar quando o navegador
 * não sobe em containers (Railway, Render, Fly.io, Docker).
 */
function logEnvironment() {
  logger.info(`Node ${process.version} · ${process.platform}/${process.arch} · ambiente: ${config.env}`);
  logger.info(`Porta: ${config.server.port} (PORT=${process.env.PORT || 'não definido'}) · host: ${config.server.host}`);

  const limitMb = readMemoryLimitMb();
  if (limitMb) {
    logger.info(`Limite de memória do container: ${limitMb} MB`);
    if (limitMb < 1024) {
      logger.warn(
        `Memória baixa (${limitMb} MB). O Chrome com WhatsApp Web consome ~900 MB após o login — ` +
          'use pelo menos 1 GB ou o navegador será encerrado por falta de memória.',
      );
    }
  }

  if (!config.whatsapp.useChrome) {
    logger.info('USE_CHROME=false — usando o Chromium do Puppeteer.');
    return;
  }

  const candidates = [];

  if (config.whatsapp.chromePath) candidates.push(config.whatsapp.chromePath);

  try {
    const { Launcher } = require('chrome-launcher');
    const found = Launcher.getFirstInstallation();
    if (found) candidates.push(found);
  } catch {
    /* chrome-launcher indisponível */
  }

  candidates.push(
    ...(process.platform === 'win32'
      ? ['chrome', 'chrome.exe']
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']),
  );

  let lastError = null;

  for (const binary of [...new Set(candidates.filter(Boolean))]) {
    try {
      const version = execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 15_000 });
      logger.info(`Chrome detectado em "${binary}": ${version.trim()}`);
      return;
    } catch (error) {
      lastError = { binary, error };
      // EPERM/restrição de sandbox não indica problema real do Chrome
      if (error.code === 'EPERM') {
        logger.debug(`Não foi possível verificar o Chrome em "${binary}" (ambiente restrito).`);
        return;
      }
    }
  }

  if (lastError) {
    logger.error(`Não foi possível executar o Chrome: ${lastError.binary} — ${lastError.error.message}`);
    const detail = String(lastError.error.stderr || '').trim();
    if (detail) logger.error(`Saída do Chrome: ${detail}`);
  }

  logger.warn(
    'Dica: se a imagem não tiver Chrome, rode com USE_CHROME=false (Chromium do Puppeteer) ' +
      'ou instale o Chrome. Para ver o erro cru do navegador, use DEBUG_BROWSER=true.',
  );
}

function createApp({ session }) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.server.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: false, // a página do QR usa <img> com data URL
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(cors());
  // Parser próprio: aceita UTF-8 e converte automaticamente corpos em Windows-1252.
  app.use(createJsonBodyParser({ limit: config.server.bodyLimit, logger }));
  app.use(express.urlencoded({ extended: true, limit: config.server.bodyLimit }));

  if (config.logLevel === 'debug') {
    app.use(morgan('tiny', { stream: { write: (line) => logger.debug(line.trim()) } }));
  }

  app.get('/health', (req, res) => {
    const status = session.getStatus();
    res.json({
      status: 'ok',
      uptime: Math.round(process.uptime()),
      whatsapp: { state: status.state, connected: status.connected },
    });
  });

  app.get('/', (req, res) => {
    res.json({
      name: 'API WhatsApp (WPPConnect)',
      version: require('../package.json').version,
      docs: {
        'POST /api/messages/send': {
          description: 'Envia uma mensagem de texto',
          body: { number: '5511999999999', message: 'Olá!' },
          notes: [
            'Aceita número com ou sem DDI. Números com 10/11 dígitos recebem o DDI padrão (55).',
            'Aceita também grupo no formato "1203...-16...@g.us".',
            'Campos alternativos: phone/to/numero e text/msg/mensagem.',
          ],
        },
        'GET /api/session/status': 'Mostra o estado da conexão.',
        'GET /api/session/qr': 'Página HTML com o QR Code de autenticação (autentique o WhatsApp).',
        'POST /api/session/qr/refresh': 'Gera um novo QR Code.',
        'POST /api/session/connect': 'Inicia a sessão.',
        'POST /api/session/restart': 'Reinicia o navegador da sessão.',
        'POST /api/session/logout': 'Desconecta o celular (body: { "clearSession": true } apaga os tokens).',
        'GET /health': 'Health check.',
      },
      auth: config.auth.apiKey ? 'header x-api-key, Authorization: Bearer <chave> ou ?apiKey=<chave>' : 'desativada',
    });
  });

  app.use('/api', createAuthMiddleware(config));
  app.use('/api/messages', createMessagesRouter({ session, config, logger }));
  app.use('/api/session', createSessionRouter({ session, config, logger }));

  app.use(notFoundHandler);
  app.use(errorHandler(logger));

  return app;
}

async function main() {
  logEnvironment();

  const session = new WhatsAppSession({ config, logger });
  const app = createApp({ session });

  const server = app.listen(config.server.port, config.server.host, () => {
    const shownHost = config.server.host === '0.0.0.0' ? 'localhost' : config.server.host;
    logger.info(`API WhatsApp ouvindo em http://${shownHost}:${config.server.port}`);
    logger.info(`QR Code: http://${shownHost}:${config.server.port}/api/session/qr`);
    if (!config.auth.apiKey) {
      logger.warn('API_KEY não definida: a API está SEM autenticação. Defina uma chave no .env antes de expor.');
    }
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      logger.error(`A porta ${config.server.port} já está em uso. Ajuste PORT no .env.`);
    } else {
      logger.error('Falha no servidor HTTP:', error.message);
    }
    process.exit(1);
  });

  if (config.whatsapp.autoConnect) {
    session
      .start()
      .catch((error) => logger.error('Não foi possível iniciar a sessão do WhatsApp:', error?.message || error));
  } else {
    logger.info('AUTO_CONNECT=false — inicie a sessão com POST /api/session/connect.');
  }

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Recebido ${signal}. Encerrando...`);

    const forceExit = setTimeout(() => process.exit(1), 20_000);
    forceExit.unref();

    try {
      await new Promise((resolve) => server.close(resolve));
      await session.stop({ reason: `shutdown (${signal})` });
    } catch (error) {
      logger.error('Erro durante o encerramento:', error?.message || error);
    }

    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error('Promise rejeitada sem tratamento:', reason instanceof Error ? reason.stack : reason);
  });

  return { app, server, session };
}

if (require.main === module) {
  main().catch((error) => {
    logger.error('Falha fatal ao iniciar a API:', error?.stack || error);
    process.exit(1);
  });
}

module.exports = { createApp, main };
