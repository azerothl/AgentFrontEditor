import { execFile } from 'node:child_process';
import { readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const isWindows = process.platform === 'win32';
const execute = promisify(execFile);
const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
const windowsRoot = /^[a-z]:\\$/i;
let cachedDrives;
let cachedUntil = 0;

export class DirectoryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function detectDrives() {
  const windowsDirectory = process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.join(windowsDirectory, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const { stdout } = await execute(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '[Environment]::GetLogicalDrives()',
    ], { windowsHide: true, timeout: 2500, maxBuffer: 4096 });
    return stdout.split(/\r?\n/).map((drive) => drive.trim()).filter((drive) => windowsRoot.test(drive));
  } catch {
    return [];
  }
}

function availableDrives() {
  const now = Date.now();
  if (now >= cachedUntil) {
    cachedUntil = now + 30000;
    cachedDrives = detectDrives();
  }
  return cachedDrives;
}

async function directoryLocations(editorRoot) {
  const home = homedir();
  const locations = [
    { name: 'Dossier personnel', path: home },
    { name: 'AgentFrontEditor', path: editorRoot },
  ];
  if (!isWindows) return [...locations, { name: 'Racine du système', path: path.parse(editorRoot).root }];

  const systemDrive = process.env.SystemDrive;
  const drives = [...await availableDrives(), path.parse(home).root, path.parse(editorRoot).root,
    systemDrive && systemDrive + '\\'];
  const roots = [...new Set(drives.filter((drive) => windowsRoot.test(drive)).map((drive) => drive.toUpperCase()))];
  return [...locations, ...roots.sort().map((root) => ({ name: root.slice(0, 2), path: root }))];
}

function validDirectoryPath(directory) {
  return !directory.includes('\0') && (isWindows ? /^[a-z]:[\\/]/i.test(directory) : path.isAbsolute(directory));
}

function breadcrumbsFor(directory, root) {
  const breadcrumbs = [{ name: root, path: root }];
  let current = root;
  for (const name of directory.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, name);
    breadcrumbs.push({ name, path: current });
  }
  return breadcrumbs;
}

async function listDirectory(directory) {
  try {
    const canonical = await realpath(directory);
    if (!validDirectoryPath(canonical)) {
      throw new DirectoryError(400, 'Choisissez un dossier sur un lecteur de cette machine.');
    }
    const entries = await readdir(canonical, { withFileTypes: true });
    const directories = entries.filter((entry) => entry.isDirectory())
      .sort((a, b) => collator.compare(a.name, b.name))
      .map(({ name }) => ({ name, path: path.join(canonical, name) }));
    return { canonical, directories };
  } catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') {
      throw new DirectoryError(403, 'Vous n’avez pas accès à ce dossier.');
    }
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      throw new DirectoryError(404, 'Ce dossier est introuvable.');
    }
    throw error;
  }
}

export async function browseDirectories(editorRoot, requestedPath) {
  const directory = requestedPath || editorRoot;
  if (!validDirectoryPath(directory)) {
    throw new DirectoryError(400, 'Indiquez le chemin absolu d’un dossier local.');
  }

  const { canonical, directories } = await listDirectory(directory);
  const root = path.parse(canonical).root;
  const isRoot = canonical === root;
  return {
    path: canonical,
    parent: isRoot ? null : path.dirname(canonical),
    breadcrumbs: breadcrumbsFor(canonical, root),
    directories,
    locations: await directoryLocations(editorRoot),
    selectable: !isRoot,
  };
}
