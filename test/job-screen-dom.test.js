import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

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
const openDoms = [];
// The app keeps a one-second clock timer, so each jsdom window is closed after its test or the test process never exits.
const clockTimers = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => { const id = realSetInterval(...args); clockTimers.push(id); return id; };
test.after(() => {
  for (const dom of openDoms) { try { dom.window.close(); } catch { /* already closed */ } }
  for (const id of clockTimers) clearInterval(id);
});
async function boot(routes) {
  run += 1;
  const dom = new JSDOM(html, { url: "https://localhost/", pretendToBeVisual: true });
  const w = dom.window;
  const calls = [];
  const fakeFetch = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : {};
    const path = body.path || new URL(url).searchParams.get("path") || "";
    calls.push(path);
    const handler = routes[path];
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
  w.localStorage.setItem("re_employee_token", "test-token-1234567890");
  const errors = [];
  w.addEventListener("error", (e) => errors.push(String(e.error || e.message)));
  const ui = await import(pathToFileURL(new URL("js/crew-ui.js", root).pathname).href + "?run=" + run);
  await ui.startCrewApp();
  await settle();
  openDoms.push(dom);
  return { w, calls, errors, dom };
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
  const proposal = screen.querySelector('[data-open-file="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]');
  assert.ok(proposal, "PN0226.pdf has an Open button");
  assert.match(proposal.textContent, /Open PN0226\.pdf/);
  assert.ok(screen.querySelector('[data-open-file="t1"]'), "the T&M file has an Open button");
  assert.match(text, /pre1\.jpg/);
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
  assert.ok(screen.querySelector('[data-open-file="2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713"]'), "fallback shows PN0226.pdf");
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
