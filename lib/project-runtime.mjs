import { stripVTControlCharacters } from 'node:util';

const maxLines = 500;
const maxLength = 128 * 1024;
const maxLine = 8192;

// Keep partial writes on the same line, even when stderr and stdout alternate.
export function createLaunchLog(redact) {
  const lines = [];
  const partial = new Map();
  let length = 0;
  let revision = 0;

  function write(stream, chunk) {
    if (!chunk) return;
    revision++;
    const time = Date.now();
    const parts = chunk.split(/\r\n?|\n/);
    for (const [index, part] of parts.entries()) {
      if (part) {
        let line = partial.get(stream);
        if (!line) {
          line = { time, stream, text: '' };
          lines.push(line);
          partial.set(stream, line);
        }
        length -= line.text.length;
        const text = line.text + part;
        line.text = text.length > maxLine ? '…' + text.slice(1 - maxLine) : text;
        length += line.text.length;
        while (lines.length > maxLines || length > maxLength) {
          const first = lines.shift();
          length -= first.text.length;
          if (partial.get(first.stream) === first) partial.delete(first.stream);
        }
      }
      if (index < parts.length - 1) partial.delete(stream);
    }
  }

  function snapshot() {
    return lines.map(({ time, stream, text }) => ({
      time, stream, text: redact(stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')),
    }));
  }
  return { write, snapshot, get revision() { return revision; } };
}

function projectKey(project) {
  // A different window with the same executable name is not the one we started.
  const target = project.kind === 'native' ? project.windowKey : new URL(project.url).origin;
  return target && JSON.stringify([project.directory, target]);
}

export function createRuntimeRegistry(redact) {
  const running = new Map();

  function createSession() {
    const log = createLaunchLog(redact);
    const session = {
      log, child: null, status: 'external', generation: 0, stopping: false,
      note(message) { log.write('system', message + '\n'); },
      capture(webProject) {
        let launched;
        return {
          onStart(child) {
            launched = child;
            session.child = child;
            session.generation++;
            session.status = 'running';
            // A slow server can become ready after the initial opening timed out.
            if (webProject) running.set(projectKey(webProject), session);
            session.note('Démarrage du projet…');
            const onExit = (code, signal) => {
              if (session.child !== child) return;
              session.child = null;
              session.status = 'stopped';
              for (const [key, value] of running) {
                if (value === session) running.delete(key);
              }
              log.write('stdout', '\n');
              log.write('stderr', '\n');
              session.note(session.stopping ? 'Commande arrêtée.' : 'Commande terminée (' + (signal || 'code ' + code) + ').');
            };
            child.once('commandExit', onExit);
            child.once('exit', onExit);
          },
          onOutput(stream, text) {
            if (launched && (!session.child || session.child === launched)) log.write(stream, text);
          },
        };
      },
    };
    return session;
  }

  function attach(project, attempt) {
    const key = projectKey(project);
    if (attempt.child && key) {
      running.set(key, attempt);
      attempt.note('Projet prêt.');
      return attempt;
    }
    // The port or window may already exist, including after a detached command.
    // Only a previously tracked child grants permission to stop anything.
    if (running.has(key)) return running.get(key);
    attempt.status = 'external';
    return attempt;
  }
  return { createSession, attach };
}
