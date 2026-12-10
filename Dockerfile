# Imagem para Railway/Render/Fly.io: Node + Google Chrome (o WPPConnect dirige o
# WhatsApp Web em um navegador real, então Chrome é obrigatório na imagem).
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    USE_CHROME=true \
    CHROME_PATH=/usr/bin/google-chrome \
    INSECURE_CHROMIUM_ARGS=true \
    HEADLESS=true \
    LOG_QR=false \
    HOST=0.0.0.0 \
    PORT=3000

# Dependências de sistema do Chrome + Chrome estável
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg tini fonts-liberation \
      libasound2 libatk-bridge2.0-0 libatk1.0-0 libcairo2 libcups2 libdbus-1-3 \
      libdrm2 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 \
      libu2f-udev libvulkan1 libx11-6 libxcb1 libxcomposite1 libxdamage1 \
      libxext6 libxfixes3 libxkbcommon0 libxrandr2 xdg-utils \
    && curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && apt-get install -y --no-install-recommends /tmp/chrome.deb \
    && rm -f /tmp/chrome.deb \
    && rm -rf /var/lib/apt/lists/* \
    && google-chrome --version

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY . .

# Sessão do WhatsApp: monte um volume aqui para não precisar ler o QR a cada deploy
RUN mkdir -p /app/tokens
ENV TOKENS_DIR=/app/tokens

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/index.js"]
