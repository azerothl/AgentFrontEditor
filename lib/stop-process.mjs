import { execFile } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const helper = fileURLToPath(new URL('./stop-process.ps1', import.meta.url));

function exited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitFor(test, timeout) {
  const end = Date.now() + timeout;
  while (!test()) {
    if (Date.now() >= end) return false;
    await delay(50);
  }
  return true;
}

function signal(id, value) {
  try {
    return process.kill(id, value);
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

export async function stopProcessTree(child, { pid, before, after }) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid !== child.pid || exited(child)) return false;
  if (process.platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const { stdout } = await execute(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', helper,
      '-OwnerId', String(process.pid), '-LauncherId', String(pid), '-BeforeSpawn', String(before), '-AfterSpawn', String(after),
    ], { windowsHide: true, timeout: 12000 });
    if (stdout.trim() === 'absent') return false;
  } else {
    // detached:true makes the child the leader of a new POSIX process group.
    if (!signal(-pid, 'SIGTERM')) return false;
    if (!await waitFor(() => !signal(-pid, 0), 1800)) {
      // Do not escalate if the original leader has been replaced by another process.
      if (exited(child) && signal(pid, 0)) return false;
      signal(-pid, 'SIGKILL');
    }
  }
  if (!await waitFor(() => exited(child), 2500)) throw new Error('Process still active');
  return true;
}
