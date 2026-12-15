import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createLauncher, LaunchError, webListening } from '../lib/launcher.mjs';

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
    const bytes = Buffer.from('Prêt\\n');
    process.stdout.write(bytes.subarray(0, 3));
    setTimeout(() => process.stdout.write(bytes.subarray(3)), 30);
    process.stderr.write('Sortie de diagnostic\\n');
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

test('Les deux flux UTF-8 sont capturés une seule fois, sans réattacher les observateurs', async (t) => {
  const { launcher, options } = await fixture(t);
  const starts = [];
  const logs = { stdout: '', stderr: '' };
  const capture = {
    ...options,
    onStart: (child) => starts.push(child),
    onOutput: (stream, text) => { logs[stream] += text; },
  };
  assert.equal(await launcher.current(options), null);
  await launcher.ensureWeb(capture);
  const child = await launcher.start(capture);
  await launcher.ensureWeb(capture);
  assert.equal(starts.length, 1);
  assert.equal(starts[0], child);
  assert.equal(await launcher.current(options), child);
  assert.deepEqual(logs, { stdout: 'Prêt\n', stderr: 'Sortie de diagnostic\n' });
});

test('L’arrêt cible seulement l’arbre détenu et libère le port pour le redémarrage', async (t) => {
  const { launcher, options } = await fixture(t);
  options.onOutput = () => {};
  await launcher.ensureWeb(options);
  const first = await launcher.current(options);
  assert.equal(await createLauncher().stop(first), false);
  assert.equal(await launcher.stop({ pid: first.pid }), false);
  assert.equal(await launcher.current(options), first);
  assert.equal(await launcher.stop(first), true);
  assert.equal(await launcher.current(options), null);
  assert.equal(await webListening(options.url), false);
  await launcher.ensureWeb(options);
  const second = await launcher.current(options);
  assert.ok(second && second !== first);
  assert.equal(await launcher.stop(first), false);
  assert.equal(await launcher.current(options), second);
  assert.equal((await readFile(path.join(options.directory, 'starts'), 'utf8')).trim().split('\n').length, 2);
});

test('Un serveur détaché reste joignable sans pouvoir être arrêté via son ancien lanceur', async (t) => {
  const { launcher, options } = await fixture(t);
  options.command = process.platform === 'win32' ? 'start "" /B ' + options.command : options.command + ' &';
  options.onOutput = () => {};
  let relay;
  options.onStart = (child) => { relay = child; };
  try {
    await launcher.ensureWeb(options);
    assert.ok(relay);
    assert.equal(await launcher.current(options), null);
    assert.equal(await launcher.stop(relay), false);
    assert.equal(await webListening(options.url), true);
  } finally {
    await writeFile(path.join(options.directory, 'stop'), '');
    for (let i = 0; i < 80 && relay?.exitCode === null; i++) await delay(50);
    if (relay) assert.equal(relay.exitCode, 0);
  }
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
  let diagnostic = '';
  const onOutput = (stream, text) => { if (stream === 'stderr') diagnostic += text; };
  await assert.rejects(launcher.ensureWeb({ ...base, command: 'echo private-test 1>&2 && exit 5', onOutput }),
    (error) => error instanceof LaunchError && error.status === 502 && !error.message.includes('private-test'));
  assert.match(diagnostic, /private-test/);
  await assert.rejects(launcher.ensureWeb({ ...base, command: 'exit 0' }), { status: 504 });
});
