import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecentStore } from '../public/recent-projects.js';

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
