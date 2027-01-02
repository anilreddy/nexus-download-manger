/* BloodFlow Capture — the icon system, as one sprite.
 *
 * Every figure here is drawn on a 24-unit grid with a uniform 1.5-unit stroke, round caps and round
 * joins, and no fill: that is what makes a 14px lock and a 20px droplet read as the same hand. The
 * only filled figure is the brand mark, because the app icon is a filled squircle and a stroked
 * version of it would be a different mark.
 *
 * The mark itself is the desktop application's, geometry for geometry: the same 256-unit squircle
 * (radius 56), the same arterial droplet, the same crimson chevron cut out of it. It is inlined as an
 * SVG *symbol* rather than shipped as a PNG so it stays crisp at 16px in the toolbar and at 96px on
 * the options page, and so the theme can hand it the right red without a second asset.
 */

export const BRAND_GRADIENT_ID = "bf-brand-gradient";

/** The squircle the toolbar icons are cut from: 256 units, radius 56, three crimson stops. */
function brandDefs() {
  return `<linearGradient id="${BRAND_GRADIENT_ID}" x1="24" y1="16" x2="232" y2="240" gradientUnits="userSpaceOnUse">
      <stop stop-color="#E23A4A"/><stop offset=".55" stop-color="#D92D3E"/><stop offset="1" stop-color="#A91F35"/>
    </linearGradient>`;
}

/** The emblem: crimson tile, white droplet, crimson chevron. */
function brandTile() {
  return `<rect width="256" height="256" rx="56" fill="url(#${BRAND_GRADIENT_ID})"/>
    <path d="M128 44C128 44 186 106 186 142A58 58 0 0 1 70 142C70 106 128 44 128 44Z" fill="#FFFFFF"/>
    <path d="M100 112L128 140L156 112V137L128 165L100 137Z" fill="#A91F35"/>`;
}

/* One line each: a path is easier to audit in one line than wrapped. */
const GLYPHS = {
  // Actions
  download: `<path d="M12 4v10"/><path d="M8 11l4 4 4-4"/><path d="M5 19h14"/>`,
  send: `<path d="M21 3L10 14"/><path d="M21 3l-7 18-3-8-8-3z"/>`,
  pause: `<path d="M9 6v12"/><path d="M15 6v12"/>`,
  play: `<path d="M7 5l12 7-12 7z"/>`,
  refresh: `<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>`,
  link: `<path d="M10 13a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 4.3l-1.7 1.7"/><path d="M14 11a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 19.7l1.7-1.7"/>`,
  close: `<path d="M6 6l12 12"/><path d="M18 6L6 18"/>`,
  check: `<path d="M4 12.5l5 5L20 6.5"/>`,
  chevron: `<path d="M9 6l6 6-6 6"/>`,
  sparkles: `<path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z"/><path d="M18 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>`,
  pulse: `<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>`,
  sliders: `<path d="M5 6h9"/><path d="M18 6h1"/><path d="M5 12h3"/><path d="M12 12h7"/><path d="M5 18h9"/><path d="M18 18h1"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>`,
  trash: `<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6"/><path d="M14 11v6"/>`,
  shield: `<path d="M12 3l8 3v6c0 4.5-3.2 7.9-8 9-4.8-1.1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>`,
  queue: `<path d="M4 6h16"/><path d="M4 12h11"/><path d="M4 18h7"/>`,
  info: `<circle cx="12" cy="12" r="8.5"/><path d="M12 11v6"/><path d="M12 7.6v.8"/>`,
  external: `<path d="M14 4h6v6"/><path d="M20 4l-8 8"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>`,

  // Appearance
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2"/><path d="M12 19.5v2"/><path d="M2.5 12h2"/><path d="M19.5 12h2"/><path d="M5.2 5.2l1.4 1.4"/><path d="M17.4 17.4l1.4 1.4"/><path d="M18.8 5.2l-1.4 1.4"/><path d="M6.6 17.4l-1.4 1.4"/>`,
  moon: `<path d="M20 13.2A8 8 0 0 1 10.8 4a8.2 8.2 0 1 0 9.2 9.2z"/>`,
  monitor: `<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M9 21h6"/><path d="M12 17v4"/>`,

  // Categories
  archive: `<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16"/><path d="M10 13h4"/>`,
  media: `<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 10l5 2.5-5 2.5z"/>`,
  package: `<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5"/><path d="M12 12v9"/>`,
  document: `<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M10 13h6"/><path d="M10 17h6"/>`,
  data: `<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>`,
  stream: `<path d="M4 18a8 8 0 0 1 16 0"/><path d="M8 18a4 4 0 0 1 8 0"/><circle cx="12" cy="18" r="1.2"/>`,
  browser: `<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><circle cx="6.5" cy="6.5" r=".8"/><circle cx="9.5" cy="6.5" r=".8"/>`,

  // Status
  connected: `<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.4l2.6 2.6 5-5.6"/>`,
  sync: `<path d="M18 12a6 6 0 0 1-10.4 4"/><path d="M6 12a6 6 0 0 1 10.4-4"/><path d="M16.4 4.6v3.4h-3.4"/><path d="M7.6 19.4V16h3.4"/>`,
  offline: `<path d="M3.5 3.5l17 17"/><circle cx="12" cy="12" r="8.5"/><path d="M8.4 12.6l2.3 2.3 1.4-1.5"/>`,
  error: `<path d="M12 3.8l9 15.4H3z"/><path d="M12 9.5v4.2"/><path d="M12 16.6v.6"/>`,
};

/** An icon as a `<svg>` element. `size` is pixels; the grid is always 24. */
export function icon(name, { size = 16, className = "bf-icon", label = "" } = {}) {
  const path = GLYPHS[name];
  if (!path) {
    throw new Error(`unknown icon: ${name}`);
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", label ? "false" : "true");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  }
  svg.innerHTML = path;
  return svg;
}

/** The brand emblem as an `<svg>`, for the popup header and the options page. */
export function brandMark({ size = 24, className = "bf-brand" } = {}) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("class", className);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "BloodFlow");
  svg.innerHTML = `<defs>${brandDefs()}</defs>${brandTile()}`;
  return svg;
}

/** The same emblem as markup, for places that build HTML as a string. */
export function brandMarkMarkup(size = 24) {
  return `<svg viewBox="0 0 256 256" width="${size}" height="${size}" role="img" aria-label="BloodFlow">
    <defs>${brandDefs()}</defs>${brandTile()}</svg>`;
}

export function iconNames() {
  return Object.keys(GLYPHS);
}

export const ICON_GRID = 24;
export const ICON_STROKE = 1.5;
