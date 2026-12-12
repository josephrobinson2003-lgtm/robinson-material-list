/** Phone cache for the jobs list and each opened job screen (stale-while-revalidate).
 * Keys are per signed-in user: a short hash of the employee token, never the token itself.
 * Only the server's job-screen answer is kept (names, ids, lists, photo names). File contents are never stored. */

const PREFIX = "re_jc1:";
export const MAX_CACHED_JOBS = 30;
export const FRESH_MS = 2 * 60 * 1000;
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRY_CHARS = 200000;
const BLOCKED_KEYS = ["contentBase64", "bytes", "photoBase64", "dataUrl"];

/** A short, non-reversible tag that tells users apart on one phone. */
export function userTag(token) {
  const text = String(token || "");
  if (!text) return "";
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = (Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b) + i) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** The same string for the same answer, ignoring the server's timing numbers. */
export function signatureOf(data) {
  if (!data || typeof data !== "object") return "";
  return JSON.stringify(data, (key, value) => (key === "timing" ? undefined : value));
}

function containsBlockedKey(value, depth) {
  if (!value || typeof value !== "object" || depth > 8) return false;
  if (Array.isArray(value)) return value.some((item) => containsBlockedKey(item, depth + 1));
  return Object.keys(value).some((key) => BLOCKED_KEYS.indexOf(key) !== -1 || containsBlockedKey(value[key], depth + 1));
}

function cleanCopy(data) {
  return JSON.parse(signatureOf(data));
}

const NOOP = {
  enabled: false,
  getList() { return null; },
  putList() { return false; },
  getDetail() { return null; },
  putDetail() { return false; },
  dropDetail() {},
  dropAllDetails() {},
  dropList() {},
  dropUser() {},
  pruneOtherUsers() {},
  ageOf() { return Infinity; },
  isFresh() { return false; }
};

/** A cache for one signed-in user. With no storage or no token it does nothing. */
export function createJobCache(storage, token, clock) {
  const tag = userTag(token);
  if (!storage || !tag) return NOOP;
  const now = () => (clock ? clock() : Date.now());
  const base = PREFIX + tag + ":";
  const listKey = base + "list";
  const indexKey = base + "index";
  const detailKey = (jobId) => base + "d:" + jobId;

  function readJson(key) {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function writeJson(key, value) {
    const text = JSON.stringify(value);
    try { storage.setItem(key, text); return true; }
    catch {
      // Storage is full: drop the oldest job screens one at a time until it fits.
      const order = readIndex();
      while (order.length) {
        const old = order.shift();
        try { storage.removeItem(detailKey(old)); } catch { /* ignore */ }
        try { storage.setItem(key, text); writeIndex(order); return true; } catch { /* still full */ }
      }
      writeIndex(order);
      return false;
    }
  }
  function readIndex() {
    const index = readJson(indexKey);
    return index && Array.isArray(index.order) ? index.order.filter((id) => typeof id === "string") : [];
  }
  function writeIndex(order) {
    try { storage.setItem(indexKey, JSON.stringify({ order })); } catch { /* the entries still expire by age */ }
  }

  return {
    enabled: true,
    getList() {
      const entry = readJson(listKey);
      if (!entry || !entry.data || now() - entry.at > MAX_AGE_MS) return null;
      return entry;
    },
    putList(data) {
      if (!data || !Array.isArray(data.jobs)) return false;
      return writeJson(listKey, { at: now(), data: cleanCopy(data) });
    },
    getDetail(jobId) {
      const entry = readJson(detailKey(jobId));
      if (!entry || !entry.data || entry.data.jobId !== jobId) return null;
      if (now() - entry.at > MAX_AGE_MS) { try { storage.removeItem(detailKey(jobId)); } catch { /* ignore */ } return null; }
      return entry;
    },
    putDetail(jobId, data) {
      if (!jobId || !data || data.ok !== true || data.jobId !== jobId) return false;
      if (containsBlockedKey(data, 0)) return false;
      const copy = cleanCopy(data);
      if (JSON.stringify(copy).length > MAX_ENTRY_CHARS) return false;
      if (!writeJson(detailKey(jobId), { at: now(), data: copy })) return false;
      const order = readIndex().filter((id) => id !== jobId);
      order.push(jobId);
      while (order.length > MAX_CACHED_JOBS) {
        const old = order.shift();
        try { storage.removeItem(detailKey(old)); } catch { /* ignore */ }
      }
      writeIndex(order);
      return true;
    },
    dropDetail(jobId) {
      try { storage.removeItem(detailKey(jobId)); } catch { /* ignore */ }
      writeIndex(readIndex().filter((id) => id !== jobId));
    },
    dropAllDetails() {
      readIndex().forEach((id) => { try { storage.removeItem(detailKey(id)); } catch { /* ignore */ } });
      writeIndex([]);
    },
    dropList() {
      try { storage.removeItem(listKey); } catch { /* ignore */ }
    },
    dropUser() {
      this.dropAllDetails();
      this.dropList();
      try { storage.removeItem(indexKey); } catch { /* ignore */ }
    },
    /** Remove what other people (or an old token) left on this phone. */
    pruneOtherUsers() {
      const doomed = [];
      for (let i = 0; i < (storage.length || 0); i += 1) {
        const key = storage.key(i);
        if (key && key.indexOf(PREFIX) === 0 && key.indexOf(base) !== 0) doomed.push(key);
      }
      doomed.forEach((key) => { try { storage.removeItem(key); } catch { /* ignore */ } });
    },
    ageOf(jobId) {
      const entry = readJson(detailKey(jobId));
      return entry && entry.at ? now() - entry.at : Infinity;
    },
    isFresh(jobId) {
      return this.ageOf(jobId) < FRESH_MS;
    }
  };
}

/** Run jobs with at most "limit" at the same time. Skips ids that are already queued or running. */
export function createPrefetcher(limit, worker) {
  const queued = [];
  const known = new Set();
  let active = 0;
  function pump() {
    while (active < limit && queued.length) {
      const id = queued.shift();
      active += 1;
      Promise.resolve().then(() => worker(id)).catch(() => {}).then(() => {
        active -= 1;
        known.delete(id);
        pump();
      });
    }
  }
  return {
    add(ids) {
      (ids || []).forEach((id) => {
        if (!id || known.has(id)) return;
        known.add(id);
        queued.push(id);
      });
      pump();
    },
    stats() { return { active, queued: queued.length }; }
  };
}
