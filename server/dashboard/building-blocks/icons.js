'use strict';
// Session Observer dashboard — line icons, as inline SVG.
// line icons in a 24×24 box, by tool group (and a few more)
/** @type {Record<string, string>} */
const ICONS = {
  you: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
  model: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  files: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  shell: '<path d="M5 7l5 5-5 5M12 18h7"/>',
  git: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-5 5-11 8.5"/>',
  mcp: '<path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5"/>',
  network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.2 3.4 3.2 14.6 0 18M12 3c-3.2 3.4-3.2 14.6 0 18"/>',
  browser: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5h.01M9.5 6.5h.01"/>',
  agents: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1M15 13v1M9 17h6"/>',
  skills: '<path d="M2 5h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2zM22 5h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z"/>',
  context: '<path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5"/>',
  other: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  core: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/>',
  turn: '<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"/>',
  compare: '<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.9 12.5h9.2L17.5 7M10 11v5.5M14 11v5.5"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z"/>',
  'left-behind': '<path d="M3.5 8 12 3.5 20.5 8v8.5L12 21l-8.5-4.5zM3.5 8 12 12.5 20.5 8M12 12.5V21"/>',
  limits: '<path d="M4.5 18a9 9 0 1 1 15 0M12 14l4-5"/><circle cx="12" cy="14.5" r="1.2"/>',
  usage: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  focus: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M10 16l4.5-4.5M11 11.5h3.5V15"/>',
  close: '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>',
  // filled shapes (iconSvg(id, 'ic solid')): Freeze, and Unfreeze
  pause: '<path d="M6 3.75h3.9v16.5H6zM14.1 3.75H18v16.5h-3.9z"/>',
  play: '<path d="M6 3.75v16.5l14.25-8.25z"/>',
};

/** @type {(id: string, className?: string) => string} */
const iconSvg = (id, className = 'ic') => `<svg class="${className}" viewBox="0 0 24 24">${ICONS[id] || ICONS.other}</svg>`;
// an icon placed inside an SVG drawing
/** @type {(id: string, x: number, y: number, scale: number | string) => string} */
const svgIconGroup = (id, x, y, scale) => `<g class="ico" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${scale})">${ICONS[id] || ICONS.other}</g>`;
