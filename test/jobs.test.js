import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { materialPayload } from "../js/device-config.js";
import { jobIdForLabel } from "../js/ids.js";
import { emptyJobBook, jobsForMaterials, mergeServerJobs, publicJob, rememberJob } from "../js/jobs.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("the materials form picks a shared job and can mark a list as trim", () => {
  assert.match(html, /<select id="h_address"/);
  assert.match(html, /id="h_list_kind"/);
  assert.match(html, /Trim \(return visit\)/);
  assert.equal(/<input[^>]*id="h_address"/.test(html), false);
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
});

test("server jobs replace the same id and the materials picker uses that list", () => {
  const local = rememberJob(emptyJobBook(), "123 Main St").book;
  const typed = rememberJob(local, "Shop").book;
  const server = [{
    jobId: jobIdForLabel("123 Main St"),
    address: "123 Main Street",
    client: "BluSky",
    projectManager: "Sam",
    status: "active"
  }, {
    jobId: "job_old",
    address: "Old Place",
    status: "archived"
  }];
  const merged = mergeServerJobs(typed, server);
  assert.equal(merged.jobs.length, 2);
  const renamed = merged.jobs.find((job) => job.jobId === server[0].jobId);
  assert.equal(renamed.jobLabel, "123 Main Street");
  assert.equal(renamed.client, "BluSky");
  assert.equal(renamed.projectManager, "Sam");
  assert.equal(renamed.source, "server");
  assert.equal(merged.jobs.some((job) => job.jobLabel === "Shop"), true);
  assert.equal(merged.jobs.some((job) => job.jobLabel === "Old Place"), false);
  assert.deepEqual(jobsForMaterials(merged).map((job) => job.jobLabel), ["123 Main Street"]);
  assert.deepEqual(jobsForMaterials(merged, []).map((job) => job.jobId), []);
  assert.equal(jobsForMaterials(typed).length, 2);
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", latitude: 38 }).latitude, undefined);
  assert.equal(publicJob({ jobId: "job_x", jobLabel: "1 Oak", status: "archived" }).status, "archived");
});
