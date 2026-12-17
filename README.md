# API WhatsApp (WPPConnect)

API REST em Node.js que conecta um número de WhatsApp via **[WPPConnect](https://wppconnect.io/)** e expõe um endpoint para enviar mensagens de texto.

```http
POST /api/messages/send
{ "number": "5511999999999", "message": "Olá!" }
```

> ⚠️ **Aviso:** WPPConnect é um projeto **não oficial**, baseado em automação do WhatsApp Web. O uso pode violar os Termos de Serviço do WhatsApp e resultar em bloqueio do número. Use um **número dedicado** e evite disparos em massa.

---

## Sumário

- [Recursos](#recursos)
- [Requisitos](#requisitos)
- [Instalação](#instalação)
- [Deploy em VPS (Linux)](#deploy-em-vps-linux)
- [Deploy no Railway (ou Render / Fly.io)](#deploy-no-railway-ou-render--flyio)
- [Conectar o WhatsApp (QR Code)](#conectar-o-whatsapp-qr-code)
- [Endpoints](#endpoints)
- [Exemplos de uso](#exemplos-de-uso)
- [Configuração (.env)](#configuração-env)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Como funciona](#como-funciona)
- [Solução de problemas](#solução-de-problemas)

---

## Recursos

- Endpoint `POST /api/messages/send` recebendo **número + mensagem**.
- Normalização de número: aceita `5511999999999`, `+55 (11) 99999-9999`, `(11) 99999-9999` (DDI 55 aplicado automaticamente) e JIDs completos como `5511999999999@c.us`.
- Envio também para **grupos** (`1203...-16...@g.us`).
- Página web com **QR Code** para autenticar o celular (atualiza sozinha).
- Sessão **persistida em disco**: o QR só é necessário na primeira vez.
- Reconexão automática com backoff caso o navegador/sessão caiam.
- Autenticação por **API key**, **rate limit** por IP, **Helmet**, **CORS** e erros em JSON padronizado.
- Validação de payload com mensagens de erro claras (em português).

## Requisitos

- **Node.js 18+** (testado com Node 24).
- **Google Chrome** instalado (padrão) **ou** o Chromium baixado pelo Puppeteer.
- Sistema com interface gráfica para a primeira autenticação — ou apenas o QR em modo headless, que já é o padrão.

## Instalação

```bash
# 1. dependências
npm install

# 2. arquivo de configuração (opcional — a API já sobe com os padrões)
copy .env.example .env      # Windows
# cp .env.example .env      # Linux/macOS

# 3. subir a API
npm start
```

Saída esperada:

```
[2026-12-09 16:42:15] INFO  API WhatsApp ouvindo em http://localhost:3000
[2026-12-09 16:42:15] INFO  QR Code: http://localhost:3000/api/session/qr
[2026-12-09 16:42:19] INFO  QR Code gerado. Leia em GET /api/session/qr
```

Para desenvolvimento com *reload* automático: `npm run dev`.

## Deploy em VPS (Linux)

Exemplo em Ubuntu 22.04, como serviço systemd (Rodando em `/opt/api-whatsapp`, porta **3200**):

```bash
# 1. Node.js 22
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs

# 2. Google Chrome (usado pelo WPPConnect)
curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
apt-get install -y /tmp/chrome.deb

# 3. Código
mkdir -p /opt/api-whatsapp
tar -xzf app.tar.gz -C /opt/api-whatsapp
cd /opt/api-whatsapp

# 4. Dependências (pula o download do Chromium: usamos o Chrome do sistema)
PUPPETEER_SKIP_DOWNLOAD=true npm ci --omit=dev
```

Ajustes importantes no `.env` de um servidor:

```ini
PORT=3200
HOST=0.0.0.0
API_KEY=uma-chave-forte
USE_CHROME=true
INSECURE_CHROMIUM_ARGS=true   # Chrome como root/Docker exige --no-sandbox
LOG_QR=false                  # não imprimir o QR em ASCII no journal
```

Instalação do serviço:

```bash
cp deploy/api-whatsapp.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now api-whatsapp
systemctl status api-whatsapp
curl http://127.0.0.1:3200/health
```

![Página do QR Code](docs/qr-page.png)

Para atualizar depois de um novo upload: `systemctl restart api-whatsapp`.

## Deploy no Railway (ou Render / Fly.io)

O repositório já vem com `Dockerfile` e `railway.json` — o Railway detecta os dois automaticamente e builda a imagem (o Chrome já vem instalado nela).

1. **New Project → Deploy from GitHub repo** e escolha o repositório.
2. Em **Variables**, defina no mínimo:
   - `API_KEY` — uma chave forte. **Sem ela o endpoint fica aberto na internet.**
   - `SESSION_NAME` — opcional (padrão `api-wpp`).
   - `PORT` é injetado pelo Railway; a aplicação já lê essa variável.
3. **Volume** (recomendado): monte um volume em `/app/tokens`. Sem volume, o container é efêmero e a sessão do WhatsApp se perde a cada deploy — será preciso escanear o QR de novo.
4. Healthcheck: `/health` (já configurado no `railway.json`).

### Memória necessária — leia antes de usar o plano gratuito

O bot roda um **Chrome real** com o WhatsApp Web, e isso é pesado. Medição feita em produção (sessão conectada e ociosa, sem enviar mensagens):

| Processo | Memória (PSS) |
| --- | --- |
| Node.js (API + WPPConnect) | ~107 MB |
| Google Chrome (8 processos) | ~804 MB |
| **Total** | **~911 MB** |

Ou seja:

- **512 MB (plano gratuito) — não é suficiente.** O Chrome é morto por falta de memória (OOM), o container reinicia em loop e o healthcheck falha.
- **1 GB** — funciona, mas fica no limite; o pico acontece ao abrir o navegador e ao ler o QR Code.
- **2 GB** — recomendado para uso contínuo.

O mesmo vale para Render/Fly.io: escolha uma instância com **≥ 1 GB** de RAM. Se o volume do Railway não estiver disponível no seu plano, a API funciona, mas você terá que reautenticar pelo QR após cada deploy.

## Conectar o WhatsApp (QR Code)

1. Suba a API e abra **<http://localhost:3000/api/session/qr>** no navegador.
2. No celular: **WhatsApp → Configurações → Dispositivos conectados → Conectar dispositivo**.
3. Aponte a câmera para o QR. A página muda para **“WhatsApp conectado ✅”** em alguns segundos.

![Página do QR Code](docs/qr-page.png)

A sessão fica salva em `tokens/<SESSION_NAME>` — nas próximas execuções a conexão é restaurada sem QR.

> Com `API_KEY` definida, abra a página como `http://HOST:PORT/api/session/qr?apiKey=SUA_CHAVE`.
> A página tem o botão **“🔄 Ler o QR Code novamente”** (gera um QR novo quando o atual expira) e as instruções de uso da API.

Verificação rápida:

```bash
curl http://localhost:3000/api/session/status
```

```json
{
  "success": true,
  "data": {
    "session": "api-wpp",
    "state": "connected",
    "connected": true,
    "sentCount": 0
  }
}
```

## Endpoints

| Método | Rota | Descrição |
| --- | --- | --- |
| `POST` | `/api/messages/send` | **Envia uma mensagem de texto** |
| `GET` | `/api/session/status` | Estado da conexão |
| `GET` | `/api/session/qr` | Página HTML com o QR Code (`?format=json` devolve JSON) |
| `POST` | `/api/session/qr/refresh` | Gera um novo QR Code (usado pelo botão da página) |
| `POST` | `/api/session/connect` | Inicia a sessão (idempotente) |
| `POST` | `/api/session/restart` | Reinicia o navegador mantendo a sessão |
| `POST` | `/api/session/logout` | Desconecta o celular (`{ "clearSession": true }` apaga os tokens) |
| `GET` | `/health` | Health check |
| `GET` | `/` | Lista de endpoints e formato esperado |

Todas as rotas `/api/*` exigem a API key — **exceto** se `API_KEY` estiver vazia no `.env`.

### POST /api/messages/send

**Body**

| Campo | Tipo | Obrigatório | Descrição |
| --- | --- | --- | --- |
| `number` | string | ✅ | Número do destinatário ou JID de grupo |
| `message` | string | ✅ | Texto a ser enviado (até 65.536 caracteres) |

Aceita também os aliases: `phone`, `to`, `numero`, `telefone` para o número e `text`, `msg`, `mensagem` para o texto.

**Resposta 200**

```json
{
  "success": true,
  "data": {
    "to": "5511999999999@c.us",
    "phone": "5511999999999",
    "isGroup": false,
    "messageId": "true_5511999999999@c.us_3EB0...",
    "ack": 1,
    "timestamp": "2026-12-09T19:43:38.773Z"
  }
}
```

**Erros**

| Status | `error.code` | Quando |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Número ausente/inválido, mensagem vazia ou JSON malformado |
| `401` | `UNAUTHORIZED` | API key ausente ou incorreta |
| `429` | `RATE_LIMITED` | Limite de requisições por IP excedido |
| `503` | `WHATSAPP_NOT_AUTHENTICATED` | Sessão aguardando leitura do QR Code |
| `503` | `WHATSAPP_NOT_CONNECTED` | Sessão não conectada (timeout de conexão) |
| `503` | `WHATSAPP_CONNECTION_ERROR` | Falha ao iniciar o navegador/sessão |
| `502` | `SEND_FAILED` | O WhatsApp recusou o envio |
| `504` | `SEND_TIMEOUT` | O WhatsApp não respondeu no tempo limite |

## Exemplos de uso

### cURL

```bash
curl -X POST http://localhost:3000/api/messages/send \
  -H "Content-Type: application/json" \
  -H "x-api-key: SUA_CHAVE" \
  -d '{"number":"5511999999999","message":"Olá, tudo bem?"}'
```

### PowerShell

```powershell
$json = @{ number = "5511999999999"; message = "Olá, tudo bem?" } | ConvertTo-Json

Invoke-RestMethod -Uri "http://localhost:3000/api/messages/send" `
  -Method Post `
  -ContentType "application/json; charset=utf-8" `
  -Headers @{ "x-api-key" = "SUA_CHAVE" } `
  -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
```

> Em PowerShell 5.1, passar o JSON como texto direto (`-Body $json`) envia os acentos em Windows-1252 e eles chegam corrompidos. Envie os **bytes UTF-8** como acima (ou use PowerShell 7, que já usa UTF-8).
> A API converte automaticamente corpos em Windows-1252, mas o ideal é enviar sempre UTF-8.

### Node.js (fetch)

```js
const resposta = await fetch('http://localhost:3000/api/messages/send', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-api-key': 'SUA_CHAVE' },
  body: JSON.stringify({ number: '5511999999999', message: 'Olá, tudo bem?' }),
});

console.log(await resposta.json());
```

### Python

```python
import requests

r = requests.post(
    "http://localhost:3000/api/messages/send",
    headers={"x-api-key": "SUA_CHAVE"},
    json={"number": "5511999999999", "message": "Olá, tudo bem?"},
    timeout=30,
)
print(r.json())
```

## Configuração (.env)

Todas as variáveis são opcionais; os valores abaixo são os padrões.

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP |
| `HOST` | `0.0.0.0` | Interface de escuta |
| `API_KEY` | *(vazia)* | Chave exigida nas rotas `/api/*`. **Vazia = sem autenticação** |
| `TRUST_PROXY` | `0` | Nº de proxies reversos à frente (ex.: `1` para nginx) |
| `SESSION_NAME` | `api-wpp` | Nome da sessão/navegador |
| `TOKENS_DIR` | `tokens` | Pasta do perfil persistido |
| `AUTO_CONNECT` | `true` | Conecta ao iniciar a API |
| `AUTO_RECONNECT` | `true` | Reconecta sozinho após queda |
| `MAX_RECONNECT_ATTEMPTS` | `5` | Tentativas de reconexão |
| `HEADLESS` | `true` | Navegador sem janela |
| `USE_CHROME` | `true` | `true` = Chrome do sistema; `false` = Chromium do Puppeteer |
| `AUTO_INSTALL_CHROME` | `true` | Baixa o Chrome for Testing (~150 MB) quando não há Chrome no sistema (deploy em runtime Node puro, sem Docker) |
| `CHROME_PATH` | *(vazio)* | Caminho do `chrome.exe`, se não estiver no local padrão |
| `WA_VERSION` | *(vazio)* | Força uma versão do WhatsApp Web |
| `LOG_QR` | `true` | Mostra o QR em ASCII no terminal |
| `INSECURE_CHROMIUM_ARGS` | `false` | Adiciona `--no-sandbox` (necessário em Docker). Aplicado **automaticamente** quando roda como root |
| `DEFAULT_COUNTRY_CODE` | `55` | DDI aplicado a números com 10/11 dígitos |
| `CONNECT_TIMEOUT_MS` | `45000` | Tempo máximo aguardando a conexão |
| `SEND_TIMEOUT_MS` | `30000` | Tempo máximo de um envio |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Janela do rate limit |
| `RATE_LIMIT_MAX` | `60` | Máximo de envios por janela por IP |
| `LOG_LEVEL` | `info` | `error`, `warn`, `info` ou `debug` |

## Estrutura do projeto

```
API_WPP/
├── src/
│   ├── index.js              # app Express, bootstrap e shutdown gracioso
│   ├── config.js             # leitura/validação do .env
│   ├── wpp/
│   │   └── session.js        # ciclo de vida da sessão WPPConnect (QR, estados, envio)
│   ├── routes/
│   │   ├── messages.js       # POST /api/messages/send
│   │   └── session.js        # status, QR (HTML), connect, restart, logout
│   ├── middleware/
│   │   ├── auth.js           # API key
│   │   └── errorHandler.js   # 404 + erros em JSON
│   └── utils/
│       ├── errors.js         # AppError / ValidationError
│       ├── logger.js         # logger com níveis e cores
│       ├── phone.js          # normalização de número/JID
│       └── timeout.js        # sleep e withTimeout
├── test/smoke.js             # testes da camada HTTP (npm test)
├── docs/qr-page.png
├── tokens/                   # sessão persistida (gerada em runtime, ignorada no git)
├── .env.example
└── package.json
```

## Como funciona

A sessão é um singleton (`WhatsAppSession`) com uma máquina de estados:

```
stopped → starting → (connecting) → qrcode → connected
                          ↓
                    disconnected / error
```

- `POST /api/messages/send` só envia quando o estado é `connected`; caso esteja aguardando o QR, responde **503 imediatamente** com instrução para autenticar.
- O número é normalizado para o JID `5511999999999@c.us` antes do envio.
- Mensagens e estado são protegidos por timeout — a API nunca fica pendurada em um envio.
- `SIGINT`/`SIGTERM` fecham o HTTP e o navegador de forma limpa (`ctx.stop()`).
- Eventos de um navegador já descartado são ignorados (proteção contra reconexões duplicadas).

## Solução de problemas

**`spawn EPERM` / navegador não abre**
Ambiente restrito (sandbox, antivírus ou política corporativa) bloqueando a execução do Chrome. Rode a API fora do sandbox/permita o `chrome.exe`, ou use `USE_CHROME=false` com o Chromium do Puppeteer (`npx puppeteer browsers install chrome`).

**`npm install` falha em script de pós-instalação**
Alguns ambientes bloqueiam scripts de instalação. Use `npm install --ignore-scripts` — o `sharp` já vem com binários prontos e o Chrome do sistema é usado com `USE_CHROME=true`.

**QR não aparece**
Aguarde ~10s e recarregue a página; ela atualiza sozinha a cada 5s. Verifique `GET /api/session/status` (o campo `state` deve estar em `qrcode`).

**Sessão caiu / “Not Logged”**
Use `POST /api/session/restart`. Se persistir, `POST /api/session/logout` com `{"clearSession": true}` e leia o QR novamente.

**`EADDRINUSE`**
A porta já está em uso: ajuste `PORT` no `.env`.

**Acentos chegam como “Ol�!” ou “OlÃ¡!”**
Encoding do cliente, não da API. Terminais Windows costumam enviar bytes em Windows-1252 em vez de UTF-8. A API detecta e converte automaticamente (e registra um `WARN` no log), mas para eliminar o aviso envie UTF-8:

```bash
# cURL: salve o payload em um arquivo UTF-8 (sem BOM) e use --data-binary
curl -X POST http://localhost:3000/api/messages/send \
  -H "Content-Type: application/json; charset=utf-8" \
  -H "x-api-key: SUA_CHAVE" \
  --data-binary @payload.json
```

```powershell
# PowerShell: envie bytes UTF-8 explicitamente
$json = @{ number = "5511999999999"; message = "Olá!" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:3000/api/messages/send" -Method Post `
  -ContentType "application/json; charset=utf-8" `
  -Headers @{ "x-api-key" = "SUA_CHAVE" } `
  -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
```

No `cmd.exe`, rode `chcp 65001` antes. Em PowerShell 5.1, JSON inline no `curl.exe` perde as aspas duplas — use arquivo ou `Invoke-RestMethod`.

**Deploy em runtime Node puro (sem Docker) — não há Chrome na imagem**
Em hosts que apenas rodam `npm start` (ex.: Altare, ou um `git push` sem builder Docker), a aplicação detecta que não existe Chrome no sistema e baixa o Chrome for Testing compatível sozinha (`AUTO_INSTALL_CHROME=true`, padrão). O log mostra `Chrome não encontrado. Baixando Chrome for Testing...` e depois `Usando Chrome for Testing em: ...`.

Se faltarem bibliotecas do sistema para o Chrome rodar, o log lista exatamente quais (via `ldd`) com a sugestão do `apt-get`. O download vai para o cache do Puppeteer (`~/.cache/puppeteer`); em deploy efêmero ele repete a cada novo container — use `PUPPETEER_CACHE_DIR` apontando para um volume para evitar, ou use o `Dockerfile`.

**Chrome não abre em container/Railway: `Failed to launch the browser process: Code: 1`**
Causa mais comum: rodar como **root** sem `--no-sandbox` (o Chrome sai com código 1). Desde a versão atual isso é detectado e aplicado automaticamente quando o processo roda como root no Linux. O log de inicialização mostra o ambiente:

```
INFO  Limite de memória do container: 512 MB
WARN  Memória baixa (512 MB)...
INFO  Chrome detectado em "/usr/bin/google-chrome": Google Chrome 159...
INFO  Executando como root: adicionando --no-sandbox ao Chrome (obrigatório em container).
```

- Se **não** aparecer `Chrome detectado`, a imagem não tem Chrome — o build provavelmente não usou o `Dockerfile` (confira *Builder = Dockerfile* e a raiz do projeto).
- Se aparecer `Limite de memória: 512 MB`, é falta de RAM: o Chrome morre no login. Use **≥ 1 GB**.
- Se o volume `/app/tokens` estiver montado sem permissão de escrita, o Chrome também falha — verifique o dono do diretório.
- Para ver o erro cru do navegador, suba com `DEBUG_BROWSER=true` (repassa o stderr do Chrome para o log).

**A API sobe mas o healthcheck falha**
Provavelmente a aplicação está em uma porta diferente da que a plataforma espera. O log mostra `Porta: X (PORT=...)`. No Railway, defina o **target port** em *Settings → Networking* com o mesmo valor (ou defina a variável `PORT`).

**Número aceito mas mensagem não chega**
Confirme o DDI e o nono dígito (ex.: `5511999999999`). Números brasileiros com 10/11 dígitos recebem `55` automaticamente; números de outros países devem ser enviados com o DDI.

---

## Segurança

- **Sempre** defina `API_KEY` antes de expor a API publicamente.
- Coloque atrás de HTTPS (nginx/Caddy) e configure `TRUST_PROXY` corretamente para o rate limit por IP funcionar.
- Nunca versione a pasta `tokens/` — ela contém as credenciais da sessão do WhatsApp.
- Evite expor a porta diretamente na internet sem autenticação.

## Licença

MIT — uso por sua conta e risco, conforme os termos do WhatsApp.
