import test from "node:test";
import assert from "node:assert/strict";
import { isTransient, sendMany, shrinkPhoto, summarizeFailures, uploadTuning } from "../js/photo-upload.js";

const noWait = { sleep: async () => {}, retryDelays: [0, 0] };

test("summarizeFailures groups one reason with a count instead of listing 96 file names", () => {
  const rows = [];
  for (let i = 0; i < 96; i += 1) rows.push({ name: "photo-" + i + ".jpg", reason: "could not reach the server (Failed to fetch)" });
  assert.equal(summarizeFailures(rows), "96 photos: could not reach the server (Failed to fetch)");
  assert.equal(summarizeFailures([{ name: "a.jpg", reason: "x" }, { name: "b.jpg", reason: "y" }]), "a.jpg: x; b.jpg: y");
});

test("only slow-moving problems are retried", () => {
  assert.equal(isTransient("upload-failed graph-429"), true);
  assert.equal(isTransient("could not reach the server (Failed to fetch)"), true);
  assert.equal(isTransient("upload-failed graph-503"), true);
  assert.equal(isTransient("status 502"), true);
  assert.equal(isTransient("upload-failed graph-401"), false);
  assert.equal(isTransient("unmatched-contractor"), false);
  assert.equal(isTransient("this phone was signed out"), false);
});

test("sendMany sends the first alone, then at most the limit at once, and reports each item", async () => {
  let inflight = 0;
  let peak = 0;
  const order = [];
  const items = Array.from({ length: 10 }, (_, i) => i);
  const out = await sendMany(items, async (item) => {
    inflight += 1; peak = Math.max(peak, inflight); order.push(item === 0 ? "first-start:" + inflight : "start:" + item);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inflight -= 1;
    return "";
  }, Object.assign({ concurrency: 3 }, noWait));
  assert.equal(order[0], "first-start:1");
  assert.equal(out.sent, 10);
  assert.equal(out.results.length, 10);
  assert.ok(peak <= 3);
});

test("sendMany retries a busy server, gives up on a hard error, and stops after the first failure when nothing worked yet", async () => {
  let tries = 0;
  const flaky = await sendMany(["a"], async () => { tries += 1; return tries < 3 ? "upload-failed graph-429" : ""; }, noWait);
  assert.equal(flaky.sent, 1);
  assert.equal(tries, 3);
  let hard = 0;
  const refused = await sendMany(["a", "b", "c"], async () => { hard += 1; return "upload-failed graph-401"; }, noWait);
  assert.equal(hard, 1, "a hard error is not retried and the rest are not tried");
  assert.equal(refused.halted, "upload-failed graph-401");
  assert.deepEqual(refused.results.map((row) => row.skipped), [false, true, true]);
});

test("sendMany stops after three failures in a row later in a batch, and a success resets the count", async () => {
  const seq = ["", "e", "", "e", "e", "e", "", ""];
  let i = 0;
  const out = await sendMany(seq.map((_, n) => n), async () => seq[i++], Object.assign({ concurrency: 1, stopAfter: 3 }, noWait));
  assert.equal(out.halted, "e");
  assert.equal(out.results.filter((row) => row.skipped).length, 2, "the last two were not tried");
  assert.equal(out.sent, 2);
});

test("sendMany never throws, even when the sender does", async () => {
  const out = await sendMany([1, 2], async () => { throw new Error("boom"); }, noWait);
  assert.match(out.results[0].reason, /unexpected: boom/);
});

test("shrinkPhoto resizes a big picture to 2048 on the long side and keeps small ones", async () => {
  const big = new Uint8Array(4 * 1024 * 1024);
  let drawn = null;
  const env = {
    createImageBitmap: async () => ({ width: 4032, height: 3024, close() {} }),
    makeCanvas: (w, h) => ({ getContext: () => ({ drawImage: (_b, _x, _y, dw, dh) => { drawn = [dw, dh]; } }), toBlob: (cb) => cb(new Blob([new Uint8Array(300 * 1024)])) })
  };
  const out = await shrinkPhoto({}, big, env);
  assert.equal(out.shrunk, true);
  assert.deepEqual(drawn, [2048, 1536]);
  assert.equal(out.bytes.length, 300 * 1024);
  const tiny = new Uint8Array(100 * 1024);
  const kept = await shrinkPhoto({}, tiny, { createImageBitmap: async () => ({ width: 1600, height: 1200, close() {} }), makeCanvas: () => { throw new Error("should not draw"); } });
  assert.equal(kept.shrunk, false);
  assert.equal(kept.bytes, tiny);
  assert.equal(kept.reason, "already-small");
});

test("shrinkPhoto falls back to the original and says why when the phone cannot decode it", async () => {
  const bytes = new Uint8Array(2000000);
  const failed = await shrinkPhoto({}, bytes, { createImageBitmap: async () => { throw new Error("decode failed"); } });
  assert.equal(failed.bytes, bytes);
  assert.match(failed.reason, /shrink-failed: decode failed/);
  const none = await shrinkPhoto({}, bytes, { createImageBitmap: null });
  assert.equal(none.shrunk, false);
  const bigger = await shrinkPhoto({}, new Uint8Array(1000), { createImageBitmap: async () => ({ width: 5000, height: 100, close() {} }), makeCanvas: () => ({ getContext: () => ({ drawImage() {} }), toBlob: (cb) => cb(new Blob([new Uint8Array(5000)])) }) });
  assert.equal(bigger.reason, "not-smaller");
});

test("the tuning keeps the phone gentle on Apps Script", () => {
  assert.ok(uploadTuning.concurrency <= 3);
  assert.equal(uploadTuning.maxEdge, 2048);
});
