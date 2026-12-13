/** The phone's background photo queue (Android WorkManager through the RobinsonUploader plugin).
 * The app hands each saved photo over once; Android keeps sending after the app is closed.
 * In a plain browser there is no plugin and the app sends photos itself, as before. */

export const NATIVE_UPLOADER = "RobinsonUploader";

export function uploaderFromCapacitor(cap) {
  if (!cap) return null;
  const native = typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : !!cap.isNative;
  if (!native) return null;
  const has = (name) => typeof cap.isPluginAvailable !== "function" || cap.isPluginAvailable(name);
  if (!has(NATIVE_UPLOADER)) return null;
  if (cap.Plugins && cap.Plugins[NATIVE_UPLOADER] && typeof cap.Plugins[NATIVE_UPLOADER].enqueue === "function") return cap.Plugins[NATIVE_UPLOADER];
  if (typeof cap.registerPlugin === "function") return cap.registerPlugin(NATIVE_UPLOADER);
  return null;
}

/** The server route for one photo: the same one the app has always used. */
export function photoRoute(photo) {
  return "/api/job-photos/contractors/" + encodeURIComponent(photo.contractor)
    + "/jobs/" + encodeURIComponent(photo.jobLabel)
    + "/stages/" + encodeURIComponent(photo.stage);
}

/**
 * Give photos to the background queue, one at a time (each is a few hundred KB).
 * readPayload(photo) resolves to { contentBase64, dateStamp, uniqueId } or { fail: reason }.
 * Never throws. Returns counts and the photos that could not be handed over.
 */
export async function handOff(uploader, photos, readPayload) {
  const out = { queued: 0, alreadyQueued: 0, alreadyUploaded: [], failed: [] };
  for (const photo of photos || []) {
    if (!photo || photo.status === "uploaded") continue;
    try {
      const payload = await readPayload(photo);
      if (!payload || payload.fail) { out.failed.push({ photo, reason: (payload && payload.fail) || "the photo is no longer stored on this phone" }); continue; }
      const answer = await uploader.enqueue({
        photoId: photo.photoId,
        route: photoRoute(photo),
        jobId: photo.jobId || "",
        dateStamp: payload.dateStamp || "",
        uniqueId: payload.uniqueId || "",
        label: photo.fileName || "",
        contentBase64: payload.contentBase64
      });
      const result = answer && answer.result;
      if (result === "queued") out.queued += 1;
      else if (result === "already-queued") out.alreadyQueued += 1;
      else if (result === "already-uploaded") out.alreadyUploaded.push(photo);
      else out.failed.push({ photo, reason: "the phone could not queue it (" + (result || "no answer") + ")" });
    } catch (err) {
      out.failed.push({ photo, reason: "the phone could not queue it (" + String((err && err.message) || err).slice(0, 60) + ")" });
    }
  }
  return out;
}

/** Fold finished background uploads into the saved photo list. Returns the new list and what changed. */
export function applyResults(photos, results) {
  const byId = new Map();
  (results || []).forEach((row) => { if (row && row.photoId) byId.set(row.photoId, row); });
  let sent = 0;
  const failed = [];
  const acked = [];
  const next = (photos || []).map((photo) => {
    const row = photo && byId.get(photo.photoId);
    if (!row) return photo;
    acked.push(photo.photoId);
    if (row.ok) {
      sent += 1;
      return { ...photo, status: "uploaded", uploadedAt: row.uploadedAt || new Date().toISOString(), remoteItemId: row.remoteItemId || photo.remoteItemId || null, lastError: "", bytesKeptLocally: true };
    }
    failed.push({ name: photo.fileName || photo.photoId, reason: row.error || "not sent" });
    return { ...photo, status: "failed", lastError: row.error || "not sent", bytesKeptLocally: true };
  });
  // Results for photos this phone no longer lists are acknowledged too, so they do not pile up.
  byId.forEach((_row, id) => { if (acked.indexOf(id) === -1) acked.push(id); });
  return { photos: next, sent, failed, acked };
}

/** One line for the job screen about the background queue. */
export function queueStatusText(status) {
  const s = status || {};
  const total = Number(s.batchTotal) || 0;
  const sent = Number(s.batchSent) || 0;
  const notSent = Number(s.batchFailed) || 0;
  const queued = Number(s.queued) || 0;
  const count = sent + " of " + total + " photo" + (total === 1 ? "" : "s") + " sent";
  if (s.state === "signed-out" && queued) {
    return { kind: "warn", text: "Uploads paused: this phone is signed out of the server. " + queued + " photo" + (queued === 1 ? " is" : "s are") + " safe on this phone. Open Timecards, tap Server, paste the token and Save; uploading starts again by itself." };
  }
  if (queued && s.state === "backoff") {
    return { kind: "warn", text: "The server had trouble (" + (s.lastError || "no answer") + "). The phone tries again by itself in a little while. " + count + "; " + queued + " waiting." };
  }
  if (queued && s.state === "running") {
    return { kind: "busy", text: "Uploading in the background: " + count + ". You can close the app; it keeps going." };
  }
  if (queued) {
    return { kind: "busy", text: "Waiting to upload (needs a connection): " + count + ", " + queued + " waiting. You can close the app." };
  }
  if (total) {
    return { kind: notSent ? "warn" : "ok", text: count + "." + (notSent ? " " + notSent + " not sent; tap Retry to try them again." : "") };
  }
  return null;
}
