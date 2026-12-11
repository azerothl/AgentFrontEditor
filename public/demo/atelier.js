const storageKey = 'fronteditor-atelier';
const views = { overview: 'Aperçu', projects: 'Projets', team: 'Équipe', settings: 'Paramètres' };
const statuses = { active: 'En cours', review: 'En révision', done: 'Terminé' };
const dateFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const projectRows = document.querySelector('#project-rows');
const rowTemplate = document.querySelector('#project-row-template');
const projectCount = document.querySelector('#project-count');
const emptyState = document.querySelector('#projects-empty');
const search = document.querySelector('#project-search');
const filters = document.querySelectorAll('[data-filter]');
const dialog = document.querySelector('#project-dialog');
const form = document.querySelector('#project-form');
const settings = document.querySelector('#settings-form');
const settingsFeedback = document.querySelector('#settings-feedback');

let state = {};
try {
  state = JSON.parse(localStorage.getItem(storageKey)) || {};
} catch {
  // The demo also works in previews where browser storage is unavailable.
}
const projectChanges = state.projects ?? {};
let currentFilter = 'all';
let editingRow = null;

function saveState() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Keep the edits available for the current page if storage is unavailable.
  }
}

function workspaceName(name) {
  document.querySelector('[data-workspace-name]').textContent = name;
  settings.elements.name.value = name;
}

function updateVisibleRows() {
  const query = search.value.trim().toLocaleLowerCase('fr-FR');
  let visible = 0;
  const counts = { active: 0, review: 0, done: 0 };

  for (const row of projectRows.querySelectorAll('tr[data-project]')) {
    const status = row.querySelector('.status-pill').dataset.status;
    const matchesStatus = currentFilter === 'all' || status === currentFilter;
    const matchesQuery = row.querySelector('.project-name').textContent.toLocaleLowerCase('fr-FR').includes(query);
    row.hidden = !matchesStatus || !matchesQuery;
    if (!row.hidden) visible += 1;
    if (status in counts) counts[status] += 1;
  }

  projectCount.textContent = `${visible} ${visible === 1 ? 'projet' : 'projets'}`;
  emptyState.hidden = visible > 0;

  counts.active += counts.review;
  for (const metric of document.querySelectorAll('[data-metric]')) {
    metric.textContent = counts[metric.dataset.metric];
  }
}

function updateRow(id, project, row) {
  if (!row) {
    row = rowTemplate.content.firstElementChild.cloneNode(true);
    row.id = `project-${id}`;
    row.dataset.project = id;
    row.querySelector('button').id = `open-${id}`;
    projectRows.prepend(row);
  }

  row.querySelector('.project-name strong').textContent = project.name;
  const description = row.querySelector('.project-name small');
  description.textContent = project.description;
  description.hidden = !project.description;
  const status = row.querySelector('.status-pill');
  status.dataset.status = project.status;
  status.textContent = statuses[project.status];
  const date = row.querySelector('time');
  date.dateTime = project.date;
  date.textContent = project.date ? dateFormat.format(new Date(project.date)) : '—';
}

function openProject(row = null) {
  editingRow = row;
  form.reset();
  form.elements.name.setCustomValidity('');
  document.querySelector('#project-dialog-title').textContent = row ? 'Modifier le projet' : 'Nouveau projet';
  document.querySelector('#save-project').textContent = row ? 'Enregistrer' : 'Créer le projet';

  if (row) {
    form.elements.name.value = row.querySelector('.project-name strong').textContent;
    form.elements.description.value = row.querySelector('.project-name small').textContent;
    form.elements.status.value = row.querySelector('.status-pill').dataset.status;
    form.elements.date.value = row.querySelector('time').dateTime;
  }

  dialog.showModal();
  form.elements.name.focus();
}

for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    const view = button.dataset.view;
    for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== view;
    for (const item of document.querySelectorAll('.navigation [data-view]')) {
      if (item.dataset.view === view) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    document.querySelector('#breadcrumb-view').textContent = views[view];
    document.title = `${document.querySelector('[data-workspace-name]').textContent} · ${views[view]}`;
  });
}

for (const filter of filters) {
  filter.addEventListener('click', () => {
    currentFilter = filter.dataset.filter;
    for (const item of filters) item.setAttribute('aria-pressed', String(item === filter));
    updateVisibleRows();
  });
}
search.addEventListener('input', updateVisibleRows);

document.querySelector('#new-project').addEventListener('click', () => openProject());
document.querySelector('#close-project').addEventListener('click', () => dialog.close());
document.querySelector('#cancel-project').addEventListener('click', () => dialog.close());
projectRows.addEventListener('click', (event) => {
  const name = event.target.closest('.project-name');
  if (name) openProject(name.closest('tr'));
});

form.elements.name.addEventListener('input', () => form.elements.name.setCustomValidity(''));
form.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = form.elements.name.value.trim();
  if (!name) {
    form.elements.name.setCustomValidity('Saisissez un nom pour le projet.');
    form.elements.name.reportValidity();
    return;
  }

  const id = editingRow?.dataset.project ?? crypto.randomUUID();
  const project = {
    name,
    description: form.elements.description.value.trim(),
    status: form.elements.status.value,
    date: form.elements.date.value,
  };

  updateRow(id, project, editingRow);
  projectChanges[id] = project;
  state.projects = projectChanges;
  saveState();
  dialog.close();
  updateVisibleRows();
});

settings.elements.name.addEventListener('input', () => {
  settings.elements.name.setCustomValidity('');
  settingsFeedback.textContent = '';
});
settings.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = settings.elements.name.value.trim();
  if (!name) {
    settings.elements.name.setCustomValidity('Saisissez un nom pour votre espace de travail.');
    settings.elements.name.reportValidity();
    return;
  }

  workspaceName(name);
  state.workspaceName = name;
  saveState();
  document.title = `${name} · ${views.settings}`;
  settingsFeedback.textContent = 'Modifications enregistrées.';
});

if (typeof state.workspaceName === 'string') {
  workspaceName(state.workspaceName);
  document.title = `${state.workspaceName} · ${views.projects}`;
}
for (const [id, project] of Object.entries(projectChanges)) {
  updateRow(id, project, document.getElementById(`project-${id}`));
}
updateVisibleRows();
