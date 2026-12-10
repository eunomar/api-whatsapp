'use strict';

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

const COLORS = {
  error: '\x1b[31m',
  warn: '\x1b[33m',
  info: '\x1b[36m',
  debug: '\x1b[90m',
  reset: '\x1b[0m',
};

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  );
}

function formatExtra(extra) {
  if (extra === undefined || extra === null) return '';
  if (extra instanceof Error) return ` ${extra.stack || extra.message}`;
  if (typeof extra === 'object') {
    try {
      return ` ${JSON.stringify(extra)}`;
    } catch {
      return ` ${String(extra)}`;
    }
  }
  return ` ${String(extra)}`;
}

function createLogger(level = 'info', { color = true } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const write = (name, args) => {
    if (LEVELS[name] > threshold) return;
    const colorCode = color ? COLORS[name] : '';
    const reset = color ? COLORS.reset : '';
    const tag = name.toUpperCase().padEnd(5);
    const message = args.map((arg) => formatExtra(arg)).join(' ');
    // eslint-disable-next-line no-console
    console.log(`${colorCode}[${timestamp()}] ${tag}${reset} ${message}`);
  };

  return {
    level,
    error: (...args) => write('error', args),
    warn: (...args) => write('warn', args),
    info: (...args) => write('info', args),
    debug: (...args) => write('debug', args),
    child: () => createLogger(level, { color }),
  };
}

module.exports = { createLogger, LEVELS };
