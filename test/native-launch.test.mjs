import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ensureNative } from '../lib/native-launch.mjs';
import { nativeWindowKey } from '../lib/native.mjs';

const window = { id: '92', title: 'Studio', processName: 'Studio', processId: 420, processStartTime: 12345 };

function fixture({ running = false, windows = [window], target = window, exitCode = null } = {}) {
  let starts = 0;
  const launcher = {
    isRunning: () => false,
    start: async () => {
      starts++;
      return Object.assign(new EventEmitter(), { pid: 419, exitCode });
    }
  };
  const host = {
    platform: 'win32',
    list: async () => windows,
    probe: async (name, launch) => {
      assert.equal(name, 'studio');
      if (!launch) return { running };
      assert.equal(launch.pid, 419);
      launch.signal.throwIfAborted();
      return target;
    }
  };
  const open = (windowKey) => ensureNative({ processName: 'studio', launcher, windowKey }, host);
  return { host, launcher, open, starts: () => starts };
}

test('Windows reprend la fenêtre exacte même si plusieurs fenêtres du processus existent', async () => {
  const app = fixture({ running: true, windows: [{ ...window, id: '93' }, window] });
  assert.equal(await app.open(nativeWindowKey(window)), window);
  assert.equal(app.starts(), 0);
});

test('Une application réduite, une autre fenêtre ou une commande en cours empêchent le lancement', async () => {
  for (const windows of [[], [window]]) {
    const app = fixture({ running: true, windows });
    await assert.rejects(app.open(), { status: 409 });
    await assert.rejects(app.open(nativeWindowKey({ ...window, processStartTime: 100 })), { status: 409 });
    assert.equal(app.starts(), 0);
  }
  const pending = fixture();
  pending.launcher.isRunning = () => true;
  await assert.rejects(pending.open(), { status: 409 });
  assert.equal(pending.starts(), 0);
});

test('Deux demandes simultanées ne lancent la commande Windows qu’une fois', async () => {
  const app = fixture();
  const first = app.open();
  await assert.rejects(app.open(), { status: 409 });
  assert.equal(await first, window);
  assert.equal(app.starts(), 1);
});

test('Le lancement Windows transmet les contrôles du processus et les sorties au lanceur', async () => {
  const { host, launcher } = fixture();
  const options = { canStart: () => true, onStart: () => {}, onOutput: () => {} };
  const start = launcher.start;
  launcher.start = (received) => {
    assert.equal(received.canStart, options.canStart);
    assert.equal(received.onStart, options.onStart);
    assert.equal(received.onOutput, options.onOutput);
    return start();
  };
  assert.equal(await ensureNative({ processName: 'studio', launcher, ...options }, host), window);
});

test('Une fenêtre ambiguë ou sans lien vérifié avec la commande n’est jamais choisie automatiquement', async () => {
  for (const options of [
    { windows: [] },
    { windows: [window, { ...window, id: '93' }] },
    { target: { unconfirmed: true } },
    { target: { ...window, processId: 421 } },
    { target: { ...window, processStartTime: 12346 } }
  ]) {
    await assert.rejects(fixture(options).open(), { status: 409 });
  }
});

test('Les erreurs de commande, délai et plateforme sont distinctes', async () => {
  await assert.rejects(fixture({ exitCode: 1 }).open(), { status: 502 });
  await assert.rejects(fixture({ target: { timeout: true } }).open(), { status: 504 });
  const other = fixture();
  other.host.platform = 'linux';
  await assert.rejects(other.open(), { status: 501 });
  assert.equal(other.starts(), 0);
});
