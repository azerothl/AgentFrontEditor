import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecentStore, loadStartupProject } from '../public/recent-projects.js';
import { nativeWindowKey } from '../lib/native.mjs';

function browser() {
  const values = new Map();
  return {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value)
    }
  };
}

const web = { name: 'Studio', directory: 'D:\\dev\\Studio', url: 'http://localhost:5173/accueil' };
const native = {
  name: web.name, directory: web.directory, kind: 'native', processName: 'Studio',
  title: 'Document confidentiel', windowId: '2034', id: 'temporary'
};

test('Un dossier conserve la dernière adresse web et une entrée Windows indépendante', () => {
  const host = browser();
  const store = createRecentStore(host);
  store.remember({ ...web, demo: true });
  assert.deepEqual(store.list(), []);
  store.remember({ ...web, directory: web.directory.toLowerCase(), url: 'http://localhost:3000/' });
  store.remember(native);
  store.remember(web);
  assert.deepEqual(createRecentStore(host).list(), [
    { ...web, kind: 'web' },
    { name: web.name, directory: web.directory, kind: 'native', processName: 'Studio' }
  ]);
});

test('Retirer le projet actif est durable après un rechargement', () => {
  const host = browser();
  const store = createRecentStore(host);
  store.remember(web, { initial: true });
  assert.equal(store.list().length, 1);
  store.forget(store.list()[0]);
  const reloaded = createRecentStore(host);
  reloaded.remember(web, { initial: true });
  assert.deepEqual(reloaded.list(), []);
  reloaded.remember(web);
  assert.equal(reloaded.list().length, 1);
});

test('Les 20 projets les plus récents restent disponibles dans l’ordre', () => {
  const store = createRecentStore(browser());
  for (let i = 0; i < 21; i++) store.remember({ ...web, directory: '/dev/' + i });
  const entries = store.list();
  assert.equal(entries.length, 20);
  assert.equal(entries[0].directory, '/dev/20');
  assert.equal(entries.at(-1).directory, '/dev/1');
});

test('Une erreur de stockage ne bloque pas le changement de projet', () => {
  const host = browser();
  host.localStorage.getItem = () => 'invalide';
  host.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  const store = createRecentStore(host);
  assert.deepEqual(store.list(), []);
  store.remember(native);
  store.remember(web);
  assert.equal(store.memoryOnly, true);
  assert.equal(store.list().length, 2);
  store.forget(native);
  assert.equal(store.list()[0].url, web.url);
});

const startup = { project: { id: 'initial', demo: true, startup: true } };

test('Un nouveau lancement reprend la dernière adresse web et conserve la liste', async () => {
  const host = browser();
  const store = createRecentStore(host);
  const url = web.url + '?vue=projet#details';
  store.remember(native);
  store.remember({ ...web, url });
  const reopened = { project: { ...web, url, id: 'reopened' } };
  const calls = [];
  const result = await loadStartupProject(async (path, body) => {
    calls.push([path, body]);
    return path === 'config' ? startup : reopened;
  }, createRecentStore(host));
  assert.deepEqual(result, { config: reopened });
  assert.deepEqual(calls, [
    ['config', undefined],
    ['project', { ...web, kind: 'web', url, restoreFrom: 'initial' }]
  ]);
  assert.equal(store.list().length, 2);
});

test('Le premier lancement, un projet déjà ouvert ou une démo choisie ne déclenchent aucune reprise', async () => {
  const store = createRecentStore(browser());
  for (const config of [startup, { project: web }, { project: { demo: true } }]) {
    const calls = [];
    const result = await loadStartupProject(async (path) => {
      calls.push(path);
      return config;
    }, store);
    assert.deepEqual(result, { config });
    assert.deepEqual(calls, ['config']);
    store.remember(web);
  }
});

test('Un dossier absent reste corrigeable sans écraser un choix effectué dans un autre onglet', async () => {
  const store = createRecentStore(browser());
  store.remember(native);
  store.remember(web);
  const other = { project: { ...native, id: 'other' } };
  for (const current of [startup, other]) {
    let first = true;
    const result = await loadStartupProject(async (path) => {
      if (path === 'project') throw new Error('Dossier introuvable');
      if (!first) return current;
      first = false;
      return startup;
    }, store);
    assert.equal(result.config, current);
    assert.deepEqual(result.retry, current === startup ? store.list()[0] : undefined);
  }
});

test('La reprise Windows utilise une empreinte de la fenêtre et du processus sans conserver le titre', () => {
  const window = { id: '2034', processName: 'Studio', processId: 321, processStartTime: 12345 };
  const windowKey = nativeWindowKey(window);
  assert.equal(nativeWindowKey({ ...window, processStartTime: null }), null);
  for (const changed of [{ id: '2035' }, { processId: 322 }, { processStartTime: 12346 }, { processName: 'Autre' }]) {
    assert.notEqual(nativeWindowKey({ ...window, ...changed }), windowKey);
  }
  const host = browser();
  createRecentStore(host).remember({ ...native, windowKey });
  assert.deepEqual(createRecentStore(host).list(), [
    { kind: 'native', name: web.name, directory: web.directory, processName: 'Studio', windowKey }
  ]);
});
