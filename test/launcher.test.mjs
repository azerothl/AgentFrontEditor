import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createLauncher, LaunchError } from '../lib/launcher.mjs';

async function listen(host = '127.0.0.1') {
  const server = createServer((socket) => socket.end());
  server.listen(0, host);
  await once(server, 'listening');
  return server;
}

async function unusedPort() {
  const server = await listen();
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'AgentFrontEditor & test '));
  const port = await unusedPort();
  await writeFile(path.join(directory, 'serveur local.mjs'), `
    import { createServer } from 'node:net';
    import { appendFileSync, existsSync } from 'node:fs';
    appendFileSync('starts', JSON.stringify([process.env.PORT, process.env.FRONTEDITOR_TEST]) + '\\n');
    setInterval(() => { if (existsSync('stop')) process.exit(0); }, 50);
    setTimeout(() => process.exit(1), 10000);
    setTimeout(() => createServer(socket => socket.end()).listen(+process.argv[2], '127.0.0.1'), 250);
  `);
  const command = '"' + process.execPath + '" "serveur local.mjs" ' + port;
  const options = { directory, command, url: 'http://127.0.0.1:' + port + '/accueil' };
  const launcher = createLauncher({ timeoutMs: 5000 });
  t.after(async () => {
    await writeFile(path.join(directory, 'stop'), '');
    for (let i = 0; i < 80 && launcher.isRunning(options); i++) await delay(50);
    assert.equal(launcher.isRunning(options), false);
    for (const file of ['stop', 'starts', 'serveur local.mjs']) {
      await unlink(path.join(directory, file)).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(directory);
  });
  return { launcher, options };
}

test('Un port local ouvert en IPv4 ou IPv6 suffit, sans lancer de commande', async (t) => {
  for (const host of ['127.0.0.1', '::1']) {
    const server = await listen(host).catch((error) => {
      if (host === '::1' && ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(error.code)) return null;
      throw error;
    });
    if (!server) continue;
    t.after(() => server.close());
    for (const address of ['localhost', host === '::1' ? '[::1]' : host]) {
      await createLauncher().ensureWeb({
        url: 'https://' + address + ':' + server.address().port + '/chemin',
        canStart: () => assert.fail('Le projet est déjà disponible.'),
      });
    }
  }
});

test('Ouvertures simultanées, dossier avec espaces et commande entre guillemets', async (t) => {
  const { launcher, options } = await fixture(t);
  const original = { PORT: process.env.PORT, FRONTEDITOR_TEST: process.env.FRONTEDITOR_TEST };
  try {
    process.env.PORT = '4000';
    process.env.FRONTEDITOR_TEST = 'test';
    await Promise.all([
      launcher.ensureWeb(options),
      launcher.ensureWeb({ ...options, command: 'exit 1', url: options.url.replace('127.0.0.1', 'localhost') }),
    ]);
  } finally {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  assert.equal(launcher.isRunning(options), true);
  await createLauncher().ensureWeb({ ...options, canStart: () => false });
  assert.equal((await readFile(path.join(options.directory, 'starts'), 'utf8')).trim(), '[null,null]');
});

test('Une seule instance pour le même dossier et la même commande', async (t) => {
  const { launcher, options } = await fixture(t);
  const [first, second] = await Promise.all([launcher.start(options), launcher.start(options)]);
  assert.ok(first.pid > 0);
  assert.equal(first.pid, second.pid);
  await launcher.ensureWeb(options);
  assert.equal((await readFile(path.join(options.directory, 'starts'), 'utf8')).trim().split('\n').length, 1);
});

test('Un changement de projet interrompt la reprise avant exécution', async () => {
  const url = 'http://localhost:' + await unusedPort();
  const launcher = createLauncher();
  const options = { directory: process.cwd(), command: 'exit 1', url, canStart: () => false };
  await assert.rejects(launcher.ensureWeb(options), { status: 409 });
  assert.equal(launcher.isRunning(options), false);
});

test('Un échec de création du processus libère le lancement et les commandes multilignes sont refusées', async (t) => {
  const { launcher, options } = await fixture(t);
  const missing = { ...options, directory: path.join(options.directory, 'absent') };
  await assert.rejects(launcher.start(missing), { status: 502 });
  assert.equal(launcher.isRunning(missing), false);
  await assert.rejects(launcher.start({ ...options, command: 'exit 0\nexit 1' }), { status: 400 });
  if (process.platform === 'win32') {
    await assert.rejects(launcher.start({ ...options, directory: '\\\\serveur\\projet' }), { status: 400 });
  }
});

test('Échec et délai dépassé sont distingués sans révéler la commande ou sa sortie', async () => {
  const launcher = createLauncher({ timeoutMs: 1000 });
  const base = { url: 'http://127.0.0.1:' + await unusedPort(), directory: process.cwd() };
  await assert.rejects(launcher.ensureWeb({ ...base, command: 'echo private-test && exit 5' }),
    (error) => error instanceof LaunchError && error.status === 502 && !error.message.includes('private-test'));
  await assert.rejects(launcher.ensureWeb({ ...base, command: 'exit 0' }), { status: 504 });
});
