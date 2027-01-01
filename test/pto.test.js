import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarFailureText, cancelPtoRequest, defaultPtoPolicy, forgetEmployeeSession, groupPtoBlocks, normalizePtoDate, ptoRangeDays, ptoScreenPlan, schedulePtoRange, schedulePtoRequest, summarizePto } from "../js/pto.js";

const jarredPolicy = { configured: true, allowanceHours: 120, holidayHours: 56, renewalDate: "2025-10-27" };

test("pto math uses the October 27 anniversary and rolls the year that day", () => {
  const missing = summarizePto([], defaultPtoPolicy(), "2026-11-19");
  assert.equal(missing.configured, false);
  assert.equal(missing.renewalDate, "");
  assert.equal(missing.usedHours, null);
  assert.equal(missing.remainingHours, null);
  assert.equal(missing.renewalPlaceholder, "PTO not set up yet, ask Joe");

  const open = summarizePto([], jarredPolicy, "2026-11-19");
  assert.equal(open.allowanceHours, 120);
  assert.equal(open.allowanceDays, 15);
  assert.equal(open.holidayHours, 56);
  assert.equal(open.renewalDate, "2025-10-27");
  assert.equal(open.yearStart, "2026-10-27");
  assert.equal(open.yearEnd, "2027-10-27");
  assert.equal(open.usedHours, 0);
  assert.equal(open.remainingHours, 120);
  assert.equal(open.remainingDays, 15);

  const other = summarizePto([], { configured: true, allowanceHours: 40, holidayHours: 0, renewalDate: "2024-06-01" }, "2026-11-19");
  assert.equal(other.allowanceHours, 40);
  assert.equal(other.renewalDate, "2024-06-01");
  assert.equal(other.yearStart, "2026-06-01");
  assert.notEqual(other.renewalDate, open.renewalDate);

  const before = summarizePto([
    { requestId: "edge", date: "2026-10-26", hours: 8, status: "scheduled" }
  ], jarredPolicy, "2026-10-26");
  assert.equal(before.yearStart, "2025-10-27");
  assert.equal(before.yearEnd, "2026-10-27");
  assert.equal(before.usedHours, 8);
  assert.equal(before.remainingHours, 112);

  const rolled = summarizePto([
    { requestId: "edge", date: "2026-10-26", hours: 8, status: "scheduled" },
    { requestId: "next", date: "2026-10-27", hours: 4, status: "scheduled" }
  ], jarredPolicy, "2026-10-27");
  assert.equal(rolled.yearStart, "2026-10-27");
  assert.equal(rolled.yearEnd, "2027-10-27");
  assert.equal(rolled.usedHours, 4);
  assert.equal(rolled.remainingHours, 116);

  const policy = { allowanceHours: 120, holidayHours: 56, renewalDate: "2026-01-15" };
  const requests = [
    { requestId: "a", date: "2026-04-02", hours: 8, status: "scheduled" },
    { requestId: "b", date: "2026-05-04", hours: 4, status: "scheduled" },
    { requestId: "c", date: "2026-06-01", hours: 8, status: "cancelled" }
  ];
  const summary = summarizePto(requests, policy, "2026-06-15");
  assert.equal(summary.usedHours, 12);
  assert.equal(summary.remainingHours, 108);
  assert.equal(summary.remainingDays, 13.5);
  assert.equal(summary.holidayHours, 56);
  assert.equal(summary.yearStart, "2026-01-15");
});

test("scheduling and cancelling stays on the phone until it syncs", () => {
  const created = schedulePtoRequest([], { date: "2026-04-02", hours: 8 }, "2026-03-10");
  assert.equal(created.ok, true);
  assert.equal(created.request.syncStatus, "saved-on-phone");
  assert.equal(created.request.status, "pending");
  assert.equal(created.request.kind, "vacation");
  const holiday = schedulePtoRequest([], { date: "2026-04-20", hours: 8, kind: "holiday" }, "2026-03-10");
  assert.equal(holiday.request.kind, "holiday");
  const pools = summarizePto([
    { requestId: "v", date: "2026-04-10", hours: 8, status: "scheduled", kind: "vacation" },
    { requestId: "h", date: "2026-04-11", hours: 8, status: "scheduled", kind: "holiday" },
    { requestId: "w", date: "2026-04-12", hours: 8, status: "pending", kind: "holiday" }
  ], jarredPolicy, "2026-04-01");
  assert.equal(pools.usedHours, 8);
  assert.equal(pools.holidayUsedHours, 8);
  assert.equal(pools.holidayRemainingHours, 48);
  assert.equal(calendarFailureText("calendar-not-shared").includes("Make changes to events"), true);
  assert.equal(calendarFailureText("calendar-id-missing").includes("JOB_CALENDAR_ID"), true);
  const duplicate = schedulePtoRequest(created.requests, { date: "2026-04-02", hours: 4 }, "2026-03-10");
  assert.equal(duplicate.ok, false);
  const past = schedulePtoRequest(created.requests, { date: "2026-03-01", hours: 8 }, "2026-03-10");
  assert.equal(past.reason, "past-date");
  const partial = schedulePtoRequest(created.requests, { date: "2026-04-03", hours: 4 }, "2026-03-10");
  assert.equal(partial.ok, true);
  const cancelled = cancelPtoRequest(partial.requests, created.request.requestId, "2026-03-10");
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.request.status, "cancelled");
  assert.equal(cancelled.request.syncStatus, "saved-on-phone");
  const kept = summarizePto(cancelled.requests.concat([
    { requestId: "booked", date: "2026-04-10", hours: 8, status: "scheduled" },
    { requestId: "wait", date: "2026-04-11", hours: 8, status: "pending" },
    { requestId: "no", date: "2026-04-12", hours: 8, status: "denied" }
  ]), { allowanceHours: 120, holidayHours: 56, renewalDate: "2026-01-15", renewalDateSet: true }, "2026-04-01");
  assert.equal(kept.usedHours, 8);
  const tooLate = cancelPtoRequest(partial.requests, partial.request.requestId, "2026-04-04");
  assert.equal(tooLate.reason, "past-date");
  const cleared = forgetEmployeeSession({ entries: [{ id: 1 }], confirmations: [{}], queue: [{}], audit: [{}], ptoRequests: [{}], ptoPolicy: jarredPolicy });
  assert.deepEqual(cleared.entries, []);
  assert.deepEqual(cleared.ptoRequests, []);
  assert.equal(cleared.ptoPolicy.configured, false);
});

test("an owner with no PTO allowance still gets the approve and crew cards", () => {
  const owner = ptoScreenPlan(false, true);
  assert.equal(owner.showWarning, false);
  assert.equal(owner.showOwnerCards, true);
  assert.equal(owner.showOwnBalance, false);
  assert.equal(owner.showNoAllowance, true);
  const crew = ptoScreenPlan(false, false);
  assert.equal(crew.showWarning, true);
  assert.equal(crew.showOwnerCards, false);
  const configuredOwner = ptoScreenPlan(true, true);
  assert.equal(configuredOwner.showOwnBalance, true);
  assert.equal(configuredOwner.showOwnerCards, true);
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  const screen = ui.slice(ui.indexOf("function ptoScreen()"), ui.indexOf("function normalizePolicySafe"));
  assert.match(screen, /ptoScreenPlan/);
  assert.match(screen, /You don't have a PTO allowance/);
  assert.equal(screen.indexOf("ownerCards + `<section class=\"card\"><h2>PTO for this year") >= 0, true);
  assert.match(ui, /Still read \/api\/pto/);
  assert.match(ui, /paintPtoBadge/);
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /data-tab="pto"/);
});

test("a date range skips weekends and stays one block the crew can cancel", () => {
  assert.deepEqual(ptoRangeDays("2027-01-11", "2027-01-15", true), ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"]);
  assert.deepEqual(ptoRangeDays("2027-01-15", "2027-01-18", true), ["2027-01-15", "2027-01-18"]);
  assert.equal(normalizePtoDate("Thu Jan 14 2027 00:00:00 GMT-0600 (Central Standard Time)"), "2027-01-14");
  const made = schedulePtoRange([], { start: "2027-01-11", end: "2027-01-15", hours: 8, kind: "vacation", skipWeekends: true }, "2027-01-01");
  assert.equal(made.ok, true);
  assert.equal(made.requestsMade.length, 5);
  assert.equal(new Set(made.requestsMade.map((row) => row.groupId)).size, 1);
  assert.equal(new Set(made.requestsMade.map((row) => row.requestId)).size, 5);
  const blocks = groupPtoBlocks(made.requests);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].rows.length, 5);
  const cancelled = cancelPtoRequest(made.requests, made.requestsMade[0].requestId, "2027-01-13", made.groupId);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.requests.filter((row) => row.status === "cancelled").map((row) => row.date).join(","), "2027-01-13,2027-01-14,2027-01-15");
  assert.equal(cancelled.requests.filter((row) => row.status === "pending").map((row) => row.date).join(","), "2027-01-11,2027-01-12");
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /id="pto_start"/);
  assert.match(ui, /Skip Sat\/Sun/);
  assert.match(ui, /groupId: groupId/);
});
