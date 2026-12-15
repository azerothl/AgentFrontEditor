const byId = (id) => document.getElementById(id);
const clock = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'medium' });
const statusNames = { running: 'En cours', stopped: 'Arrêté', external: 'Externe' };
const actions = { stop: 'Arrêt…', start: 'Démarrage…', restart: 'Redémarrage…' };

function renderLog(target, logs, fallback = '') {
  const follow = target.scrollHeight - target.clientHeight - target.scrollTop < 30;
  const rows = logs.map(({ time, stream, text }) => {
    const row = document.createElement('div');
    row.dataset.stream = stream;
    const stamp = document.createElement('time');
    stamp.textContent = clock.format(time) + '  ';
    row.append(stamp, text);
    return row;
  });
  if (!rows.length) rows.push(fallback);
  target.replaceChildren(...rows);
  if (follow) target.scrollTop = target.scrollHeight;
}

export function showOpeningLogs(logs = [], failedId) {
  const target = byId('opening-logs');
  target.hidden = !logs.length;
  renderLog(target, logs);
  const stop = byId('stop-opening');
  stop.hidden = !failedId;
  stop.dataset.failedId = failedId || '';
}

// The active project does not switch until its replacement is ready. Scope
// these provisional logs to the specific opening request, including at startup.
export function watchOpening(api, headers, projectId, startup) {
  const id = crypto.randomUUID();
  headers['X-FrontEditor-Opening'] = id;
  const target = byId(startup ? 'startup-logs' : 'opening-logs');
  let done = false;
  let revision = 0;
  let timer = setTimeout(read, 500);
  async function read() {
    const data = await api('project/opening?id=' + id + '&after=' + revision, undefined, projectId).catch(() => null);
    if (done || !data) return;
    if (data.logs?.length) {
      revision = data.revision;
      target.hidden = false;
      renderLog(target, data.logs);
    }
    timer = setTimeout(read, 550);
  }
  return () => {
    done = true;
    clearTimeout(timer);
    target.hidden = true;
    target.replaceChildren();
  };
}

export function setupRuntime({ api, state, notify, onChange }) {
  const section = byId('runtime');
  const status = byId('runtime-status');
  const toggle = byId('toggle-logs');
  const panel = byId('log-panel');
  const output = byId('launch-logs');
  const dialog = byId('runtime-confirm');
  const confirm = byId('confirm-runtime-action');
  let timer;
  let sequence = 0;
  let revision = -1;
  let pending = null;
  let offline = false;

  function render() {
    const runtime = state.project?.runtime;
    section.hidden = !runtime;
    const action = pending || runtime?.action;
    const indicator = offline ? 'stopped' : action ? 'busy' : runtime?.status || 'running';
    document.querySelector('.project-live').dataset.status = indicator;
    if (!runtime) return;
    section.dataset.status = indicator;
    const label = offline ? 'Indisponible' : actions[action] || statusNames[runtime.status];
    if (status.textContent !== label) status.textContent = label;
    const disabled = Boolean(action || offline || state.busy || state.projectBusy || state.capturing);
    byId('start-project').hidden = runtime.status !== 'stopped' || !state.project.launchId;
    byId('stop-project').hidden = runtime.status !== 'running';
    byId('restart-project').hidden = runtime.status !== 'running' || !state.project.launchId;
    for (const id of Object.keys(actions)) byId(id + '-project').disabled = disabled;
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!state.project?.runtime) return;
    timer = setTimeout(poll, delay ?? (document.hidden ? 5000 : panel.hidden && !pending ? 2000 : 550));
  }

  async function poll() {
    const current = ++sequence;
    const project = state.project;
    if (!project?.runtime) return;
    try {
      const { logs, ...runtime } = await api('project/runtime?' + (panel.hidden ? 'logs=0' : 'after=' + revision));
      if (current !== sequence) return;
      offline = false;
      if (logs && !panel.hidden) {
        const empty = runtime.status === 'external'
          ? 'Ce projet a été ouvert sans lancement par AgentFrontEditor. Ses logs et son arrêt restent accessibles depuis son terminal ou son application.'
          : 'En attente de la sortie du projet…';
        renderLog(output, logs, empty);
        byId('copy-logs').disabled = !logs.length;
        revision = runtime.revision;
      }
      const old = project.runtime;
      if (!pending && (old.status !== runtime.status || old.action !== runtime.action || old.generation !== runtime.generation)) {
        // A different tab can restart the app and change the selected Windows handle.
        const config = await api('config');
        if (current !== sequence || config.project.id !== project.id) return;
        onChange(config.project);
      }
    } catch (error) {
      if (current !== sequence) return;
      if (!offline) notify(error.message);
      offline = true;
    } finally {
      if (current === sequence) {
        render();
        schedule();
      }
    }
  }

  function expand(show) {
    panel.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
    if (show) poll();
  }

  function reset() {
    sequence++;
    revision = -1;
    offline = false;
    expand(false);
    output.replaceChildren();
    byId('copy-logs').disabled = true;
    render();
    schedule();
  }

  async function run(action) {
    if (pending || state.busy || state.projectBusy) return;
    pending = action;
    state.projectBusy = true;
    onChange({ ...state.project, runtime: { ...state.project.runtime, action } });
    schedule(150);
    let updated;
    try {
      ({ project: updated } = await api('project/runtime', { action }));
    } catch (error) {
      notify(error.message);
      expand(true);
      const config = await api('config').catch(() => null);
      if (config?.project.id === state.project.id) updated = config.project;
    } finally {
      sequence++;
      pending = null;
      state.projectBusy = false;
      onChange(updated || { ...state.project, runtime: { ...state.project.runtime, action: null } });
      poll();
    }
  }

  function confirmAction(label, name, callback) {
    byId('runtime-confirm-title').textContent = label + ' ' + name + ' ?';
    confirm.textContent = label;
    confirm.onclick = () => {
      dialog.close();
      callback();
    };
    dialog.showModal();
  }

  byId('stop-opening').addEventListener('click', (event) => {
    const stop = event.currentTarget;
    const { failedId } = stop.dataset;
    confirmAction('Arrêter', 'la commande de lancement', async () => {
      const errorField = byId('project-error');
      stop.disabled = true;
      try {
        const { logs } = await api('project/runtime', { action: 'stop', failedId });
        if (stop.dataset.failedId === failedId) showOpeningLogs(logs);
      } catch (error) {
        if (stop.dataset.failedId === failedId) errorField.textContent = error.message;
      } finally {
        stop.disabled = false;
      }
    });
  });
  for (const action of Object.keys(actions)) {
    byId(action + '-project').addEventListener('click', () => {
      if (action === 'start' || state.project.kind !== 'native') return run(action);
      const label = action === 'stop' ? 'Arrêter' : 'Relancer';
      const target = state.project.windowKey;
      confirmAction(label, state.project.processName, () => {
        if (target !== state.project.windowKey) return notify('La fenêtre a changé. Vérifiez le projet avant de continuer.');
        run(action);
      });
    });
  }
  toggle.addEventListener('click', () => expand(panel.hidden));
  byId('copy-logs').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(output.innerText);
      notify('Logs copiés.');
    } catch {
      notify('Copie indisponible. Sélectionnez les lignes à copier dans le panneau.');
    }
  });
  document.addEventListener('visibilitychange', () => schedule(0));
  return { render, reset };
}
