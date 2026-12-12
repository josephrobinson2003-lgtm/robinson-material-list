// Phone-side helpers for sending many job photos: shrink them first, send a few at a time,
// retry what is worth retrying, stop early when the server clearly is not answering, and say the real reason.

export const uploadTuning = {
  maxEdge: 2048,
  quality: 0.82,
  keepUnderBytes: 700 * 1024,
  concurrency: 3,
  retryDelays: [1500, 4000],
  stopAfter: 3
};

function defaultMakeCanvas(width, height) {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height);
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

async function canvasToJpeg(canvas, quality) {
  if (typeof canvas.convertToBlob === "function") return canvas.convertToBlob({ type: "image/jpeg", quality });
  if (typeof canvas.toBlob === "function") return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  return null;
}

/** Make a phone photo small enough to send: longest side 2048 px, JPEG. Falls back to the original bytes, and says why. */
export async function shrinkPhoto(file, bytes, env) {
  const e = env || {};
  const makeBitmap = e.createImageBitmap || (typeof createImageBitmap === "function" ? createImageBitmap : null);
  const makeCanvas = e.makeCanvas || defaultMakeCanvas;
  const original = { bytes, shrunk: false, reason: "", originalBytes: bytes.length };
  if (!makeBitmap) return { ...original, reason: "no-image-support" };
  let bitmap = null;
  try {
    bitmap = await makeBitmap(file, { imageOrientation: "from-image" });
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= uploadTuning.maxEdge && bytes.length <= uploadTuning.keepUnderBytes) return { ...original, reason: "already-small" };
    const scale = Math.min(1, uploadTuning.maxEdge / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = makeCanvas(width, height);
    if (!canvas) return { ...original, reason: "no-canvas" };
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvasToJpeg(canvas, uploadTuning.quality);
    if (!blob) return { ...original, reason: "no-jpeg" };
    const out = new Uint8Array(await blob.arrayBuffer());
    if (!out.length || out.length >= bytes.length) return { ...original, reason: "not-smaller" };
    return { bytes: out, shrunk: true, reason: "", originalBytes: bytes.length, width, height };
  } catch (err) {
    return { ...original, reason: "shrink-failed: " + String((err && err.message) || err).slice(0, 60) };
  } finally {
    try { if (bitmap && typeof bitmap.close === "function") bitmap.close(); } catch { /* nothing to free */ }
  }
}

/** True for failures that a second try can fix: no signal, busy server, Microsoft rate limit. */
export function isTransient(detail) {
  return /could not reach|no answer|status 5\d\d|server-error|graph-(429|5\d\d)|timeout|timed out|rate/i.test(String(detail || ""));
}

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Send items: the first alone (it creates the folders), then a few at a time.
 * Stops sending after several failures in a row. Never throws.
 * sendOne(item) resolves to "" on success or the reason text.
 * onProgress({ done, total, sent, failed }) is called after each item.
 */
export async function sendMany(items, sendOne, options) {
  const o = options || {};
  const limit = Math.max(1, o.concurrency || uploadTuning.concurrency);
  const delays = o.retryDelays || uploadTuning.retryDelays;
  const stopAfter = o.stopAfter || uploadTuning.stopAfter;
  const wait = o.sleep || sleepFor;
  const results = [];
  let next = 0;
  let sent = 0;
  let failed = 0;
  let done = 0;
  let streak = 0;
  let halted = "";
  const finish = (item, reason, skipped) => {
    results.push({ item, reason, skipped: !!skipped });
    done += 1;
    if (o.onProgress) { try { o.onProgress({ done, total: items.length, sent, failed }); } catch { /* progress is cosmetic */ } }
  };
  async function one(item) {
    let why = "";
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try { why = await sendOne(item); } catch (err) { why = "unexpected: " + String((err && err.message) || err); }
      if (!why) return "";
      if (!isTransient(why) || attempt === delays.length) return why;
      await wait(delays[attempt]);
    }
    return why;
  }
  async function runOne() {
    if (next >= items.length) return;
    const item = items[next];
    next += 1;
    if (halted) { finish(item, halted, true); return; }
    const why = await one(item);
    if (why) {
      failed += 1;
      streak += 1;
      if (streak >= stopAfter || sent === 0 && done === 0) halted = why;
    } else { sent += 1; streak = 0; }
    finish(item, why, false);
  }
  await runOne();
  const lanes = [];
  for (let lane = 0; lane < limit; lane += 1) lanes.push((async () => { while (next < items.length) await runOne(); })());
  await Promise.all(lanes);
  return { results, sent, failed, halted };
}

/** "Not uploaded: 96 photos: could not reach the server (Failed to fetch)". Same reason once, with a count. */
export function summarizeFailures(rows) {
  const groups = new Map();
  (rows || []).forEach((row) => {
    const key = String(row.reason || "unknown reason");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row.name || "photo");
  });
  return Array.from(groups.entries()).map(([reason, names]) => names.length === 1 ? names[0] + ": " + reason : names.length + " photos: " + reason).join("; ");
}
