import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRecentStore, loadStartupProject } from '../public/recent-projects.js';

const serverFile = fileURLToPath(new URL('../server.mjs', import.meta.url));

async function editor(t, directory) {
  const child = spawn(process.execPath, [serverFile], {
    cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', FRONTEDITOR_SETTINGS_DIR: directory },
  });
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  t.after(stop);
  const lines = createInterface({ input: child.stdout });
  const { value } = await lines[Symbol.asyncIterator]().next();
  lines.close();
  const origin = value.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const config = await (await fetch(origin + '/api/config')).json();
  let project = config.project;
  async function open(body, overrides) {
    const response = await fetch(origin + '/api/project', {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-fronteditor-project': project.id, ...overrides },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (response.ok) project = result.project;
    return { status: response.status, ...result };
  }
  return { open, stop, initial: config.project.id };
}

test('La commande est liée au dossier et à l’adresse, révocable et conservée après redémarrage', { timeout: 20000 }, async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'afe-launch-'));
  const live = createServer((socket) => socket.end());
  live.listen(0, '127.0.0.1');
  await once(live, 'listening');
  t.after(async () => {
    live.close();
    await unlink(path.join(directory, 'settings.json')).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    await rmdir(directory);
  });
  const first = await editor(t, directory);
  const url = 'http://127.0.0.1:' + live.address().port + '/home';
  const input = { directory, url, launchCommand: 'exit 1' };
  assert.equal((await first.open(input, { origin: 'https://example.org' })).status, 403);
  assert.equal((await first.open(input, { 'x-fronteditor-project': 'stale' })).status, 409);
  assert.equal((await first.open({ ...input, restoreFrom: first.initial })).status, 400);
  assert.equal((await first.open({ ...input, launchCommand: 'line 1\nline 2' })).status, 400);
  const saved = await first.open(input);
  assert.equal(saved.status, 200);
  assert.ok(saved.project.launchId);
  await first.stop();

  const second = await editor(t, directory);
  const recent = { directory: saved.project.directory, kind: 'web', url, launchId: saved.project.launchId };
  assert.equal((await second.open({ ...recent, directory: tmpdir() })).status, 409);
  assert.equal((await second.open({ ...recent, url: url + '/other' })).status, 409);
  const restored = await second.open({ ...recent, restoreFrom: second.initial });
  assert.equal(restored.project.launchCommand, input.launchCommand);
  const cleared = await second.open({ ...input, launchCommand: '' });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.project.launchId, undefined);
  assert.equal((await second.open(recent)).status, 409);
  await second.stop();
});

test('La restauration ne soumet jamais une commande venant du stockage du navigateur', async () => {
  const launchId = 'c03b716b-70a4-4faa-81af-77c241664606';
  const project = { kind: 'web', directory: '/tmp/Studio', name: 'Studio', url: 'http://localhost:3000/', launchId };
  const stored = JSON.stringify([{ ...project, launchCommand: 'exit 1' }]);
  const store = createRecentStore({ localStorage: { getItem: () => stored } });
  assert.deepEqual(store.list(), [project]);
  const calls = [];
  await loadStartupProject(async (endpoint, data) => {
    if (endpoint === 'config') return { project: { id: 'init', startup: true } };
    calls.push(data);
    return { project };
  }, store);
  assert.deepEqual(calls, [{ ...project, restoreFrom: 'init' }]);
});
