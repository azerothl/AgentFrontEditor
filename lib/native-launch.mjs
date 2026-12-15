import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { listNativeWindows, NativeWindowError, nativeWindowKey } from './native.mjs';

const execute = promisify(execFile);
const helper = fileURLToPath(new URL('./native-launch.ps1', import.meta.url));
const pending = new Set();

async function probe(processName, launch) {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', helper];
  if (launch) args.push('-LauncherId', String(launch.pid), '-BeforeSpawn', String(launch.before), '-AfterSpawn', String(launch.after));
  try {
    const { stdout } = await execute(shell, args, {
      windowsHide: true, timeout: launch ? 35000 : 5000, signal: launch?.signal,
      env: { ...process.env, AFE_PROJECT_PROCESS: processName },
    });
    const result = JSON.parse(stdout);
    if (!launch && typeof result.running !== 'boolean') throw new Error();
    return result;
  } catch {
    throw new NativeWindowError(502, 'Windows n’a pas pu vérifier le processus. Sélectionnez la fenêtre à inspecter.');
  }
}

const runtime = { platform: process.platform, probe, list: listNativeWindows };

function chooseWindow() {
  return new NativeWindowError(409, 'L’application semble déjà lancée. Affichez sa fenêtre, actualisez la liste et sélectionnez-la.');
}

async function waitForProcess(child, name, before, host) {
  const abort = new AbortController();
  const onExit = (code) => {
    if (code !== 0) abort.abort();
  };
  child.once('exit', onExit);
  if (child.exitCode !== null || child.signalCode) onExit(child.exitCode);
  try {
    return await host.probe(name, { pid: child.pid, before, after: Date.now(), signal: abort.signal });
  } catch (error) {
    if (abort.signal.aborted) {
      throw new NativeWindowError(502, 'La commande de lancement a échoué. Vérifiez la commande et le dossier source.');
    }
    throw error;
  } finally {
    child.off('exit', onExit);
  }
}

export async function ensureNative({
  directory, command, processName, windowKey, canStart, onStart, onOutput, launcher,
}, host = runtime) {
  if (host.platform !== 'win32') {
    throw new NativeWindowError(501, 'Le lancement d’une application Windows nécessite Windows.');
  }
  const name = processName.toLowerCase();
  const matches = (window) => window.processName.toLowerCase() === name;
  const options = { directory, command, canStart, onStart, onOutput };
  if (pending.has(name)) throw new NativeWindowError(409, 'Le démarrage de cette application est déjà en cours.');
  pending.add(name);
  try {
    if ((await host.probe(processName)).running || launcher.isRunning(options)) {
      if (windowKey) {
        const existing = (await host.list()).find((window) => matches(window) && nativeWindowKey(window) === windowKey);
        if (existing) return existing;
      }
      throw chooseWindow();
    }
    const before = Date.now();
    const child = await launcher.start(options);
    const target = await waitForProcess(child, processName, before, host);
    if (target.timeout) {
      throw new NativeWindowError(504, 'Aucune fenêtre détectée après 30 secondes. Vérifiez le nom du processus ou actualisez la liste.');
    }
    if (!target.processId || !target.processStartTime) throw chooseWindow();
    const windows = (await host.list()).filter(matches);
    if (windows.length !== 1 || windows[0].processId !== target.processId ||
      windows[0].processStartTime !== target.processStartTime) throw chooseWindow();
    return windows[0];
  } finally {
    pending.delete(name);
  }
}
