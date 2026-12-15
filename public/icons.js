const icons = {
  play: '<path d="M6 4v16l13-8z" fill="currentColor"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h1"/>',
  focus: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M9 12h6m-3-3v6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'folder-open': '<path d="M3 17V7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M4 19h14a2 2 0 0 0 2-1.6l1-4a1.2 1.2 0 0 0-1.2-1.4H7a2 2 0 0 0-1.9 1.4L3.3 18A.8.8 0 0 0 4 19Z"/>',
  chevrons: '<path d="m8 9 4-4 4 4m-8 6 4 4 4-4"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-right': '<path d="m9 6 6 6-6 6"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5zm9 9-9 5-9-5m18 4-9 5-9-5"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-12 0v11"/>',
  cursor: '<path d="m5 3 14 9-6 1-3 6-5-16Z"/>',
  scan: '<path d="M8 4H4v4m12-4h4v4m0 8v4h-4m-8 0H4v-4"/><path d="M9 12h6m-3-3v6"/>',
  hand: '<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1c-2.4 0-4-1-5.3-2.7L4 14.5a1.6 1.6 0 0 1 2.5-2Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18m-9-9c2.4 2.7 3.5 5.7 3.5 9S14.4 18.3 12 21c-2.4-2.7-3.5-5.7-3.5-9S9.6 5.7 12 3Z"/>',
  refresh: '<path d="M20 7v5h-5m4.7.2a8 8 0 1 0-1.6 5.6"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  tablet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 17h2"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17h2"/>',
  sparkles: '<path d="m10 3 1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8L10 3Zm8 10 1.2 2.8L22 17l-2.8 1.2L18 21l-1.2-2.8L14 17l2.8-1.2L18 13Zm1-10v4m-2-2h4"/>',
  history: '<path d="M3 4v5h5m-4.5-.3A8.5 8.5 0 1 1 4 17"/><path d="M12 7v5l3 2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  'arrow-up': '<path d="m5 12 7-7 7 7m-7-7v14"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  button: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M8 12h8"/>',
  input: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M8 9v6m-1-6h2m-2 6h2"/>',
  text: '<path d="M4 5h16M4 5v3m16-3v3m-8-3v14m-3 0h6"/>',
  link: '<path d="m10 13 4-4m-4 8-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m0 6a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2"/>',
  file: '<path d="M6 3h7l5 5v13H6z"/><path d="M13 3v6h5m-9 4h6m-6 3h6"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1"/>',
  settings: '<path d="M9 3h6l.6 2.4 2 .9 2.1-.9 2 3.5-1.6 1.7v2.8l1.6 1.7-2 3.5-2.1-.9-2 .9-.6 2.4H9l-.6-2.4-2-.9-2.1.9-2-3.5 1.6-1.7v-2.8L2.3 8.9l2-3.5 2.1.9 2-.9L9 3Z"/><circle cx="12" cy="12" r="3"/>',
  plug: '<path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0zm6 9v4"/>',
  book: '<path d="M12 5a5 5 0 0 0-5-2H3v16h4a6 6 0 0 1 5 2 6 6 0 0 1 5-2h4V3h-4a5 5 0 0 0-5 2Zm0 0v16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9m-3 0v3m-3-3v2"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4m-6 12v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4"/><rect x="10" y="10" width="4" height="4" rx=".5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3m3 0-.8 15H6.8L6 6m4 4v7m4-7v7"/>'
};

function drawIcon(element) {
  const paths = icons[element.dataset.icon];
  if (!paths) return;
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

export function icon(name) {
  const element = document.createElement('span');
  element.dataset.icon = name;
  drawIcon(element);
  return element;
}

export function installIcons() {
  document.querySelectorAll('[data-icon]').forEach(drawIcon);
}
