import test from "node:test";
import assert from "node:assert/strict";
import { createJobCache, createPrefetcher, signatureOf, userTag, MAX_CACHED_JOBS, FRESH_MS, MAX_AGE_MS } from "../js/job-cache.js";

function memoryStorage(limit) {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] || null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      if (limit) {
        let used = 0;
        map.forEach((value, key) => { if (key !== k) used += value.length; });
        if (used + String(v).length > limit) throw new Error("QuotaExceededError");
      }
      map.set(k, String(v));
    },
    removeItem(k) { map.delete(k); }
  };
}

const detail = (id, extra) => Object.assign({ status: 200, ok: true, jobId: id, job: { jobId: id }, lists: { lists: [] }, proposals: { files: [{ id: "f1", name: "PN0226.pdf" }] }, photos: { pre: [] }, timing: { total: 5 } }, extra || {});

test("the cache key is a short tag of the token, never the token", () => {
  const storage = memoryStorage();
  const cache = createJobCache(storage, "ada-token-12345678");
  assert.equal(cache.enabled, true);
  assert.equal(cache.putDetail("job_a", detail("job_a")), true);
  cache.putList({ jobs: [{ jobId: "job_a" }], canEdit: true });
  for (const [key, value] of storage.map) {
    assert.equal(key.includes("ada-token"), false, key);
    assert.equal(value.includes("ada-token"), false);
  }
  assert.equal(userTag("ada-token-12345678").length, 16);
  assert.notEqual(userTag("ada-token-12345678"), userTag("bea-token-12345678"));
  assert.equal(createJobCache(storage, "").enabled, false, "no token, no cache");
  assert.equal(createJobCache(null, "x").getList(), null);
});

test("each signed-in user only sees their own saved screens, and other users' copies are pruned", () => {
  const storage = memoryStorage();
  const ada = createJobCache(storage, "ada-token-12345678");
  const bea = createJobCache(storage, "bea-token-12345678");
  ada.putDetail("job_a", detail("job_a"));
  ada.putList({ jobs: [{ jobId: "job_a" }] });
  assert.equal(bea.getDetail("job_a"), null);
  assert.equal(bea.getList(), null);
  assert.ok(ada.getDetail("job_a"));
  bea.pruneOtherUsers();
  assert.equal(ada.getDetail("job_a"), null, "Bea signing in removes Ada's copies");
  ada.putDetail("job_a", detail("job_a"));
  ada.dropUser();
  assert.equal(ada.getDetail("job_a"), null);
  assert.equal(ada.getList(), null);
});

test("only the last 30 job screens are kept", () => {
  const storage = memoryStorage();
  const cache = createJobCache(storage, "ada-token-12345678");
  for (let i = 0; i < MAX_CACHED_JOBS + 6; i += 1) cache.putDetail("job_" + i, detail("job_" + i));
  assert.equal(cache.getDetail("job_0"), null);
  assert.equal(cache.getDetail("job_5"), null);
  assert.ok(cache.getDetail("job_6"));
  assert.ok(cache.getDetail("job_" + (MAX_CACHED_JOBS + 5)));
  const detailKeys = Array.from(storage.map.keys()).filter((key) => key.indexOf(":d:") !== -1);
  assert.equal(detailKeys.length, MAX_CACHED_JOBS);
  cache.putDetail("job_6", detail("job_6"));
  cache.putDetail("job_new", detail("job_new"));
  assert.ok(cache.getDetail("job_6"), "a job opened again stays");
  assert.equal(cache.getDetail("job_7"), null, "the least recently saved goes first");
});

test("file contents are never cached, and bad or oversized answers are refused", () => {
  const storage = memoryStorage();
  const cache = createJobCache(storage, "ada-token-12345678");
  assert.equal(cache.putDetail("job_a", detail("job_a", { file: { contentBase64: "QUJD" } })), false);
  assert.equal(cache.putDetail("job_a", detail("job_a", { photos: { pre: [{ id: "p", bytes: [1, 2] }] } })), false);
  assert.equal(cache.putDetail("job_a", { ok: false, jobId: "job_a" }), false);
  assert.equal(cache.putDetail("job_a", detail("job_b")), false, "wrong job id");
  const huge = detail("job_a", { lists: { lists: [{ items: new Array(30000).fill({ name: "Item number one", qty: 1 }) }] } });
  assert.equal(cache.putDetail("job_a", huge), false);
  assert.equal(cache.getDetail("job_a"), null);
  assert.equal(Array.from(storage.map.values()).some((v) => v.includes("contentBase64")), false);
  assert.equal(cache.putDetail("job_a", detail("job_a")), true);
  assert.equal(JSON.stringify(cache.getDetail("job_a").data).includes("timing"), false, "timing numbers are not part of the saved copy");
});

test("freshness, age limit, drop one, drop all, and a full phone", () => {
  let now = 1000000;
  const storage = memoryStorage();
  const cache = createJobCache(storage, "ada-token-12345678", () => now);
  cache.putDetail("job_a", detail("job_a"));
  cache.putDetail("job_b", detail("job_b"));
  assert.equal(cache.isFresh("job_a"), true);
  now += FRESH_MS + 1;
  assert.equal(cache.isFresh("job_a"), false);
  assert.ok(cache.getDetail("job_a"), "stale but still shown while it refreshes");
  assert.ok(cache.ageOf("job_a") > FRESH_MS);
  assert.equal(cache.isFresh("job_zzz"), false);
  cache.dropDetail("job_a");
  assert.equal(cache.getDetail("job_a"), null);
  assert.ok(cache.getDetail("job_b"));
  now += MAX_AGE_MS + 1;
  assert.equal(cache.getDetail("job_b"), null, "a day old is gone");
  const small = memoryStorage(9000);
  const tight = createJobCache(small, "ada-token-12345678");
  for (let i = 0; i < 12; i += 1) tight.putDetail("job_" + i, detail("job_" + i, { note: "x".repeat(1500) }));
  assert.ok(tight.getDetail("job_11"), "the newest is kept when storage fills up");
  cache.putDetail("job_c", detail("job_c"));
  cache.dropAllDetails();
  assert.equal(cache.getDetail("job_c"), null);
});

test("signatureOf ignores timing so an unchanged answer compares equal", () => {
  assert.equal(signatureOf(detail("job_a")), signatureOf(detail("job_a", { timing: { total: 900, cache: "hit" } })));
  assert.notEqual(signatureOf(detail("job_a")), signatureOf(detail("job_a", { proposals: { files: [] } })));
  assert.equal(signatureOf(null), "");
});

test("prefetch runs at most 3 at a time and does not queue the same job twice", async () => {
  let active = 0;
  let peak = 0;
  const started = [];
  const gates = [];
  const prefetcher = createPrefetcher(3, (id) => {
    active += 1; peak = Math.max(peak, active); started.push(id);
    return new Promise((resolve) => gates.push(() => { active -= 1; resolve(); }));
  });
  prefetcher.add(["a", "b", "c", "d", "e", "a", "b"]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(started.length, 3);
  assert.deepEqual(prefetcher.stats(), { active: 3, queued: 2 });
  prefetcher.add(["c", "d", "f"]);
  assert.equal(prefetcher.stats().queued, 3, "only f was new");
  while (gates.length) { gates.shift()(); await new Promise((resolve) => setImmediate(resolve)); }
  assert.equal(peak, 3);
  assert.deepEqual(started.sort(), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(prefetcher.stats(), { active: 0, queued: 0 });
  const failing = createPrefetcher(2, () => { throw new Error("boom"); });
  failing.add(["x", "y", "z"]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(failing.stats(), { active: 0, queued: 0 }, "a failed prefetch does not stall the rest");
});
