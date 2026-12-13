import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NOT_AVAILABLE, TASKS_ROUTE, loadProposalTasks, proposalTasksHtml, shapeTasks } from "../js/proposal-tasks.js";

const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FILE = { id: "ITEM123456", name: "PN0226.pdf" };
const GOOD = {
  ok: true,
  status: 200,
  data: {
    status: 200, ok: true, number: "PN0226", title: "", address: "", jobAddress: "1201 Rushmore, Sikeston, MO 63801",
    tasks: [{ n: 1, title: "", text: "Wire, supply, and install 7 additional 5in Halo can lights." }, { n: 2, title: "Under cabinet", text: "Install 12v LED tape lighting in the kitchen." }]
  }
};
const MONEY = /\$|dollar|\d\/100/i;

test("a proposal asks the server for its task list only, and shows number, address and numbered tasks", async () => {
  const calls = [];
  const result = await loadProposalTasks({ callBackend: async (path, body) => { calls.push({ path, body }); return GOOD; } }, FILE, "job_rush", "1201 Rushmore, Sikeston, MO 63801");
  assert.deepEqual(calls, [{ path: "/api/jobs/proposal-tasks", body: { id: "ITEM123456", jobId: "job_rush" } }]);
  assert.equal(TASKS_ROUTE, "/api/jobs/proposal-tasks");
  assert.equal(result.ok, true);
  assert.equal(result.view.number, "PN0226");
  assert.equal(result.view.address, "1201 Rushmore, Sikeston, MO 63801");
  assert.equal(result.view.tasks.length, 2);
  const html = proposalTasksHtml({ file: FILE, result }, esc);
  assert.match(html, /Proposal PN0226/);
  assert.match(html, /1201 Rushmore, Sikeston, MO 63801/);
  assert.match(html, /<b>1\.<\/b> Wire, supply, and install 7 additional/);
  assert.match(html, /2\. Under cabinet/);
  assert.match(html, /Wire, supply, and install 7 additional 5in Halo can lights\./);
  assert.match(html, /Tasks only\. No prices\./);
  assert.match(html, /id="proposal_back"/);
  assert.equal(/<a |href=|<iframe|<embed|<object|window\.open|data-open-file/.test(html), false, "no link, viewer or file button on the tasks screen");
});

test("every failure says the task list is not available, and none of them reaches for the PDF", async () => {
  let pdfCalls = 0;
  const run = (remote) => loadProposalTasks({ callBackend: async (path) => { if (path !== TASKS_ROUTE) pdfCalls += 1; return remote; } }, FILE, "job_rush", "");
  const unavailable = await run({ ok: true, status: 200, data: { status: 200, ok: false, reason: "not-available", number: "PN0226" } });
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.message, NOT_AVAILABLE);
  assert.equal(NOT_AVAILABLE, "Task list not available for this proposal");
  const oldServer = await run({ ok: false, status: 404, data: { status: 404, error: "not-found" } });
  assert.match(oldServer.message, /^Task list not available for this proposal\. The server update is not installed yet\. Tell Joe\.$/);
  assert.equal(oldServer.retry, undefined);
  const flaky = await run({ ok: false, status: 502, data: { error: "file-unavailable", code: "content-500" } });
  assert.equal(flaky.retry, true);
  assert.match(flaky.message, /Task list not available for this proposal\. The server could not read it just now/);
  assert.match(flaky.message, /\(code content-500\)/);
  const refused = await run({ ok: false, status: 403, data: { error: "outside-job-files" } });
  assert.equal(refused.message, NOT_AVAILABLE + ".");
  const offline = await loadProposalTasks({ callBackend: async () => { throw new Error("offline"); } }, FILE, "j", "");
  assert.equal(offline.retry, true);
  assert.match(offline.message, /No signal/);
  assert.equal((await loadProposalTasks({ callBackend: async () => null }, FILE, "j", "")).retry, true);
  assert.equal((await loadProposalTasks({ callBackend: async () => ({ ok: false, reason: "not-configured" }) }, FILE, "j", "")).ok, false);
  assert.equal((await loadProposalTasks({ callBackend: async () => ({ signedOut: true, status: 401, data: { error: "unauthenticated" } }) }, FILE, "j", "")).signedOut, true);
  assert.equal((await loadProposalTasks({ callBackend: async () => { throw new Error("x"); } }, { name: "x.pdf" }, "j", "")).message, NOT_AVAILABLE);
  assert.equal(pdfCalls, 0);
  const html = proposalTasksHtml({ file: FILE, result: unavailable }, esc);
  assert.match(html, /Task list not available for this proposal/);
  assert.match(html, /Proposal PN0226/);
  assert.equal(/data-proposal-retry/.test(html), false);
  assert.match(proposalTasksHtml({ file: FILE, result: flaky }, esc), /data-proposal-retry/);
});

test("an answer that carries any price is refused on the phone as well", async () => {
  const bad = (text, title) => ({ ok: true, status: 200, data: { ok: true, number: "PN1", tasks: [{ title: title || "", text }] } });
  for (const remote of [bad("Install the panel for $2,575.00."), bad("Two thousand dollars."), bad("Five hundred and 00/100"), bad("Fine", "Panel $50"), bad("Total 1,950.00")]) {
    const result = await loadProposalTasks({ callBackend: async () => remote }, FILE, "j", "");
    assert.equal(result.ok, false, JSON.stringify(remote));
    assert.equal(result.message, NOT_AVAILABLE);
  }
  assert.equal(shapeTasks({ ok: true, tasks: [] }, FILE, ""), null);
  assert.equal(shapeTasks({ ok: true, tasks: [null, 5, { title: "", text: "" }] }, FILE, ""), null);
  assert.equal(shapeTasks({ ok: false, tasks: [{ text: "x" }] }, FILE, ""), null);
  const view = shapeTasks({ ok: true, tasks: [{ title: "  A  ", text: "Run 50 ft of 12/2 cable.\n  Test it." }] }, { name: "JR12726 - Blue Heron.pdf" }, "");
  assert.equal(view.number, "JR12726");
  assert.equal(view.tasks[0].text, "Run 50 ft of 12/2 cable. Test it.");
  assert.equal(MONEY.test(JSON.stringify(view)), false);
});

test("text from the server is escaped, never inserted as markup", () => {
  const html = proposalTasksHtml({ file: FILE, result: { ok: true, view: { number: "PN1", title: "", address: "<b>x</b>", tasks: [{ n: 1, title: "<img src=x onerror=alert(1)>", text: "a < b & c" }] } } }, esc);
  assert.equal(html.includes("<img"), false);
  assert.equal(html.includes("<b>x</b>"), false);
  assert.match(html, /a &lt; b &amp; c/);
});

test("the app has no way left to open a priced proposal, and 1.10.13 ships the new screen", () => {
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /data-open-proposal/);
  assert.match(ui, /files\.map\(\(file\) => proposalButtonHtml\(file\)\)/);
  assert.equal(/files\.map\(\(file\) => fileButtonHtml\(file\)\)/.test(ui), false, "proposal buttons are not file buttons");
  assert.equal(/proposal-file/.test(ui), false);
  const tasksModule = readFileSync(new URL("../js/proposal-tasks.js", import.meta.url), "utf8");
  assert.equal(/proposal-file|openJobFile|window\.open|href=/.test(tasksModule.replace(/\/\*[\s\S]*?\*\//, "")), false);
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(sw, /\.\/js\/proposal-tasks\.js/);
  const gradle = readFileSync(new URL("../native/android/app/build.gradle", import.meta.url), "utf8");
  assert.match(gradle, /versionCode 30/);
  assert.match(gradle, /versionName "1\.10\.13"/);
});
