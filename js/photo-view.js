// Job-screen photos: collapsible stage sections, a thumbnail grid, and a full-screen viewer.
// Everything here is drawing and state. Pictures come from the signed-in server as base64, never as a OneDrive link.

export const THUMB_BATCH = 12;

export function dataUrl(mimeType, base64) {
  const type = /^image\/(jpeg|png|gif|webp)$/i.test(String(mimeType || "")) ? String(mimeType).toLowerCase() : "image/jpeg";
  return "data:" + type + ";base64," + String(base64 || "");
}

export function chunkIds(ids, size) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** A short, plain reason a photo request failed, for the screen. */
export function describeRemote(remote, what) {
  if (!remote) return "no answer from the server";
  if (remote.signedOut) return "signed out";
  const data = remote.data || {};
  if (data.error === "not-found") return "this server version has no " + (what || "photo previews") + " yet";
  if (data.error === "not-connected") return "OneDrive is not connected";
  const parts = [data.error || (remote.status ? "status " + remote.status : "no answer from the server"), data.detail, data.code].filter(Boolean);
  return parts.join(": ");
}

function escapeText(esc, value) { return esc ? esc(value) : String(value == null ? "" : value); }

export function tileInnerHtml(row, thumb, esc) {
  const name = escapeText(esc, row.name || "Photo");
  if (typeof thumb === "string" && thumb) {
    return '<img src="' + thumb + '" alt="" draggable="false"><span class="photo-cap">' + name + "</span>";
  }
  if (thumb && thumb.error) return '<span class="photo-fallback">' + name + "</span>";
  return '<span class="photo-fallback photo-wait">' + name + "</span>";
}

/** One stage as a collapsible section. Collapsed sections carry no pictures at all. */
export function photoSectionHtml(opts) {
  const esc = opts.esc;
  const stage = opts.stage;
  const rows = opts.rows || [];
  const open = !!opts.open;
  const thumbs = opts.thumbs;
  const header = escapeText(esc, stage.label) + " photos" + (rows.length ? " (" + rows.length + ")" : "");
  let body = "";
  if (open) {
    if (!rows.length) body = "<p>No " + escapeText(esc, stage.label) + " photos yet.</p>";
    else {
      const failed = rows.map((row) => thumbs.get(row.id)).filter((thumb) => thumb && thumb.error);
      const note = failed.length
        ? '<p class="warn" data-photo-note>' + failed.length + " preview" + (failed.length === 1 ? "" : "s") + " could not load (" + escapeText(esc, failed[0].error) + "). You can still tap a photo to try opening it. Close and reopen this section to retry.</p>"
        : "";
      body = note + '<div class="photo-grid">' + rows.map((row) => '<button type="button" class="photo-tile" data-photo-view="' + escapeText(esc, row.id) + '" data-photo-stage="' + escapeText(esc, stage.id) + '" aria-label="Open ' + escapeText(esc, row.name || "photo") + '">' + tileInnerHtml(row, thumbs.get(row.id), esc) + "</button>").join("") + "</div>";
    }
  }
  return '<details class="photo-stage" data-photo-section="' + escapeText(esc, stage.id) + '"' + (open ? " open" : "") + "><summary>" + header + "</summary>" + body + "</details>";
}

/** The full-screen viewer. fetchLarge(row) resolves to a data: URL or throws an Error whose message is shown. */
export function createPhotoViewer(env) {
  const doc = env.document;
  const win = env.window;
  let root = null;
  let rows = [];
  let index = 0;
  let ticket = 0;
  let pushed = false;
  let touch = null;

  function keydown(event) {
    if (event.key === "Escape") close(false);
    else if (event.key === "ArrowRight") step(1);
    else if (event.key === "ArrowLeft") step(-1);
  }

  function ensureRoot() {
    if (root) return root;
    root = doc.createElement("div");
    root.className = "photo-viewer";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Photo viewer");
    root.hidden = true;
    root.innerHTML = '<div class="photo-viewer-bar"><button type="button" class="photo-viewer-close" data-pv-close aria-label="Close photo">Close</button><span class="photo-viewer-title" data-pv-title></span><span class="photo-viewer-count" data-pv-count></span></div>' +
      '<div class="photo-viewer-stage" data-pv-stage></div>' +
      '<div class="photo-viewer-nav"><button type="button" class="photo-viewer-step" data-pv-prev aria-label="Previous photo">‹ Previous</button><button type="button" class="photo-viewer-step" data-pv-next aria-label="Next photo">Next ›</button></div>';
    doc.body.appendChild(root);
    root.querySelector("[data-pv-close]").addEventListener("click", () => close(false));
    root.querySelector("[data-pv-prev]").addEventListener("click", () => step(-1));
    root.querySelector("[data-pv-next]").addEventListener("click", () => step(1));
    root.addEventListener("touchstart", (event) => {
      const point = event.changedTouches && event.changedTouches[0];
      touch = point ? { x: point.clientX, y: point.clientY } : null;
    }, { passive: true });
    root.addEventListener("touchend", (event) => {
      const point = event.changedTouches && event.changedTouches[0];
      if (!touch || !point) return;
      const dx = point.clientX - touch.x;
      const dy = point.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    }, { passive: true });
    return root;
  }

  function paint() {
    const view = ensureRoot();
    const row = rows[index];
    const mine = ++ticket;
    view.querySelector("[data-pv-title]").textContent = (row && row.name) || "Photo";
    view.querySelector("[data-pv-count]").textContent = rows.length > 1 ? (index + 1) + " of " + rows.length : "";
    view.querySelector("[data-pv-prev]").disabled = index <= 0;
    view.querySelector("[data-pv-next]").disabled = index >= rows.length - 1;
    const stage = view.querySelector("[data-pv-stage]");
    stage.innerHTML = '<p class="photo-viewer-msg" role="status">Loading photo…</p>';
    Promise.resolve().then(() => env.fetchLarge(row)).then((url) => {
      if (mine !== ticket || !isOpen()) return;
      stage.innerHTML = "";
      const img = doc.createElement("img");
      img.className = "photo-viewer-img";
      img.alt = (row && row.name) || "Photo";
      img.draggable = false;
      img.src = url;
      stage.appendChild(img);
      const next = rows[index + 1];
      if (next && env.prefetch) env.prefetch(next);
    }).catch((err) => {
      if (mine !== ticket || !isOpen()) return;
      stage.innerHTML = "";
      const box = doc.createElement("div");
      box.className = "photo-viewer-msg";
      box.setAttribute("role", "alert");
      const text = doc.createElement("p");
      text.textContent = "Could not open this photo: " + String((err && err.message) || "unknown problem") + ".";
      const retry = doc.createElement("button");
      retry.type = "button";
      retry.className = "btn";
      retry.setAttribute("data-pv-retry", "1");
      retry.textContent = "Try again";
      retry.addEventListener("click", () => paint());
      box.appendChild(text);
      box.appendChild(retry);
      stage.appendChild(box);
    });
  }

  function step(delta) {
    const next = index + delta;
    if (next < 0 || next >= rows.length) return;
    index = next;
    paint();
  }

  function isOpen() { return !!root && !root.hidden; }

  function open(list, start) {
    rows = list.slice();
    index = Math.max(0, Math.min(start || 0, rows.length - 1));
    if (!rows.length) return;
    ensureRoot().hidden = false;
    if (!pushed && win && win.history && typeof win.history.pushState === "function") {
      try { win.history.pushState({ photoView: true }, ""); pushed = true; } catch (err) { pushed = false; }
    }
    doc.addEventListener("keydown", keydown);
    paint();
  }

  /** fromHistory is true when the phone's back button already moved history. */
  function close(fromHistory) {
    if (!isOpen()) return;
    if (!fromHistory && pushed && win.history.state && win.history.state.photoView) {
      win.history.back();
      return;
    }
    pushed = false;
    ticket += 1;
    root.hidden = true;
    root.querySelector("[data-pv-stage]").innerHTML = "";
    doc.removeEventListener("keydown", keydown);
  }

  return { open, close, step, isOpen };
}
