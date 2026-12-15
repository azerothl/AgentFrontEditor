import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { stopProcessTree } from './stop-process.mjs';

const windows = process.platform === 'win32';
const shell = windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe') : '/bin/sh';
const launcherFile = fileURLToPath(import.meta.url);

// Keep a reader alive after the editor exits. Direct pipes can break a server's next write,
// and detached cmd.exe drops its console streams on Windows.
if (process.argv[1] === launcherFile && process.argv[2] === '--relay') {
  const project = spawn(process.argv[3], { shell, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const discardStreams = [];
  for (const stream of ['stdout', 'stderr']) {
    const source = project[stream];
    const destination = process[stream];
    const discard = () => {
      source.unpipe(destination);
      source.resume();
    };
    discardStreams.push(discard);
    destination.on('error', discard);
    destination.once('close', discard);
    source.on('error', () => source.destroy());
    source.pipe(destination, { end: false });
  }
  project.once('error', () => { process.exitCode = 127; });
  project.once('exit', (code, signal) => {
    process.exitCode = code ?? 1;
    // A daemon may still hold the pipes after its parent exits. Release control of
    // the command, but keep draining those pipes until that daemon closes them.
    const timer = setTimeout(() => {
      for (const discard of discardStreams) discard();
      if (process.connected) process.send({ code, signal }, () => {
        if (process.connected) process.disconnect();
      });
    }, 60).unref();
    project.once('close', () => clearTimeout(timer));
  });
}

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

function webTarget(url) {
  const { protocol, hostname, port: explicit } = new URL(url);
  const port = Number(explicit || (protocol === 'https:' ? 443 : 80));
  if (!port || !['localhost', '127.0.0.1', '[::1]'].includes(hostname) || !['http:', 'https:'].includes(protocol)) {
    throw new LaunchError(400, 'Indiquez une adresse HTTP ou HTTPS locale avec un port valide.');
  }
  return { hostname, port };
}

export function webListening(url) {
  const { hostname, port } = webTarget(url);
  return listening(hostname, port);
}

export function createLauncher({ timeoutMs = 30_000 } = {}) {
  const processes = new Map();
  const owned = new WeakMap();
  const stopping = new Map();
  const startingPorts = new Map();

  async function current(options) {
    const child = await processes.get(commandKey(options));
    return owned.has(child) ? child : null;
  }

  async function stop(child) {
    const instance = owned.get(child);
    if (!instance || instance.pid !== child.pid) return false;
    if (stopping.has(instance.key)) return stopping.get(instance.key);
    const operation = stopProcessTree(child, instance).catch(() => {
      throw new LaunchError(502, 'Impossible de confirmer l’arrêt du processus et de ses sous-processus.');
    }).finally(() => stopping.delete(instance.key));
    stopping.set(instance.key, operation);
    return operation;
  }

  async function start(options) {
    const key = commandKey(options);
    if (stopping.has(key)) throw new LaunchError(409, 'L’arrêt du projet est en cours.');
    if (processes.has(key)) return processes.get(key);
    const { directory, command, canStart, onOutput, onStart } = options;
    // cmd.exe falls back to the Windows directory when its working directory is a UNC path.
    if (windows && !/^[a-z]:[\\/]/i.test(directory)) {
      throw new LaunchError(400, 'Pour lancer la commande, choisissez un dossier associé à une lettre de lecteur Windows.');
    }
    if (canStart && !canStart()) throw new LaunchError(409, 'Le projet actif a changé avant le lancement.');
    const started = new Promise((resolve, reject) => {
      const base = { cwd: directory, env: environment(), windowsHide: true, detached: true };
      const before = Date.now();
      const child = onOutput
        ? spawn(process.execPath, [launcherFile, '--relay', command.trim()], { ...base, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
        : spawn(command.trim(), { ...base, shell, stdio: 'ignore' });
      function release() {
        if (!owned.delete(child)) return false;
        processes.delete(key);
        return true;
      }
      if (onOutput) {
        child.once('message', ({ code, signal }) => {
          if (release()) child.emit('commandExit', code, signal);
        });
        child.channel?.unref();
        for (const stream of ['stdout', 'stderr']) {
          const pipe = child[stream];
          pipe.setEncoding('utf8');
          pipe.on('error', () => pipe.destroy());
          pipe.on('data', (text) => onOutput(stream, text));
          pipe.unref();
        }
      }
      child.once('spawn', () => {
        child.unref();
        owned.set(child, { key, pid: child.pid, before, after: Date.now() });
        resolve(child);
        onStart?.(child);
      });
      child.once('error', reject);
      child.once('exit', release);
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
    const { hostname, port } = webTarget(options.url);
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

  return { start, stop, current, ensureWeb, isRunning: (options) => processes.has(commandKey(options)) };
}
