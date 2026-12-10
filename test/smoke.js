'use strict';

/**
 * Smoke test da camada HTTP (não abre o navegador).
 * Usa uma sessão falsa para validar rotas, validação e autenticação.
 *
 *   node test/smoke.js
 */

process.env.API_KEY = 'test-key';
process.env.LOG_LEVEL = 'error';

const assert = require('node:assert/strict');

const config = require('../src/config');
const { createApp } = require('../src/index');

const sentMessages = [];

const fakeStatus = {
  session: 'test-session',
  state: 'connected',
  connected: true,
  reason: 'teste',
  rawStatus: 'inChat',
  qrAvailable: false,
  qrUpdatedAt: null,
  startedAt: new Date().toISOString(),
  connectedAt: new Date().toISOString(),
  sentCount: 0,
  lastError: null,
  autoReconnect: true,
};

const fakeSession = {
  qr: null,
  isConnected: () => true,
  getStatus: () => ({ ...fakeStatus, sentCount: sentMessages.length }),
  getQrDataUrl: () => null,
  start: async () => ({}),
  stop: async () => {},
  restart: async () => fakeStatus,
  refreshQr: async () => ({ refreshed: true, source: 'test' }),
  logout: async ({ removeSession } = {}) => ({ loggedOut: true, removedSession: Boolean(removeSession) }),
  async sendText(jid, message) {
    if (jid.endsWith('@g.us')) {
      sentMessages.push({ jid, message });
      return { to: jid, messageId: `group_${sentMessages.length}`, ack: 1, timestamp: new Date().toISOString() };
    }
    sentMessages.push({ jid, message });
    return {
      to: jid,
      messageId: `true_${jid}_3EB0ABCDEF`,
      ack: 1,
      timestamp: new Date().toISOString(),
    };
  },
};

async function main() {
  const app = createApp({ session: fakeSession });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { 'x-api-key': 'test-key' };
  let passed = 0;

  const check = (name, condition, extra) => {
    if (!condition) {
      console.error(`  ✗ ${name}`, extra ?? '');
      throw new Error(`Falha no teste: ${name}`);
    }
    passed += 1;
    console.log(`  ✓ ${name}`);
  };

  const request = async (path, { method = 'GET', body, headers = {} } = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: response.status, json };
  };

  console.log('\nAPI WhatsApp — smoke test\n');

  const health = await request('/health');
  check('GET /health responde 200', health.status === 200 && health.json.status === 'ok', health);

  const root = await request('/');
  check('GET / retorna a lista de endpoints', root.status === 200 && Boolean(root.json.docs), root.json);

  const noAuth = await request('/api/session/status');
  check('sem API key -> 401', noAuth.status === 401 && noAuth.json.error.code === 'UNAUTHORIZED', noAuth.json);

  const wrongAuth = await request('/api/session/status', { headers: { 'x-api-key': 'errada' } });
  check('API key errada -> 401', wrongAuth.status === 401, wrongAuth.json);

  const status = await request('/api/session/status', { headers: auth });
  check('GET /api/session/status com key -> 200', status.status === 200 && status.json.data.connected === true, status.json);

  const ok = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: '5511999999999', message: 'Olá, mundo!' },
  });
  check(
    'POST /api/messages/send -> 200',
    ok.status === 200 && ok.json.success === true && ok.json.data.to === '5511999999999@c.us',
    ok.json,
  );
  check('mensagem foi entregue ao cliente', sentMessages.at(-1)?.message === 'Olá, mundo!', sentMessages.at(-1));

  const local = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: '(11) 98888-7777', message: 'Sem DDI' },
  });
  check(
    'número local ganha o DDI 55',
    local.status === 200 && local.json.data.to === '5511988887777@c.us',
    local.json,
  );

  const masked = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { phone: '+55 11 97777-6666', text: 'Alias phone/text' },
  });
  check(
    'aliases phone/text funcionam',
    masked.status === 200 && masked.json.data.to === '5511977776666@c.us' && masked.json.data.phone === '5511977776666',
    masked.json,
  );

  const group = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: '120363041234567890-1600000000@g.us', message: 'Oi grupo' },
  });
  check('envio para grupo (@g.us) funciona', group.status === 200 && group.json.data.isGroup === true, group.json);

  // Corpo em Windows-1252, como terminais Windows costumam enviar os acentos
  const latin1Body = Buffer.from(
    JSON.stringify({ number: '5511999999999', message: 'Olá, coração!' }),
    'latin1',
  );
  const latin1Res = await fetch(`${base}/api/messages/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...auth },
    body: latin1Body,
  });
  const latin1Json = await latin1Res.json();
  check(
    'corpo windows-1252 é convertido para UTF-8',
    latin1Res.status === 200 && sentMessages.at(-1)?.message === 'Olá, coração!',
    { status: latin1Res.status, recebido: sentMessages.at(-1)?.message, json: latin1Json },
  );

  // Charset explícito no Content-Type
  const declaredRes = await fetch(`${base}/api/messages/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=iso-8859-1', ...auth },
    body: Buffer.from(JSON.stringify({ number: '5511999999999', message: 'Ação e coração' }), 'latin1'),
  });
  check(
    'charset=iso-8859-1 declarado é respeitado',
    declaredRes.status === 200 && sentMessages.at(-1)?.message === 'Ação e coração',
    { status: declaredRes.status, recebido: sentMessages.at(-1)?.message },
  );

  // UTF-8 nativo continua passando intacto
  const utf8Res = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: '5511999999999', message: 'Ação, coração e pão ✅' },
  });
  check(
    'UTF-8 com acentos e emoji permanece intacto',
    utf8Res.status === 200 && sentMessages.at(-1)?.message === 'Ação, coração e pão ✅',
    { recebido: sentMessages.at(-1)?.message },
  );

  const invalidJson = await fetch(`${base}/api/messages/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...auth },
    body: '{"number": "5511999999999", "message": ',
  });
  const invalidJsonBody = await invalidJson.json();
  check(
    'JSON malformado -> 400 INVALID_JSON',
    invalidJson.status === 400 && invalidJsonBody.error.code === 'INVALID_JSON',
    invalidJsonBody,
  );

  const emptyMessage = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: '5511999999999', message: '   ' },
  });
  check('mensagem vazia -> 400', emptyMessage.status === 400 && emptyMessage.json.error.code === 'VALIDATION_ERROR', emptyMessage.json);

  const missingMessage = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: '5511999999999' },
  });
  check('sem message -> 400', missingMessage.status === 400, missingMessage.json);

  const missingNumber = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { message: 'cadê o número?' },
  });
  check('sem number -> 400', missingNumber.status === 400, missingNumber.json);

  const badNumber = await request('/api/messages/send', {
    method: 'POST',
    headers: auth,
    body: { number: 'abc', message: 'x' },
  });
  check('número inválido -> 400', badNumber.status === 400, badNumber.json);

  const notFound = await request('/api/nao-existe', { headers: auth });
  check('rota inexistente -> 404', notFound.status === 404 && notFound.json.error.code === 'NOT_FOUND', notFound.json);

  const qrJson = await request('/api/session/qr?format=json', { headers: auth });
  check('GET /api/session/qr?format=json -> 200', qrJson.status === 200, qrJson.json);

  const qrHtml = await request('/api/session/qr', { headers: auth });
  check('GET /api/session/qr devolve HTML', qrHtml.status === 200 && String(qrHtml.json.raw).includes('<html'), 'tipo inesperado');
  check(
    'página do QR traz botão de novo QR e instruções',
    String(qrHtml.json.raw).includes('Ler o QR Code novamente') && String(qrHtml.json.raw).includes('Como usar a API'),
    'conteúdo ausente',
  );

  const qrRefresh = await request('/api/session/qr/refresh', { method: 'POST', headers: auth });
  check('POST /api/session/qr/refresh -> 200', qrRefresh.status === 200 && qrRefresh.json.success === true, qrRefresh.json);

  server.close();
  console.log(`\n${passed} verificações passaram ✅\n`);
}

main().catch((error) => {
  console.error(`\n❌ ${error.message}\n`);
  process.exit(1);
});
