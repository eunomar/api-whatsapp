'use strict';

const fs = require('node:fs');
const path = require('node:path');

const wppconnectPackage = require('@wppconnect-team/wppconnect');
const puppeteer = require('puppeteer');

const { AppError, ValidationError } = require('../utils/errors');
const { sleep, withTimeout } = require('../utils/timeout');
const {
  findSystemChrome,
  installChromeForTesting,
  findMissingLibraries,
} = require('../utils/chrome');

const STATES = Object.freeze({
  STOPPED: 'stopped',
  STARTING: 'starting',
  QRCODE: 'qrcode',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  ERROR: 'error',
});

/** Estados do WPPConnect que significam "pronto para enviar". */
const READY_STATUSES = new Set(['islogged', 'connected', 'inchat', 'chatsavailable', 'successchat', 'chatavailable']);

const CLOSED_STATUSES = new Set(['browserclose', 'serverclose', 'autoclose', 'disconnectedmobile']);

/** Argumentos padrão do Chromium usados pelo WPPConnect (com fallback local). */
let cachedChromiumArgs = null;

function getDefaultChromiumArgs() {
  if (cachedChromiumArgs) return [...cachedChromiumArgs];

  try {
    // eslint-disable-next-line import/no-dynamic-require, global-require
    const config = require('@wppconnect-team/wppconnect/dist/config/puppeteer.config.js');
    const args = config?.puppeteerConfig?.chromiumArgs;
    if (Array.isArray(args) && args.length) {
      cachedChromiumArgs = [...args];
      return [...cachedChromiumArgs];
    }
  } catch {
    /* usa a lista local abaixo */
  }

  cachedChromiumArgs = [
    '--log-level=3',
    '--no-default-browser-check',
    '--no-experiments',
    '--ignore-gpu-blacklist',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-default-apps',
    '--enable-features=NetworkService',
    '--disable-webgl',
    '--disable-infobars',
    '--window-position=0,0',
    '--disable-threaded-animation',
    '--disable-threaded-scrolling',
    '--disable-in-process-stack-traces',
    '--disable-histogram-customizer',
    '--disable-gl-extensions',
    '--disable-composited-antialiasing',
    '--disable-canvas-aa',
    '--disable-3d-apis',
    '--disable-accelerated-2d-canvas',
    '--disable-accelerated-jpeg-decoding',
    '--disable-accelerated-mjpeg-decode',
    '--disable-app-list-dismiss-on-blur',
    '--disable-accelerated-video-decode',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-blink-features=AutomationControlled',
  ];

  return [...cachedChromiumArgs];
}

/** Chrome como root (containers) só inicia com --no-sandbox. */
function isRunningAsRoot() {
  return process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0;
}

function resolveCreate() {
  const candidates = [
    wppconnectPackage?.create,
    wppconnectPackage?.default?.create,
    wppconnectPackage?.WppConnect?.create,
    wppconnectPackage?.default,
  ];
  const create = candidates.find((candidate) => typeof candidate === 'function');
  if (!create) {
    throw new Error('Não foi possível localizar a função create() do @wppconnect-team/wppconnect.');
  }
  return create;
}

class WhatsAppSession {
  constructor({ config, logger }) {
    this.config = config;
    this.logger = logger;

    this.client = null;
    this.state = STATES.STOPPED;
    this.stateReason = 'sessão não iniciada';
    this.rawStatus = null;
    this.lastError = null;
    this.qr = null; // { base64, ascii, attempts, updatedAt, urlCode }
    this.connectPromise = null;
    this.startedAt = null;
    this.connectedAt = null;
    this.sentCount = 0;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.stopping = false;
    this.runId = 0;
    this.resolvedChromePath = null;
  }

  isConnected() {
    return this.state === STATES.CONNECTED && Boolean(this.client);
  }

  /* ------------------------------------------------------------------ */
  /* Ciclo de vida                                                       */
  /* ------------------------------------------------------------------ */

  start() {
    if (this.client) return Promise.resolve(this.client);
    if (this.connectPromise) return this.connectPromise;
    if (this.stopping) return Promise.reject(new AppError('A sessão está sendo encerrada.', { statusCode: 409, code: 'SESSION_STOPPING' }));

    this.startedAt = new Date().toISOString();
    this._setState(STATES.STARTING, 'abrindo navegador');
    this.logger.info(`Iniciando sessão "${this.config.whatsapp.session}"...`);

    const runId = ++this.runId;

    const promise = this._ensureBrowser()
      .then(() => resolveCreate()(this._buildOptions()))
      .then(async (client) => {
        // Sessão parada/reiniciada enquanto o navegador subia: descarta este cliente.
        if (runId !== this.runId) {
          Promise.resolve()
            .then(() => client?.close?.())
            .catch(() => {});
          return client;
        }

        this.client = client;
        this.lastError = null;
        this._attachClientEvents(client);

        const connected = await this._probeConnected(client);

        if (runId === this.runId) {
          if (connected) {
            this.connectedAt = new Date().toISOString();
            this.reconnectAttempts = 0;
            this.qr = null;
            this._setState(STATES.CONNECTED, 'sessão autenticada');
            this.logger.info(`Sessão "${this.config.whatsapp.session}" conectada.`);
          } else if (this.state === STATES.STARTING) {
            this._setState(STATES.CONNECTING, 'aguardando autenticação');
            this.logger.info('Navegador pronto. Aguardando leitura do QR Code (ou restauração da sessão).');
          }
        }

        return client;
      })
      .catch((error) => {
        if (runId !== this.runId) return null; // falha esperada de uma sessão já abandonada

        const message = error?.message || String(error);

        // Ajuda extra quando o navegador não sobe (caso mais comum em container).
        this.lastError = /Failed to launch the browser process/i.test(message)
          ? `${message} — dica: em container o Chrome precisa de --no-sandbox; suba com DEBUG_BROWSER=true para ver a saída crua do navegador.`
          : message;

        this.logger.error('Falha ao iniciar a sessão do WhatsApp:', error?.stack || message);
        this._setState(STATES.ERROR, this.lastError);
        throw error;
      });

    this.connectPromise = promise;

    promise
      .finally(() => {
        if (this.connectPromise === promise) this.connectPromise = null;
      })
      .catch(() => {});

    return promise;
  }

  /**
   * Garante um navegador disponível antes de chamar o WPPConnect:
   *  1) CHROME_PATH informado;
   *  2) Chrome do sistema (chrome-launcher);
   *  3) Chrome for Testing já baixado pelo Puppeteer;
   *  4) baixa o Chrome for Testing compatível (AUTO_INSTALL_CHROME=true).
   */
  async _ensureBrowser() {
    const wa = this.config.whatsapp;

    if (wa.chromePath) {
      this.resolvedChromePath = wa.chromePath;
      return;
    }

    if (wa.useChrome && findSystemChrome()) return; // o WPPConnect acha o Chrome do sistema sozinho
    if (this.resolvedChromePath) return;

    let executable = null;
    try {
      executable = await puppeteer.executablePath();
    } catch {
      /* ainda não baixado */
    }

    if (!executable || !fs.existsSync(executable)) {
      if (!wa.autoInstallChrome) {
        this.logger.warn('Nenhum Chrome encontrado e AUTO_INSTALL_CHROME=false.');
        return;
      }

      await installChromeForTesting(this.logger);
      executable = await puppeteer.executablePath();
    }

    if (!executable || !fs.existsSync(executable)) {
      throw new AppError('Chrome não encontrado e não foi possível baixá-lo.', {
        statusCode: 503,
        code: 'CHROME_NOT_AVAILABLE',
      });
    }

    this.resolvedChromePath = executable;
    this.logger.info(`Usando Chrome for Testing em: ${executable}`);

    const missing = await findMissingLibraries(executable);
    if (missing.length) {
      this.logger.error(`Bibliotecas do sistema ausentes para o Chrome: ${missing.join(', ')}`);
      this.logger.warn(
        'Instale as dependências (ex.: apt-get install -y libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 ' +
          'libasound2t64 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libcups2 libxfixes3) ' +
          'ou use uma imagem Docker com o Chrome.',
      );
    }
  }

  /** Pergunta ao WhatsApp Web se a sessão está autenticada agora. */
  async _probeConnected(client) {
    try {
      // isAuthenticated() (WPP.conn.isAuthenticated) é o sinal confiável de "logado".
      if (typeof client?.isAuthenticated === 'function') {
        const authenticated = await withTimeout(Promise.resolve(client.isAuthenticated()), 15_000, 'probe timeout');
        return Boolean(authenticated);
      }

      if (typeof client?.getConnectionState === 'function') {
        const state = await withTimeout(Promise.resolve(client.getConnectionState()), 10_000, 'probe timeout');
        return String(state || '').toUpperCase() === 'CONNECTED';
      }
    } catch {
      /* mantém o estado atual; o statusFind confirma depois */
    }

    return false;
  }

  /** Garante que exista um cliente conectado, aguardando até `timeoutMs`. */
  async ensureConnected(timeoutMs = this.config.whatsapp.connectTimeoutMs) {
    if (this.isConnected()) return this.client;

    if (!this.connectPromise && !this.stopping && this.state !== STATES.STARTING) {
      this.start().catch(() => {
        /* o erro já foi registrado em start() */
      });
    }

    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      if (this.isConnected()) return this.client;

      if (this.state === STATES.ERROR && this.lastError) {
        throw new AppError(`Não foi possível conectar ao WhatsApp: ${this.lastError}`, {
          statusCode: 503,
          code: 'WHATSAPP_CONNECTION_ERROR',
          details: { state: this.state },
        });
      }

      // Aguardando leitura humana do QR: não faz sentido segurar a requisição.
      if (this.state === STATES.QRCODE) {
        throw new AppError(
          'WhatsApp não autenticado. Leia o QR Code em GET /api/session/qr e tente novamente.',
          {
            statusCode: 503,
            code: 'WHATSAPP_NOT_AUTHENTICATED',
            details: { state: this.state, qrAvailable: Boolean(this.qr) },
          },
        );
      }

      await sleep(500);
    }

    throw new AppError(
      'WhatsApp não está conectado. Autentique-se lendo o QR Code em GET /api/session/qr e tente novamente.',
      {
        statusCode: 503,
        code: 'WHATSAPP_NOT_CONNECTED',
        details: { state: this.state, qrAvailable: Boolean(this.qr) },
      },
    );
  }

  async sendText(jid, message) {
    const client = await this.ensureConnected();
    const timeoutMs = this.config.whatsapp.sendTimeoutMs;

    let result;
    try {
      result = await withTimeout(
        client.sendText(jid, message),
        timeoutMs,
        `O WhatsApp não respondeu ao envio em ${Math.round(timeoutMs / 1000)}s.`,
      );
    } catch (error) {
      const reason = error?.message || String(error);

      if (/not connected|disconnected|closed|session/i.test(reason)) {
        this._setState(STATES.DISCONNECTED, reason);
      }

      if (error?.name === 'TimeoutError') {
        throw new AppError(reason, { statusCode: 504, code: 'SEND_TIMEOUT', details: { to: jid } });
      }

      throw new AppError(`Falha ao enviar a mensagem: ${reason}`, {
        statusCode: 502,
        code: 'SEND_FAILED',
        details: { to: jid },
      });
    }

    this.sentCount += 1;

    const rawId = result?.id?._serialized || result?.id || result?.messageId || null;

    return {
      to: jid,
      messageId: typeof rawId === 'string' ? rawId : rawId ? String(rawId) : null,
      ack: typeof result?.ack === 'number' ? result.ack : null,
      timestamp: result?.timestamp ? new Date(Number(result.timestamp) * 1000).toISOString() : new Date().toISOString(),
    };
  }

  async stop({ removeSession = false, reason = 'encerrada manualmente' } = {}) {
    this.stopping = true;
    this.runId += 1; // invalida qualquer conexão em andamento
    this._clearReconnect();

    const client = this.client;
    this.client = null;
    this.connectPromise = null;

    if (client) {
      try {
        if (typeof client.close === 'function') {
          await withTimeout(Promise.resolve(client.close()), 15_000, 'close timeout');
        }
      } catch (error) {
        this.logger.warn('Falha ao fechar o cliente do WhatsApp:', error?.message || error);
      }
    }

    if (removeSession && this.config.whatsapp.tokensDir) {
      const sessionPath = path.join(this.config.whatsapp.tokensDir, this.config.whatsapp.session);
      try {
        fs.rmSync(sessionPath, { recursive: true, force: true });
        this.logger.info(`Sessão removida do disco: ${sessionPath}`);
      } catch (error) {
        this.logger.warn('Não foi possível remover a pasta da sessão:', error?.message || error);
      }
    }

    this.connectedAt = null;
    this.qr = null;
    this._setState(STATES.STOPPED, reason);
    this.stopping = false;
  }

  /** Encerra a sessão no WhatsApp (desconecta o celular) opcionalmente apagando os tokens. */
  async logout({ removeSession = false } = {}) {
    const client = this.client;

    if (client && typeof client.logout === 'function') {
      try {
        await withTimeout(Promise.resolve(client.logout()), 20_000, 'logout timeout');
      } catch (error) {
        this.logger.warn('Falha ao executar logout no WhatsApp:', error?.message || error);
        throw new AppError(`Falha ao desconectar a sessão: ${error?.message || error}`, {
          statusCode: 502,
          code: 'LOGOUT_FAILED',
        });
      }
    }

    await this.stop({ removeSession, reason: 'logout' });
    return { loggedOut: true, removedSession: removeSession };
  }

  /** Força um novo QR Code (reaproveita o da tela se for diferente; senão reinicia o navegador). */
  async refreshQr() {
    if (this.isConnected()) return { alreadyConnected: true, refreshed: false };

    if (!this.client) {
      this.start().catch(() => {});
      return { refreshed: false, source: 'start' };
    }

    try {
      if (typeof this.client.getQrCode === 'function') {
        const qr = await withTimeout(Promise.resolve(this.client.getQrCode()), 20_000, 'getQrCode timeout');
        const changed = qr?.base64Image && qr.base64Image !== this.qr?.base64;

        if (changed) {
          this._handleQr(qr.base64Image, null, this.qr?.attempts ?? null, qr.urlCode);
          return { refreshed: true, source: 'page' };
        }
      }
    } catch (error) {
      this.logger.debug('getQrCode indisponível:', error?.message || error);
    }

    // Sem QR novo na tela: reinicia o navegador para emitir um QR inédito.
    await this.restart();
    await this._waitForQr(30_000);
    return { refreshed: true, source: 'restart' };
  }

  /** Aguarda até existir um QR disponível (ou a sessão conectar). */
  async _waitForQr(timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.qr || this.isConnected()) return true;
      await sleep(500);
    }
    return false;
  }

  async restart(options = {}) {
    this.logger.info('Reiniciando sessão do WhatsApp...');
    await this.stop({ reason: 'restart' });
    await sleep(1500);

    // Não aguarda o login: sem QR lido, create() só resolve depois da autenticação.
    this.start().catch((error) => {
      this.logger.error('Reconexão falhou:', error?.message || error);
    });

    return this.getStatus();
  }

  /* ------------------------------------------------------------------ */
  /* Status / QR                                                          */
  /* ------------------------------------------------------------------ */

  getStatus() {
    return {
      session: this.config.whatsapp.session,
      state: this.state,
      connected: this.isConnected(),
      reason: this.stateReason,
      rawStatus: this.rawStatus,
      qrAvailable: Boolean(this.qr),
      qrUpdatedAt: this.qr?.updatedAt || null,
      startedAt: this.startedAt,
      connectedAt: this.connectedAt,
      sentCount: this.sentCount,
      lastError: this.lastError,
      autoReconnect: this.config.whatsapp.autoReconnect,
    };
  }

  getQrDataUrl() {
    return this.qr?.base64 || null;
  }

  /* ------------------------------------------------------------------ */
  /* Internos                                                             */
  /* ------------------------------------------------------------------ */

  _setState(state, reason) {
    if (this.state === state && this.stateReason === reason) return;
    this.logger.debug(`Estado da sessão: ${this.state} -> ${state} (${reason || '-'})`);
    this.state = state;
    this.stateReason = reason || '';
  }

  _buildOptions() {
    const { whatsapp: wa } = this.config;
    // Eventos de um navegador antigo (ex.: browserClose após stop) são ignorados.
    const runId = this.runId;

    const puppeteerOptions = {
      timeout: Math.max(wa.connectTimeoutMs, 60_000),
    };

    // Diagnóstico: mostra a saída crua do Chrome no log quando a inicialização falha.
    if (wa.debugBrowser) {
      puppeteerOptions.dumpio = true;
    }

    const chromePath = wa.chromePath || this.resolvedChromePath;
    if (chromePath) {
      puppeteerOptions.executablePath = chromePath;
    }

    // Sempre passamos a lista explícita de argumentos: assim o --no-sandbox é
    // garantido quando o processo roda como root (Docker/Railway/Render),
    // independentemente de variáveis de ambiente que possam sobrescrever o ENV.
    const browserArgs = getDefaultChromiumArgs();
    const asRoot = isRunningAsRoot();

    if (asRoot || wa.useInsecureChromiumArgs) {
      for (const arg of ['--no-sandbox', '--disable-setuid-sandbox']) {
        if (!browserArgs.includes(arg)) browserArgs.push(arg);
      }

      if (asRoot) {
        this.logger.info('Executando como root: adicionando --no-sandbox ao Chrome (obrigatório em container).');
      }
    }

    const options = {
      session: wa.session,
      // Pasta onde o perfil do navegador / tokens da sessão é persistido.
      folderNameToken: wa.tokensDir,
      headless: wa.headless,
      useChrome: wa.useChrome,
      // Já tratamos os argumentos acima; evita que o WPPConnect acrescente
      // --ignore-certificate-errors por conta própria.
      useInsecureChromiumArgs: false,
      browserArgs,
      logQR: wa.logQR,
      disableWelcome: true,
      updatesLog: false,
      // Resolve após o navegador/injeção ficar pronto (o login é acompanhado por statusFind).
      waitForLogin: false,
      // 0 = nunca fecha o navegador sozinho enquanto aguarda o QR Code.
      autoClose: 0,
      whatsappVersion: wa.waVersion,
      puppeteerOptions,
      catchQR: (base64Qr, asciiQR, attempts, urlCode) => {
        if (runId !== this.runId) return;
        this._handleQr(base64Qr, asciiQR, attempts, urlCode);
      },
      statusFind: (statusSession) => {
        if (runId !== this.runId) return;
        this._handleStatus(statusSession);
      },
    };

    for (const [key, value] of Object.entries(options)) {
      if (value === undefined) delete options[key];
    }

    return options;
  }

  _handleQr(base64Qr, asciiQR, attempts, urlCode) {
    if (!base64Qr) return;

    this.qr = {
      base64: base64Qr,
      ascii: asciiQR || null,
      attempts: attempts ?? null,
      urlCode: urlCode || null,
      updatedAt: new Date().toISOString(),
    };

    this._setState(STATES.QRCODE, 'aguardando leitura do QR Code');

    try {
      const qrFile = path.join(this.config.whatsapp.tokensDir, `${this.config.whatsapp.session}.qr.png`);
      fs.mkdirSync(path.dirname(qrFile), { recursive: true });
      fs.writeFileSync(qrFile, Buffer.from(base64Qr.replace(/^data:image\/png;base64,/, ''), 'base64'));
      this.logger.debug(`QR Code salvo em ${qrFile}`);
    } catch (error) {
      this.logger.debug('Não foi possível salvar o QR Code em disco:', error?.message || error);
    }

    this.logger.info('QR Code gerado. Leia em GET /api/session/qr (ou no terminal, se LOG_QR=true).');
  }

  _handleStatus(statusSession) {
    this.rawStatus = statusSession;
    const status = String(statusSession || '').toLowerCase();

    if (READY_STATUSES.has(status)) {
      this.reconnectAttempts = 0;
      this.qr = null;
      if (!this.connectedAt) this.connectedAt = new Date().toISOString();
      this._setState(STATES.CONNECTED, `whatsapp: ${statusSession}`);
      return;
    }

    if (CLOSED_STATUSES.has(status)) {
      this.connectedAt = null;
      if (status === 'disconnectedmobile') {
        this._setState(STATES.DISCONNECTED, 'desconectado pelo celular');
      } else {
        this.client = null; // navegador morreu: descarta o cliente para permitir reconectar
        this._setState(STATES.STOPPED, `navegador encerrado (${statusSession})`);
      }
      this._scheduleReconnect();
      return;
    }

    switch (status) {
      case 'notlogged':
      case 'phonenotconnected':
        this._setState(this.qr ? STATES.QRCODE : STATES.CONNECTING, 'aguardando autenticação');
        break;
      case 'qrcodereadsuccess':
        this._setState(STATES.CONNECTING, 'QR Code lido, sincronizando');
        break;
      case 'qrcodereaderror':
        this._setState(STATES.QRCODE, 'falha ao ler o QR Code, gerando outro');
        break;
      default:
        this._setState(this.state === STATES.STOPPED ? STATES.STARTING : this.state, `whatsapp: ${statusSession}`);
    }
  }

  _scheduleReconnect() {
    const wa = this.config.whatsapp;

    if (!wa.autoReconnect || this.stopping) return;
    if (this.reconnectAttempts >= wa.maxReconnectAttempts) {
      this.logger.warn('Limite de reconexões automáticas atingido. Use POST /api/session/restart.');
      return;
    }

    this._clearReconnect();

    const attempt = this.reconnectAttempts + 1;
    this.reconnectAttempts = attempt;
    const delay = Math.min(5000 * attempt, 30_000);

    this.logger.warn(`Sessão caiu. Tentando reconectar (${attempt}/${wa.maxReconnectAttempts}) em ${delay / 1000}s...`);

    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try {
        await this.restart();
      } catch (error) {
        this.logger.error('Reconexão automática falhou:', error?.message || error);
        this._scheduleReconnect();
      }
    }, delay);

    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _attachClientEvents(client) {
    if (!client || typeof client.on !== 'function') return;

    const safeOn = (event, handler) => {
      try {
        client.on(event, (...args) => {
          if (this.client !== client) return; // cliente já descartado
          handler(...args);
        });
      } catch {
        /* evento não suportado nesta versão */
      }
    };

    safeOn('stateChange', (state) => {
      this.rawStatus = state;
      const value = String(state || '').toLowerCase();
      if (value === 'conflict' || value === 'unpaired') {
        this._setState(STATES.DISCONNECTED, `estado: ${state}`);
        this._scheduleReconnect();
      }
    });

    safeOn('disconnected', (reason) => {
      this.logger.warn('WhatsApp desconectado:', reason);
      this.connectedAt = null;
      this._setState(STATES.DISCONNECTED, `desconectado: ${reason}`);
      this._scheduleReconnect();
    });
  }
}

module.exports = { WhatsAppSession, STATES };
