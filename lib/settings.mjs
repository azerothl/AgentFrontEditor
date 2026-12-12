import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';

const providerNames = {
  codex: 'Codex',
  claude: 'Claude Code',
  openai: 'API compatible OpenAI',
  local: 'Modèle local',
};
const defaults = {
  codex: { model: '' },
  claude: { model: '' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: '', apiKey: '' },
  local: { baseUrl: 'http://127.0.0.1:11434/v1', model: '', apiKey: '' },
};
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
const skillLimit = 64 * 1024;
const enabledSkillsLimit = 128 * 1024;

export class SettingsError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function defaultDirectory() {
  if (process.env.FRONTEDITOR_SETTINGS_DIR?.trim()) return path.resolve(process.env.FRONTEDITOR_SETTINGS_DIR);
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'FrontEditor');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'fronteditor');
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function isProvider(id) {
  return typeof id === 'string' && Object.hasOwn(providerNames, id);
}

export function providerName(id) {
  return providerNames[id];
}

function field(value, name, maximum, { required = false, multiline = false } = {}) {
  if (typeof value !== 'string' || value.length > maximum || (!multiline && /[\r\n\u0000-\u001f]/.test(value))) {
    throw new SettingsError(`Le champ « ${name} » est invalide.`);
  }
  const parsed = value.trim();
  if (required && !parsed) throw new SettingsError(`Renseignez le champ « ${name} ».`);
  return parsed;
}

function canonicalEndpoint(value, id) {
  let url;
  try {
    url = new URL(field(value, 'URL de base', 1024, { required: true }));
  } catch {
    throw new SettingsError('Renseignez une URL de base valide, par exemple http://127.0.0.1:11434/v1.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new SettingsError('Utilisez une URL de base sans identifiants, paramètres ni fragment.');
  }
  const localAddress = loopback.has(url.hostname);
  if (id === 'local' && !localAddress) throw new SettingsError('Pour un modèle local, utilisez localhost, 127.0.0.1 ou [::1].');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localAddress)) {
    throw new SettingsError('Utilisez une URL HTTPS ou une URL HTTP en boucle locale.');
  }
  if (/\/(?:chat\/completions|models)\/?$/.test(url.pathname)) {
    throw new SettingsError('Indiquez l’URL de base de l’API, par exemple https://api.openai.com/v1.');
  }
  return url.href.replace(/\/+$/, '');
}

function updateProvider(id, previous, fields) {
  if (!object(fields)) throw new SettingsError('La configuration du moteur est invalide.');
  const next = { ...previous };
  if (fields.model !== undefined) next.model = field(fields.model, 'Modèle', 200);
  if (id === 'codex' || id === 'claude') return next;

  if (fields.baseUrl !== undefined) {
    next.baseUrl = canonicalEndpoint(fields.baseUrl, id);
    if (new URL(previous.baseUrl).origin !== new URL(next.baseUrl).origin) next.apiKey = '';
  }
  if (fields.clearApiKey !== undefined && typeof fields.clearApiKey !== 'boolean') {
    throw new SettingsError('La demande de suppression de clé est invalide.');
  }
  if (fields.clearApiKey) next.apiKey = '';
  if (fields.apiKey !== undefined) {
    const key = field(fields.apiKey, 'Clé API', 4096);
    if (key && !/^[\x21-\x7e]+$/.test(key)) throw new SettingsError('La clé API contient des caractères invalides.');
    if (key) next.apiKey = key;
  }
  return next;
}

function metadata(content, key) {
  const preamble = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  if (!preamble) return '';
  const lines = preamble.split(/\r?\n/);
  const index = lines.findIndex((line) => new RegExp(`^${key}:\\s*`).test(line));
  if (index < 0) return '';
  const value = lines[index].slice(key.length + 1).trim();
  if (/^[>|][+-]?\d?$/.test(value)) {
    const parts = [];
    for (const line of lines.slice(index + 1)) {
      if (line && !/^\s/.test(line)) break;
      if (line.trim()) parts.push(line.trim());
    }
    return parts.join(' ');
  }
  return value.replace(/^(["'])(.*)\1$/, '$2');
}

function importedSkill(data) {
  if (typeof data.content !== 'string' || Buffer.byteLength(data.content) > skillLimit) {
    throw new SettingsError('Utilisez un fichier Markdown de 64 Kio maximum.');
  }
  const content = data.content.replace(/^\ufeff/, '').trim();
  if (!content || /\u0000/.test(content)) throw new SettingsError('Le skill Markdown est vide ou invalide.');
  const heading = content.match(/^#\s+([^\r\n]+)/m)?.[1]?.trim();
  const name = field(data.name ?? '', 'Nom', 100) || (metadata(content, 'name') || heading || 'Skill importé').slice(0, 100);
  const description = field(data.description ?? '', 'Description', 400) || metadata(content, 'description').slice(0, 400);
  if (data.enabled !== undefined && typeof data.enabled !== 'boolean') {
    throw new SettingsError('Le statut du skill est invalide.');
  }
  return { id: randomUUID(), name, description, enabled: data.enabled ?? true, content };
}

function verifySkillsLimit(skills) {
  const activeSize = skills.filter(({ enabled }) => enabled)
    .reduce((size, { content }) => size + Buffer.byteLength(content), 0);
  if (activeSize > enabledSkillsLimit) {
    throw new SettingsError('Les skills actifs dépassent 128 Kio au total. Désactivez un skill avant de continuer.');
  }
}

function saveProviders(settings, data) {
  if (data.provider !== undefined && !isProvider(data.provider)) throw new SettingsError('Ce moteur est inconnu.');
  if (data.providers !== undefined && !object(data.providers)) throw new SettingsError('La configuration des moteurs est invalide.');
  const providers = { ...settings.providers };
  for (const [id, fields] of Object.entries(data.providers ?? {})) {
    if (!isProvider(id)) throw new SettingsError('Ce moteur est inconnu.');
    providers[id] = updateProvider(id, providers[id], fields);
  }
  return { ...settings, provider: data.provider ?? settings.provider, providers };
}

function saveSkills(settings, data) {
  const skills = [...settings.skills];
  if (data.action === 'import') {
    skills.push(importedSkill(data));
  } else if (['toggle', 'delete'].includes(data.action)) {
    const index = skills.findIndex(({ id }) => id === data.id);
    if (index < 0) throw new SettingsError('Ce skill est introuvable.', 404);
    if (data.action === 'delete') skills.splice(index, 1);
    else {
      if (typeof data.enabled !== 'boolean') throw new SettingsError('Le statut du skill est invalide.');
      skills[index] = { ...skills[index], enabled: data.enabled };
    }
  } else {
    throw new SettingsError('Cette action sur les skills est inconnue.');
  }
  verifySkillsLimit(skills);
  return { ...settings, skills };
}

async function checkLocalFile(target, isDirectory) {
  const info = await lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (info && (isDirectory ? !info.isDirectory() : !info.isFile())) {
    throw new Error('Le stockage d’AgentFrontEditor doit utiliser un dossier et un fichier directs.');
  }
}

async function readSettings(directory, file) {
  const empty = { provider: 'codex', providers: structuredClone(defaults), skills: [], launches: [], settingsRevision: randomUUID() };
  let contents;
  try {
    await checkLocalFile(directory, true);
    await checkLocalFile(file, false);
    contents = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return empty;
    throw error;
  }
  try {
    const parsed = JSON.parse(contents);
    if (parsed.version !== 1 || !Array.isArray(parsed.skills)) throw new Error();
    const settings = saveProviders(empty, parsed);
    if (Array.isArray(parsed.launches)) {
      settings.launches = parsed.launches.filter((item) => object(item) && typeof item.id === 'string'
        && ['web', 'native'].includes(item.kind) && typeof item.directory === 'string'
        && typeof item.target === 'string' && typeof item.command === 'string' && item.command.trim());
    }
    settings.skills = parsed.skills.map((skill) => {
      if (typeof skill.id !== 'string' || !skill.id) throw new Error();
      return { ...importedSkill(skill), id: skill.id };
    });
    verifySkillsLimit(settings.skills);
    return settings;
  } catch {
    throw new Error('Impossible de relire les paramètres locaux d’AgentFrontEditor.');
  }
}

export async function createSettingsStore() {
  const directory = defaultDirectory();
  const file = path.join(directory, 'settings.json');
  let current = await readSettings(directory, file);
  let queue = Promise.resolve();

  async function persist(next) {
    const temporary = path.join(directory, `settings-${randomUUID()}.tmp`);
    await mkdir(directory, { mode: 0o700, recursive: true });
    await checkLocalFile(directory, true);
    await checkLocalFile(file, false);
    try {
      const { settingsRevision, ...settings } = next;
      await writeFile(temporary, JSON.stringify({ version: 1, ...settings }, null, 2) + '\n',
        { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }

  function mutate(data, update, changeRevision = true) {
    const operation = queue.then(async () => {
      verifySettingsRevision(current, data.settingsRevision);
      const next = update(current, data);
      if (next === current) return current;
      if (changeRevision) next.settingsRevision = randomUUID();
      await persist(next);
      current = next;
      return current;
    });
    queue = operation.catch(() => {});
    return operation;
  }

  return {
    read: () => current,
    saveProviders: (data) => mutate(data, saveProviders),
    saveSkills: (data) => mutate(data, saveSkills),
    async saveLaunch({ kind, directory, target, command }) {
      const matches = (entry) => entry.kind === kind && entry.directory === directory;
      const saved = await mutate({}, (settings) => {
        const previous = settings.launches.find(matches);
        if (!previous && !command) return settings;
        if (previous && previous.target === target && previous.command === command) return settings;
        const launches = settings.launches.filter((entry) => !matches(entry));
        if (command) launches.unshift({ id: randomUUID(), kind, directory, target, command });
        return { ...settings, launches };
      }, false);
      return saved.launches.find(matches);
    },
  };
}

export function verifySettingsRevision(settings, revision) {
  if (revision !== undefined && revision !== settings.settingsRevision) {
    throw new SettingsError('Les paramètres ont changé. Actualisez AgentFrontEditor avant de continuer.', 409);
  }
}

export function describeAgent(settings, cli, provider = settings.provider) {
  const fields = settings.providers[provider];
  const available = provider === 'codex' || provider === 'claude'
    ? Boolean(cli[provider])
    : Boolean(fields.model && fields.baseUrl && (provider !== 'openai'
      || new URL(fields.baseUrl).hostname !== 'api.openai.com' || fields.apiKey));
  return {
    provider, agentName: providerName(provider), agentAvailable: available,
    skillCount: settings.skills.filter(({ enabled }) => enabled).length,
    settingsRevision: settings.settingsRevision,
  };
}

export function describeSettings(settings, cli) {
  const providers = {};
  for (const [id, fields] of Object.entries(settings.providers)) {
    const { apiKey, ...publicFields } = fields;
    providers[id] = {
      name: providerName(id), available: describeAgent(settings, cli, id).agentAvailable,
      ...publicFields,
      ...(apiKey !== undefined && { hasApiKey: Boolean(apiKey) }),
    };
  }
  const skills = settings.skills.map(({ id, name, description, enabled }) => ({ id, name, description, enabled }));
  return { provider: settings.provider, providers, skills, settingsRevision: settings.settingsRevision };
}

export function redactSecrets(value, settings) {
  if (typeof value !== 'string') return value;
  const keys = [settings.providers.openai.apiKey, settings.providers.local.apiKey].filter(Boolean);
  return keys.sort((first, second) => second.length - first.length)
    .reduce((text, key) => text.replaceAll(key, '[clé API masquée]'), value);
}
