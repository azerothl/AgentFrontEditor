import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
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
  async function runtime(action, overrides, endpoint = 'runtime') {
    const response = await fetch(origin + '/api/project/' + endpoint, {
      headers: { origin, 'content-type': 'application/json', 'x-fronteditor-project': project.id, ...overrides },
      ...(action ? { method: 'POST', body: JSON.stringify({ action }) } : {}),
    });
    return { code: response.status, ...await response.json() };
  }
  return { open, stop, runtime, initial: config.project.id };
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
  assert.equal(saved.project.runtime.status, 'external');
  assert.equal((await first.runtime('stop')).code, 409);
  assert.equal((await first.runtime('restart')).code, 409);
  assert.deepEqual((await first.runtime()).logs, []);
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

test('Lancement, arrêt, redémarrage et journaux isolés du projet actif', { timeout: 35000 }, async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'afe-runtime-'));
  const portProbe = createServer();
  portProbe.listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const port = portProbe.address().port;
  await new Promise((resolve) => portProbe.close(resolve));
  const url = 'http://127.0.0.1:' + port + '/';
  const app = await editor(t, directory);
  const command = '"' + process.execPath + '" dev.cjs';
  await writeFile(path.join(directory, 'dev.cjs'), `
    console.log("initialisation");
    console.error("avertissement");
    if (process.argv[2] === 'fail') process.exitCode = 1;
    else {
      setTimeout(() => process.exit(1), 15000);
      setTimeout(() => require('node:http').createServer((req, res) => res.end(String(process.pid)))
        .listen(${port}, '127.0.0.1'), 500);
    }
  `);
  t.after(async () => {
    for (const file of ['settings.json', 'dev.cjs']) {
      await unlink(path.join(directory, file)).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(directory);
  });
  const failure = await app.open({ directory, url, launchCommand: command + ' fail' });
  assert.equal(failure.status, 502);
  assert.ok(failure.logs.some((entry) => entry.text === 'avertissement'));
  const id = randomUUID();
  const ready = app.open({ directory, url, launchCommand: command }, { 'x-fronteditor-opening': id });
  let pending;
  for (let i = 0; i < 30 && !pending?.logs?.length; i++) {
    await delay(40);
    pending = await app.runtime(null, {}, 'opening?id=' + id);
  }
  assert.ok(pending.logs.length);
  const opened = await ready;
  assert.equal(opened.project.runtime.status, 'running');
  assert.equal((await app.runtime(null, { 'x-fronteditor-project': app.initial })).code, 409);
  assert.equal((await app.runtime('stop', { origin: 'https://example.org' })).code, 403);
  assert.equal((await app.runtime('start')).code, 409);
  assert.equal((await app.runtime('invalid')).code, 400);
  const log = await app.runtime();
  assert.ok(log.logs.some(({ stream, text }) => stream === 'stdout' && text === 'initialisation'));
  assert.ok(log.logs.some(({ stream, text }) => stream === 'stderr' && text === 'avertissement'));
  assert.equal((await app.runtime(null, {}, 'runtime?after=' + log.revision)).logs, undefined);
  const pid = await (await fetch(url)).text();
  const restarted = await app.runtime('restart');
  assert.equal(restarted.code, 200, restarted.error);
  assert.notEqual(await (await fetch(url)).text(), pid);
  assert.equal((await app.runtime('stop')).project.runtime.status, 'stopped');
  await assert.rejects(fetch(url));
  assert.equal((await app.runtime('start')).project.runtime.status, 'running');
  assert.equal((await app.runtime('stop')).code, 200);
  assert.equal((await app.runtime()).logs.filter(({ text }) => text === 'initialisation').length, 3);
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
