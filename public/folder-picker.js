import { icon } from './icons.js';

export function setupFolderPicker({ api, field, trigger }) {
  const get = (id) => document.getElementById(id);
  const dialog = get('folder-dialog');
  const places = get('folder-places');
  const breadcrumbs = get('folder-breadcrumb');
  const entries = get('folder-entries');
  const parent = get('parent-folder');
  const choose = get('choose-folder');
  const notice = get('folder-notice');
  let current = null;
  let navigation = 0;
  let loading = false;

  function showNotice(message, error = false) {
    notice.hidden = !message;
    notice.textContent = message;
    notice.dataset.state = error ? 'error' : 'info';
  }

  function updateButtons() {
    entries.setAttribute('aria-busy', String(loading));
    parent.disabled = loading || !current?.parent;
    choose.disabled = loading || !current?.selectable;
  }

  function folderButton(folder, shortcut = false) {
    const button = document.createElement('button');
    const name = document.createElement('span');
    button.type = 'button';
    button.className = 'folder-row';
    button.title = folder.path;
    name.className = 'folder-name';
    name.textContent = folder.name;
    button.append(icon('folder'), name);
    if (!shortcut) button.append(icon('chevron-right'));
    if (folder.path === current.path) button.setAttribute('aria-current', 'location');
    button.addEventListener('click', () => browse(folder.path, { moveFocus: true }));
    return button;
  }

  function render() {
    places.replaceChildren(...current.locations.map((folder) => folderButton(folder, true)));
    const path = [];
    for (const crumb of current.breadcrumbs) {
      if (path.length) path.push(icon('chevron-right'));
      const step = document.createElement('button');
      step.type = 'button';
      step.textContent = crumb.name;
      step.title = crumb.path;
      if (crumb.path === current.path) step.setAttribute('aria-current', 'location');
      step.addEventListener('click', () => browse(crumb.path, { moveFocus: true }));
      path.push(step);
    }
    breadcrumbs.replaceChildren(...path);
    breadcrumbs.scrollLeft = breadcrumbs.scrollWidth;
    entries.replaceChildren(...current.directories.map((folder) => {
      const item = document.createElement('li');
      item.append(folderButton(folder));
      return item;
    }));
    entries.scrollTop = 0;
    showNotice(current.directories.length ? '' : 'Ce dossier ne contient aucun sous-dossier.');
  }

  async function browse(target = '', { fallback = false, moveFocus = false } = {}) {
    const request = ++navigation;
    const isCurrent = () => dialog.open && request === navigation;
    loading = true;
    updateButtons();
    showNotice('Chargement des dossiers…');
    let updated = false;
    try {
      let snapshot;
      try {
        snapshot = await api(target ? 'directories?' + new URLSearchParams({ path: target }) : 'directories');
      } catch (error) {
        if (!fallback || !target || !isCurrent()) throw error;
        snapshot = await api('directories');
      }
      if (!isCurrent()) return;
      current = snapshot;
      render();
      updated = true;
    } catch (error) {
      if (isCurrent()) showNotice(error.message, true);
    } finally {
      if (isCurrent()) {
        loading = false;
        updateButtons();
        if (updated && moveFocus) {
          const next = entries.querySelector('button') || (choose.disabled ? parent : choose);
          if (!next.disabled) next.focus({ preventScroll: true });
        }
      }
    }
  }

  trigger.addEventListener('click', () => {
    if (dialog.open) return;
    current = null;
    places.replaceChildren();
    breadcrumbs.replaceChildren();
    entries.replaceChildren();
    dialog.showModal();
    browse(field.value.trim(), { fallback: true });
  });
  parent.addEventListener('click', () => {
    if (current?.parent) browse(current.parent, { moveFocus: true });
  });
  choose.addEventListener('click', () => {
    if (loading || !current?.selectable) return;
    field.value = current.path;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    navigation++;
    trigger.focus({ preventScroll: true });
  });
}
