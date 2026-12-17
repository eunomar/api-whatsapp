'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

/** Chrome instalado no sistema (via chrome-launcher) ou informado em CHROME_PATH. */
function findSystemChrome(chromePath) {
  if (chromePath) return chromePath;

  try {
    // eslint-disable-next-line global-require
    const { Launcher } = require('chrome-launcher');
    const found = Launcher.getFirstInstallation();
    if (found) return found;
  } catch {
    /* chrome-launcher indisponível */
  }

  return null;
}

function run(command, args, { timeoutMs = 600_000, onOutput } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });

    let output = '';
    const onData = (data) => {
      const text = data.toString();
      output += text;
      if (onOutput) onOutput(text);
    };

    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Tempo esgotado: ${command} ${args.join(' ')}`));
    }, timeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else reject(new Error(`"${command} ${args.join(' ')}" saiu com código ${code}`));
    });
  });
}

function resolvePuppeteerCli() {
  const packageDir = path.dirname(require.resolve('puppeteer/package.json'));
  return path.join(packageDir, 'lib', 'puppeteer', 'node', 'cli.js');
}

/**
 * Baixa o Chrome for Testing compatível com a versão do Puppeteer instalada.
 * Usado quando o host não tem Chrome (deploy em runtime Node puro, ex.: Altare).
 */
async function installChromeForTesting(logger) {
  const cli = resolvePuppeteerCli();

  logger.info('Chrome não encontrado. Baixando Chrome for Testing (~150 MB, só na primeira execução)...');

  await run(process.execPath, [cli, 'browsers', 'install', 'chrome'], {
    onOutput: (text) => {
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) logger.info(`chrome-install: ${trimmed}`);
      }
    },
  });
}

/** Lista bibliotecas compartilhadas ausentes (Linux) — causa comum de Chrome não abrir. */
async function findMissingLibraries(executable) {
  if (process.platform !== 'linux') return [];

  try {
    const output = await run('ldd', [executable], { timeoutMs: 30_000 });
    const missing = [];

    for (const line of output.split(/\r?\n/)) {
      const match = /^\s*(\S+)\s*=>\s*not found/.exec(line);
      if (match) missing.push(match[1]);
    }

    return missing;
  } catch {
    return []; // ldd indisponível
  }
}

module.exports = {
  findSystemChrome,
  installChromeForTesting,
  findMissingLibraries,
  resolvePuppeteerCli,
};
