import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const helper = fileURLToPath(new URL('./native-window.ps1', import.meta.url));
const maxNativeResponse = 20 * 1024 * 1024;
const windowIdPattern = /^[1-9][0-9]{0,18}$/;

export class NativeWindowError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function nativeError(output) {
  const status = {
    not_found: 404,
    wrong_process: 404,
    unavailable: 404,
    unsupported: 501,
    invalid_window: 400,
    capture_failed: 422,
    size_limit: 422,
  }[output.code] ?? 502;
  return new NativeWindowError(status, output.error);
}

async function runNative(action, args = []) {
  if (process.platform !== 'win32') {
    throw new NativeWindowError(501, 'L’aperçu des applications natives est disponible sous Windows.');
  }
  const windowsDirectory = process.env.SystemRoot || 'C:\\Windows';
  const executable = path.join(windowsDirectory, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  let output;
  try {
    ({ stdout: output } = await execute(executable, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-MTA', '-ExecutionPolicy', 'RemoteSigned',
      '-File', helper, '-Action', action, ...args,
    ], { windowsHide: true, timeout: 25000, maxBuffer: maxNativeResponse, encoding: 'utf8' }));
  } catch (error) {
    if (error.killed) {
      throw new NativeWindowError(504, 'Windows n’a pas répondu à temps. Vérifiez que la fenêtre répond et réessayez.');
    }
    if (typeof error.stdout === 'string' && error.stdout.trim()) {
      output = error.stdout;
    } else {
      throw new NativeWindowError(502, 'AgentFrontEditor ne peut pas accéder aux fenêtres de cette session Windows.');
    }
  }
  let result;
  try {
    result = JSON.parse(output.replace(/^\ufeff/, ''));
  } catch {
    throw new NativeWindowError(502, 'Windows a renvoyé un résultat d’aperçu illisible.');
  }
  if (!result || typeof result !== 'object') {
    throw new NativeWindowError(502, 'Windows a renvoyé un résultat d’aperçu invalide.');
  }
  if (typeof result.error === 'string' && result.error) throw nativeError(result);
  return result;
}

function normalizedWindow(window) {
  if (!window || typeof window.id !== 'string' || !windowIdPattern.test(window.id)
    || typeof window.title !== 'string' || !window.title.trim()) return null;
  return {
    id: window.id,
    title: window.title.trim().slice(0, 240),
    processName: typeof window.processName === 'string' ? window.processName.slice(0, 100) : '',
    processId: Number.isSafeInteger(window.processId) && window.processId > 0 ? window.processId : null,
    processStartTime: Number.isSafeInteger(window.processStartTime) && window.processStartTime > 0
      ? window.processStartTime : null,
  };
}

export async function listNativeWindows() {
  const result = await runNative('list');
  if (!Array.isArray(result.windows)) throw new NativeWindowError(502, 'La liste des fenêtres Windows est illisible.');
  return result.windows.map(normalizedWindow).filter(Boolean);
}

function windowUnavailable() {
  return new NativeWindowError(404, 'Cette fenêtre a été fermée ou réduite. Rouvrez l’application ou sélectionnez à nouveau sa fenêtre.');
}

export async function findNativeWindow(id) {
  if (typeof id !== 'string' || !windowIdPattern.test(id)) {
    throw new NativeWindowError(400, 'Choisissez une fenêtre Windows dans la liste.');
  }
  const windows = await listNativeWindows();
  const window = windows.find((entry) => entry.id === id);
  if (!window?.processId) throw windowUnavailable();
  return window;
}

// A window handle or a process name alone can refer to an unrelated application after a restart.
export function nativeWindowKey({ id, processName, processId, processStartTime }) {
  if (!id || !processId || !processStartTime || !processName) return null;
  return createHash('sha256').update(JSON.stringify([id, processName, processId, processStartTime])).digest('hex');
}

export async function restoreNativeWindow(key) {
  if (typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)) {
    const windows = await listNativeWindows();
    const match = windows.find((entry) => nativeWindowKey(entry) === key);
    if (match) return match;
  }
  throw new NativeWindowError(404, 'La fenêtre précédente n’a pas pu être identifiée. Vérifiez la fenêtre à inspecter avant de rouvrir le projet.');
}

export async function nativeSnapshot(project) {
  const args = ['-WindowId', project.windowId];
  if (project.nativeProcessId) args.push('-ExpectedProcessId', String(project.nativeProcessId));
  if (project.nativeProcessStartTime) args.push('-ExpectedProcessStartTime', String(project.nativeProcessStartTime));
  const result = await runNative('snapshot', args);
  const window = normalizedWindow(result);
  if (!window || window.id !== project.windowId
    || (project.nativeProcessId && window.processId !== project.nativeProcessId)
    || (project.nativeProcessStartTime && window.processStartTime !== project.nativeProcessStartTime)) {
    throw windowUnavailable();
  }
  const { width, height, image, elements } = result;
  if (![width, height].every((size) => Number.isSafeInteger(size) && size > 0)
    || typeof image !== 'string' || !image.startsWith('iVBORw0KGgo') || !Array.isArray(elements)) {
    throw new NativeWindowError(502, 'Windows a renvoyé une capture incomplète.');
  }
  return {
    id: window.id, title: window.title, processName: window.processName, width, height, image, elements,
    automationAvailable: result.automationAvailable !== false, truncated: result.truncated === true,
  };
}
