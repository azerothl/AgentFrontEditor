import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createLaunchLog, createRuntimeRegistry } from '../lib/project-runtime.mjs';
import { redactSecrets } from '../lib/settings.mjs';

test('Les logs réunissent les écritures fragmentées et masquent les clés après retrait des codes ANSI', () => {
  const settings = { providers: { openai: { apiKey: 'secret' }, local: { apiKey: '' } } };
  const log = createLaunchLog((text) => redactSecrets(text, settings));
  log.write('stdout', '\x1b[32mClé sec');
  log.write('stderr', 'Échec\r\n');
  log.write('stdout', 'ret\x1b[0m\nPrêt');
  assert.deepEqual(log.snapshot().map(({ stream, text }) => [stream, text]), [
    ['stdout', 'Clé [clé API masquée]'], ['stderr', 'Échec'], ['stdout', 'Prêt'],
  ]);
});

test('Le journal est borné en lignes et en caractères, même sans retour à la ligne', () => {
  const log = createLaunchLog(String);
  log.write('stdout', 'a\n'.repeat(800));
  assert.equal(log.snapshot().length, 500);
  log.write('stdout', ('b'.repeat(8192) + '\n').repeat(20));
  log.write('stderr', 'c'.repeat(200000) + 'fin');
  const lines = log.snapshot();
  assert.ok(lines.reduce((sum, line) => sum + line.text.length, 0) <= 128 * 1024);
  assert.ok(lines.at(-1).text.endsWith('fin'));
  assert.equal(lines.at(-1).text.length, 8192);
});

test('Une autre fenêtre ou un processus terminé ne transmettent pas les droits d’arrêt', () => {
  const registry = createRuntimeRegistry(String);
  const project = { kind: 'native', directory: 'studio', windowKey: 'window-1' };
  const child = new EventEmitter();
  const session = registry.createSession();
  const capture = session.capture();
  capture.onStart(child);
  registry.attach(project, session);
  const reopen = (target) => registry.attach(target, registry.createSession());
  assert.equal(reopen(project), session);
  assert.equal(reopen({ ...project, windowKey: 'window-2' }).status, 'external');
  assert.equal(reopen({ ...project, directory: 'autre' }).status, 'external');
  child.emit('exit', 1);
  assert.equal(session.status, 'stopped');
  assert.equal(reopen(project).status, 'external');
  assert.match(session.log.snapshot().at(-1).text, /code 1/);
});
