import { icon } from './icons.js';

const providerDetails = {
  codex: { icon: 'terminal', subtitle: 'Compte Codex CLI', help: 'AgentFrontEditor utilise Codex CLI et sa session locale.', command: 'codex login' },
  claude: { icon: 'sparkles', subtitle: 'Compte Claude Code', help: 'AgentFrontEditor utilise Claude Code et sa session locale.', command: 'claude auth login' },
  openai: { icon: 'key', subtitle: 'Clé API ou passerelle', url: 'https://api.openai.com/v1', model: 'gpt-4.1' },
  local: { icon: 'chip', subtitle: 'Ollama, LM Studio…', url: 'http://127.0.0.1:11434/v1', model: 'qwen3.5:9b' }
};

const id = (name) => document.getElementById(name);
const make = (tag, className, value) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value) node.textContent = value;
  return node;
};

export function setupSettings({ api, onChange }) {
  const dialog = id('settings-dialog');
  const fields = id('provider-fields');
  const skillForm = id('skill-form');
  let saved;
  let drafts = {};
  let selected;
  let tab = 'providers';
  let pending = false;
  let skillToDelete;
  let loadId = 0;
  const modelOptions = new Map();

  function feedback(area, message, error = false) {
    const target = id(area + '-feedback');
    target.hidden = !message;
    target.textContent = message || '';
    target.dataset.state = error ? 'error' : 'ready';
  }

  function showTab(next, focus = false) {
    tab = next;
    for (const name of ['providers', 'skills']) {
      const active = name === next;
      const button = id(name + '-tab');
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      id(name + '-panel').hidden = !active || !saved;
      if (active && focus) button.focus();
    }
  }

  function setSnapshot(settings, resetDraft = false) {
    saved = settings;
    if (resetDraft) {
      selected = saved.provider;
      drafts = {};
    }
    onChange({
      provider: saved.provider,
      agentName: saved.providers[saved.provider].name,
      agentAvailable: saved.providers[saved.provider].available,
      skillCount: saved.skills.filter((skill) => skill.enabled).length,
      settingsRevision: saved.settingsRevision
    });
  }

  function renderChoices() {
    const choices = id('provider-choices');
    choices.replaceChildren(...Object.entries(providerDetails).map(([name, details]) => {
      const row = make('label', 'provider-option');
      const input = make('input', 'sr-only');
      input.type = 'radio';
      input.name = 'provider';
      input.value = name;
      input.checked = name === selected;
      input.disabled = pending;
      input.addEventListener('change', () => {
        selected = name;
        feedback('provider', '');
        renderFields();
      });
      const mark = icon(details.icon);
      mark.classList.add('provider-icon');
      const copy = make('span', 'provider-option-copy');
      copy.append(make('strong', null, saved.providers[name].name), make('small', null, details.subtitle));
      const pick = make('span', 'provider-picked');
      pick.setAttribute('aria-hidden', 'true');
      row.append(input, mark, copy, pick);
      return row;
    }));
  }

  function draftFor(provider) {
    drafts[provider] ??= {};
    return drafts[provider];
  }

  function providerInput(field, caption, opts = {}) {
    const label = make('label', null, caption);
    label.htmlFor = 'provider-' + field;
    const input = make('input');
    input.id = label.htmlFor;
    input.name = field;
    input.type = opts.type || 'text';
    input.maxLength = opts.maxLength || 200;
    input.placeholder = opts.placeholder || '';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = draftFor(selected)[field] ?? saved.providers[selected][field] ?? '';
    input.setAttribute('aria-describedby', 'provider-help');
    input.addEventListener('input', () => {
      draftFor(selected)[field] = input.value;
      feedback('provider', '');
      updateButtons();
    });
    fields.append(label, input);
    return input;
  }

  function renderFields() {
    const details = providerDetails[selected];
    const config = saved.providers[selected];
    fields.replaceChildren();
    if (details.url) {
      providerInput('baseUrl', 'Adresse de l’API', { type: 'url', placeholder: details.url, maxLength: 500 });
    }
    const model = providerInput('model', details.url ? 'Modèle' : 'Modèle (facultatif)', { placeholder: details.model || 'Modèle configuré dans le CLI', maxLength: 160 });
    const models = modelOptions.get(selected);
    if (models?.length) {
      const options = make('datalist');
      options.id = 'available-models';
      options.append(...models.map((name) => new Option(name, name)));
      model.setAttribute('list', options.id);
      fields.append(options);
    }
    if (details.url) {
      const key = providerInput('apiKey', selected === 'local' ? 'Clé API (facultative)' : 'Clé API', {
        type: 'password',
        placeholder: config.hasApiKey ? 'Clé enregistrée' : 'Saisir une clé API',
        maxLength: 4096
      });
      if (config.hasApiKey) {
        const clear = make('input');
        clear.type = 'checkbox';
        clear.checked = Boolean(draftFor(selected).clearApiKey);
        key.disabled = clear.checked;
        clear.addEventListener('change', () => {
          draftFor(selected).clearApiKey = clear.checked;
          key.disabled = clear.checked;
          updateButtons();
        });
        const label = make('label', 'key-clear');
        label.append(clear, 'Effacer la clé enregistrée');
        fields.append(label);
      }
    }
    const help = make('p', 'field-help');
    help.id = 'provider-help';
    if (details.command) {
      help.append(details.help, ' Connectez votre compte avec ', make('code', null, details.command), '.');
      if (!config.available) help.append(' Le CLI est introuvable.');
    } else if (selected === 'local') {
      help.textContent = 'Démarrez votre serveur local et choisissez un modèle compatible avec les appels d’outils.';
    } else {
      help.textContent = 'Utilisez l’adresse HTTPS de votre service compatible OpenAI. Il recevra la sélection, les consignes actives et les extraits de code consultés.';
    }
    fields.append(help);
    updateButtons();
  }

  function changes() {
    const providers = {};
    for (const [name, draft] of Object.entries(drafts)) {
      const config = saved.providers[name];
      const edited = {};
      for (const key of ['model', 'baseUrl']) {
        if (typeof draft[key] === 'string' && draft[key].trim() !== (config[key] || '')) edited[key] = draft[key].trim();
      }
      if (draft.clearApiKey) edited.clearApiKey = true;
      else if (draft.apiKey?.trim()) edited.apiKey = draft.apiKey.trim();
      if (Object.keys(edited).length) providers[name] = edited;
    }
    return providers;
  }

  function updateButtons() {
    if (!saved) return;
    const changed = changes();
    id('save-provider').disabled = pending || (saved.provider === selected && !Object.keys(changed).length);
    id('test-provider').disabled = pending || Boolean(changed[selected]);
    id('test-provider').title = changed[selected] ? 'Enregistrez les modifications avant le test.' : 'Tester la configuration enregistrée';
    id('save-skill').disabled = pending;
    id('close-settings').disabled = pending;
    fields.inert = pending;
    id('skill-list').inert = pending;
    id('provider-choices').querySelectorAll('input').forEach((input) => { input.disabled = pending; });
  }

  function resetImport() {
    skillForm.reset();
    skillForm.hidden = true;
    id('show-skill-form').setAttribute('aria-expanded', 'false');
  }

  function renderSkills() {
    const list = id('skill-list');
    if (!saved.skills.length) {
      list.replaceChildren(make('p', 'skill-empty', 'Ajoutez un fichier SKILL.md ou collez vos propres consignes Markdown.'));
      return;
    }
    list.replaceChildren(...saved.skills.map((skill) => {
      const row = make('div', 'skill-row');
      const mark = icon('book');
      mark.classList.add('skill-row-icon');
      const copy = make('div', 'skill-info');
      copy.append(make('strong', null, skill.name));
      if (skill.description) copy.append(make('p', null, skill.description));
      const toggle = make('label', 'skill-toggle');
      const checkbox = make('input');
      checkbox.type = 'checkbox';
      checkbox.checked = skill.enabled;
      checkbox.disabled = pending;
      checkbox.setAttribute('aria-label', 'Activer ' + skill.name);
      const stateLabel = make('span', null, skill.enabled ? 'Actif' : 'Inactif');
      checkbox.addEventListener('change', () => {
        stateLabel.textContent = checkbox.checked ? 'Actif' : 'Inactif';
        mutateSkills({ action: 'toggle', id: skill.id, enabled: checkbox.checked }, 'Skill mis à jour.');
      });
      toggle.append(checkbox, stateLabel);
      row.append(mark, copy, toggle);
      if (skillToDelete === skill.id) {
        const controls = make('div', 'skill-delete-confirm');
        const cancel = make('button', 'button button-quiet', 'Annuler');
        const confirm = make('button', 'button button-outline', 'Supprimer');
        cancel.type = confirm.type = 'button';
        confirm.setAttribute('aria-label', 'Confirmer la suppression de ' + skill.name);
        cancel.addEventListener('click', () => { skillToDelete = null; renderSkills(); });
        confirm.addEventListener('click', () => mutateSkills({ action: 'delete', id: skill.id }, 'Skill supprimé.'));
        controls.append(cancel, confirm);
        row.append(controls);
      } else {
        const remove = make('button', 'icon-button');
        remove.type = 'button';
        remove.title = 'Supprimer ' + skill.name;
        remove.setAttribute('aria-label', remove.title);
        remove.append(icon('trash'));
        remove.addEventListener('click', () => { skillToDelete = skill.id; renderSkills(); });
        row.append(remove);
      }
      return row;
    }));
  }

  async function mutateSkills(data, success) {
    if (pending) return;
    pending = true;
    updateButtons();
    try {
      setSnapshot(await api('settings/skills', { ...data, settingsRevision: saved.settingsRevision }));
      skillToDelete = null;
      if (data.action === 'import') resetImport();
      feedback('skill', success);
    } catch (error) {
      feedback('skill', error.message, true);
    } finally {
      pending = false;
      updateButtons();
      renderSkills();
    }
  }

  async function open() {
    if (dialog.open) return;
    const identifier = ++loadId;
    saved = null;
    skillToDelete = null;
    feedback('provider', '');
    feedback('skill', '');
    resetImport();
    showTab('providers');
    const loading = id('settings-loading');
    loading.hidden = false;
    loading.textContent = 'Chargement des paramètres…';
    dialog.showModal();
    try {
      const settings = await api('settings');
      if (identifier !== loadId) return;
      setSnapshot(settings, true);
      renderChoices();
      renderFields();
      renderSkills();
      showTab(tab);
      loading.hidden = true;
    } catch (error) {
      if (identifier === loadId) loading.textContent = error.message;
    }
  }

  id('provider-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pending) return;
    const patch = { provider: selected, providers: changes(), settingsRevision: saved.settingsRevision };
    if (patch.providers[selected]?.baseUrl) modelOptions.delete(selected);
    pending = true;
    updateButtons();
    try {
      setSnapshot(await api('settings', patch), true);
      renderChoices();
      renderFields();
      feedback('provider', 'Paramètres enregistrés.');
    } catch (error) {
      feedback('provider', error.message, true);
    } finally {
      pending = false;
      updateButtons();
    }
  });

  id('test-provider').addEventListener('click', async () => {
    if (pending || changes()[selected]) return;
    pending = true;
    updateButtons();
    feedback('provider', 'Test de la connexion…');
    try {
      const { message, models } = await api('settings/test', { provider: selected, settingsRevision: saved.settingsRevision });
      if (Array.isArray(models) && models.length) {
        modelOptions.set(selected, models);
        renderFields();
      }
      const examples = models?.length ? ' Vous pouvez choisir ' + models.slice(0, 3).join(', ') + '.' : '';
      feedback('provider', message + examples);
    } catch (error) {
      feedback('provider', error.message, true);
    } finally {
      pending = false;
      updateButtons();
    }
  });

  id('show-skill-form').addEventListener('click', () => {
    skillForm.hidden = false;
    id('show-skill-form').setAttribute('aria-expanded', 'true');
    id('skill-content').focus();
  });
  id('cancel-skill-form').addEventListener('click', resetImport);
  id('skill-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > 64 * 1024) throw new Error('Choisissez un fichier Markdown de 64 Kio maximum.');
      id('skill-content').value = await file.text();
      feedback('skill', '');
    } catch (error) {
      feedback('skill', error.message, true);
    }
  });
  skillForm.addEventListener('submit', (event) => {
    event.preventDefault();
    mutateSkills({
      action: 'import', name: id('skill-name').value.trim(), content: id('skill-content').value, enabled: true
    }, 'Skill importé et activé.');
  });
  for (const name of ['providers', 'skills']) {
    const button = id(name + '-tab');
    button.addEventListener('click', () => showTab(name));
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'providers' : event.key === 'End' ? 'skills' : name === 'providers' ? 'skills' : 'providers';
      showTab(next, true);
    });
  }
  id('open-settings').addEventListener('click', open);
  id('composer-settings').addEventListener('click', open);
  id('close-settings').addEventListener('click', () => { if (!pending) dialog.close(); });
  dialog.addEventListener('cancel', (event) => { if (pending) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    loadId++;
    drafts = {};
    fields.replaceChildren();
    resetImport();
  });
}
