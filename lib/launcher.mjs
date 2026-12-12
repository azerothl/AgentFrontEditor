import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const windows = process.platform === 'win32';
const shell = windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe') : '/bin/sh';

export class LaunchError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function commandKey({ directory, command }) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)
    || typeof command !== 'string' || !command.trim() || /[\0\r\n]/.test(command)) {
    throw new LaunchError(400, 'Indiquez un dossier absolu et une commande de lancement sur une ligne.');
  }
  const cwd = path.resolve(directory);
  return JSON.stringify([windows ? cwd.toLowerCase() : cwd, command.trim()]);
}

function environment() {
  return Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(?:PORT$|FRONTEDITOR_)/i.test(name)));
}

function probe(host, port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', ({ code }) => {
      const unavailable = ['ECONNREFUSED', 'EADDRNOTAVAIL', 'EAFNOSUPPORT', 'ENETUNREACH'].includes(code);
      finish(unavailable ? false : null);
    });
    socket.setTimeout(3000, () => finish(null));
  });
}

async function listening(hostname, port) {
  const hosts = hostname === 'localhost' ? ['127.0.0.1', '::1'] : [hostname === '[::1]' ? '::1' : hostname];
  const results = await Promise.all(hosts.map((host) => probe(host, port)));
  if (results.includes(true)) return true;
  // An inconclusive probe must not start a second instance.
  if (results.includes(null)) throw new LaunchError(502, 'Impossible de vérifier le port local du projet.');
  return false;
}

export function createLauncher({ timeoutMs = 30_000 } = {}) {
  const processes = new Map();
  const startingPorts = new Map();

  async function start(options) {
    const key = commandKey(options);
    if (processes.has(key)) return processes.get(key);
    const { directory, command, canStart } = options;
    // cmd.exe falls back to the Windows directory when its working directory is a UNC path.
    if (windows && !/^[a-z]:[\\/]/i.test(directory)) {
      throw new LaunchError(400, 'Pour lancer la commande, choisissez un dossier associé à une lettre de lecteur Windows.');
    }
    if (canStart && !canStart()) throw new LaunchError(409, 'Le projet actif a changé avant le lancement.');
    const started = new Promise((resolve, reject) => {
      const child = spawn(command.trim(), {
        cwd: directory, shell, env: environment(), windowsHide: true, detached: true, stdio: 'ignore',
      });
      child.once('spawn', () => {
        child.unref();
        resolve(child);
      });
      child.once('error', reject);
      child.once('exit', () => processes.delete(key));
    }).catch(() => {
      processes.delete(key);
      throw new LaunchError(502, 'Impossible de démarrer la commande. Vérifiez le dossier et la commande de lancement.');
    });
    processes.set(key, started);
    return started;
  }

  async function launchWeb(options, hostname, port) {
    if (await listening(hostname, port)) return;
    const child = await start(options);
    const deadline = Date.now() + timeoutMs;
    do {
      if (await listening(hostname, port)) return;
      // Some launchers exit successfully while their server continues starting in the background.
      if (child.signalCode || (child.exitCode !== null && child.exitCode !== 0)) {
        const code = child.signalCode || child.exitCode;
        throw new LaunchError(502, 'La commande de lancement a échoué (code ' + code + '). Vérifiez-la dans le dossier du projet.');
      }
      await delay(200);
    } while (Date.now() < deadline);
    throw new LaunchError(504, 'Le projet ne répond pas encore sur le port ' + port + '. Vérifiez l’adresse et la commande, puis réessayez.');
  }

  async function ensureWeb(options) {
    const { protocol, hostname, port: explicit } = new URL(options.url);
    const port = Number(explicit || (protocol === 'https:' ? 443 : 80));
    if (!port || !['localhost', '127.0.0.1', '[::1]'].includes(hostname) || !['http:', 'https:'].includes(protocol)) {
      throw new LaunchError(400, 'Indiquez une adresse HTTP ou HTTPS locale avec un port valide.');
    }
    const pending = startingPorts.get(port);
    if (pending) {
      await pending;
      if (await listening(hostname, port)) return;
      throw new LaunchError(409, 'Le port choisi est déjà utilisé par un autre lancement.');
    }
    const operation = launchWeb(options, hostname, port);
    startingPorts.set(port, operation);
    try {
      await operation;
    } finally {
      startingPorts.delete(port);
    }
  }

  return { start, ensureWeb, isRunning: (options) => processes.has(commandKey(options)) };
}
