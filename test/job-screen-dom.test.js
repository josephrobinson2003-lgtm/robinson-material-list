import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createJobCache } from "../js/job-cache.js";
import { uploadTuning } from "../js/photo-upload.js";

// jsdom is a test-only tool kept outside the repo (/workspace/jsdom-tools). Without it these DOM tests are skipped, not failed.
const candidates = ["/workspace/jsdom-tools/node_modules/jsdom/package.json", new URL("../node_modules/jsdom/package.json", import.meta.url).pathname];
let JSDOM = null;
for (const file of candidates) {
  if (!existsSync(file)) continue;
  try { JSDOM = createRequire(file)("jsdom").JSDOM; break; } catch { /* try the next place */ }
}
const maybe = JSDOM ? test : test.skip;

const root = new URL("../", import.meta.url);
const html = readFileSync(new URL("index.html", root), "utf8")
  .replace(/<script[\s\S]*?<\/script>/g, "");

const JOB = { jobId: "job_rush", address: "1201 Rushmore, Sikeston, MO 63801", jobLabel: "1201 Rushmore, Sikeston, MO 63801", client: "BluSky Restoration", projectManager: "", status: "active" };

/** The real shape /api/jobs/detail returns (Logic.js jobDetailRequest), with the proposal found in the job folder. */
function detailResponse() {
  return {
    status: 200, ok: true, jobId: "job_rush", job: JOB,
    scope: { status: 200, scope: null, reason: "no-scope" },
    lists: { status: 200, lists: [{ listId: "L1", jobId: "job_rush", listKind: "materials", date: "2026-12-10", items: [{ name: "Box", qty: 2, unit: "ea" }] }] },
    proposals: { status: 200, files: [{ id: "2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713", name: "PN0226.pdf", webUrl: "https://onedrive.live.com?cid=1&id=2" }], tmFiles: [{ id: "t1", name: "2026-12-12-TM1.txt", webUrl: "" }], reason: "" },
    photos: { pre: [{ id: "p1", name: "pre1.jpg" }], "rough-in": [], trim: [], finished: [] },
    photoReason: "",
    schedule: { status: 200, ok: true, matched: [], flagged: [] },
    timing: { total: 1200 }
  };
}

let run = 0;

/** Just enough IndexedDB for the app's book and photo stores. */
function fakeIndexedDB() {
  const stores = {};
  const db = {
    objectStoreNames: { contains: (name) => name in stores },
    createObjectStore(name) { stores[name] = new Map(); },
    transaction(name) {
      const store = stores[name];
      const tx = {
        objectStore() {
          return {
            put(value, key) { store.set(key, value); queueMicrotask(() => tx.oncomplete && tx.oncomplete()); return {}; },
            get(key) { const request = { result: store.get(key) }; queueMicrotask(() => request.onsuccess && request.onsuccess()); return request; },
            delete(key) { store.delete(key); queueMicrotask(() => tx.oncomplete && tx.oncomplete()); return {}; }
          };
        }
      };
      return tx;
    }
  };
  return {
    open() {
      const request = { result: db };
      queueMicrotask(() => {
        if (!("book" in stores)) { if (request.onupgradeneeded) request.onupgradeneeded(); }
        if (request.onsuccess) request.onsuccess();
      });
      return request;
    }
  };
}
const TOKEN = "test-token-1234567890";
const openDoms = [];
// The app keeps a one-second clock timer, so each jsdom window is closed after its test or the test process never exits.
const clockTimers = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => { const id = realSetInterval(...args); clockTimers.push(id); return id; };
test.after(() => {
  for (const dom of openDoms) { try { dom.window.close(); } catch { /* already closed */ } }
  for (const id of clockTimers) clearInterval(id);
});
async function boot(routes, seed, opts) {
  run += 1;
  const dom = new JSDOM(html, { url: "https://localhost/", pretendToBeVisual: true });
  const w = dom.window;
  const calls = [];
  const bodies = [];
  globalThis.indexedDB = fakeIndexedDB();
  if (!w.Blob.prototype.arrayBuffer) {
    w.Blob.prototype.arrayBuffer = function () {
      return new Promise((resolve) => { const reader = new w.FileReader(); reader.onload = () => resolve(reader.result); reader.readAsArrayBuffer(this); });
    };
  }
  const fakeFetch = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : {};
    const path = body.path || new URL(url).searchParams.get("path") || "";
    calls.push(path);
    bodies.push(Object.assign({}, body, { token: undefined }));
    const pattern = Object.keys(routes).find((key) => key.indexOf("re:") === 0 && new RegExp(key.slice(3)).test(path));
    const handler = routes[path] || (pattern ? routes[pattern] : null);
    const data = handler ? await handler(body) : { status: 404, error: "not-found" };
    return { ok: (data.status || 200) < 400, status: data.status || 200, json: async () => data };
  };
  w.fetch = fakeFetch;
  globalThis.fetch = fakeFetch;
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  for (const key of ["window", "document", "localStorage", "history", "navigator", "HTMLElement", "Element", "Node", "CustomEvent", "Event", "location", "getComputedStyle"]) {
    try { Object.defineProperty(globalThis, key, { value: key === "window" ? w : w[key], configurable: true, writable: true }); } catch { /* keep node builtin */ }
  }
  globalThis.scrollTo = () => {};
  w.localStorage.setItem("re_backend_url", "https://script.google.com/macros/s/test/exec");
  w.localStorage.setItem("re_employee_token", TOKEN);
  if (seed) seed(w.localStorage);
  const errors = [];
  w.addEventListener("error", (e) => errors.push(String(e.error || e.message)));
  const ui = await import(pathToFileURL(new URL("js/crew-ui.js", root).pathname).href + "?run=" + run);
  openDoms.push(dom);
  if (opts && opts.beforeStart) await opts.beforeStart(ui);
  const started = ui.startCrewApp();
  if (opts && opts.noWait) return { w, calls, bodies, errors, dom, started };
  await started;
  await settle();
  return { w, calls, bodies, errors, dom, started };
}

async function settle(ms = 60) {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, ms));
}

function baseRoutes(extra) {
  return Object.assign({
    "/api/health": () => ({ status: 200, ok: true, photos: true, theme: "auto" }),
    "/api/jobs": () => ({ status: 200, jobs: [JOB], canEdit: true }),
    "/api/timecards": () => ({ status: 200, entries: [] }),
    "/api/pto": () => ({ status: 200, requests: [] }),
    "/api/jobs/schedule": () => ({ status: 200, ok: true, matched: [], flagged: [] })
  }, extra || {});
}

async function openJob(w) {
  w.document.querySelector('[data-tab="scope"]').click();
  const button = w.document.querySelector('[data-scope-job="job_rush"]');
  assert.ok(button, 'the job button is on the Jobs list');
  button.click();
  await settle();
}

maybe("the job screen renders the proposal button from the one-call detail answer", async () => {
  const { w, calls } = await boot(baseRoutes({ "/api/jobs/detail": () => detailResponse() }));
  await openJob(w);
  const screen = w.document.getElementById("job_detail_card");
  assert.ok(screen, "the job screen is drawn");
  assert.ok(w.document.getElementById("job_back"), "the back button is drawn");
  const text = screen.textContent;
  assert.equal(text.includes("Could not open this job"), false, text.slice(0, 300));
  assert.equal(text.includes("addEventListener"), false);
  const proposal = screen.querySelector('[data-open-proposal="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]');
  assert.ok(proposal, "PN0226.pdf has a View tasks button");
  assert.match(proposal.textContent, /View tasks: PN0226\.pdf/);
  assert.ok(screen.querySelector('[data-open-file="t1"]'), "the T&M file has an Open button");
  assert.match(text, /Pre photos \(1\)/);
  assert.match(text, /Box/);
  assert.equal(text.includes("No proposal was found"), false);
  assert.ok(calls.includes("/api/jobs/detail"));
  assert.equal(calls.includes("/api/jobs/proposals"), false);
  // Back returns to the list, and the list's Find button works again.
  w.document.getElementById("job_back").click();
  await settle();
  assert.ok(w.document.getElementById("scope_find"), "back shows the jobs list");
});

maybe("the fallback path (server without /api/jobs/detail) also shows the proposal button", async () => {
  const { w, calls } = await boot(baseRoutes({
    "/api/jobs/detail": () => ({ status: 404, error: "not-found" }),
    "/api/scope": () => ({ status: 200, scope: null, reason: "no-scope" }),
    "/api/materials": () => ({ status: 200, lists: [] }),
    "/api/jobs/proposals": () => ({ status: 200, files: [{ id: "2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713", name: "PN0226.pdf", webUrl: "" }], tmFiles: [], reason: "" }),
    "/api/job-photos/contractors/BluSky%20Restoration/jobs/1201%20Rushmore%2C%20Sikeston%2C%20MO%2063801/stages/pre/photos": () => ({ status: 200, photos: [] })
  }));
  await openJob(w);
  const screen = w.document.getElementById("job_detail_card");
  assert.ok(screen);
  assert.equal(screen.textContent.includes("Could not open this job"), false, screen.textContent.slice(0, 300));
  assert.ok(screen.querySelector('[data-open-proposal="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]'), "fallback shows PN0226.pdf");
  assert.ok(calls.includes("/api/jobs/proposals"));
});

maybe("the jobs list and the job screen show the loading ring while they wait", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { w } = await boot(baseRoutes({ "/api/jobs/detail": async () => { await gate; return detailResponse(); } }));
  w.document.querySelector('[data-tab="scope"]').click();
  w.document.querySelector('[data-scope-job="job_rush"]').click();
  await settle(20);
  const loading = w.document.querySelector("#job_detail_card .loading");
  assert.ok(loading, "the job screen shows the loading ring");
  assert.equal(loading.querySelectorAll(".load-icon").length, 6);
  assert.match(loading.textContent, /Loading…/);
  release();
  await settle();
  assert.equal(w.document.querySelector("#job_detail_card .loading"), null);
  assert.ok(w.document.querySelector("[data-open-file]"));
});

test("the loading ring markup has six electrical icons and follows reduced motion", async () => {
  const { loadingHtml, LOADING_ICON_ORDER, safeSection } = await import("../js/loading.js");
  const ring = loadingHtml();
  assert.equal(LOADING_ICON_ORDER.length, 6);
  assert.equal((ring.match(/class="load-icon"/g) || []).length, 6);
  for (const name of ["bulb", "plug", "bolt", "wirenut", "outlet", "breaker"]) assert.match(ring, new RegExp('data-icon="' + name + '"'));
  assert.match(ring, /Loading…/);
  assert.match(ring, /role="status"/);
  assert.equal(/https?:\/\/(?!www\.w3\.org)/.test(ring), false);
  const inline = loadingHtml({ inline: true, size: 24, label: "" });
  assert.match(inline, /loading-inline/);
  assert.match(inline, /width="24"/);
  assert.match(loadingHtml({ label: "<b>" }), /&lt;b&gt;/);
  const css = readFileSync(new URL("index.html", root), "utf8");
  assert.match(css, /@keyframes load-spin/);
  assert.match(css, /prefers-reduced-motion: reduce\)\{\.load-spin\{animation:load-pulse/);
  assert.match(css, /prefers-color-scheme: dark/);
  assert.equal(safeSection("x", () => { throw new Error("boom"); }).includes("Could not show x (boom)"), true);
  assert.equal(safeSection("x", () => "<p>ok</p>"), "<p>ok</p>");
});


// ---- 1.10.5: phone cache, prefetch, warm-up ----
const FRESH_AGO = () => Date.now();
const OLD = () => Date.now() - 60000;
const cacheAt = (storage, clock) => createJobCache(storage, TOKEN, clock || FRESH_AGO);
const withoutProposal = () => Object.assign(detailResponse(), { proposals: { status: 200, files: [], tmFiles: [], reason: "none" } });
const hintCount = (w) => w.document.querySelectorAll("[data-updating]").length;
const jobDetailCalls = (calls) => calls.filter((path) => path === "/api/jobs/detail").length;

maybe("launch sends the health warm-up first", async () => {
  const { calls } = await boot(baseRoutes({ "/api/jobs/detail": () => detailResponse() }));
  assert.equal(calls[0], "/api/health", calls.join(","));
  assert.ok(calls.indexOf("/api/jobs") > 0);
});

maybe("a saved jobs list shows at once with Updating..., then the hint goes when nothing changed", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const seed = (storage) => cacheAt(storage, OLD).putList({ status: 200, jobs: [JOB], canEdit: true });
  const { w, started } = await boot(baseRoutes({ "/api/jobs": async () => { await gate; return { status: 200, jobs: [JOB], canEdit: true }; } }), seed, { noWait: true });
  await settle(20);
  w.document.querySelector('[data-tab="scope"]').click();
  assert.ok(w.document.querySelector('[data-scope-job="job_rush"]'), "the saved list is on screen before the server answers");
  assert.equal(w.document.querySelector("#scope_jobs .loading"), null, "no loading ring when a saved copy exists");
  assert.ok(hintCount(w) >= 1, "Updating... is shown");
  assert.match(w.document.getElementById("scope_panel").textContent, /Updating…/);
  release();
  await started;
  await settle();
  assert.equal(hintCount(w), 0);
  assert.ok(w.document.querySelector('[data-scope-job="job_rush"]'));
});

maybe("another person's saved copy is removed and never shown", async () => {
  const seed = (storage) => {
    const other = createJobCache(storage, "other-token-99999999", FRESH_AGO);
    other.putList({ status: 200, jobs: [Object.assign({}, JOB, { jobId: "job_other", jobLabel: "9 Secret Rd" })], canEdit: false });
    other.putDetail("job_rush", detailResponse());
  };
  const { w } = await boot(baseRoutes({ "/api/jobs/detail": () => detailResponse() }), seed);
  assert.equal(/9 Secret Rd/.test(w.document.body.textContent), false);
  const keys = [];
  for (let i = 0; i < w.localStorage.length; i += 1) keys.push(w.localStorage.key(i));
  const own = createJobCache(w.localStorage, TOKEN);
  assert.ok(own.getList(), "this user's own list was saved");
  assert.equal(keys.some((key) => /re_jc1:/.test(key) && !/re_jc1:[0-9a-f]{16}:/.test(key)), false);
  const tags = new Set(keys.filter((key) => key.indexOf("re_jc1:") === 0).map((key) => key.split(":")[1]));
  assert.equal(tags.size, 1, "only one user's copies remain: " + Array.from(tags).join(","));
});

maybe("a saved job screen opens at once with Updating..., and an unchanged answer does not redraw it", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", detailResponse()); };
  const { w, calls } = await boot(baseRoutes({ "/api/jobs/detail": async () => { await gate; return detailResponse(); } }), seed);
  await openJob(w);
  const card = w.document.getElementById("job_detail_card");
  assert.ok(card.querySelector('[data-open-proposal="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]'), "PN0226.pdf is there before the server answers");
  assert.equal(card.querySelector(".loading"), null);
  assert.equal(card.querySelectorAll("[data-updating]").length, 1);
  assert.match(card.textContent, /Updating…/);
  card.setAttribute("data-mark", "same-node");
  release();
  await settle();
  const after = w.document.getElementById("job_detail_card");
  assert.equal(after.getAttribute("data-mark"), "same-node", "nothing changed, so nothing was redrawn");
  assert.equal(after.querySelectorAll("[data-updating]").length, 0);
  assert.equal(jobDetailCalls(calls), 1);
});

maybe("a changed answer replaces the saved screen, and the new copy is saved", async () => {
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", withoutProposal()); };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { w } = await boot(baseRoutes({ "/api/jobs/detail": async () => { await gate; return detailResponse(); } }), seed);
  await openJob(w);
  let card = w.document.getElementById("job_detail_card");
  assert.match(card.textContent, /No proposal was found/, "the saved copy shows first");
  assert.equal(card.querySelectorAll("[data-updating]").length, 1);
  release();
  await settle();
  card = w.document.getElementById("job_detail_card");
  assert.ok(card.querySelector('[data-open-proposal="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]'), "the new answer shows the proposal");
  assert.equal(card.querySelectorAll("[data-updating]").length, 0);
  const saved = cacheAt(w.localStorage).getDetail("job_rush");
  assert.equal(saved.data.proposals.files.length, 1);
});

maybe("opening a job saves it, and opening it again right away needs no server call", async () => {
  const { w, calls } = await boot(baseRoutes({ "/api/jobs/detail": () => detailResponse() }));
  await openJob(w);
  assert.equal(jobDetailCalls(calls), 1);
  assert.ok(cacheAt(w.localStorage).getDetail("job_rush"));
  w.document.getElementById("job_back").click();
  await settle();
  w.document.querySelector('[data-scope-job="job_rush"]').click();
  await settle(20);
  const card = w.document.getElementById("job_detail_card");
  assert.ok(card.querySelector("[data-open-file]"));
  assert.equal(jobDetailCalls(calls), 1, "a copy under 15 seconds old is used as is");
  assert.equal(card.querySelectorAll("[data-updating]").length, 0);
});

maybe("if the refresh fails the saved copy stays on screen with a note", async () => {
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", detailResponse()); };
  const { w } = await boot(baseRoutes({ "/api/jobs/detail": () => ({ status: 500, error: "server-error" }) }), seed);
  await openJob(w);
  const card = w.document.getElementById("job_detail_card");
  assert.ok(card.querySelector('[data-open-proposal="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]'), "the proposal button is still there");
  assert.match(card.textContent, /Could not refresh/);
  assert.equal(card.querySelectorAll("[data-updating]").length, 0);
});

maybe("File away from the job page drops the saved screen and returns to the list with the job gone", async () => {
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", detailResponse()); };
  const seen = [];
  let filedNow = false;
  let storageRef = null;
  const second = Object.assign(detailResponse(), { lists: { status: 200, lists: [] } });
  const { w, calls } = await boot(baseRoutes({
    "/api/jobs": () => ({ status: 200, jobs: [filedNow ? Object.assign({}, JOB, { status: "filed" }) : JOB], canEdit: true }),
    "/api/jobs/file": () => { filedNow = true; return { status: 200, ok: true, folderMoved: true }; },
    "/api/jobs/detail": () => { seen.push(storageRef ? !!cacheAt(storageRef).getDetail("job_rush") : null); return seen.length === 1 ? detailResponse() : second; }
  }), seed);
  storageRef = w.localStorage;
  await openJob(w);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], true, "the first read happens with the old copy saved");
  const button = w.document.querySelector('[data-file-job="job_rush"]');
  assert.ok(button, "Joe (owner) sees File away");
  w.confirm = () => true;
  button.click();
  await settle();
  assert.ok(calls.includes("/api/jobs/file"));
  assert.equal(seen.length, 1, "the filed job is not read again");
  assert.equal(cacheAt(w.localStorage).getDetail("job_rush"), null, "the old saved copy is gone");
  const card = w.document.getElementById("job_detail_card");
  assert.ok(!card || card.offsetParent === null || !card.textContent.trim() || !w.document.querySelector('[data-file-job="job_rush"]'), "back on the list");
  assert.equal(w.document.querySelector('[data-file-job="job_rush"]'), null, "the filed job left the active list");
  assert.ok(w.document.querySelector('[data-restore-job="job_rush"]'), "it now sits under Filed with Restore");
  assert.match(w.document.getElementById("app_version_tag").textContent, /^v1\.10\.27$/);
});

maybe("opening a contractor loads its jobs in the background, 3 at a time, skipping fresh ones", async () => {
  const many = [1, 2, 3, 4, 5, 6, 7].map((n) => Object.assign({}, JOB, { jobId: "job_" + n, address: n + " Elm St, Town, MO 63000", jobLabel: n + " Elm St, Town, MO 63000" }));
  const detailFor = (id) => Object.assign(detailResponse(), { jobId: id, job: many.find((j) => j.jobId === id), proposals: { status: 200, files: [], tmFiles: [], reason: "none" } });
  const gates = [];
  let active = 0;
  let peak = 0;
  const started = [];
  const seed = (storage) => { cacheAt(storage).putList({ status: 200, jobs: many, canEdit: false }); cacheAt(storage).putDetail("job_3", detailFor("job_3")); };
  const { w, calls } = await boot(baseRoutes({
    "/api/jobs": () => ({ status: 200, jobs: many, canEdit: false }),
    "/api/jobs/detail": (body) => new Promise((resolve) => {
      active += 1; peak = Math.max(peak, active); started.push(body.jobId);
      gates.push(() => { active -= 1; resolve(detailFor(body.jobId)); });
    })
  }), seed);
  w.document.querySelector('[data-tab="scope"]').click();
  const group = Array.from(w.document.querySelectorAll("details[data-group]")).find((node) => node.querySelector("[data-scope-job]"));
  assert.ok(group, "a contractor group is on the list");
  assert.equal(jobDetailCalls(calls), 0, "nothing loads until a contractor is opened");
  group.open = true;
  group.dispatchEvent(new w.Event("toggle"));
  await settle(10);
  assert.equal(started.length, 3, "three at a time");
  assert.equal(started.includes("job_3"), false, "job_3 already has a fresh copy");
  while (gates.length) { gates.shift()(); await settle(5); }
  assert.equal(peak, 3);
  assert.deepEqual(started.slice().sort(), ["job_1", "job_2", "job_4", "job_5", "job_6", "job_7"]);
  const saved = cacheAt(w.localStorage);
  for (let n = 1; n <= 7; n += 1) assert.ok(saved.getDetail("job_" + n), "job_" + n + " is saved");
  group.dispatchEvent(new w.Event("toggle"));
  await settle(10);
  assert.equal(started.length, 6, "opening it again right away loads nothing new");
});

maybe("touching a job row starts loading it, and the tap shares that same call", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { w, calls } = await boot(baseRoutes({ "/api/jobs/detail": async () => { await gate; return detailResponse(); } }));
  w.document.querySelector('[data-tab="scope"]').click();
  const row = w.document.querySelector('[data-scope-job="job_rush"]');
  row.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
  await settle(10);
  assert.equal(jobDetailCalls(calls), 1, "the touch started the load");
  row.click();
  await settle(10);
  assert.equal(jobDetailCalls(calls), 1, "the tap joined the call that was already running");
  release();
  await settle();
  assert.ok(w.document.querySelector('#job_detail_card [data-open-file]'));
  assert.equal(jobDetailCalls(calls), 1);
});

maybe("a rejected token removes this user's saved copies", async () => {
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", detailResponse()); };
  let refusing = false;
  const { w } = await boot(baseRoutes({ "/api/jobs": () => (refusing ? { status: 401, error: "unauthenticated" } : { status: 200, jobs: [JOB], canEdit: true }), "/api/jobs/detail": () => { refusing = true; return { status: 401, error: "unauthenticated" }; } }), seed);
  await openJob(w);
  const keys = [];
  for (let i = 0; i < w.localStorage.length; i += 1) keys.push(w.localStorage.key(i));
  assert.equal(keys.filter((key) => key.indexOf("re_jc1:") === 0).length, 0, keys.join(","));
});


// ---- 1.10.6: photo upload from the job screen ----
let photoCounter = 0;
function pickPhotos(w, count, name) {
  const files = [];
  for (let i = 0; i < count; i += 1) {
    photoCounter += 1;
    files.push(new w.File([new Uint8Array([0xff, 0xd8, 0xff, photoCounter, i, 1, 2, 3, 0xff, 0xd9])], (name || "IMG") + "_" + photoCounter + ".jpg", { type: "image/jpeg" }));
  }
  return files;
}
function choosePhotos(w, input, files) {
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new w.Event("change", { bubbles: true }));
}
function chooseStage(w, value) {
  const select = w.document.getElementById("job_photo_stage");
  select.value = value;
  select.dispatchEvent(new w.Event("change", { bubbles: true }));
}
const UPLOAD_OK = () => ({ status: 202, acknowledged: true, remoteItemId: "item-" + Math.random().toString(16).slice(2), uploadedAt: "2026-12-12T18:00:00Z" });
const uploadRoute = (handler) => ({ ["re:^/api/job-photos/contractors/[^/]+/jobs/[^/]+/stages/[a-z-]+$"]: handler });
const uploadBodies = (calls, bodies) => bodies.filter((body, i) => /\/stages\/[a-z-]+$/.test(calls[i]) && body.contentBase64);
const uploadCalls = (calls) => calls.filter((path) => /\/stages\/[a-z-]+$/.test(path));

maybe("picking photos on the Rough-In input in the job screen uploads them without another tap", async () => {
  const { w, calls, bodies } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(UPLOAD_OK))));
  await openJob(w);
  chooseStage(w, "rough-in");
  const input = w.document.getElementById("job_photo_files");
  assert.ok(input, "the picker is on the job screen");
  choosePhotos(w, input, pickPhotos(w, 2));
  await settle(80);
  const sent = uploadCalls(calls);
  assert.equal(sent.length, 2, "both photos were sent: " + calls.join(" "));
  assert.ok(sent.every((path) => /\/stages\/rough-in$/.test(path)), sent.join(" "));
  assert.ok(sent[0].indexOf(encodeURIComponent("1201 Rushmore, Sikeston, MO 63801")) !== -1);
  const body = uploadBodies(calls, bodies)[0];
  assert.equal(body.jobId, "job_rush");
  assert.ok(body.contentBase64.length > 4);
  const status = w.document.getElementById("job_photo_status");
  assert.match(status.textContent, /2 of 2 photos uploaded to Rough-In/);
  assert.equal(status.querySelector(".warn"), null);
  assert.equal(w.document.getElementById("job_photo_stage").value, "rough-in", "the stage stays where Joe put it");
  assert.ok(jobDetailCalls(calls) >= 2, "the job was read again after the upload");
});

maybe("a pick that finishes after a background redraw still uploads, to the stage Joe chose", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", withoutProposal()); };
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": async () => { await gate; return detailResponse(); } }, uploadRoute(UPLOAD_OK))), seed);
  await openJob(w);
  const oldInput = w.document.getElementById("job_photo_files");
  chooseStage(w, "rough-in");
  assert.ok(oldInput.isConnected);
  release();
  await settle();
  assert.equal(oldInput.isConnected, false, "the refresh redrew the screen and replaced the input");
  assert.equal(w.document.getElementById("job_photo_stage").value, "rough-in", "the redraw kept the stage");
  choosePhotos(w, oldInput, pickPhotos(w, 1));
  await settle(80);
  const sent = uploadCalls(calls);
  assert.equal(sent.length, 1, calls.join(" "));
  assert.match(sent[0], /\/stages\/rough-in$/);
  assert.match(w.document.getElementById("job_photo_status").textContent, /1 of 1 photo uploaded to Rough-In/);
});

maybe("when the server refuses the upload the job screen says so, keeps the photo, and Retry sends it", async () => {
  let fail = true;
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => (fail ? { status: 502, error: "upload-failed", detail: "graph-413" } : UPLOAD_OK())))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 1));
  await settle(80);
  const status = w.document.getElementById("job_photo_status");
  assert.match(status.textContent, /0 of 1 photo uploaded/);
  assert.match(status.textContent, /graph-413/);
  assert.match(status.textContent, /stay on this phone/);
  assert.ok(status.querySelector(".warn"), "shown as a warning");
  const button = w.document.getElementById("job_photo_upload");
  assert.match(button.textContent, /Retry 1 not uploaded/);
  fail = false;
  button.click();
  await settle(80);
  assert.equal(uploadCalls(calls).length, 2);
  assert.match(w.document.getElementById("job_photo_status").textContent, /1 of 1 uploaded/);
  assert.match(w.document.getElementById("job_photo_upload").textContent, /Upload chosen photos/);
});

maybe("every other way a pick can fail also shows a message", async () => {
  // The launch health check says "photos not connected": the upload is still tried, and works.
  let r = await boot(baseRoutes(Object.assign({ "/api/health": () => ({ status: 200, ok: true, photos: false, theme: "auto" }), "/api/jobs/detail": () => detailResponse() }, uploadRoute(UPLOAD_OK))));
  await openJob(r.w);
  choosePhotos(r.w, r.w.document.getElementById("job_photo_files"), pickPhotos(r.w, 1));
  await settle(80);
  assert.match(r.w.document.getElementById("job_photo_status").textContent, /1 of 1 photo uploaded/);
  assert.equal(uploadCalls(r.calls).length, 1);
  // A server that does not know the upload route: the answer is shown, not swallowed.
  const odd = Object.assign({}, JOB, { client: "Nobody Contracting" });
  r = await boot(baseRoutes({ "/api/jobs": () => ({ status: 200, jobs: [odd], canEdit: true }), "/api/jobs/detail": () => Object.assign(detailResponse(), { job: odd }) }));
  await openJob(r.w);
  choosePhotos(r.w, r.w.document.getElementById("job_photo_files"), pickPhotos(r.w, 1));
  await settle(80);
  assert.match(r.w.document.getElementById("job_photo_status").textContent, /this server version has no photo uploads yet/);
  // The Upload button with nothing chosen and nothing waiting.
  r = await boot(baseRoutes({ "/api/jobs/detail": () => detailResponse() }));
  await openJob(r.w);
  r.w.document.getElementById("job_photo_upload").click();
  await settle(40);
  assert.match(r.w.document.getElementById("job_photo_status").textContent, /No photos are waiting/);
  // A picker that returns no files.
  choosePhotos(r.w, r.w.document.getElementById("job_photo_files"), []);
  await settle(40);
  assert.match(r.w.document.getElementById("job_photo_status").textContent, /No photos were chosen/);
  // The same photo twice is reported, not silently dropped.
  const again = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(UPLOAD_OK))));
  await openJob(again.w);
  const one = pickPhotos(again.w, 1);
  choosePhotos(again.w, again.w.document.getElementById("job_photo_files"), one);
  await settle(80);
  choosePhotos(again.w, again.w.document.getElementById("job_photo_files"), one);
  await settle(80);
  assert.equal(uploadCalls(again.calls).length, 1, "the photo is not sent twice");
  assert.match(again.w.document.getElementById("job_photo_status").textContent, /already uploaded/);
});


/* ---- 1.10.7: collapsible photo sections and the photo viewer ---- */
function manyPhotos(count, stage) {
  const rows = [];
  for (let i = 1; i <= count; i += 1) rows.push({ id: (stage || "PRE") + "_PHOTO_" + String(i).padStart(3, "0"), name: (stage || "pre").toLowerCase() + "-" + i + ".jpg" });
  return rows;
}
const bigDetail = () => Object.assign(detailResponse(), { photos: { pre: manyPhotos(30, "PRE"), "rough-in": [], trim: manyPhotos(2, "TRIM"), finished: [] } });
const thumbsOk = (body) => ({ status: 200, ok: true, size: "medium", photos: body.ids.map((id) => ({ id, ok: true, name: id + ".jpg", mimeType: "image/jpeg", contentBase64: "QUJDREVG" })) });
const viewOk = (body) => ({ status: 200, ok: true, id: body.id, name: body.id + ".jpg", mimeType: "image/jpeg", via: "preview", contentBase64: "VklFV0VE" + body.id.slice(-3) });
const photoRoutes = (extra) => baseRoutes(Object.assign({ "/api/jobs/detail": () => bigDetail(), "/api/jobs/photo-thumbs": thumbsOk, "/api/jobs/photo-view": viewOk }, extra || {}));
async function openStage(w, stage) {
  const details = w.document.querySelector('details[data-photo-section="' + stage + '"]');
  details.open = true;
  details.dispatchEvent(new w.Event("toggle"));
  await settle(80);
}
const viewerOf = (w) => w.document.querySelector(".photo-viewer");
const viewerShown = (w) => { const v = viewerOf(w); return !!v && !v.hidden; };

maybe("photo stages are collapsed by default, show their counts, and load no pictures", async () => {
  const { w, calls } = await boot(photoRoutes());
  await openJob(w);
  const sections = Array.from(w.document.querySelectorAll("details[data-photo-section]"));
  assert.deepEqual(sections.map((node) => node.getAttribute("data-photo-section")), ["pre", "rough-in", "trim", "finished"]);
  assert.ok(sections.every((node) => !node.open), "every stage starts closed");
  assert.match(sections[0].querySelector("summary").textContent, /Pre photos \(30\)/);
  assert.match(sections[2].querySelector("summary").textContent, /Trim photos \(2\)/);
  assert.equal(w.document.querySelectorAll(".photo-tile").length, 0, "no tiles are drawn for closed sections");
  assert.equal(w.document.querySelectorAll("#job_detail_card img").length, 0);
  assert.equal(calls.includes("/api/jobs/photo-thumbs"), false, "nothing is fetched for closed sections");
  assert.ok(w.document.getElementById("job_photo_files"), "the upload picker is still there");
});

maybe("opening a stage loads a grid of previews in batches of 12, only for that stage", async () => {
  const { w, calls, bodies } = await boot(photoRoutes());
  await openJob(w);
  await openStage(w, "pre");
  const batches = bodies.filter((body, i) => calls[i] === "/api/jobs/photo-thumbs").map((body) => body.ids.length).sort((a, b) => b - a);
  assert.deepEqual(batches, [12, 12, 6]);
  const tiles = w.document.querySelectorAll('details[data-photo-section="pre"] .photo-tile');
  assert.equal(tiles.length, 30);
  const img = tiles[0].querySelector("img");
  assert.ok(img, "the first tile shows a picture");
  assert.match(img.getAttribute("src"), /^data:image\/jpeg;base64,/);
  const asked = bodies.filter((body, i) => calls[i] === "/api/jobs/photo-thumbs").flatMap((body) => body.ids);
  assert.equal(asked.some((id) => id.indexOf("TRIM") === 0), false, "the closed Trim stage was not fetched");
  const page = w.document.getElementById("job_detail_card").innerHTML;
  assert.equal(/tempauth|microsoftpersonalcontent|onedrive\.live|https?:\/\/[^"' ]*\.(jpg|png)/i.test(page), false, "no OneDrive link is in the page");
  await openStage(w, "trim");
  assert.equal(w.document.querySelectorAll('details[data-photo-section="trim"] .photo-tile img').length, 2);
});

maybe("open and closed stages survive the background refresh redraw, and previews are not fetched again", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const seed = (storage) => { const c = cacheAt(storage, OLD); c.putList({ status: 200, jobs: [JOB], canEdit: true }); c.putDetail("job_rush", Object.assign(bigDetail(), { proposals: { status: 200, files: [], tmFiles: [], reason: "none" } })); };
  const { w, calls } = await boot(photoRoutes({ "/api/jobs/detail": async () => { await gate; return bigDetail(); } }), seed);
  await openJob(w);
  await openStage(w, "pre");
  const thumbCalls = () => calls.filter((path) => path === "/api/jobs/photo-thumbs").length;
  const before = thumbCalls();
  assert.equal(before, 3);
  release();
  await settle(100);
  assert.ok(jobDetailCalls(calls) >= 1);
  assert.equal(w.document.querySelector('details[data-photo-section="pre"]').open, true, "Pre is still open after the redraw");
  assert.equal(w.document.querySelector('details[data-photo-section="trim"]').open, false);
  assert.equal(w.document.querySelectorAll('details[data-photo-section="pre"] .photo-tile img').length, 30);
  assert.equal(thumbCalls(), before, "the previews were kept, not fetched again");
  const pre = w.document.querySelector('details[data-photo-section="pre"]');
  pre.open = false;
  pre.dispatchEvent(new w.Event("toggle"));
  await settle(80);
  assert.equal(w.document.querySelector('details[data-photo-section="pre"]').open, false);
  assert.equal(w.document.querySelectorAll(".photo-tile").length, 0);
});

maybe("tapping a photo opens it full screen, Next and swipe move through them, and Close returns to the job", async () => {
  const { w, calls, bodies, errors } = await boot(photoRoutes());
  await openJob(w);
  await openStage(w, "pre");
  w.document.querySelectorAll('details[data-photo-section="pre"] .photo-tile')[4].click();
  await settle(80);
  assert.equal(viewerShown(w), true, "the viewer opened");
  const v = viewerOf(w);
  assert.match(v.querySelector("[data-pv-title]").textContent, /pre-5\.jpg/);
  assert.match(v.querySelector("[data-pv-count]").textContent, /5 of 30/);
  const img = v.querySelector(".photo-viewer-img");
  assert.ok(img, "the big picture is shown");
  assert.match(img.getAttribute("src"), /^data:image\/jpeg;base64,VklFV0VE/);
  const viewIds = () => bodies.filter((body, i) => calls[i] === "/api/jobs/photo-view").map((body) => body.id);
  assert.equal(viewIds()[0], "PRE_PHOTO_005");
  v.querySelector("[data-pv-next]").click();
  await settle(80);
  assert.match(v.querySelector("[data-pv-count]").textContent, /6 of 30/);
  assert.match(v.querySelector(".photo-viewer-img").getAttribute("src"), /006$/);
  const touch = (type, x, y) => { const e = new w.Event(type, { bubbles: true }); e.changedTouches = [{ clientX: x, clientY: y }]; v.dispatchEvent(e); };
  touch("touchstart", 300, 200); touch("touchend", 100, 210);
  await settle(80);
  assert.match(v.querySelector("[data-pv-count]").textContent, /7 of 30/, "a left swipe goes to the next photo");
  touch("touchstart", 100, 200); touch("touchend", 300, 205);
  await settle(80);
  assert.match(v.querySelector("[data-pv-count]").textContent, /6 of 30/, "a right swipe goes back");
  w.document.querySelector("[data-pv-close]").click();
  await settle(80);
  assert.equal(viewerShown(w), false, "Close hides the viewer");
  assert.ok(w.document.getElementById("job_detail_card"), "the job screen is still open");
  assert.equal(errors.length, 0, errors.join("; "));
});

maybe("the phone's back button closes the viewer first, then the job", async () => {
  const { w } = await boot(photoRoutes());
  await openJob(w);
  await openStage(w, "pre");
  w.document.querySelector('details[data-photo-section="pre"] .photo-tile').click();
  await settle(80);
  assert.equal(viewerShown(w), true);
  w.history.back();
  await settle(100);
  assert.equal(viewerShown(w), false, "back closed the viewer");
  assert.ok(w.document.getElementById("job_detail_card"), "and left the job screen open");
  w.history.back();
  await settle(100);
  assert.ok(w.document.getElementById("scope_find"), "a second back returns to the jobs list");
});

maybe("a photo that will not open shows the reason and a Try again that works", async () => {
  let fail = true;
  const { w, calls } = await boot(photoRoutes({ "/api/jobs/photo-view": (body) => fail ? { status: 502, error: "photo-unavailable", code: "fetch-403" } : viewOk(body) }));
  await openJob(w);
  await openStage(w, "pre");
  w.document.querySelector('details[data-photo-section="pre"] .photo-tile').click();
  await settle(80);
  const msg = viewerOf(w).querySelector("[role=alert]");
  assert.ok(msg, "an error is shown, not a silent nothing");
  assert.match(msg.textContent, /Could not open this photo: photo-unavailable: fetch-403/);
  fail = false;
  viewerOf(w).querySelector("[data-pv-retry]").click();
  await settle(80);
  assert.ok(viewerOf(w).querySelector(".photo-viewer-img"), "the retry showed the photo");
  assert.equal(viewerOf(w).querySelector("[role=alert]"), null);
});

maybe("an old server without the preview routes gives a visible note, and photos still open or explain why not", async () => {
  const { w } = await boot(baseRoutes({ "/api/jobs/detail": () => bigDetail() }));
  await openJob(w);
  await openStage(w, "pre");
  const note = w.document.querySelector("[data-photo-note]");
  assert.ok(note, "the section says previews could not load");
  assert.match(note.textContent, /30 previews could not load \(this server version has no photo previews yet\)/);
  const tiles = w.document.querySelectorAll('details[data-photo-section="pre"] .photo-tile');
  assert.equal(tiles.length, 30, "the photos are still listed and tappable");
  assert.match(tiles[0].textContent, /pre-1\.jpg/);
  tiles[0].click();
  await settle(80);
  assert.match(viewerOf(w).querySelector("[role=alert]").textContent, /no photo previews yet/);
  w.document.querySelector("[data-pv-close]").click();
  await settle(80);
  w.document.querySelector('details[data-photo-section="pre"]').open = false;
  w.document.querySelector('details[data-photo-section="pre"]').dispatchEvent(new w.Event("toggle"));
  await settle(60);
  await openStage(w, "pre");
  assert.ok(w.document.querySelector("[data-photo-note]"), "reopening retries and reports again");
});

maybe("one preview that fails marks only that tile, and the rest still show", async () => {
  const { w } = await boot(photoRoutes({ "/api/jobs/photo-thumbs": (body) => ({ status: 200, ok: true, photos: body.ids.map((id, i) => id === "PRE_PHOTO_002" ? { id, ok: false, reason: "no-thumbnail" } : { id, ok: true, mimeType: "image/jpeg", contentBase64: "QUJD" }) }) }));
  await openJob(w);
  await openStage(w, "pre");
  const tiles = w.document.querySelectorAll('details[data-photo-section="pre"] .photo-tile');
  assert.ok(tiles[0].querySelector("img"));
  assert.equal(tiles[1].querySelector("img"), null);
  assert.match(tiles[1].textContent, /pre-2\.jpg/);
  assert.match(w.document.querySelector("[data-photo-note]").textContent, /1 preview could not load \(no-thumbnail\)/);
});


/* ---- 1.10.8: photo uploads that cannot be blocked by a stale health flag, and that go up a few at a time ---- */
uploadTuning.retryDelays = [5, 5];
async function waitFor(check, ms) {
  const end = Date.now() + (ms || 8000);
  while (Date.now() < end) { if (check()) return true; await new Promise((resolve) => setTimeout(resolve, 25)); }
  return check();
}
const statusText = (w) => w.document.getElementById("job_photo_status").textContent;

maybe("a launch health check that failed does not block uploads: the photos are sent and the server decides", async () => {
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/health": () => { throw new Error("offline"); }, "/api/jobs/detail": () => detailResponse() }, uploadRoute(UPLOAD_OK))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 2));
  assert.equal(await waitFor(() => /2 of 2 photos uploaded to Rough-In/.test(statusText(w))), true, statusText(w));
  assert.equal(uploadCalls(calls).length, 2);
  assert.equal(/not connected/i.test(statusText(w)), false);
});

maybe("96 photos go up three at a time, the first one alone, and every one is reported", async () => {
  let inflight = 0;
  let peak = 0;
  let firstDone = false;
  let startedBeforeFirst = 0;
  let seen = 0;
  const handler = async () => {
    seen += 1;
    const mine = seen;
    inflight += 1;
    peak = Math.max(peak, inflight);
    if (!firstDone && mine > 1) startedBeforeFirst += 1;
    await new Promise((resolve) => setTimeout(resolve, 3));
    inflight -= 1;
    if (mine === 1) firstDone = true;
    return UPLOAD_OK();
  };
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(handler))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 96));
  assert.equal(await waitFor(() => /96 of 96 photos uploaded to Rough-In/.test(statusText(w)), 30000), true, statusText(w));
  assert.equal(uploadCalls(calls).length, 96);
  assert.equal(startedBeforeFirst, 0, "the first photo is sent alone");
  assert.ok(peak <= 3 && peak >= 2, "at most three at once, peak " + peak);
});

maybe("photos are shrunk before they are sent", async () => {
  const realBitmap = globalThis.createImageBitmap;
  const realCanvas = globalThis.OffscreenCanvas;
  globalThis.createImageBitmap = async () => ({ width: 4000, height: 3000, close() {} });
  globalThis.OffscreenCanvas = class { constructor(width, height) { this.width = width; this.height = height; globalThis.__lastCanvas = [width, height]; } getContext() { return { drawImage() {} }; } async convertToBlob() { return new Blob([new Uint8Array([1, 2, 3])]); } };
  try {
    const { w, calls, bodies } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(UPLOAD_OK))));
    await openJob(w);
    chooseStage(w, "rough-in");
    choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 1));
    assert.equal(await waitFor(() => /1 of 1 photo uploaded/.test(statusText(w))), true, statusText(w));
    const sent = uploadBodies(calls, bodies)[0];
    assert.equal(sent.contentBase64, "AQID", "the shrunk bytes were sent, not the original");
    assert.deepEqual(globalThis.__lastCanvas, [2048, 1536], "longest side 2048, same shape");
  } finally {
    globalThis.createImageBitmap = realBitmap;
    globalThis.OffscreenCanvas = realCanvas;
  }
});

maybe("when the server keeps failing the app stops after the first photo, keeps all of them, and shows the real reason once", async () => {
  let ok = false;
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => (ok ? UPLOAD_OK() : { status: 502, error: "upload-failed", detail: "graph-500" })))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 6));
  assert.equal(await waitFor(() => /0 of 6 photos uploaded/.test(statusText(w))), true, statusText(w));
  assert.equal(uploadCalls(calls).length, 3, "one photo tried three times, then it stopped: " + uploadCalls(calls).length);
  const text = statusText(w);
  assert.match(text, /upload-failed: graph-500/);
  assert.match(text, /5 more are saved on this phone/);
  assert.match(text, /Stopped sending after repeated failures/);
  assert.equal((text.match(/graph-500/g) || []).length, 1, "the reason is shown once, not once per photo");
  ok = true;
  w.document.getElementById("job_photo_upload").click();
  assert.equal(await waitFor(() => /6 of 6 uploaded/.test(statusText(w))), true, statusText(w));
});

maybe("a busy moment is retried: a Microsoft rate limit on the first try still ends with the photo uploaded", async () => {
  let n = 0;
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => { n += 1; return n === 1 ? { status: 502, error: "upload-failed", detail: "graph-429" } : UPLOAD_OK(); }))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 1));
  assert.equal(await waitFor(() => /1 of 1 photo uploaded/.test(statusText(w))), true, statusText(w));
  assert.equal(uploadCalls(calls).length, 2);
});

maybe("no signal is named as no signal, not as OneDrive being disconnected", async () => {
  const { w } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => { throw new Error("Failed to fetch"); }))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 1));
  assert.equal(await waitFor(() => /0 of 1 photo uploaded/.test(statusText(w))), true, statusText(w));
  assert.match(statusText(w), /could not reach the server \(Failed to fetch\)/);
  assert.equal(/OneDrive/.test(statusText(w)), false);
});

maybe("an OneDrive that is really not connected is reported as the server's answer", async () => {
  const { w } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => ({ status: 503, error: "not-connected" })))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 1));
  assert.equal(await waitFor(() => /0 of 1 photo uploaded/.test(statusText(w))), true, statusText(w));
  assert.match(statusText(w), /OneDrive is not connected/);
});


/* ---- 1.10.9: the app always opens ---- */
maybe("a phone that starts with no signal, a job saved only on the phone, and no saved list still opens every tab (the 1.10.8 blank screen)", async () => {
  const seed = (storage) => { storage.setItem("re_shared_jobs_v1", JSON.stringify({ jobs: [{ jobId: "job_local_1", jobLabel: "4410 Lindell Blvd", status: "active", source: "local" }] })); };
  const offline = () => { throw new Error("Failed to fetch"); };
  const { w, errors } = await boot({ "/api/health": offline, "/api/jobs": offline, "/api/timecards": offline, "/api/pto": offline, "/api/jobs/schedule": offline }, seed);
  const panels = w.document.getElementById("crew_panels");
  assert.equal(/could not open on this phone/.test(panels.textContent), false, panels.textContent.slice(0, 200));
  for (const id of ["timecards_panel", "photos_panel", "scope_panel", "pto_panel"]) assert.ok(w.document.getElementById(id), id + " is drawn");
  w.document.querySelector('[data-tab="scope"]').click();
  await settle(30);
  assert.match(w.document.getElementById("scope_panel").textContent, /4410 Lindell Blvd/);
  assert.equal(/could not open/.test(w.document.getElementById("scope_panel").textContent), false);
  assert.equal(errors.length, 0, errors.join("; "));
});

maybe("when one section fails to draw, it says why and every other tab still works", async () => {
  const { w } = await boot(baseRoutes({ "/api/jobs/detail": () => detailResponse() }), null, { beforeStart: (mod) => mod.setSectionFaultForTest("PTO") });
  const pto = w.document.getElementById("pto_panel");
  assert.match(pto.textContent, /This part could not open: test fault in PTO/);
  assert.ok(pto.querySelector("[data-app-reload]"), "a Try again button");
  assert.match(w.document.getElementById("timecards_panel").textContent, /off the clock|clocked in/i);
  w.document.querySelector('[data-tab="scope"]').click();
  await settle(30);
  assert.ok(w.document.querySelector('[data-scope-job="job_rush"]'), "the jobs list still draws");
  await openJob(w);
  assert.ok(w.document.getElementById("job_detail_card"), "and jobs still open");
  const kept = JSON.parse(w.localStorage.getItem("re_last_error") || "{}");
  assert.equal(kept.where, "PTO", "the last error is kept for Joe to read");
});

maybe("leftover photo records from older versions do not stop the app from opening", async () => {
  const { w } = await boot(baseRoutes(), null, { beforeStart: async () => {
    const req = indexedDB.open("re_timecard_v1", 1);
    await new Promise((resolve) => { req.onupgradeneeded = () => { req.result.createObjectStore("book"); req.result.createObjectStore("photos"); }; req.onsuccess = resolve; });
    const db = req.result;
    await new Promise((resolve) => { const tx = db.transaction("book", "readwrite"); tx.objectStore("book").put({ photos: [null, 7, { foo: 1 }, { photoId: "photo_ok", jobId: "job_rush", status: "saved-on-phone", fileName: "x.jpg" }], ptoRequests: "bad" }, "state"); tx.oncomplete = resolve; });
  } });
  for (const id of ["timecards_panel", "photos_panel", "scope_panel", "pto_panel"]) assert.ok(w.document.getElementById(id), id);
  assert.equal(/could not open/.test(w.document.getElementById("crew_panels").textContent), false);
});


maybe("Retry shrinks a full-size photo that an older version saved before sending it", async () => {
  let fail = true;
  const { w, calls, bodies } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => (fail ? { status: 400, error: "unmatched-contractor" } : UPLOAD_OK())))));
  await openJob(w);
  chooseStage(w, "rough-in");
  const big = new Uint8Array(1600000); big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff; big[3] = 9;
  choosePhotos(w, w.document.getElementById("job_photo_files"), [new w.File([big], "IMG_big.jpg", { type: "image/jpeg" })]);
  assert.equal(await waitFor(() => /0 of 1 photo uploaded/.test(statusText(w))), true, statusText(w));
  const first = uploadBodies(calls, bodies)[0];
  assert.ok(first.contentBase64.length > 2000000, "without image support the original was kept");
  const realBitmap = globalThis.createImageBitmap;
  const realCanvas = globalThis.OffscreenCanvas;
  globalThis.createImageBitmap = async () => ({ width: 4032, height: 3024, close() {} });
  globalThis.OffscreenCanvas = class { getContext() { return { drawImage() {} }; } async convertToBlob() { return new Blob([new Uint8Array([1, 2, 3])]); } };
  try {
    fail = false;
    w.document.getElementById("job_photo_upload").click();
    assert.equal(await waitFor(() => /1 of 1 uploaded/.test(statusText(w))), true, statusText(w));
    const sent = uploadBodies(calls, bodies).pop();
    assert.equal(sent.contentBase64, "AQID", "the retry sent the shrunk copy");
  } finally {
    globalThis.createImageBitmap = realBitmap;
    globalThis.OffscreenCanvas = realCanvas;
  }
});


// ---- 1.10.10: one odd "unauthenticated" answer must not sign the phone out ----
function savedToken(w) { return w.localStorage.getItem("re_employee_token"); }

maybe("one stray unauthenticated answer keeps the token when a small check is accepted", async () => {
  let strays = 1;
  const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => (strays-- > 0 ? { status: 401, error: "unauthenticated" } : detailResponse()) })));
  await openJob(w);
  assert.equal(savedToken(w), TOKEN, "the token is still saved");
  assert.ok(w.localStorage.getItem("re_backend_url"), "the server address is still saved");
  assert.ok(calls.filter((c) => c === "/api/jobs").length >= 2, "a small check was made before deciding");
});

maybe("a refused token is forgotten, the server address stays, and Retry says what to do instead of failing 96 times", async () => {
  let revoked = false;
  const routes = baseRoutes({
    "/api/jobs": () => (revoked ? { status: 401, error: "unauthenticated" } : { status: 200, jobs: [JOB], canEdit: true }),
    "/api/jobs/detail": () => (revoked ? { status: 401, error: "unauthenticated" } : detailResponse())
  });
  const { w, calls } = await boot(Object.assign(routes, uploadRoute(() => ({ status: 401, error: "unauthenticated" }))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 3));
  assert.equal(await waitFor(() => /of 3/.test(statusText(w))), true, statusText(w));
  revoked = true;
  w.document.getElementById("job_photo_upload").click();
  assert.equal(await waitFor(() => !savedToken(w)), true, "the token was dropped after the server refused it twice");
  await waitFor(() => !w.document.querySelector('[data-photo-status="busy"]'));
  assert.ok(w.localStorage.getItem("re_backend_url"), "the address stays so only a new token is needed");
  assert.ok(w.localStorage.getItem("re_last_signout"), "the sign-out is recorded for diagnosis");
  const before = calls.length;
  w.document.getElementById("job_photo_upload").click();
  assert.equal(await waitFor(() => /Nothing was sent: this phone is signed out/.test(statusText(w))), true, statusText(w));
  assert.match(statusText(w), /3 photos are safe on this phone/);
  assert.match(statusText(w), /paste the token/);
  assert.equal(calls.length, before, "Retry made no server calls while signed out");
});

maybe("an upload the server refuses while the token still works says so and Retry sends it", async () => {
  let refuse = true;
  const { w } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(() => (refuse ? { status: 401, error: "unauthenticated" } : UPLOAD_OK())))));
  await openJob(w);
  chooseStage(w, "rough-in");
  choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 1));
  assert.equal(await waitFor(() => /0 of 1/.test(statusText(w))), true, statusText(w));
  assert.match(statusText(w), /token still works/);
  assert.equal(savedToken(w), TOKEN, "the token was not removed by an upload that was refused");
  refuse = false;
  w.document.getElementById("job_photo_upload").click();
  assert.equal(await waitFor(() => /1 of 1 uploaded/.test(statusText(w))), true, statusText(w));
});


// ---- 1.10.11: background uploads through the Android queue ----
function fakeUploader() {
  const queue = new Map();
  const results = [];
  let state = "idle";
  let batch = { total: 0, sent: 0, failed: 0 };
  const log = { enqueued: [], starts: 0, configs: [], notif: 0 };
  return {
    log, queue, results,
    async configure(c) { log.configs.push(c); },
    async enqueue(item) {
      if (results.find((r) => r.photoId === item.photoId && r.ok)) return { result: "already-uploaded" };
      if (queue.has(item.photoId)) return { result: "already-queued" };
      if (queue.size === 0) batch = { total: 0, sent: 0, failed: 0 };
      queue.set(item.photoId, item); batch.total += 1; log.enqueued.push(item);
      return { result: "queued" };
    },
    async start() { log.starts += 1; state = "running"; },
    async status() { return { state, lastError: "", queued: queue.size, batchTotal: batch.total, batchSent: batch.sent, batchFailed: batch.failed, results: results.slice(), work: state === "running" ? "running" : "finished" }; },
    async ackResults({ photoIds }) { for (const id of photoIds) { const i = results.findIndex((r) => r.photoId === id); if (i !== -1) results.splice(i, 1); } },
    async requestNotifications() { log.notif += 1; return { state: "granted" }; },
    finishAll(ok) {
      for (const [id] of queue) {
        results.push({ photoId: id, ok, remoteItemId: ok ? "item-" + id : "", uploadedAt: ok ? "2026-12-12T19:00:00Z" : "", error: ok ? "" : "unmatched-contractor" });
        if (ok) batch.sent += 1; else batch.failed += 1;
      }
      queue.clear();
      state = "idle";
    }
  };
}
async function bootNative(routes) {
  const up = fakeUploader();
  globalThis.Capacitor = { isNativePlatform: () => true, Plugins: { RobinsonUploader: up } };
  const booted = await boot(routes);
  return Object.assign(booted, { up });
}
function dropNative() { delete globalThis.Capacitor; }
function resume(w) { w.document.dispatchEvent(new w.Event("visibilitychange")); }

maybe("on the phone, picked photos go to the background uploader instead of being sent by the app", async () => {
  try {
    const { w, calls, up } = await bootNative(baseRoutes({ "/api/jobs/detail": () => detailResponse() }));
    assert.ok(up.log.configs.some((c) => c.token === TOKEN && /^https:/.test(c.url)), "the uploader got the server address and token");
    await openJob(w);
    chooseStage(w, "rough-in");
    choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 3));
    assert.equal(await waitFor(() => up.log.enqueued.length === 3 && /Uploading in the background: 0 of 3 photos sent/.test(statusText(w))), true, statusText(w));
    assert.match(statusText(w), /You can close the app/);
    assert.equal(uploadCalls(calls).length, 0, "the app itself sent nothing");
    assert.equal(up.log.notif, 1, "asked once to show the progress notification");
    const first = up.log.enqueued[0];
    assert.match(first.route, /^\/api\/job-photos\/contractors\/[^/]+\/jobs\/[^/]+\/stages\/rough-in$/);
    assert.ok(first.contentBase64 && first.uniqueId && first.photoId);
    assert.ok(up.log.starts >= 1);
    up.finishAll(true);
    resume(w);
    assert.equal(await waitFor(() => /3 of 3 photos sent\./.test(statusText(w))), true, statusText(w));
    assert.equal(up.results.length, 0, "finished results were acknowledged");
    w.document.getElementById("job_photo_upload").click();
    assert.equal(await waitFor(() => /No photos are waiting/.test(statusText(w))), true, statusText(w));
    assert.equal(up.log.enqueued.length, 3, "nothing uploaded is queued again");
  } finally { dropNative(); }
});

maybe("background failures show the reason and Retry queues only those photos again, once", async () => {
  try {
    const { w, up } = await bootNative(baseRoutes({ "/api/jobs/detail": () => detailResponse() }));
    await openJob(w);
    chooseStage(w, "rough-in");
    choosePhotos(w, w.document.getElementById("job_photo_files"), pickPhotos(w, 2));
    assert.equal(await waitFor(() => up.log.enqueued.length === 2), true);
    up.finishAll(false);
    resume(w);
    assert.equal(await waitFor(() => /Not uploaded: .*unmatched-contractor/.test(statusText(w))), true, statusText(w));
    w.document.getElementById("job_photo_upload").click();
    assert.equal(await waitFor(() => up.log.enqueued.length === 4), true, "the two failed photos were queued again");
    w.document.getElementById("job_photo_upload").click();
    await settle();
    assert.equal(up.log.enqueued.length, 4, "tapping Retry again does not queue duplicates");
    up.finishAll(true);
    resume(w);
    assert.equal(await waitFor(() => /2 of 2 photos sent/.test(statusText(w))), true, statusText(w));
    await settle(2200);
  } finally { dropNative(); }
});

// ---- 1.10.12: 200 photos at once ----
maybe("on the phone, Choose photos opens the 200-photo picker and all 200 go to the background queue", async () => {
  const up = fakeUploader();
  const rows = Array.from({ length: 200 }, (_, i) => ({ name: "BIG_" + i + ".jpg", path: "/cache/picked/" + i + ".jpg", type: "image/jpeg" }));
  const picker = { picks: 0, async pick() { this.picks += 1; return { files: rows, chosen: 200, skipped: 0, failed: 0 }; }, async clear() {} };
  globalThis.Capacitor = { isNativePlatform: () => true, convertFileSrc: (p) => "https://localhost/_capacitor_file_" + p, Plugins: { RobinsonUploader: up, RobinsonPhotoPicker: picker } };
  const realFetch = globalThis.fetch;
  try {
    const { w, calls } = await boot(baseRoutes(Object.assign({ "/api/jobs/detail": () => detailResponse() }, uploadRoute(UPLOAD_OK))));
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/_capacitor_file_/cache/picked/")) {
        const i = Number(String(url).split("/").pop().split(".")[0]);
        return { ok: true, blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, i & 255, (i >> 8) & 255, 7, 7, 7, 0xff, 0xd9])]) };
      }
      return realFetch(url, init);
    };
    await openJob(w);
    chooseStage(w, "rough-in");
    const label = w.document.querySelector('label[for="job_photo_files"]');
    const click = new w.MouseEvent("click", { bubbles: true, cancelable: true });
    label.dispatchEvent(click);
    assert.equal(click.defaultPrevented, true, "the web view's own picker (100 max) was not opened");
    assert.equal(await waitFor(() => up.log.enqueued.length === 200, 120000), true, "queued " + up.log.enqueued.length + ": " + statusText(w));
    assert.equal(picker.picks, 1);
    assert.equal(uploadCalls(calls).length, 0);
    assert.equal(new Set(up.log.enqueued.map((e) => e.photoId)).size, 200, "200 different photos");
    assert.match(statusText(w), /Uploading in the background: 0 of 200 photos sent/);
    up.finishAll(true);
    resume(w);
    assert.equal(await waitFor(() => /200 of 200 photos sent\./.test(statusText(w)), 20000), true, statusText(w));
    await settle(2200);
  } finally {
    globalThis.fetch = realFetch;
    dropNative();
  }
});

// ---- 1.10.13: proposals show their tasks only ----
const PROPOSAL_ID = "2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713";
const TASK_ANSWER = {
  status: 200, ok: true, name: "PN0226.pdf", number: "PN0226", title: "", address: "", jobAddress: "1201 Rushmore, Sikeston, MO 63801", cache: "miss",
  tasks: [
    { n: 1, title: "", text: "Wire, supply, and install -7- Additional 5in Halo can lights with white LED trims." },
    { n: 2, title: "Under cabinet lighting", text: "Wire, supply, and install 12v LED under cabinet lighting in the kitchen." },
    { n: 3, title: "", text: "Wire for a second washer and 240v dryer in the basement." }
  ]
};

maybe("tapping a proposal shows its numbered tasks, with no price and no way to the priced file", async () => {
  const taskBodies = [];
  const { w, calls } = await boot(baseRoutes({
    "/api/jobs/detail": () => detailResponse(),
    "/api/jobs/proposal-tasks": (body) => { taskBodies.push(body); return TASK_ANSWER; },
    "/api/jobs/proposal-file": () => ({ status: 200, ok: true, name: "PN0226.pdf", mimeType: "application/pdf", contentBase64: "JVBERi0=" })
  }));
  await openJob(w);
  w.document.querySelector('[data-open-proposal="' + PROPOSAL_ID + '"]').click();
  await settle();
  const card = w.document.getElementById("proposal_tasks_card");
  assert.ok(card, "the tasks screen is drawn");
  assert.equal(w.document.getElementById("job_detail_card"), null, "the job screen is replaced, not stacked");
  const text = card.textContent;
  assert.match(text, /Proposal PN0226/);
  assert.match(text, /1201 Rushmore, Sikeston, MO 63801/);
  assert.match(text, /1\. Wire, supply, and install -7- Additional 5in Halo/);
  assert.match(text, /2\. Under cabinet lighting/);
  assert.match(text, /Wire for a second washer and 240v dryer in the basement\./);
  assert.match(text, /Tasks only\. No prices\./);
  assert.equal(/\$|dollar|\d\/100/i.test(text), false);
  assert.equal(card.querySelectorAll("li.proposal-task").length, 3);
  assert.equal(card.querySelectorAll("a, iframe, [data-open-file]").length, 0);
  assert.equal(taskBodies.length, 1);
  assert.equal(taskBodies[0].id, PROPOSAL_ID);
  assert.equal(taskBodies[0].jobId, "job_rush");
  assert.equal(calls.includes("/api/jobs/proposal-file"), false, "the priced file is never requested");
  // Back returns to the job screen with the proposal button still there.
  w.document.getElementById("proposal_back").click();
  await settle();
  assert.equal(w.document.getElementById("proposal_tasks_card"), null);
  assert.ok(w.document.querySelector('#job_detail_card [data-open-proposal="' + PROPOSAL_ID + '"]'));
});

maybe("a proposal that cannot be read cleanly says so, and an old server never falls back to the PDF", async () => {
  let mode = "unavailable";
  const { w, calls } = await boot(baseRoutes({
    "/api/jobs/detail": () => detailResponse(),
    "/api/jobs/proposal-tasks": () => (mode === "unavailable"
      ? { status: 200, ok: false, reason: "not-available", number: "PN0226", jobAddress: "" }
      : { status: 404, error: "not-found" }),
    "/api/jobs/proposal-file": () => ({ status: 200, ok: true, name: "PN0226.pdf", mimeType: "application/pdf", contentBase64: "JVBERi0=" })
  }));
  await openJob(w);
  w.document.querySelector('[data-open-proposal="' + PROPOSAL_ID + '"]').click();
  await settle();
  assert.equal(w.document.querySelector("[data-proposal-message]").textContent, "Task list not available for this proposal");
  assert.match(w.document.getElementById("proposal_tasks_card").textContent, /Proposal PN0226/);
  w.document.getElementById("proposal_back").click();
  await settle();
  mode = "old";
  w.document.querySelector('[data-open-proposal="' + PROPOSAL_ID + '"]').click();
  await settle();
  assert.match(w.document.querySelector("[data-proposal-message]").textContent, /^Task list not available for this proposal\. The server update is not installed yet\. Tell Joe\.$/);
  assert.equal(calls.includes("/api/jobs/proposal-file"), false);
});

maybe("a dropped connection offers Try again, and the second try shows the tasks", async () => {
  let tries = 0;
  const { w } = await boot(baseRoutes({
    "/api/jobs/detail": () => detailResponse(),
    "/api/jobs/proposal-tasks": () => { tries += 1; return tries === 1 ? { status: 502, error: "file-unavailable", code: "content-500" } : TASK_ANSWER; }
  }));
  await openJob(w);
  w.document.querySelector('[data-open-proposal="' + PROPOSAL_ID + '"]').click();
  await settle();
  const retry = w.document.querySelector("[data-proposal-retry]");
  assert.ok(retry, "Try again is offered");
  retry.click();
  await settle();
  assert.equal(w.document.querySelectorAll("li.proposal-task").length, 3);
  assert.equal(tries, 2);
});



maybe("Joe's PTO screen shows his own PTO log, and logging a day sends it to the owner-only route", async () => {
  const ownLog = { dayHours: 8, days: [{ requestId: "own_1", date: "2026-12-24", hours: 8 }], calendarYear: { label: "Calendar year 2027", hours: 0, days: 0 }, ptoYear: { label: "PTO year 2026-10-27 to 2027-10-26", start: "2026-10-27", end: "2027-10-27", hours: 8, days: 1 } };
  let current = null;
  const after = Object.assign({}, ownLog, { days: [{ requestId: "own_2", date: "2027-01-04", hours: 8 }].concat(ownLog.days), calendarYear: { label: "Calendar year 2027", hours: 8, days: 1 } });
  current = ownLog;
  const { w, bodies, calls, errors } = await boot(baseRoutes({
    "/api/pto": () => ({ status: 200, ok: true, canApprove: true, policy: { configured: false }, requests: [], pending: [], roster: [], ownLog: current }),
    "/api/pto/log": () => { current = after; return { status: 200, ok: true, added: 1, skipped: [], ownLog: after }; }
  }));
  // The tabs bind on DOMContentLoaded, which fired before this test loaded the app.
  w.dispatchEvent(new w.Event("DOMContentLoaded"));
  await settle();
  w.document.querySelector('[data-tab="pto"]').click();
  await settle();
  const card = w.document.getElementById("own_pto_card");
  if (!card) console.log("PTODEBUG", w.document.getElementById("pto_panel").hidden, w.document.getElementById("section_label") && w.document.getElementById("section_label").textContent, JSON.stringify(calls), JSON.stringify(errors), (w.document.getElementById("pto_panel") || w.document.body).textContent.replace(/\s+/g, " ").slice(0, 600));
  assert.ok(card, "owner sees My PTO");
  assert.match(card.textContent, /Calendar year 2027/);
  assert.match(card.textContent, /PTO year 2026-10-27/);
  w.document.getElementById("own_start").value = "2027-01-04";
  w.document.getElementById("own_log").click();
  await settle();
  const sent = bodies.find((body) => body.path === "/api/pto/log");
  assert.ok(sent, "sent to /api/pto/log");
  assert.equal(sent.startDate || (sent.body && sent.body.startDate), "2027-01-04");
  assert.match(w.document.getElementById("own_pto_card").textContent, /Logged 1 day/);
  assert.match(w.document.getElementById("own_pto_card").textContent, /Calendar year 2027\s*1 days/);
});

maybe("a crew phone never renders an owner PTO card", async () => {
  const { w } = await boot(baseRoutes({
    "/api/pto": () => ({ status: 200, ok: true, canApprove: false, policy: { configured: true, allowanceHours: 120, holidayHours: 56, renewalDate: "2025-10-27" }, requests: [], balance: {} })
  }));
  // The tabs bind on DOMContentLoaded, which fired before this test loaded the app.
  w.dispatchEvent(new w.Event("DOMContentLoaded"));
  await settle();
  w.document.querySelector('[data-tab="pto"]').click();
  await settle();
  assert.equal(w.document.getElementById("own_pto_card"), null);
});

maybe("the time card takes job addresses for the day and splits hours across them", async () => {
  const { w, bodies } = await boot(baseRoutes({
    "/api/timecards/day-jobs": (body) => ({ status: 202, acknowledged: true, saved: 2 })
  }));
  const tab = w.document.querySelector('[data-tab="timecards"]');
  if (tab) tab.click();
  await settle();
  assert.ok(w.document.getElementById("day_jobs_card"), "job address card is on the time card");
  assert.equal(w.document.querySelector('[data-dj-addr="0"]').getAttribute("list"), "shared_jobs", "autocomplete from the job list");
  w.document.querySelector('[data-dj-addr="0"]').value = "1201 Rushmore, Sikeston, MO 63801";
  w.document.querySelector('[data-dj-hours="0"]').value = "5";
  w.document.querySelector('[data-dj-addr="0"]').dispatchEvent(new w.Event("input"));
  w.document.getElementById("tc_dj_add").click();
  await settle(20);
  w.document.querySelector('[data-dj-addr="1"]').value = "Back yard shed, typed in";
  w.document.querySelector('[data-dj-hours="1"]').value = "3";
  w.document.querySelector('[data-dj-hours="1"]').dispatchEvent(new w.Event("input"));
  assert.match(w.document.getElementById("dj_total").textContent, /^Split 8 h/);
  w.document.getElementById("tc_dj_save").click();
  await settle();
  const sent = bodies.find((body) => body.path === "/api/timecards/day-jobs");
  assert.ok(sent);
  const rows = sent.dayJobs || (sent.body && sent.body.dayJobs);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].address, "Back yard shed, typed in");
  assert.equal(rows[1].hours, 3);
  assert.match(w.document.getElementById("dj_msg").textContent, /Saved 2 addresses/);
});

