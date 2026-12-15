import { icon } from './icons.js';

const storageKey = 'fronteditor:recent-projects';
const limit = 20;

// Keep only the information needed to reopen the project. Window IDs can be reused by Windows.
function asRecent(project) {
  if (!project || project.demo || typeof project.name !== 'string' || !project.name ||
    typeof project.directory !== 'string' || !project.directory) return null;
  const { name, directory, processName, windowKey, url } = project;
  // Only an opaque reference may survive in browser storage, never an executable command.
  const launch = typeof project.launchId === 'string' && /^[a-f0-9-]{36}$/.test(project.launchId)
    ? { launchId: project.launchId } : {};
  if (project.kind === 'native') {
    const entry = { kind: 'native', name, directory, processName: typeof processName === 'string' ? processName : '', ...launch };
    if (typeof windowKey === 'string' && /^[a-f0-9]{64}$/.test(windowKey)) entry.windowKey = windowKey;
    return entry;
  }
  if (typeof url !== 'string' || !URL.canParse(url)) return null;
  return { kind: 'web', name, directory, url, ...launch };
}

function sameProject(a, b) {
  if (a.kind !== b.kind) return false;
  if (/^[A-Za-z]:\\|^\\\\/.test(a.directory)) return a.directory.toLowerCase() === b.directory.toLowerCase();
  return a.directory === b.directory;
}

export function createRecentStore(host = window) {
  let entries = [];
  let memoryOnly = false;

  function read() {
    if (memoryOnly) return entries;
    let raw;
    try {
      raw = host.localStorage.getItem(storageKey);
    } catch {
      memoryOnly = true;
      return entries;
    }
    if (raw === null) return null;
    try {
      return JSON.parse(raw).slice(0, limit).map(asRecent).filter(Boolean);
    } catch {
      return [];
    }
  }

  function save(next) {
    entries = next;
    if (memoryOnly) return;
    try {
      host.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      memoryOnly = true;
    }
  }

  return {
    list: () => read() ?? [],
    get memoryOnly() { return memoryOnly; },
    remember(project, { initial = false } = {}) {
      const recent = asRecent(project);
      if (!recent) return;
      const previous = read();
      // Import a project already open before the first visit, but respect explicit removals.
      if (initial && previous !== null && !memoryOnly) return;
      const others = (previous ?? []).filter((item) => !sameProject(item, recent));
      save([recent, ...others].slice(0, limit));
    },
    forget(project) {
      save((read() ?? []).filter((item) => !sameProject(item, project)));
    }
  };
}

export async function loadStartupProject(api, store, onLaunch) {
  const initial = await api('config');
  const last = initial.project.startup && store.list()[0];
  if (!last) return { config: initial };
  if (last.launchId) onLaunch?.(last);
  try {
    const config = await api('project', { ...last, restoreFrom: initial.project.id });
    if (config.project.kind === 'native' && config.project.launchId && config.project.launchId === last.launchId
      && config.project.windowKey !== last.windowKey && store.list()[0]?.launchId === last.launchId) {
      store.remember(config.project);
    }
    return { config };
  } catch (error) {
    // A concurrent project change or a lost response may have already resolved startup.
    const config = await api('config').catch(() => initial);
    if (config.project.id !== initial.project.id) return { config };
    const retry = error.launchCommand ? { ...last, launchCommand: error.launchCommand } : last;
    return { config, retry, message: error.message, ...(error.logs && { logs: error.logs, failedId: error.failedId }) };
  }
}

function normalize(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

export function setupRecentProjects({ store, currentProject, onOpen }) {
  const search = document.getElementById('recent-search');
  const list = document.getElementById('recent-project-list');
  const empty = document.getElementById('recent-empty');

  function row(project, index, active) {
    const item = document.createElement('li');
    item.className = 'recent-project';
    const native = project.kind === 'native';
    const type = native ? 'Application Windows' : 'Projet web';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'recent-open';
    open.title = type + ' · ' + project.directory;
    const details = document.createElement('span');
    details.className = 'recent-details';
    const name = document.createElement('strong');
    name.textContent = project.name;
    const target = document.createElement('span');
    target.className = 'recent-target';
    target.textContent = native ? project.processName || 'Windows' : new URL(project.url).host;
    const path = document.createElement('span');
    path.className = 'recent-path';
    const pathText = document.createElement('bdi');
    pathText.dir = 'ltr';
    pathText.textContent = project.directory;
    path.append(pathText);
    details.append(name, target, path);
    open.append(icon(native ? 'monitor' : 'globe'), details);
    if (active && sameProject(project, active)) {
      open.setAttribute('aria-current', 'true');
      const badge = document.createElement('span');
      badge.className = 'recent-active';
      badge.textContent = 'Actuel';
      open.append(badge);
    }
    open.addEventListener('click', () => onOpen(project));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button recent-remove';
    remove.title = 'Retirer des projets récents';
    remove.setAttribute('aria-label', 'Retirer ' + project.name + ' des projets récents · ' + type + ' · ' + project.directory);
    remove.append(icon('x'));
    remove.addEventListener('click', () => {
      store.forget(project);
      render();
      const remaining = list.querySelectorAll('.recent-open');
      (remaining[index] || remaining[index - 1] || search).focus();
    });
    item.append(open, remove);
    return item;
  }

  function render() {
    const entries = store.list();
    const query = normalize(search.value.trim());
    const active = asRecent(currentProject());
    const results = entries.filter((project) =>
      normalize([project.name, project.directory, project.processName || project.url].join(' ')).includes(query));
    list.replaceChildren(...results.map((project, index) => row(project, index, active)));
    empty.hidden = results.length > 0;
    empty.textContent = entries.length ? 'Aucun projet trouvé.' : 'Aucun projet récent.';
    document.getElementById('recent-storage-note').hidden = !store.memoryOnly;
  }

  search.addEventListener('input', render);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) list.querySelector('.recent-open')?.click();
  });
  return () => {
    search.value = '';
    render();
    list.scrollTop = 0;
    search.focus();
  };
}
