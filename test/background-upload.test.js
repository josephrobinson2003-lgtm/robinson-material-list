import test from "node:test";
import assert from "node:assert/strict";
import { applyResults, handOff, photoRoute, queueStatusText, uploaderFromCapacitor } from "../js/background-upload.js";

test("the uploader is only used inside the Android app", () => {
  assert.equal(uploaderFromCapacitor(null), null);
  assert.equal(uploaderFromCapacitor({ isNativePlatform: () => false, Plugins: { RobinsonUploader: { enqueue() {} } } }), null);
  const plugin = { enqueue() {} };
  assert.equal(uploaderFromCapacitor({ isNativePlatform: () => true, Plugins: { RobinsonUploader: plugin } }), plugin);
  assert.equal(uploaderFromCapacitor({ isNativePlatform: () => true, isPluginAvailable: () => false, Plugins: { RobinsonUploader: plugin } }), null, "an older APK without the plugin keeps the in-app upload");
});

test("hand-off skips uploaded photos and reports ones whose bytes are gone", async () => {
  const sent = [];
  const up = { async enqueue(item) { sent.push(item); return { result: "queued" }; } };
  const photos = [
    { photoId: "a", contractor: "Collison Contracting", jobLabel: "1327 St. Gregory Ln", stage: "rough-in", status: "failed" },
    { photoId: "b", contractor: "X", jobLabel: "Y", stage: "pre", status: "uploaded" },
    { photoId: "c", contractor: "X", jobLabel: "Y", stage: "pre", status: "saved-on-phone" }
  ];
  const out = await handOff(up, photos, async (p) => (p.photoId === "c" ? { fail: "gone" } : { contentBase64: "AQID", dateStamp: "2026-12-12", uniqueId: "1234" }));
  assert.equal(out.queued, 1);
  assert.equal(sent[0].route, "/api/job-photos/contractors/Collison%20Contracting/jobs/1327%20St.%20Gregory%20Ln/stages/rough-in");
  assert.equal(out.failed[0].reason, "gone");
  assert.equal(photoRoute(photos[0]), sent[0].route);
});

test("results mark photos uploaded or failed and every result is acknowledged", () => {
  const out = applyResults([{ photoId: "a", status: "pending-upload" }, { photoId: "b", status: "pending-upload", fileName: "b.jpg" }], [
    { photoId: "a", ok: true, remoteItemId: "r1", uploadedAt: "t" },
    { photoId: "b", ok: false, error: "bad-stage" },
    { photoId: "zzz", ok: true }
  ]);
  assert.equal(out.photos[0].status, "uploaded");
  assert.equal(out.photos[0].remoteItemId, "r1");
  assert.equal(out.photos[1].status, "failed");
  assert.deepEqual(out.failed, [{ name: "b.jpg", reason: "bad-stage" }]);
  assert.deepEqual(out.acked.sort(), ["a", "b", "zzz"]);
});

test("status lines for running, waiting, server trouble, signed out, and done", () => {
  assert.match(queueStatusText({ state: "running", queued: 85, batchTotal: 97, batchSent: 12 }).text, /Uploading in the background: 12 of 97 photos sent/);
  assert.match(queueStatusText({ state: "idle", queued: 3, batchTotal: 3, batchSent: 0 }).text, /needs a connection/);
  assert.match(queueStatusText({ state: "backoff", queued: 3, batchTotal: 3, batchSent: 0, lastError: "graph-503" }).text, /graph-503.*tries again/);
  assert.match(queueStatusText({ state: "signed-out", queued: 97, batchTotal: 97, batchSent: 0 }).text, /signed out.*97 photos are safe/);
  assert.equal(queueStatusText({ state: "idle", queued: 0, batchTotal: 97, batchSent: 97 }).kind, "ok");
  assert.equal(queueStatusText({}), null);
});
