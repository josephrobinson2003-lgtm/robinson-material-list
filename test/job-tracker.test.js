import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clientChoices, itemsForJob, openCount, trackerJobs } from "../js/job-tracker.js";

const jobs = [
  { jobId: "a", jobLabel: "1 Oak", client: "BluSky", status: "active" },
  { jobId: "b", jobLabel: "2 Pine", client: "Horn", status: "active" },
  { jobId: "c", jobLabel: "3 Elm", client: "BluSky", status: "filed" }
];
const items = [
  { jobId: "a", status: "open", text: "Fire up the AC" },
  { jobId: "a", status: "open", text: "Trim" },
  { jobId: "b", status: "done", text: "Inspect" },
  { jobId: "b", status: "open", text: "Waiting on the panel" }
];

test("tracker lists active jobs by most open items and can filter by client", () => {
  assert.equal(openCount(items, "a"), 2);
  assert.deepEqual(trackerJobs(jobs, items, "").map((job) => job.jobId), ["a", "b"]);
  assert.deepEqual(trackerJobs(jobs, items, "Horn").map((job) => job.jobId), ["b"]);
  assert.deepEqual(clientChoices(jobs), ["BluSky", "Horn"]);
  assert.equal(itemsForJob(items, "a", "open").length, 2);
  assert.equal(trackerJobs(jobs, items, "").some((job) => job.jobId === "c"), false);
});

test("to-dos live on the Jobs tab, and the old Tracker tab is gone", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.equal(html.includes('data-tab="tracker"'), false);
  assert.equal(html.includes('data-tab="photos"'), false);
  assert.match(html, /data-tab="scope"/);
  assert.match(ui, /To-do/);
  assert.match(ui, /\/api\/tracker/);
  assert.match(ui, /Photo for another address/);
});
