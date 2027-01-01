import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { materialPayload } from "../js/device-config.js";
import { jobIdForLabel } from "../js/ids.js";
import { contractorSectionName, emptyJobBook, groupJobsByContractor, jobDetailNote, jobsForMaterials, matchingJobs, mergeServerJobs, publicJob, rememberJob, serverFailure, telHref } from "../js/jobs.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("the materials form picks a shared job and can mark a list as trim", () => {
  assert.match(html, /<input[^>]*id="h_address"/);
  assert.match(html, /id="h_contractor"/);
  assert.match(html, /id="h_job_pick"/);
  assert.match(html, /id="h_list_kind"/);
  assert.match(html, /Trim \(return visit\)/);
  assert.match(html, /Job Address: " \+ s\.address/);
  assert.match(html, /Contractor: " \+ s\.contractor/);
  assert.match(html, /listId: activeId/);
  assert.match(html, /listKind: listKind\(\)/);
  const payload = materialPayload({
    id: "L9",
    jobId: "job_abc",
    address: "123 Main St",
    listKind: "trim",
    groups: [{ items: [{ name: "Plate", qty: 4, unit: "ea" }] }]
  });
  assert.equal(payload.listId, "L9");
  assert.equal(payload.jobId, "job_abc");
  assert.equal(payload.listKind, "trim");
  assert.equal(payload.address, "123 Main St");
  assert.equal(materialPayload({ id: "L1", address: "1 Oak" }).listKind, "materials");
  assert.equal(materialPayload({ id: "L2", listKind: "tm", address: "1 Oak" }).listKind, "tm");
  assert.match(html, /T&amp;M \(to bill\)/);
  assert.match(html, />Jobs</);
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /Lock box code/);
  assert.match(ui, /job_detail_save/);
  assert.match(ui, /telHref/);
});

test("server jobs replace the same id and the materials picker uses that list", () => {
  const local = rememberJob(emptyJobBook(), "123 Main St").book;
  const typed = rememberJob(local, "Shop").book;
  const server = [{
    jobId: jobIdForLabel("123 Main St"),
    address: "123 Main Street",
    client: "BluSky",
    projectManager: "Sam",
    pmPhone: "314-555-0100",
    customerName: "Mary",
    customerPhone: "314-555-0199",
    lockboxCode: "2468",
    status: "active"
  }, {
    jobId: "job_old",
    address: "Old Place",
    status: "archived"
  }];
  const merged = mergeServerJobs(typed, server);
  assert.equal(merged.jobs.length, 3);
  assert.equal(merged.jobs.some((job) => job.jobId === "job_old" && job.status === "archived"), true);
  const renamed = merged.jobs.find((job) => job.jobId === server[0].jobId);
  assert.equal(renamed.jobLabel, "123 Main Street");
  assert.equal(renamed.client, "BluSky");
  assert.equal(renamed.projectManager, "Sam");
  assert.equal(renamed.pmPhone, "314-555-0100");
  assert.equal(renamed.customerName, "Mary");
  assert.equal(renamed.customerPhone, "314-555-0199");
  assert.equal(renamed.lockboxCode, "2468");
  assert.equal(telHref("314-555-0199"), "tel:3145550199");
  assert.equal(telHref("call Mary"), "");
  assert.equal(renamed.source, "server");
  assert.equal(merged.jobs.some((job) => job.jobLabel === "Shop"), true);
  assert.equal(merged.jobs.some((job) => job.jobLabel === "Old Place"), true);
  assert.deepEqual(jobsForMaterials(merged).map((job) => job.jobLabel), ["123 Main Street"]);
  assert.deepEqual(jobsForMaterials(merged, []).map((job) => job.jobId), []);
  assert.equal(jobsForMaterials(typed).length, 2);
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", latitude: 38 }).latitude, undefined);
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", status: "archived" }).status, "archived");
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", status: "filed" }).status, "filed");
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", status: "proposal" }).status, "proposal");
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", status: "archived" }).status, "archived");
});
test("jobs group by contractor folder and filed jobs stay out of the materials picker", () => {
  const rows = [];
  for (let i = 0; i < 12; i++) {
    rows.push({ jobId: "job_" + i, jobLabel: i + " Oak St", client: "BluSky Restoration", status: "active", source: "server" });
  }
  rows.push({ jobId: "job_home", jobLabel: "9 Pine St", client: "", status: "active", source: "server" });
  rows.push({ jobId: "job_done", jobLabel: "3 Elm St", client: "BluSky Restoration", status: "filed", source: "server" });
  rows.push({ jobId: "job_bid", jobLabel: "4 Oak St", client: "BluSky Restoration", status: "proposal", proposalNumber: "JR10001", source: "server" });
  const groups = groupJobsByContractor(rows);
  const blu = groups.find((group) => group.folder === "BluSky Restoration");
  assert.equal(blu.active.length, 12);
  assert.equal(blu.proposals.length, 1);
  assert.equal(blu.filed.length, 1);
  assert.equal(groups.find((group) => group.folder === "Homeowners").active.length, 1);
  const book = { jobs: rows };
  assert.equal(jobsForMaterials(book).some((job) => job.jobId === "job_done"), false);
  assert.equal(jobsForMaterials(book).length, 13);
});

test("contractor name variants group together and Homeowners stays last", () => {
  assert.equal(contractorSectionName("Blue Sky"), "BluSky Restoration");
  assert.equal(contractorSectionName("BluSky"), "BluSky Restoration");
  assert.equal(contractorSectionName("Scout Roe"), "Scout-Roe Construction");
  assert.equal(contractorSectionName("Scout-Roe Construction"), "Scout-Roe Construction");
  assert.equal(contractorSectionName("Collison"), "Collison Contracting");
  assert.equal(contractorSectionName(""), "Homeowners");
  assert.equal(contractorSectionName("home owner"), "Homeowners");
  assert.equal(contractorSectionName("414 Doral Dr"), "Other");
  const groups = groupJobsByContractor([
    { jobId: "a", jobLabel: "1 Oak", client: "Blue Sky", status: "active" },
    { jobId: "b", jobLabel: "2 Pine", client: "BluSky Restoration", status: "active" },
    { jobId: "c", jobLabel: "3 Elm", client: "", status: "active" },
    { jobId: "d", jobLabel: "4 Ash", client: "Collison", status: "archived" }
  ]);
  assert.deepEqual(groups.map((group) => group.folder), ["BluSky Restoration", "Collison Contracting", "Homeowners"]);
  assert.equal(groups[0].active.length, 2);
  assert.equal(groups[1].filed.length, 1);
});

test("both File away buttons use the file route and the job page has no Archive button", () => {
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /data-file-job=/);
  assert.match(ui, /File this job away\? Its folder moves to/);
  assert.match(ui, /\/api\/jobs\/file/);
  assert.equal(ui.includes('data-archive-job="'), false);
  assert.match(ui, /folderMoved === false/);
});

test("a failed or unreadable server answer is named, not shown as an empty job", () => {
  assert.equal(serverFailure({ ok: true, status: 200, data: { status: 200, lists: [] } }), "");
  assert.equal(serverFailure({ ok: false, status: 502, data: { error: "server-error", status: 502 } }), "server-error");
  assert.equal(serverFailure({ ok: false, status: 500, data: {} }), "status 500");
  assert.equal(serverFailure({ ok: true, status: 200, data: {} }), "unreadable answer");
  assert.equal(serverFailure({ ok: true, status: 200 }), "unreadable answer");
  assert.equal(serverFailure(null), "no answer");
  assert.equal(jobDetailNote({ lists: "", files: "" }), "");
  assert.match(jobDetailNote({ lists: "server-error", files: "" }), /Could not load the saved lists \(server-error\)\. Tap the job again to retry\./);
  assert.match(jobDetailNote({ lists: "x", files: "y" }), /saved lists \(x\) or the proposals \(y\)/);
});

test("tapping a scope job opens its card at once, scrolls to it, and reports failures", () => {
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /pickScopeJob\(button\.getAttribute\("data-scope-job"\)/);
  assert.match(ui, /id="job_detail_card"/);
  assert.match(ui, /Opening this job…/);
  assert.match(ui, /scrollToJobDetail\(\)/);
  assert.match(ui, /Could not open this job: /);
  assert.match(ui, /Could not check this job's scope/);
  assert.match(ui, /if \(mine !== scopeSeq\) return;/);
  assert.equal(/findScopeByJob\(openJobId\)/.test(ui), false);
});

test("a typed address can match a listed job without forcing a pick", () => {
  const jobs = [
    { jobId: "job_doral", jobLabel: "414 Doral Dr", client: "Collison Contracting" },
    { jobId: "job_pool", jobLabel: "Pool House, Town and Country, MO", client: "Collison Contracting" }
  ];
  const hits = matchingJobs(jobs, "414 Doral");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].jobId, "job_doral");
  assert.equal(matchingJobs(jobs, "no such street").length, 0);
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /h_job_pick/);
  assert.match(ui, /list\(\) \{ return jobsForMaterials/);
});
