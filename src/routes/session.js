'use strict';

const express = require('express');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px 16px 48px; min-height: 100vh;
    background: radial-gradient(circle at 50% 0%, #14212b 0%, #0b141a 55%);
    color: #e9edef; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    display: flex; justify-content: center;
  }
  .shell { width: 100%; max-width: 560px; }
  .card {
    background: #111b21; border: 1px solid #22303a; border-radius: 16px;
    padding: 28px; box-shadow: 0 20px 60px rgba(0,0,0,.45);
  }
  .card + .card { margin-top: 18px; }
  .head { text-align: center; }
  h1 { font-size: 1.3rem; margin: 12px 0 8px; }
  h2 { font-size: 1rem; margin: 0 0 12px; color: #d1d7db; }
  p { line-height: 1.55; margin: 8px 0; font-size: .92rem; }
  .muted { color: #8696a0; }
  .pill {
    display: inline-block; padding: 5px 12px; border-radius: 999px;
    background: #202c33; border: 1px solid #2a3942; color: #aebac1;
    font-size: .75rem; letter-spacing: .02em;
  }
  .qr-wrap { display: flex; justify-content: center; margin: 20px 0 8px; }
  #qr {
    width: 290px; height: 290px; background: #fff; border-radius: 14px; padding: 12px;
    display: block;
  }
  #qr[data-empty="true"] { visibility: hidden; }
  button {
    width: 100%; margin-top: 16px; padding: 13px 18px; border-radius: 12px; border: 0;
    background: #00a884; color: #06241d; font-size: .95rem; font-weight: 600;
    cursor: pointer; transition: filter .15s ease, transform .05s ease;
  }
  button:hover:not(:disabled) { filter: brightness(1.08); }
  button:active:not(:disabled) { transform: translateY(1px); }
  button:disabled { opacity: .55; cursor: progress; }
  button.ghost { background: #202c33; color: #d1d7db; border: 1px solid #2a3942; }
  .ok { text-align: center; }
  .ok .icon { font-size: 2.2rem; }
  .ok strong { color: #00d9a0; }
  .badge {
    display: inline-block; margin-top: 18px; padding: 6px 14px; border-radius: 999px;
    background: #005c4b; font-size: .78rem;
  }
  .hint { min-height: 20px; text-align: center; font-size: .84rem; color: #f0b429; }
  table { width: 100%; border-collapse: collapse; font-size: .84rem; }
  td { padding: 7px 8px; border-bottom: 1px solid #1f2c34; vertical-align: top; }
  tr:last-child td { border-bottom: 0; }
  td.m { color: #00d9a0; font-family: ui-monospace, "Cascadia Code", Menlo, monospace; white-space: nowrap; }
  code, pre { font-family: ui-monospace, "Cascadia Code", Menlo, monospace; }
  pre {
    background: #0b141a; border: 1px solid #22303a; border-radius: 10px;
    padding: 14px; overflow-x: auto; font-size: .8rem; line-height: 1.5; margin: 10px 0;
  }
  pre code { color: #d1d7db; white-space: pre; }
  .k { color: #7ee787; }
  .v { color: #ffa657; }
  .note { font-size: .82rem; color: #8696a0; }
`;

function renderQrPage(status, qrDataUrl, { baseUrl, authRequired } = {}) {
  const connected = status.connected;
  const session = escapeHtml(status.session);
  const example = [
    `curl -X POST ${baseUrl}/api/messages/send \\`,
    '  -H "Content-Type: application/json" \\',
    `  -H "x-api-key: SUA_CHAVE" \\`,
    '  -d \'{"number":"5511999999999","message":"Olá!"}\'',
  ].join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WhatsApp · ${session}</title>
  <style>${STYLE}</style>
</head>
<body>
  <div class="shell">
    <section class="card">
      <div class="head">
        <span class="pill">sessão: ${session}</span>
        <h1 id="title">${connected ? 'WhatsApp conectado ✅' : 'Leia o QR Code'}</h1>
      </div>

      <div id="connected-card" class="ok" ${connected ? '' : 'hidden'}>
        <p class="muted">Sessão pronta para enviar mensagens.</p>
        <p class="muted" id="connected-at">${connected ? `Conectado em ${escapeHtml(formatDate(status.connectedAt))}` : ''}</p>
      </div>

      <div id="qr-card" ${connected ? 'hidden' : ''}>
        <p class="muted" style="text-align:center">
          Abra o WhatsApp no celular → <strong>Dispositivos conectados</strong> → <strong>Conectar dispositivo</strong>.
        </p>
        <div class="qr-wrap">
          <img id="qr" alt="QR Code do WhatsApp" src="${qrDataUrl || ''}" ${qrDataUrl ? '' : 'data-empty="true"'} />
        </div>
        <p class="muted" id="qr-meta" style="text-align:center;font-size:.8rem">
          ${qrDataUrl ? `Tentativa ${escapeHtml(status.qrAttempts ?? '-')} · atualizado em ${escapeHtml(formatDate(status.qrUpdatedAt))}` : 'Gerando QR Code...'}
        </p>
        <button id="refresh" type="button">🔄 Ler o QR Code novamente</button>
      </div>

      <p class="hint" id="hint"></p>
      <div style="text-align:center"><span class="badge" id="badge">estado: ${escapeHtml(status.state)}</span></div>
    </section>

    <section class="card">
      <h2>Como usar a API</h2>
      <p class="muted">Envie uma mensagem com um <code>POST</code> em <code>/api/messages/send</code>:</p>
      <pre><code>${escapeHtml(example)}</code></pre>
      <p class="note">
        ${authRequired
          ? 'A autenticação está ativa: envie a chave no header <code>x-api-key</code> (ou <code>Authorization: Bearer</code>).'
          : 'Autenticação desativada (API_KEY vazia) — defina uma chave no <code>.env</code> antes de expor a internet.'}
      </p>
      <table>
        <tr><td class="m">POST /api/messages/send</td><td>Envia texto — body <code>{ "number", "message" }</code></td></tr>
        <tr><td class="m">GET /api/session/status</td><td>Estado da conexão</td></tr>
        <tr><td class="m">GET /api/session/qr</td><td>Esta página</td></tr>
        <tr><td class="m">POST /api/session/qr/refresh</td><td>Gera um novo QR Code</td></tr>
        <tr><td class="m">POST /api/session/restart</td><td>Reinicia o navegador da sessão</td></tr>
        <tr><td class="m">POST /api/session/logout</td><td>Desconecta o celular</td></tr>
        <tr><td class="m">GET /health</td><td>Health check</td></tr>
      </table>
      <p class="note" style="margin-top:12px">
        O número aceita <code>5511999999999</code>, <code>(11) 99999-9999</code> ou um grupo <code>...@g.us</code>.
        Números com 10 ou 11 dígitos recebem o DDI 55 automaticamente.
      </p>
    </section>
  </div>

  <script>
    (function () {
      var params = new URLSearchParams(window.location.search);
      var apiKey = params.get('apiKey') || params.get('api_key');

      function withKey(url) {
        if (!apiKey) return url;
        return url + (url.indexOf('?') === -1 ? '?' : '&') + 'apiKey=' + encodeURIComponent(apiKey);
      }

      var qrImg = document.getElementById('qr');
      var qrCard = document.getElementById('qr-card');
      var okCard = document.getElementById('connected-card');
      var title = document.getElementById('title');
      var badge = document.getElementById('badge');
      var qrMeta = document.getElementById('qr-meta');
      var hint = document.getElementById('hint');
      var btn = document.getElementById('refresh');
      var connectedAt = document.getElementById('connected-at');
      var timer = null;

      function fmt(iso) {
        if (!iso) return '-';
        var d = new Date(iso);
        return isNaN(d.getTime()) ? '-' : d.toLocaleString('pt-BR');
      }

      function render(s) {
        badge.textContent = 'estado: ' + s.state;

        if (s.connected) {
          qrCard.hidden = true;
          okCard.hidden = false;
          title.textContent = 'WhatsApp conectado ✅';
          connectedAt.textContent = 'Conectado em ' + fmt(s.connectedAt);
          stopPolling();
          return null;
        }

        qrCard.hidden = false;
        okCard.hidden = true;
        title.textContent = 'Leia o QR Code';

        if (s.qr) {
          qrImg.src = s.qr;
          qrImg.removeAttribute('data-empty');
        }
        qrMeta.textContent = 'Tentativa ' + (s.qrAttempts != null ? s.qrAttempts : '-') +
          ' · atualizado em ' + fmt(s.qrUpdatedAt);
        return s;
      }

      function stopPolling() {
        if (timer) { clearInterval(timer); timer = null; }
      }

      function startPolling() {
        if (!timer) timer = setInterval(poll, 4000);
      }

      function poll() {
        return fetch(withKey('/api/session/qr?format=json'), { cache: 'no-store' })
          .then(function (r) {
            if (r.status === 401) {
              badge.textContent = 'estado: não autorizado';
              hint.textContent = 'Abra esta página com ?apiKey=SUA_CHAVE na URL.';
              stopPolling();
              return null;
            }
            return r.json();
          })
          .then(function (j) {
            if (!j || !j.data) return;
            render(j.data);
            if (!j.data.connected) startPolling();
          })
          .catch(function () {
            badge.textContent = 'estado: sem conexão com a API';
          });
      }

      btn.addEventListener('click', function () {
        btn.disabled = true;
        hint.textContent = 'Gerando um novo QR Code...';

        fetch(withKey('/api/session/qr/refresh'), { method: 'POST' })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (res) {
            if (!res.ok) {
              hint.textContent = (res.j && res.j.error && res.j.error.message) || 'Não foi possível gerar um novo QR Code.';
              return;
            }
            hint.textContent = res.j.data && res.j.data.alreadyConnected
              ? 'A sessão já está conectada.'
              : 'Novo QR Code gerado — aponte o celular.';
            return poll();
          })
          .catch(function () { hint.textContent = 'Erro de rede ao gerar o QR Code.'; })
          .then(function () { btn.disabled = false; });
      });

      poll();
    })();
  </script>
</body>
</html>`;
}

function createSessionRouter({ session, logger, config }) {
  const router = express.Router();

  /** GET /api/session/status */
  router.get('/status', (req, res) => {
    res.json({ success: true, data: session.getStatus() });
  });

  /** GET /api/session/qr — página HTML com o QR; ?format=json devolve JSON. */
  router.get('/qr', (req, res) => {
    const status = session.getStatus();
    const qrDataUrl = session.getQrDataUrl();
    const baseUrl = `${req.protocol}://${req.get('host')}`;

    if (req.query.format === 'json') {
      res.set('Cache-Control', 'no-store');
      return res.json({
        success: true,
        data: {
          ...status,
          qrAttempts: session.qr?.attempts ?? null,
          qr: qrDataUrl,
        },
      });
    }

    if (!qrDataUrl && !status.connected && status.state === 'stopped') {
      // Ajuda quem abre a página antes do servidor conectar.
      session.start().catch(() => {});
    }

    return res.type('html').send(
      renderQrPage({ ...status, qrAttempts: session.qr?.attempts ?? null }, qrDataUrl, {
        baseUrl,
        authRequired: Boolean(config?.auth?.apiKey),
      }),
    );
  });

  /** POST /api/session/qr/refresh — força um novo QR Code. */
  router.post('/qr/refresh', async (req, res, next) => {
    try {
      if (session.isConnected()) {
        return res.json({
          success: true,
          message: 'A sessão já está conectada.',
          data: { alreadyConnected: true },
        });
      }

      const result = await session.refreshQr();
      logger.info(`QR Code atualizado (${result.source || 'desconhecido'}).`);

      return res.json({
        success: true,
        message: result.alreadyConnected
          ? 'A sessão já está conectada.'
          : 'Novo QR Code gerado.',
        data: {
          ...result,
          ...session.getStatus(),
          qrAttempts: session.qr?.attempts ?? null,
          qr: session.getQrDataUrl(),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  /** POST /api/session/connect — inicia a sessão (idempotente). */
  router.post('/connect', async (req, res) => {
    if (session.isConnected()) {
      return res.json({ success: true, message: 'Sessão já está conectada.', data: session.getStatus() });
    }

    session.start().catch(() => {
      /* estado/erro já tratado na sessão */
    });

    return res.status(202).json({
      success: true,
      message: 'Conexão iniciada. Leia o QR Code em GET /api/session/qr.',
      data: session.getStatus(),
    });
  });

  /** POST /api/session/restart — reinicia o navegador/mantém os tokens. */
  router.post('/restart', async (req, res, next) => {
    try {
      const status = await session.restart();
      return res.json({ success: true, message: 'Sessão reiniciada.', data: status });
    } catch (error) {
      return next(error);
    }
  });

  /** POST /api/session/logout — desconecta o celular; body { clearSession: true } apaga os tokens. */
  router.post('/logout', async (req, res, next) => {
    try {
      const clearSession = Boolean((req.body || {}).clearSession ?? req.query.clearSession === 'true');
      const result = await session.logout({ removeSession: clearSession });
      logger.info('Sessão encerrada (logout).');
      return res.json({
        success: true,
        message: clearSession ? 'Sessão desconectada e tokens removidos.' : 'Sessão desconectada.',
        data: { ...result, status: session.getStatus() },
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { createSessionRouter, renderQrPage };
