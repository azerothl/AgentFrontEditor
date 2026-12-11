import path from 'node:path';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';

const nativeSourceExtensions = new Set([
  '.axaml', '.c', '.cc', '.cpp', '.cs', '.fs', '.h', '.hpp', '.ps1', '.py', '.qml',
  '.rc', '.resx', '.rs', '.ui', '.vb', '.xaml',
]);
const sourceExtensions = new Set([
  '.astro', '.aspx', '.cjs', '.css', '.cshtml', '.erb', '.haml', '.hbs', '.html', '.htm',
  '.js', '.jsx', '.less', '.liquid', '.mdx', '.mjs', '.mts', '.njk', '.php', '.pug',
  '.razor', '.sass', '.scss', '.styl', '.svelte', '.ts', '.tsx', '.vue',
  ...nativeSourceExtensions,
]);
const nativeInterfaceExtensions = new Set([
  ...nativeSourceExtensions, '.htm', '.html', '.js', '.jsx', '.mjs', '.svelte', '.ts', '.tsx', '.vue',
]);
const ignoredDirectories = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'out', 'coverage', 'target', 'bin', 'obj',
]);
const maxSourceFiles = 1500;
const maxSourceSize = 256 * 1024;

export function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function relativePath(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

export async function listFiles(root, { sourceOnly = true } = {}) {
  const files = [];
  const pending = [root];
  while (pending.length && files.length < maxSourceFiles) {
    const directory = pending.shift();
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name.toLowerCase())) {
        pending.push(absolute);
      } else if (entry.isFile() && (!sourceOnly || sourceExtensions.has(path.extname(entry.name).toLowerCase()))) {
        files.push(absolute);
        if (files.length === maxSourceFiles) break;
      }
    }
  }
  return files;
}

async function readSource(root, absolute) {
  const canonical = await realpath(absolute);
  if (!inside(root, canonical)) return null;
  const info = await stat(canonical);
  if (!info.isFile() || info.size > maxSourceSize) return null;
  return readFile(canonical, 'utf8');
}

export async function explicitSource(root, candidate) {
  if (!candidate || typeof candidate.path !== 'string' || path.isAbsolute(candidate.path)) return null;
  const absolute = path.resolve(root, candidate.path);
  if (!inside(root, absolute) || !sourceExtensions.has(path.extname(absolute).toLowerCase())) return null;
  try {
    const contents = await readSource(root, absolute);
    if (contents === null) return null;
    const lines = contents.split(/\r?\n/);
    const line = Math.min(lines.length, Math.max(1, Number.parseInt(candidate.line, 10) || 1));
    return makeSource(root, absolute, lines, line - 1, 'direct');
  } catch {
    return null;
  }
}

function makeSource(root, file, lines, index, confidence) {
  return {
    path: relativePath(root, file),
    line: index + 1,
    excerpt: lines.slice(Math.max(index - 2, 0), index + 3).join('\n').slice(0, 1000),
    confidence,
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function makeClues(element) {
  if (!element || typeof element !== 'object') return {};
  const text = typeof element.text === 'string' ? element.text.trim().replace(/\s+/g, ' ') : '';
  const html = typeof element.html === 'string' ? element.html.slice(0, 2000) : '';
  const selector = typeof element.selector === 'string' ? element.selector.slice(0, 300) : '';
  const id = typeof element.id === 'string' ? element.id.slice(0, 100) : html.match(/\bid="([^"]+)"/)?.[1];
  const testId = html.match(/\bdata-testid="([^"]+)"/)?.[1];
  const classes = typeof element.classes === 'string' ? element.classes.slice(0, 200) : html.match(/\bclass="([^"]+)"/)?.[1];
  return {
    id: id ? new RegExp(`\\bid\\s*=\\s*["']${escapeRegex(id)}["']`) : null,
    testId: testId ? new RegExp(`\\bdata-testid\\s*=\\s*["']${escapeRegex(testId)}["']`) : null,
    tag: typeof element.tag === 'string' && /^[a-z][\w-]*$/i.test(element.tag)
      ? new RegExp(`<${escapeRegex(element.tag)}(?:\\s|>)`, 'i') : null,
    text: text.length >= 3 && text.length <= 110 ? text : null,
    classNames: classes?.trim().split(/\s+/).filter((value) => value.length >= 3).slice(0, 4) ?? [],
    idText: id ?? selector.match(/^#([A-Za-z][\w-]*)$/)?.[1],
  };
}

function findClue(lines, clues) {
  let best = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const tag = clues.tag?.test(line) ?? false;
    const id = clues.id?.test(line) || clues.testId?.test(line);
    const text = clues.text && line.replace(/\s+/g, ' ').includes(clues.text);
    const plainId = clues.idText && line.includes(clues.idText);
    const classValue = clues.classNames?.length && line.match(/\bclass(?:Name)?\s*=\s*["']([^"']+)["']/)?.[1];
    const classes = classValue ? clues.classNames.filter((value) => classValue.split(/\s+/).includes(value)).length : 0;
    const score = (id ? 24 : 0) + (text ? 12 : 0) + (plainId ? 5 : 0) + classes * 4 + (tag ? 3 : 0);
    if (score >= 10 && (!best || score > best.score)) best = { index, score };
  }
  return best;
}

const nativeControlNames = {
  button: 'Button|QPushButton|QToolButton',
  checkbox: 'CheckBox|QCheckBox',
  combobox: 'ComboBox|QComboBox|select',
  edit: 'TextBox|TextField|LineEdit|QLineEdit|QTextEdit|Entry|input|textarea',
  input: 'TextBox|TextField|LineEdit|QLineEdit|QTextEdit|Entry|input|textarea',
  link: 'Hyperlink|LinkButton|LinkLabel',
  list: 'ListBox|ListView|QListView|QListWidget',
  radiobutton: 'RadioButton|QRadioButton',
  text: 'Label|TextBlock|QLabel',
};

function stripNativeMarkup(value) {
  return value.trim().replace(/\s+/g, ' ');
}

function nativeClues(element) {
  if (!element || typeof element !== 'object') return null;
  const identifier = typeof element.automationId === 'string' ? element.automationId.trim() : '';
  const label = [element.text, element.label].find((item) => typeof item === 'string' && item.trim());
  const title = label ? stripNativeMarkup(label) : '';
  const controlType = [element.controlType, element.tag].find((item) => typeof item === 'string') || '';
  const type = controlType.split('.').pop().toLowerCase();
  const classNames = Object.hasOwn(nativeControlNames, type) ? nativeControlNames[type] : null;
  let explicitId = null;
  let variable = null;
  if (identifier && identifier.length <= 120) {
    const literal = escapeRegex(identifier);
    const quoted = `(?:"${literal}"|'${literal}')`;
    explicitId = new RegExp(
      `\\b(?:(?:(?:AutomationProperties\\.)?AutomationId|AccessibleName|(?:x:)?Name|objectName|id)\\s*[:=]\\s*${quoted}`
      + `|setObjectName\\s*\\(\\s*${quoted}|SetAutomationId\\s*\\([^,]{1,120},\\s*${quoted})`, 'i',
    );
    if (/^[A-Za-z_$][\w$]*$/.test(identifier)) {
      variable = new RegExp(
        `(?<![\\w$])\\$?${literal}(?![\\w$])\\s*(?=\\.\\s*(?:Name|Text|Content|Title|Header|Caption|AccessibleName|AutomationId)\\b|=\\s*(?:new|Q[A-Z]))`,
      );
    }
  }
  let visibleText = null;
  if (title.length >= 2 && title.length <= 130) {
    const titles = [title, title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')];
    visibleText = new RegExp(
      titles.map((value) => `(?:"${escapeRegex(value)}"|'${escapeRegex(value)}'|>\\s*${escapeRegex(value)}\\s*<)`).join('|'),
    );
  }
  return {
    explicitId, variable, visibleText,
    control: classNames ? new RegExp(`\\b(?:${classNames})\\b`, 'i') : null,
  };
}

const nativeTextProperty = /\b(?:text|content|caption|header|title|accessibleName|label)\s*[:=]|<(?:property\s+name=["']text["']|string\b)/i;

function matchNativeSource(lines, clues) {
  let best = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = stripNativeMarkup(lines[index]);
    for (const clue of clues) {
      const explicit = clue.explicitId?.test(line);
      const variable = clue.variable?.test(line);
      const text = clue.visibleText?.test(line);
      const control = clue.control?.test(line);
      const display = text && (control || nativeTextProperty.test(line));
      const score = (explicit ? 30 : variable ? 22 : 0) + (display ? 12 : text ? 4 : 0) + (control ? 3 : 0);
      if (score >= 12 && (!best || score > best.score)) best = { index, score };
    }
  }
  return best;
}

async function resolveNativeSelection(project, elements) {
  const clues = elements.map(nativeClues).filter(Boolean);
  if (!clues.some(({ explicitId, visibleText }) => explicitId || visibleText)) return null;
  const files = (await listFiles(project.directory))
    .filter((file) => nativeInterfaceExtensions.has(path.extname(file).toLowerCase()));
  let best = null;
  let tied = false;
  for (let start = 0; start < files.length; start += 24) {
    const matches = await Promise.all(files.slice(start, start + 24).map(async (file) => {
      const contents = await readSource(project.directory, file).catch(() => null);
      if (!contents) return null;
      const lines = contents.split(/\r?\n/);
      const match = matchNativeSource(lines, clues);
      return match && { file, lines, ...match };
    }));
    for (const match of matches) {
      if (!match) continue;
      if (!best || match.score > best.score) {
        best = match;
        tied = false;
      } else if (match.score === best.score) {
        tied = true;
      }
    }
  }
  return best && !tied
    ? makeSource(project.directory, best.file, best.lines, best.index, best.score >= 30 ? 'high' : 'approximate')
    : null;
}

export async function resolveSelection(project, selection) {
  const elements = selection?.type === 'region' && Array.isArray(selection.elements)
    ? selection.elements.slice(0, 12) : [selection];
  if (project.kind === 'native') return resolveNativeSelection(project, elements);
  for (const element of elements) {
    if (!element?.sourceLine) continue;
    const direct = await explicitSource(project.directory, {
      path: element?.sourceFile,
      line: element?.sourceLine,
    });
    if (direct) return direct;
  }

  const clues = elements.map(makeClues);
  const annotated = await Promise.all(elements.map((element) => explicitSource(project.directory, {
    path: element?.sourceFile,
  })));
  const preferred = annotated.filter(Boolean).map(({ path: file }) => path.resolve(project.directory, file));
  if (project.demo) preferred.push(path.join(project.directory, 'public', 'demo', 'index.html'));
  const files = preferred.length ? [...new Set(preferred)] : await listFiles(project.directory);
  let best = null;
  for (let start = 0; start < files.length; start += 24) {
    const batch = await Promise.all(files.slice(start, start + 24).map(async (file) => {
      const contents = await readSource(project.directory, file).catch(() => null);
      if (!contents) return null;
      const lines = contents.split(/\r?\n/);
      let candidate = null;
      for (const clue of clues) {
        const found = findClue(lines, clue);
        if (found && (!candidate || found.score > candidate.score)) candidate = found;
      }
      if (!candidate) return null;
      return { file, lines, ...candidate };
    }));
    for (const candidate of batch) {
      if (candidate && (!best || candidate.score > best.score)) best = candidate;
    }
  }
  if (!best) return annotated.find(Boolean) ?? null;
  return makeSource(project.directory, best.file, best.lines, best.index, best.score >= 24 ? 'high' : 'approximate');
}
