function clipRect(rect, width, height) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null;
  const left = Math.max(0, rect.x);
  const top = Math.max(0, rect.y);
  const right = Math.min(width, rect.x + rect.width);
  const bottom = Math.min(height, rect.y + rect.height);
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function intersection(first, second) {
  const width = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
  const height = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
  return width > 0 && height > 0 ? width * height : 0;
}

function between(start, end) {
  const x = Math.floor(Math.min(start.x, end.x));
  const y = Math.floor(Math.min(start.y, end.y));
  return {
    x,
    y,
    width: Math.ceil(Math.max(start.x, end.x)) - x,
    height: Math.ceil(Math.max(start.y, end.y)) - y,
  };
}

function part(tag, name) {
  const result = document.createElement(tag);
  result.className = name;
  return result;
}

export function createNativePreview({ container, onSelect, onReady, onError }) {
  const surface = part('div', 'native-preview-surface');
  const image = part('img', 'native-preview-image');
  const hoverBox = part('span', 'native-preview-box native-preview-hover');
  const activeBox = part('span', 'native-preview-box native-preview-active');
  surface.setAttribute('role', 'group');
  image.alt = '';
  image.draggable = false;
  hoverBox.setAttribute('aria-hidden', 'true');
  activeBox.setAttribute('aria-hidden', 'true');
  surface.hidden = hoverBox.hidden = activeBox.hidden = true;
  surface.append(image, hoverBox, activeBox);
  container.append(surface);

  let mode = 'inspect';
  let capture = null;
  let generation = 0;
  let entries = [];
  let hits = [];
  let selected = null;
  let region = null;
  let drag = null;
  let keyboardIndex = -1;
  let viewportWidth = 0;
  let viewportHeight = 0;
  container.dataset.mode = mode;

  function resize() {
    if (!capture || !viewportWidth || !viewportHeight) return;
    const scale = Math.min(viewportWidth / capture.width, viewportHeight / capture.height);
    surface.style.width = capture.width * scale + 'px';
    surface.style.height = capture.height * scale + 'px';
  }

  new ResizeObserver(([entry]) => {
    ({ width: viewportWidth, height: viewportHeight } = entry.contentRect);
    resize();
  }).observe(container);

  function paint(box, rect) {
    box.hidden = !rect || !capture;
    if (box.hidden) return;
    box.style.left = rect.x / capture.width * 100 + '%';
    box.style.top = rect.y / capture.height * 100 + '%';
    box.style.width = rect.width / capture.width * 100 + '%';
    box.style.height = rect.height / capture.height * 100 + '%';
  }

  function paintActive(draft) {
    activeBox.classList.toggle('native-preview-region', Boolean(draft || region));
    paint(activeBox, draft || region || selected?.rect);
  }

  function point(event) {
    const bounds = surface.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(capture.width, (event.clientX - bounds.left) / bounds.width * capture.width)),
      y: Math.max(0, Math.min(capture.height, (event.clientY - bounds.top) / bounds.height * capture.height)),
    };
  }

  function hitAt({ x, y }) {
    return hits.find(({ rect }) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height);
  }

  function select(entry, emit = true) {
    selected = entry;
    region = null;
    keyboardIndex = entries.indexOf(entry);
    paint(hoverBox, null);
    paintActive();
    if (emit) onSelect?.(entry.element);
  }

  function stopDrag() {
    if (!drag) return;
    const { pointerId } = drag;
    drag = null;
    if (surface.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
  }

  function clear() {
    stopDrag();
    selected = null;
    region = null;
    keyboardIndex = -1;
    paint(hoverBox, null);
    paintActive();
  }

  function setMode(next) {
    if (!['inspect', 'region', 'interact'].includes(next)) return;
    stopDrag();
    mode = next;
    container.dataset.mode = mode;
    surface.tabIndex = mode === 'inspect' ? 0 : -1;
    paint(hoverBox, null);
    paintActive();
  }

  surface.addEventListener('pointermove', (event) => {
    if (!capture) return;
    if (drag?.pointerId === event.pointerId) {
      paintActive(between(drag.start, point(event)));
    } else if (mode === 'inspect') {
      const hit = hitAt(point(event));
      paint(hoverBox, hit === selected ? null : hit?.rect);
    }
  });

  surface.addEventListener('pointerleave', () => paint(hoverBox, null));
  surface.addEventListener('click', (event) => {
    if (!capture || mode !== 'inspect' || event.button !== 0) return;
    const entry = hitAt(point(event));
    if (entry) select(entry);
  });

  surface.addEventListener('pointerdown', (event) => {
    if (!capture || drag || mode !== 'region' || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    drag = {
      pointerId: event.pointerId,
      start: point(event),
      clientX: event.clientX,
      clientY: event.clientY,
    };
    surface.setPointerCapture(event.pointerId);
    paintActive({ ...drag.start, width: 0, height: 0 });
  });

  surface.addEventListener('pointerup', (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { start, clientX, clientY } = drag;
    stopDrag();
    if (Math.abs(event.clientX - clientX) < 4 || Math.abs(event.clientY - clientY) < 4) {
      paintActive();
      return;
    }
    region = between(start, point(event));
    selected = null;
    keyboardIndex = -1;
    const elements = hits.flatMap((entry) => {
      const overlap = intersection(region, entry.rect);
      return overlap ? [{ entry, coverage: overlap / entry.area }] : [];
    }).sort((a, b) => b.coverage - a.coverage).slice(0, 15).map(({ entry }) => entry.element);
    paintActive();
    onSelect?.({ type: 'region', tag: 'region', label: 'Zone sélectionnée', rect: region, elements });
  });

  function cancelPointer(event) {
    if (drag?.pointerId !== event.pointerId) return;
    stopDrag();
    paintActive();
  }
  surface.addEventListener('pointercancel', cancelPointer);
  surface.addEventListener('lostpointercapture', cancelPointer);

  surface.addEventListener('keydown', (event) => {
    if (!capture || mode !== 'inspect' || !entries.length
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const { key } = event;
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      select(entries[Math.max(keyboardIndex, 0)]);
    } else if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) {
      event.preventDefault();
      if (key === 'Home') keyboardIndex = 0;
      else if (key === 'End') keyboardIndex = entries.length - 1;
      else {
        const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
        keyboardIndex = Math.max(0, Math.min(entries.length - 1, keyboardIndex + step));
      }
      paint(hoverBox, entries[keyboardIndex].rect);
    }
  });

  surface.addEventListener('blur', () => paint(hoverBox, null));

  async function render(snapshot) {
    const requested = ++generation;
    clear();
    capture = null;
    entries = hits = [];
    surface.hidden = true;
    container.hidden = false;
    if (!snapshot || !Number.isFinite(snapshot.width) || snapshot.width <= 0
      || !Number.isFinite(snapshot.height) || snapshot.height <= 0
      || typeof snapshot.image !== 'string' || !snapshot.image) {
      onError?.('La capture de la fenêtre est invalide.');
      return false;
    }

    image.src = 'data:image/png;base64,' + snapshot.image;
    try {
      await image.decode();
    } catch {
      if (requested === generation) onError?.('La capture de la fenêtre ne peut pas être affichée.');
      return false;
    }
    if (requested !== generation) return false;

    capture = { width: snapshot.width, height: snapshot.height };
    surface.setAttribute('aria-label', 'Aperçu de la fenêtre ' + snapshot.title);
    const elements = Array.isArray(snapshot.elements) ? snapshot.elements : [];
    entries = elements.filter((element) => element?.selector).map((element) => {
      const rect = clipRect(element.rect, capture.width, capture.height);
      return { element, rect, area: rect && rect.width * rect.height };
    });
    hits = entries.filter(({ rect }) => rect).sort((a, b) =>
      a.area - b.area || (b.element.depth || 0) - (a.element.depth || 0));
    surface.hidden = false;
    setMode(mode);
    resize();
    onReady?.(snapshot);
    return true;
  }

  function selectTarget(selector, { emit = true } = {}) {
    const entry = entries.find(({ element }) => element.selector === selector);
    if (!entry) return false;
    select(entry, emit);
    return true;
  }

  function hide() {
    ++generation;
    clear();
    capture = null;
    entries = hits = [];
    container.hidden = true;
    surface.hidden = true;
    image.removeAttribute('src');
  }

  return { render, setMode, selectTarget, clear, hide };
}
