/** Loading ring: six small electrical icons turning in a circle, with "Loading…" under them.
 * Inline SVG only. Colors come from the app's navy/blue tokens (see the .load-* rules in index.html), so it follows dark mode. */

const ICONS = {
  bulb: '<path d="M12 2.5a6 6 0 0 0-3.6 10.8c.6.5.9 1 .9 1.7h5.4c0-.7.3-1.2.9-1.7A6 6 0 0 0 12 2.5z"/><path d="M9.8 17h4.4M10.5 19.3h3" stroke-width="1.6" fill="none" stroke="currentColor" stroke-linecap="round"/>',
  plug: '<path d="M8.5 2.5v4.5M15.5 2.5v4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M6 7h12v3.5a6 6 0 0 1-12 0z"/><path d="M12 16.5v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  bolt: '<path d="M13.5 2 5 13.5h5.5L9.5 22 19 10h-5.8z"/>',
  wirenut: '<path d="M8.5 3h7l2 4-1.5 14h-8L6.5 7z"/><path d="M7.2 8.5h9.6M8 13h8M8.4 17h7.2" stroke="#fff" stroke-opacity=".55" stroke-width="1.1"/>',
  outlet: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M9.3 8v3M14.7 8v3" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="15.3" r="1.2" fill="#fff"/>',
  breaker: '<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><rect x="9.5" y="7" width="5" height="10" rx="1.5" fill="#fff" fill-opacity=".85"/>'
};

export const LOADING_ICON_ORDER = ["bulb", "plug", "bolt", "wirenut", "outlet", "breaker"];

function escapeText(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

/** One icon, drawn in a 24x24 box, centered on (x, y). */
function iconAt(name, x, y, scale) {
  const body = ICONS[name] || ICONS.bolt;
  return '<g class="load-icon" fill="currentColor" data-icon="' + name + '" transform="translate(' + x.toFixed(2) + " " + y.toFixed(2) + ") scale(" + scale.toFixed(3) + ') translate(-12 -12)">' + body + "</g>";
}

/** HTML for the loading ring. size: ring diameter in px (default 72). label: text under it. inline: small, beside text. */
export function loadingHtml(options) {
  const opts = options || {};
  const size = Math.max(16, Number(opts.size) || 72);
  const label = opts.label == null ? "Loading…" : String(opts.label);
  const inline = !!opts.inline;
  const names = LOADING_ICON_ORDER;
  const radius = 36;
  const scale = 0.95;
  const icons = names.map((name, i) => {
    const angle = (-90 + (360 / names.length) * i) * Math.PI / 180;
    return iconAt(name, 50 + radius * Math.cos(angle), 50 + radius * Math.sin(angle), scale);
  }).join("");
  const svg = '<svg class="load-ring" viewBox="0 0 100 100" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false">'
    + '<circle class="load-track" cx="50" cy="50" r="' + radius + '" fill="none"/>'
    + '<g class="load-spin">' + icons + "</g></svg>";
  if (inline) {
    return '<span class="loading-inline" role="status" aria-live="polite">' + svg + (label ? '<span class="load-label">' + escapeText(label) + "</span>" : "") + "</span>";
  }
  return '<div class="loading' + (opts.compact ? " compact" : "") + '" role="status" aria-live="polite">' + svg + '<p class="load-label">' + escapeText(label) + "</p></div>";
}

/** Run one part of a render. If it throws, show a short note for that part only, so the rest of the screen still draws. */
export function safeSection(name, render) {
  try {
    const html = render();
    return typeof html === "string" ? html : "";
  } catch (err) {
    return '<p class="warn" data-section-error="' + escapeText(name) + '">Could not show ' + escapeText(name) + " (" + escapeText((err && err.message) || "error") + ").</p>";
  }
}
