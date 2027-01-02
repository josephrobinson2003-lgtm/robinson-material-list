import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const candidates = ["/workspace/jsdom-tools/node_modules/jsdom/package.json", new URL("../node_modules/jsdom/package.json", import.meta.url).pathname];
let JSDOM = null;
for (const file of candidates) {
  if (!existsSync(file)) continue;
  try { JSDOM = createRequire(file)("jsdom").JSDOM; break; } catch { /* next */ }
}
const maybe = JSDOM ? test : test.skip;
const root = new URL("../", import.meta.url);
const fullHtml = readFileSync(new URL("index.html", root), "utf8");
const catalog = JSON.parse(readFileSync(new URL("catalog.json", root), "utf8"));
// Inline classic scripts only (the materials page). Module scripts are imported below.
const inlineScripts = [...fullHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => !/^\s*import\s/m.test(s) && s.includes("Quick T&M tab (1.10.27)"));
const html = fullHtml.replace(/<script[\s\S]*?<\/script>/g, "");

const JOBS = [
  { jobId: "job_a", address: "304 Way Ave, Kirkwood, MO 63122", jobLabel: "304 Way Ave, Kirkwood, MO 63122", client: "Horn Restoration", status: "active" },
  { jobId: "job_b", address: "910 Poinsetta", jobLabel: "910 Poinsetta", client: "Horn Restoration", status: "active" }
];
function fakeIndexedDB() {
  const stores = {};
  const db = {
    objectStoreNames: { contains: (name) => name in stores },
    createObjectStore(name) { stores[name] = new Map(); },
    transaction(name) {
      const store = stores[name];
      const tx = { objectStore() { return {
        put(value, key) { store.set(key, value); queueMicrotask(() => tx.oncomplete && tx.oncomplete()); return {}; },
        get(key) { const request = { result: store.get(key) }; queueMicrotask(() => request.onsuccess && request.onsuccess()); return request; },
        delete(key) { store.delete(key); queueMicrotask(() => tx.oncomplete && tx.oncomplete()); return {}; }
      }; } };
      return tx;
    }
  };
  return { open() { const request = { result: db }; queueMicrotask(() => { if (!("book" in stores)) { if (request.onupgradeneeded) request.onupgradeneeded(); } if (request.onsuccess) request.onsuccess(); }); return request; } };
}
let run = 0;
const openDoms = [];
const timers = [];
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => { const id = realSetInterval(...args); timers.push(id); return id; };
test.after(() => { for (const d of openDoms) { try { d.window.close(); } catch {} } for (const id of timers) clearInterval(id); });
async function settle(ms = 60) { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, ms)); }

async function boot(routes, opts = {}) {
  run += 1;
  const dom = new JSDOM(html, { url: "https://localhost/", pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  const calls = [];
  const bodies = [];
  globalThis.indexedDB = fakeIndexedDB();
  const fakeFetch = async (url, init) => {
    const u = String(url);
    if (u.includes("catalog.json")) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(opts.catalog || catalog)) };
    const body = init && init.body ? JSON.parse(init.body) : {};
    const path = body.path || "";
    calls.push(path);
    bodies.push(body);
    const handler = routes[path];
    const data = handler ? await handler(body) : { status: 404, error: "not-found" };
    return { ok: (data.status || 200) < 400, status: data.status || 200, json: async () => data };
  };
  w.fetch = fakeFetch;
  globalThis.fetch = fakeFetch;
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollIntoView = () => {};
  for (const key of ["window", "document", "localStorage", "history", "navigator", "HTMLElement", "Element", "Node", "CustomEvent", "Event", "location", "getComputedStyle"]) {
    try { Object.defineProperty(globalThis, key, { value: key === "window" ? w : w[key], configurable: true, writable: true }); } catch {}
  }
  globalThis.scrollTo = () => {};
  w.localStorage.setItem("re_backend_url", "https://script.google.com/macros/s/test/exec");
  w.localStorage.setItem("re_employee_token", "test-token-1234567890");
  if (opts.seed) opts.seed(w);
  for (const src of inlineScripts) w.eval(src);
  const ui = await import(pathToFileURL(new URL("js/crew-ui.js", root).pathname).href + "?quick=" + run);
  w.dispatchEvent(new w.Event("DOMContentLoaded"));
  await settle();
  openDoms.push(dom);
  await ui.startCrewApp();
  await settle();
  return { w, calls, bodies, ui };
}
function routes(extra) {
  return Object.assign({
    "/api/health": () => ({ status: 200, ok: true, photos: true, theme: "auto" }),
    "/api/jobs": () => ({ status: 200, jobs: JOBS, canEdit: true }),
    "/api/timecards": () => ({ status: 200, entries: [] }),
    "/api/pto": () => ({ status: 200, requests: [] }),
    "/api/jobs/schedule": () => ({ status: 200, ok: true, matched: [], flagged: [] }),
    "/api/catalog": () => ({ status: 200, ok: true, catalog })
  }, extra || {});
}
const click = (w, sel) => { const n = w.document.querySelector(sel); assert.ok(n, "missing " + sel); n.click(); return n; };
const input = (w, sel, value, type = "input") => { const n = w.document.querySelector(sel); assert.ok(n, "missing " + sel); n.value = value; n.dispatchEvent(new w.Event(type, { bubbles: true })); return n; };

maybe("Quick T&M tab shows the Horn quick items, the job fields, search, and write-in", async () => {
  assert.equal(inlineScripts.length, 1, "materials script found");
  const { w } = await boot(routes());
  const tab = w.document.querySelector('.apptab[data-tab="quicktm"]');
  assert.ok(tab, "Quick T&M tab exists");
  assert.equal(w.document.querySelector('.apptab[data-tab="materials"]').textContent, "Materials");
  tab.click();
  await settle(20);
    assert.equal(w.document.getElementById("quicktm_panel").hidden, false);
  assert.equal(w.document.getElementById("materials_panel").hidden, true);
  assert.equal(w.document.getElementById("material_bar").hidden, false, "Send bar stays");
  const slot = w.document.getElementById("quick_job_slot");
  assert.ok(slot.querySelector("#h_address"), "job address field is on the Quick T&M tab");
  assert.ok(slot.querySelector("#h_customer"), "customer field is on the Quick T&M tab");
  const rows = [...w.document.querySelectorAll("#quick_items .row[data-quick-id]")].map((r) => r.getAttribute("data-quick-id"));
  assert.equal(rows.join(","), catalog.quickTm.join(","), "quick rows follow catalog.quickTm in order");
  assert.ok(w.document.getElementById("quick_search"));
  assert.ok(w.document.getElementById("quick_write_name"));
  // Back to Materials puts the Job Info card back where it was.
  click(w, '.apptab[data-tab="materials"]');
  assert.equal(w.document.getElementById("quicktm_panel").hidden, true);
  assert.ok(w.document.querySelector("#f #job_info_card #h_address"), "Job Info card is back on Materials");
  assert.equal(w.document.getElementById("materials_panel").hidden, false);
});

maybe("Quick T&M quantities, search picks, and write-ins land on the same list Materials sends", async () => {
  const { w, bodies } = await boot(routes({ "/api/materials": () => ({ status: 200, ok: true }) }));
  click(w, '.apptab[data-tab="quicktm"]');
  await settle(20);
  input(w, "#h_address", "304 Way Ave, Kirkwood, MO 63122");
  input(w, "#h_customer", "Horn");
  // plus button on 1-gang plastic box
  click(w, '#quick_items .row[data-quick-id="qty_single_gang_plastic_box"] button.plus');
  click(w, '#quick_items .row[data-quick-id="qty_single_gang_plastic_box"] button.plus');
  assert.equal(w.document.getElementById("qty_single_gang_plastic_box").value, "2");
  // typed wire footage
  input(w, "#quick_qty_14_2_romex", "250");
  input(w, "#quick_qty_14_2_romex", "250", "change");
  assert.equal(w.document.getElementById("qty_14_2_romex").value, "250");
  // search the full catalog for something not on the quick list
  input(w, "#quick_search", "dryer receptacle");
  const hit = w.document.querySelector('#quick_search_results .row[data-quick-id="qty_dryer_receptacle"]');
  assert.ok(hit, "search finds Dryer Receptacle");
  hit.querySelector("button.plus").click();
  assert.equal(w.document.getElementById("qty_dryer_receptacle").value, "1");
  assert.ok(w.document.querySelector('#quick_extra .row[data-quick-id="qty_dryer_receptacle"]'), "search pick shows under Also on this list");
  // write-in
  input(w, "#quick_write_name", "CH 20amp breaker");
  input(w, "#quick_write_qty", "3");
  click(w, "#quick_write_add");
  assert.equal(w.document.getElementById("other_name_1").value, "CH 20amp breaker");
  assert.equal(w.document.getElementById("other_qty_1").value, "3");
  assert.ok(w.document.querySelector('#quick_others [data-quick-other="1"]'));
  const s = w.__materialApp.collect();
  assert.equal(s.address, "304 Way Ave, Kirkwood, MO 63122");
  assert.equal(s.customer, "Horn");
  const names = s.groups.flatMap((g) => g.items.map((i) => i.id + ":" + i.qty)).sort();
  assert.equal(names.join(","), "qty_14_2_romex:250,qty_dryer_receptacle:1,qty_single_gang_plastic_box:2");
  assert.equal(s.others.map((o) => o.name + ":" + o.qty).join("|"), "CH 20amp breaker:3");
  const text = w.__materialApp.textLines(s).join("\n");
  assert.match(text, /CH 20amp breaker/);
  // Materials tab shows the same quantities.
  click(w, '.apptab[data-tab="materials"]');
  assert.equal(w.document.getElementById("qty_single_gang_plastic_box").value, "2");
  // Send uses the same pipeline.
  // jsPDF is not loaded in this harness, so check the Send button is the shared Materials one and the saved draft holds the quick entries.
  assert.equal(w.document.getElementById("material_bar").hidden, false);
  w.__materialApp.flushSave();
  const stored = JSON.stringify(w.__materialApp.readStore());
  assert.match(stored, /qty_single_gang_plastic_box/);
  assert.match(stored, /CH 20amp breaker/);
  assert.match(stored, /304 Way Ave/);
});

maybe("the quick list follows the server catalog, and Materials changes show on the quick rows", async () => {
  const custom = JSON.parse(JSON.stringify(catalog));
  custom.version = "20270101z";
  custom.quickTm = ["qty_tr_gfci_receptacle", "qty_stack_its_cable_stackers"];
  delete custom.quickTmSections; // a flat server list (no sections) still works
  const { w } = await boot(routes({ "/api/catalog": () => ({ status: 200, ok: true, catalog: custom }) }));
  click(w, '.apptab[data-tab="quicktm"]');
  await settle(20);
  let rows = [...w.document.querySelectorAll("#quick_items .row[data-quick-id]")].map((r) => r.getAttribute("data-quick-id"));
  assert.equal(rows.join(","), "qty_tr_gfci_receptacle,qty_stack_its_cable_stackers");
  click(w, '.apptab[data-tab="materials"]');
  click(w, '#cats .row[data-id="qty_tr_gfci_receptacle"] button.plus');
  click(w, '.apptab[data-tab="quicktm"]');
  assert.equal(w.document.getElementById("quick_qty_tr_gfci_receptacle").value, "1");
});

const tick = (w, id) => { const n = w.document.getElementById(id); assert.ok(n, "missing #" + id); n.click(); return n; };
async function openTimecards(w) {
  click(w, '.apptab[data-tab="timecards"]');
  await settle();
  if (w.document.getElementById("privacy_ok")) { tick(w, "privacy_ok"); await settle(); }
}
function mockGeo(w, fix) {
  const geo = { calls: 0, getCurrentPosition(ok, fail) { geo.calls += 1; if (fix.error) fail(fix.error); else ok({ coords: { latitude: fix.lat, longitude: fix.lng, accuracy: fix.acc == null ? 10 : fix.acc } }); } };
  Object.defineProperty(w.navigator, "geolocation", { value: geo, configurable: true });
  return geo;
}
const PINS = { status: 200, ok: true, jobs: [
  { jobId: "job_a", address: "304 Way Ave, Kirkwood, MO 63122", latitude: 38.5800, longitude: -90.4100 },
  { jobId: "job_b", address: "910 Poinsetta", latitude: 38.6500, longitude: -90.3000 }
] };

maybe("timecards: clock in with the job picker, clock out, and confirm the day", async () => {
  const { w, bodies } = await boot(routes({ "/api/timecards/confirm": () => ({ status: 200, ok: true, acknowledged: true }) }));
  await openTimecards(w);
  assert.match(w.document.getElementById("tc_punch").textContent, /CLOCK IN/);
  tick(w, "tc_punch");
  await settle();
  assert.ok(w.document.getElementById("tc_pick_go"), "job picker opens when location suggestions are off");
  const pick = w.document.querySelector('[data-pick-job="304 Way Ave, Kirkwood, MO 63122"]');
  if (pick) pick.click(); else input(w, "#tc_pick_text", "304 Way Ave, Kirkwood, MO 63122");
  tick(w, "tc_pick_go");
  await settle();
  assert.match(w.document.getElementById("tc_punch").textContent, /CLOCK OUT/);
  assert.match(w.document.getElementById("timecards_panel").textContent, /304 Way Ave/);
  tick(w, "tc_punch");
  await settle(20);
  assert.ok(w.document.getElementById("tc_out_yes"), "clock out asks to confirm");
  tick(w, "tc_out_yes");
  await settle();
  assert.match(w.document.getElementById("tc_punch").textContent, /CLOCK IN/);
  const confirm = w.document.getElementById("tc_confirm");
  assert.equal(confirm.disabled, false, "day can be confirmed after clock out");
  confirm.click();
  await settle();
  const sent = bodies.find((b) => b.path === "/api/timecards/confirm");
  assert.ok(sent, "confirm sends the day to the server");
  assert.ok((sent.entries || []).some((row) => /304 Way/.test(row.jobLabel || "")), "confirmed entries carry the job");
  assert.match(w.document.getElementById("tc_confirm").textContent, /Day confirmed/);
});

maybe("timecards: GPS at clock-in suggests the saved job spot and clocks in there", async () => {
  const { w } = await boot(routes({ "/api/jobs/locate": () => PINS }));
  await openTimecards(w);
  const more = w.document.getElementById("tc_more");
  if (more) more.open = true;
  const opt = w.document.getElementById("tc_optin");
  assert.ok(opt, "location opt-in checkbox");
  opt.checked = true;
  opt.dispatchEvent(new w.Event("change", { bubbles: true }));
  await settle();
  const geo = mockGeo(w, { lat: 38.58005, lng: -90.41002 });
  tick(w, "tc_punch");
  await settle(150);
  assert.ok(geo.calls >= 1, "clock-in reads the location when opted in");
  assert.equal(w.document.getElementById("tc_pick_go"), null, "no picker when a spot matches");
  assert.match(w.document.getElementById("tc_punch").textContent, /CLOCK OUT/);
  assert.match(w.document.getElementById("timecards_panel").textContent, /304 Way Ave/);
  // Job addresses card prefills from the clock-in job.
  const addr = w.document.querySelector('[data-dj-addr="0"]');
  assert.match(addr.value, /304 Way Ave/, "Job addresses card prefills from the punch: " + addr.value);
});

maybe("timecards: GPS with no nearby spot falls back to the job picker", async () => {
  const { w } = await boot(routes({ "/api/jobs/locate": () => PINS }));
  await openTimecards(w);
  const opt = w.document.getElementById("tc_optin");
  opt.checked = true;
  opt.dispatchEvent(new w.Event("change", { bubbles: true }));
  await settle();
  mockGeo(w, { lat: 39.2, lng: -91.0 });
  tick(w, "tc_punch");
  await settle(150);
  assert.ok(w.document.getElementById("tc_pick_go"), "picker opens when nothing matches");
  // console.log("GPSDBG", w.document.getElementById("tc_msg") && w.document.getElementById("tc_msg").textContent, !!w.document.getElementById("tc_pick_go"), w.document.getElementById("tc_punch") && w.document.getElementById("tc_punch").textContent);
});

maybe("timecards: a split day saves each job address and hours to DayJobs", async () => {
  const { w, bodies } = await boot(routes({ "/api/timecards/day-jobs": () => ({ status: 202, acknowledged: true, saved: 2 }), "/api/timecards/confirm": () => ({ status: 200, ok: true, acknowledged: true }) }));
  await openTimecards(w);
  tick(w, "tc_punch"); await settle();
  input(w, "#tc_pick_text", "304 Way Ave, Kirkwood, MO 63122");
  tick(w, "tc_pick_go"); await settle();
  tick(w, "tc_punch"); await settle(20);
  tick(w, "tc_out_yes"); await settle();
  tick(w, "tc_punch"); await settle();
  input(w, "#tc_pick_text", "910 Poinsetta");
  tick(w, "tc_pick_go"); await settle();
  tick(w, "tc_punch"); await settle(20);
  tick(w, "tc_out_yes"); await settle();
  const rows = [...w.document.querySelectorAll("[data-dj-addr]")].map((n) => n.value);
  assert.equal(rows.join("|"), "304 Way Ave, Kirkwood, MO 63122|910 Poinsetta", "both punched jobs prefill");
  input(w, '[data-dj-hours="0"]', "5");
  input(w, '[data-dj-hours="1"]', "3");
  tick(w, "tc_dj_save");
  await settle();
  const saved = bodies.find((b) => b.path === "/api/timecards/day-jobs");
  assert.ok(saved);
  assert.equal(saved.dayJobs.map((r) => r.address + ":" + r.hours).join("|"), "304 Way Ave, Kirkwood, MO 63122:5|910 Poinsetta:3");
  tick(w, "tc_confirm");
  await settle();
  const conf = bodies.find((b) => b.path === "/api/timecards/confirm");
  assert.ok(conf);
  assert.equal((conf.dayJobs || []).length, 2, "confirm carries the split");
});

maybe("File away removes the job from the active list on tap, before the server answers", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let filed = false;
  const { w } = await boot(routes({
    "/api/jobs/file": async () => { await gate; filed = true; return { status: 200, ok: true, folderMoved: true }; },
    "/api/jobs": () => ({ status: 200, jobs: filed ? [Object.assign({}, JOBS[0], { status: "filed" }), JOBS[1]] : JOBS, canEdit: true })
  }));
  click(w, '.apptab[data-tab="scope"]');
  await settle();
  w.confirm = () => true;
  const btn = w.document.querySelector('[data-file-job="job_a"]');
  assert.ok(btn, "File away button");
  btn.click();
  await settle(20);
  // console.log("FILEDBG", JSON.stringify([...w.document.querySelectorAll('[data-job-row]')].map(r=>r.outerHTML.slice(0,300))));
  assert.equal(w.document.querySelector('[data-file-job="job_a"]'), null, "row left the active list while the server call is still running");
  assert.match(w.document.getElementById("app_toast").textContent, /Filing…/);
  release();
  await settle();
  assert.equal(w.document.querySelector('[data-file-job="job_a"]'), null);
  assert.ok(w.document.querySelector('[data-restore-job="job_a"]'), "filed job is under Filed");
});

maybe("File away puts the job back with a red error when the server refuses", async () => {
  const { w } = await boot(routes({ "/api/jobs/file": () => ({ status: 500, error: "server-error" }) }));
  click(w, '.apptab[data-tab="scope"]');
  await settle();
  w.confirm = () => true;
  w.document.querySelector('[data-file-job="job_a"]').click();
  await settle();
  assert.ok(w.document.querySelector('[data-scope-job="job_a"]'), "job is back on the active list");
  const err = w.document.querySelector('[data-job-row="job_a"] .re-row-error');
  assert.ok(err, "red error on the row");
  assert.match(err.textContent, /Could not file this job/);
});

maybe("Quick T&M shows Rough then Trim with section headers, in material order", async () => {
  const { w } = await boot(routes());
  click(w, '.apptab[data-tab="quicktm"]');
  await settle(20);
  const seq = [...w.document.querySelectorAll("#quick_items > *")].map((n) =>
    n.hasAttribute("data-quick-part") ? "[" + n.textContent + "]" : n.hasAttribute("data-quick-section") ? n.textContent : n.getAttribute("data-quick-id"));
  const want = [];
  let part = "";
  for (const s of catalog.quickTmSections) {
    if (s.part !== part) { want.push("[" + s.part + "]"); part = s.part; }
    want.push(s.title, ...s.items);
  }
  assert.equal(seq.join(","), want.join(","));
  assert.equal([...w.document.querySelectorAll("#quick_items .quick-part")].map((n) => n.textContent).join(","), "Rough,Trim");
  assert.equal([...w.document.querySelectorAll("#quick_items [data-quick-section]")].map((n) => n.textContent).join(","), "Boxes,Cans,Wire,Supplies,Fans,Devices,Plates,Lights,Smoke/CO");
  const rows = [...w.document.querySelectorAll("#quick_items .row[data-quick-id]")].map((r) => r.getAttribute("data-quick-id"));
  assert.equal(rows.length, 34);
  assert.equal(rows.join(","), catalog.quickTmSections.flatMap((s) => s.items).join(","));
});

maybe("server catalog sections change the Quick T&M grouping", async () => {
  const custom = JSON.parse(JSON.stringify(catalog));
  custom.version = "20270101z";
  custom.quickTmSections = [
    { part: "Rough", title: "Wire", items: ["qty_12_2_romex", "qty_14_2_romex"] },
    { part: "Trim", title: "Devices", items: ["qty_tr_gfci_receptacle"] },
  ];
  const { w } = await boot(routes({ "/api/catalog": () => ({ status: 200, ok: true, catalog: custom }) }));
  click(w, '.apptab[data-tab="quicktm"]');
  await settle(20);
  const seq = [...w.document.querySelectorAll("#quick_items > *")].map((n) =>
    n.hasAttribute("data-quick-part") || n.hasAttribute("data-quick-section") ? n.textContent : n.getAttribute("data-quick-id"));
  assert.equal(seq.join(","), "Rough,Wire,qty_12_2_romex,qty_14_2_romex,Trim,Devices,qty_tr_gfci_receptacle");
});
