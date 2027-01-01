import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import { payWeekContaining, reportWeek } from "../../js/chicago-time.js";
import { jobIdForLabel } from "../../js/ids.js";

function loadLogic() {
  const code = readFileSync(new URL("../apps-script/Logic.js", import.meta.url), "utf8");
  const context = {
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest(_alg, text) {
        return Array.from(crypto.createHash("sha256").update(String(text), "utf8").digest()).map((byte) => (byte > 127 ? byte - 256 : byte));
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  return context;
}

const logic = loadLogic();

function memoryDeps(seed) {
  const data = {
    employees: seed.employees || [],
    timecards: seed.timecards || [],
    materials: seed.materials || [],
    graphCalls: []
  };
  return {
    data,
    employees() { return data.employees; },
    listTimecards() { return data.timecards; },
    saveTimecards(employeeId, dutyDate, rows) {
      data.timecards = data.timecards.filter((row) => !(row.employeeId === employeeId && row.dutyDate === dutyDate)).concat(rows);
    },
    listMaterials() { return data.materials; },
    saveMaterial(row) { data.materials.push(row); },
    graphConfigured() { return !!seed.graph; },
    graphList(path) { data.graphCalls.push(path); return [{ id: "1", name: "sample" }]; },
    graphGet(id, size) { data.graphCalls.push(id + ":" + size); return { id, size }; },
    graphUpload(path, content) {
      if (content === "FAIL") throw new Error("graph-401");
      data.graphCalls.push(path); return { ok: true, id: "item-1", uploadedAt: "2026-11-24T14:00:00Z" };
    }
  };
}

test("token hashes do not keep the plaintext token", () => {
  const added = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456");
  assert.equal(added.ok, true);
  assert.equal(JSON.stringify(added.directory).includes("jarred-token-123456"), false);
  assert.equal(added.directory[0].tokenHash, logic.hashToken("jarred-token-123456"));
  assert.equal(logic.findEmployee(added.directory, "jarred-token-123456").name, "Jarred");
  const revoked = logic.revokeEmployee(added.directory, added.employee.employeeId);
  assert.equal(logic.findEmployee(revoked.directory, "jarred-token-123456"), null);
  assert.equal(logic.publicEmployees(revoked.directory)[0].tokenHash, undefined);
});

test("backend week matches the phone Monday-Saturday week", () => {
  assert.deepEqual(
    { start: logic.payWeekContaining("2026-11-11").weekStart, end: logic.payWeekContaining("2026-11-11").weekEnd },
    { start: payWeekContaining("2026-11-11").weekStart, end: payWeekContaining("2026-11-11").weekEnd }
  );
  const sunday = logic.reportWeek(new Date("2026-11-15T18:00:00Z"));
  const phone = reportWeek(new Date("2026-11-15T18:00:00Z"));
  assert.equal(sunday.weekStart, phone.weekStart);
  assert.equal(sunday.weekEnd, "2026-11-14");
  assert.equal(logic.subjectForWeek(sunday), "Robinson Electrical Weekly Timecards 2026-11-09 to 2026-11-14");
  assert.equal(logic.payWeekContaining("2026-03-11").weekStart, "2026-03-09");
});

test("weekly csv has hours and travel and no wages or gps", () => {
  const week = logic.payWeekContaining("2026-11-11");
  const packets = logic.weeklyPackets([
    { employeeId: "emp_a", employeeName: "Ada", dutyDate: "2026-11-11", jobId: "job_1", jobLabel: "123 Main", kind: "work", start: "a", end: "b", elapsedMinutes: 60, travelMinutes: 15, travelFromJobId: "job_0", billableMinutes: 75, confirmedAt: "t", entryId: "e", revision: 1, workNote: "" },
    { employeeId: "emp_b", employeeName: "Bea", dutyDate: "2026-11-12", jobId: "job_2", jobLabel: "45 Oak", kind: "work", start: "a", end: "b", elapsedMinutes: 10, travelMinutes: 0, travelFromJobId: "", billableMinutes: 10, confirmedAt: "t", entryId: "s", revision: 1, workNote: "" },
    { employeeId: "emp_b", employeeName: "Bea", dutyDate: "2026-11-08", jobId: "job_9", jobLabel: "Sunday", kind: "work", start: "a", end: "b", elapsedMinutes: 10, travelMinutes: 0, travelFromJobId: "", billableMinutes: 10, confirmedAt: "t", entryId: "sun", revision: 1, workNote: "" }
  ], week);
  assert.equal(packets.files.length, 3);
  assert.match(packets.files[2].csv, /travelMinutes/);
  assert.match(packets.files[2].csv, /123 Main/);
  assert.equal(packets.files[2].csv.includes("Sunday"), false);
  assert.equal(packets.files[2].csv.includes("payRate"), false);
  assert.equal(packets.files[2].csv.includes("latitude"), false);
  assert.equal(logic.TIMECARD_HEADERS.includes("latitude"), false);
});

test("confirmed days are isolated and provisional rows are dropped", () => {
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: added.directory });
  const denied = logic.handleRequest({
    method: "POST",
    path: "/api/timecards/confirm",
    token: "ada-token-12345678",
    body: { employeeId: "someone-else", dutyDate: "2026-11-11", entries: [] }
  }, deps);
  assert.equal(denied.status, 403);
  const saved = logic.handleRequest({
    method: "POST",
    path: "/api/timecards/confirm",
    token: "ada-token-12345678",
    body: {
      dutyDate: "2026-11-11",
      confirmedAt: "2026-11-11T22:00:00Z",
      entries: [
        { confirmationState: "confirmed", status: "recorded", jobId: "job_1", jobLabel: "123 Main", kind: "work", start: "2026-11-11T14:00:00Z", end: "2026-11-11T16:00:00Z", travelMinutes: 0, entryId: "e1", revision: 1 },
        { confirmationState: "provisional", status: "suggested", jobId: "job_2", jobLabel: "Guess", kind: "work", start: "2026-11-11T16:00:00Z", end: "2026-11-11T17:00:00Z", entryId: "e2", revision: 1 }
      ]
    }
  }, deps);
  assert.equal(saved.saved, 1);
  assert.equal(deps.data.timecards[0].employeeId, added.employee.employeeId);
  const other = logic.addEmployeeRecord(added.directory, "Bea", "bea-token-12345678");
  deps.data.employees = other.directory;
  deps.data.timecards.push({ employeeId: other.employee.employeeId, dutyDate: "2026-11-11", confirmationState: "confirmed", start: "a", end: "b" });
  const list = logic.handleRequest({ method: "POST", path: "/api/timecards", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].employeeId, added.employee.employeeId);
  const cleaned = logic.cleanupProvisional(deps.data.timecards.concat([{ confirmationState: "provisional" }]));
  assert.equal(cleaned.removed >= 1, true);
  const money = logic.handleRequest({
    method: "POST",
    path: "/api/timecards/confirm",
    token: "ada-token-12345678",
    body: { dutyDate: "2026-11-12", entries: [], latitude: 1 }
  }, deps);
  assert.equal(money.status, 400);
});

test("material save drops billing rates and photo paths cannot leave Job Photos", () => {
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: added.directory, graph: true });
  const material = logic.handleRequest({
    method: "POST",
    path: "/api/materials",
    token: "ada-token-12345678",
    body: { listId: "L1", address: "123 Main", labor100: 2, items: [{ name: "Box", qty: 1, unit: "ea" }] }
  }, deps);
  assert.equal(material.status, 202);
  assert.equal(deps.data.materials[0].itemsJson.includes("labor100"), false);
  assert.equal(deps.data.materials[0].labor100, undefined);
  const blocked = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/..%2FAccounting/jobs/123/stages/rough-in",
    token: "ada-token-12345678",
    body: { dateStamp: "2026-11-11", uniqueId: "abc12345", fileName: "../../Accounting/secret.jpg" }
  }, deps);
  assert.equal(blocked.status, 403);
  assert.equal(deps.data.graphCalls.length, 0);
  const named = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/BluSky/jobs/123%20Main%20St/stages/rough-in",
    token: "ada-token-12345678",
    body: { dateStamp: "2026-11-01", uniqueId: "abc12345", fileName: "../../Accounting/secret.jpg", contentBase64: "/9j/2Q==" }
  }, deps);
  assert.equal(named.status, 202);
  assert.equal(named.acknowledged, true);
  assert.equal(named.remoteItemId, "item-1");
  assert.equal(named.uploadedAt, "2026-11-24T14:00:00Z");
  const uploadPath = "/api/job-photos/contractors/BluSky/jobs/123%20Main%20St/stages/rough-in";
  const empty = logic.handleRequest({ method: "POST", path: uploadPath, token: "ada-token-12345678", body: { uniqueId: "x1" } }, deps);
  assert.equal(empty.status, 400);
  assert.equal(empty.error, "empty-file");
  const graphDown = logic.handleRequest({ method: "POST", path: uploadPath, token: "ada-token-12345678", body: { uniqueId: "x2", contentBase64: "FAIL" } }, deps);
  assert.equal(graphDown.status, 502);
  assert.equal(graphDown.acknowledged, undefined);
  assert.equal(named.fileName, "123 Main St - Rough-In - 2026-11-01 - abc12345.jpg");
  assert.equal(named.path, "Desktop/Robinson Electrical/Jobs/BluSky/123 Main St/Photos/Rough-In/" + named.fileName);
  assert.equal(deps.data.graphCalls.filter((call) => call === named.path).length, 1);
  assert.equal(deps.data.graphCalls.includes("Desktop/Robinson Electrical/Jobs/BluSky"), true);
  const offline = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors",
    token: "ada-token-12345678",
    body: {}
  }, memoryDeps({ employees: added.directory, graph: false }));
  assert.equal(offline.status, 503);
  assert.equal(logic.handleRequest({ method: "DELETE", path: "/api/job-photos/photos/1", token: "ada-token-12345678", body: {} }, deps).status, 403);
});

test("scope tasks lose prices and employees never receive coordinates", () => {
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const messy = [
    "Install receptacles in the kitchen",
    "Subtotal $1,250.00",
    "Wire the kitchen $45.00 each",
    "Total",
    "Markup 20%",
    "Tax",
    "Price: $10",
    "Labor rate $85/hr",
    "Labor hours 4",
    "Mount the panel"
  ];
  const tasks = logic.sanitizeScopeTasks(messy);
  assert.equal(JSON.stringify(tasks), JSON.stringify(["Install receptacles in the kitchen", "Wire the kitchen each", "Mount the panel"]));
  assert.equal(JSON.stringify(tasks).includes("$"), false);
  const built = logic.buildScopeRecord({ address: "123 Main St", contractor: "BluSky", tasks: messy }, { lat: 38.63, lng: -90.2 });
  assert.equal(built.record.jobId, jobIdForLabel("123 Main St"));
  assert.equal(built.publicView.lat, undefined);
  assert.equal(JSON.stringify(built.publicView).includes("$"), false);
  const deps = memoryDeps({ employees: added.directory });
  deps.adminKeyOk = (key) => key === "admin-secret";
  deps.geocode = () => ({ lat: 38.63, lng: -90.2 });
  deps.saveScope = (record) => { deps.data.scopes = [record]; };
  deps.listScopes = () => deps.data.scopes || [];
  const denied = logic.handleRequest({
    method: "POST", path: "/api/scope/upsert", token: "ada-token-12345678",
    body: { address: "123 Main St", tasks: messy }
  }, deps);
  assert.equal(denied.status, 403);
  const saved = logic.handleRequest({
    method: "POST", path: "/api/scope/upsert", token: "",
    body: { adminKey: "admin-secret", address: "123 Main St", contractor: "BluSky", tasks: messy.join("\n") }
  }, deps);
  assert.equal(saved.status, 200);
  assert.equal(saved.scope.tasks.length, 3);
  assert.equal(Object.keys(saved.scope).sort().join(","), "address,jobId,tasks");
  const lookup = logic.handleRequest({
    method: "POST", path: "/api/scope", token: "ada-token-12345678",
    body: { lat: 38.6302, lng: -90.2001, accuracyMeters: 20 }
  }, deps);
  assert.equal(lookup.scope.address, "123 Main St");
  assert.equal(lookup.scope.lat, undefined);
  assert.equal(JSON.stringify(lookup).includes("38.63"), false);
  const fuzzy = logic.handleRequest({
    method: "POST", path: "/api/scope", token: "ada-token-12345678",
    body: { lat: 38.63, lng: -90.2, accuracyMeters: 400 }
  }, deps);
  assert.equal(fuzzy.scope, null);
  assert.equal(fuzzy.reason, "low-accuracy");
  const byId = logic.handleRequest({
    method: "POST", path: "/api/scope", token: "ada-token-12345678",
    body: { jobId: built.record.jobId }
  }, deps);
  assert.equal(byId.scope.jobId, built.record.jobId);
});

test("theme override is a name, auto, or off and is public", () => {
  assert.equal(logic.publicTheme(""), "auto");
  assert.equal(logic.publicTheme("auto"), "auto");
  assert.equal(logic.publicTheme("off"), "off");
  assert.equal(logic.publicTheme("Thanksgiving"), "thanksgiving");
  assert.equal(logic.publicTheme("groundhog"), "groundhog");
  assert.equal(logic.publicTheme("mothers-day"), "mothers-day");
  assert.equal(logic.publicTheme("fathers-day"), "fathers-day");
  assert.equal(logic.publicTheme("arbor-day"), "arbor-day");
  assert.equal(logic.publicTheme("earth-day"), "earth-day");
  assert.equal(logic.publicTheme("payroll"), "auto");
  const deps = memoryDeps({ employees: [] });
  deps.theme = () => "thanksgiving";
  const health = logic.handleRequest({ method: "GET", path: "/api/health", body: {} }, deps);
  assert.equal(health.ok, true);
  assert.equal(health.theme, "thanksgiving");
  assert.equal(JSON.stringify(health).includes("payroll"), false);
  deps.theme = () => "wages";
  const theme = logic.handleRequest({ method: "GET", path: "/api/theme" }, deps);
  assert.equal(theme.status, 200);
  assert.equal(theme.theme, "auto");
  deps.theme = () => "off";
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/health", body: {} }, deps).theme, "off");
  assert.equal(logic.publicTheme("fall"), "fall");
  assert.equal(logic.publicTheme("winter"), "winter");
  assert.equal(logic.publicTheme("happy-holidays"), "happy-holidays");
  assert.equal(logic.publicTheme("subtle-easter"), "subtle-easter");
});

test("pto balance counts scheduled hours and keeps holiday hours separate", () => {
  const policy = logic.employeePtoPolicy({ ptoStartDate: "2026-01-15", ptoAllowanceHours: 120, ptoHolidayHours: 56 });
  const rows = [
    { employeeId: "emp_j", date: "2026-04-02", hours: 8, status: "scheduled" },
    { employeeId: "emp_j", date: "2026-05-04", hours: 4, status: "scheduled" },
    { employeeId: "emp_j", date: "2026-04-03", hours: 8, status: "pending" },
    { employeeId: "emp_j", date: "2026-04-04", hours: 8, status: "denied" },
    { employeeId: "emp_j", date: "2026-06-01", hours: 8, status: "cancelled" },
    { employeeId: "emp_j", date: "2025-12-01", hours: 8, status: "scheduled" },
    { employeeId: "emp_other", date: "2026-04-02", hours: 8, status: "scheduled" }
  ];
  const balance = logic.ptoBalance(rows, "emp_j", policy, "2026-06-15");
  assert.equal(balance.usedHours, 12);
  assert.equal(balance.remainingHours, 108);
  assert.equal(balance.remainingDays, 13.5);
  assert.equal(balance.holidayHours, 56);
  assert.equal(balance.allowanceHours, 120);
  assert.equal(balance.renewalDate, "2026-01-15");
  const blank = logic.employeePtoPolicy({ name: "New" });
  assert.equal(blank.configured, false);
  assert.equal(blank.renewalDate, "");
  assert.equal(logic.ptoBalance([], "emp_new", blank, "2026-11-19").usedHours, null);
  const jarred = logic.employeePtoPolicy({ ptoStartDate: "2025-10-27", ptoAllowanceHours: 120, ptoHolidayHours: 56 });
  const other = logic.employeePtoPolicy({ ptoStartDate: "2024-06-01", ptoAllowanceHours: 40, ptoHolidayHours: 8 });
  assert.equal(other.renewalDate, "2024-06-01");
  assert.equal(other.allowanceHours, 40);
  assert.notEqual(other.renewalDate, jarred.renewalDate);
  const before = logic.ptoBalance([
    { employeeId: "emp_j", date: "2026-10-26", hours: 8, status: "scheduled" }
  ], "emp_j", jarred, "2026-10-26");
  assert.equal(before.yearStart, "2025-10-27");
  assert.equal(before.usedHours, 8);
  const rolled = logic.ptoBalance([
    { employeeId: "emp_j", date: "2026-10-26", hours: 8, status: "scheduled" },
    { employeeId: "emp_j", date: "2026-10-27", hours: 4, status: "scheduled" }
  ], "emp_j", jarred, "2026-10-27");
  assert.equal(rolled.yearStart, "2026-10-27");
  assert.equal(rolled.yearEnd, "2027-10-27");
  assert.equal(rolled.usedHours, 4);
  const stored = logic.persistableEmployee({ employeeId: "emp_j", name: "Jarred", tokenHash: "abc", revoked: false, ptoStartDate: "2025-10-27", ptoAllowanceHours: 120, ptoHolidayHours: 56 });
  assert.equal(stored.ptoStartDate, "2025-10-27");
  assert.equal(stored.tokenHash, "abc");
  assert.equal(logic.persistableEmployee({ employeeId: "emp_n", name: "New", tokenHash: "def", revoked: false }).ptoStartDate, undefined);
});

test("scheduling and cancelling PTO stays on one employee and writes no wages", () => {
  const directory = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 });
  const both = logic.addEmployeeRecord(directory.directory, "Joe", "joe-token-123456789", { startDate: "2024-06-01", allowanceHours: 40, holidayHours: 8 });
  const data = { rows: [], events: [], deleted: [], mail: [] };
  const deps = {
    employees: () => both.directory,
    today: () => "2026-03-10",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; },
    createPtoEvent: (spec) => { data.events.push(spec); return "evt-" + data.events.length; },
    deletePtoEvent: (id) => { data.deleted.push(id); },
    notifyOwner: (notice) => { data.mail.push(notice); }
  };
  const scheduled = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_1", date: "2026-04-02", hours: 8 }
  }, deps);
  assert.equal(scheduled.acknowledged, true);
  assert.equal(scheduled.request.status, "pending");
  assert.equal(scheduled.calendarSaved, false);
  assert.equal(scheduled.balance.usedHours, 0);
  assert.equal(data.events.length, 0);
  assert.equal(data.mail.length, 1);
  assert.equal(data.mail[0].subject, "PTO request: Jarred 2026-04-02");
  const soon = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_2", date: "2026-03-12", hours: 4 }
  }, deps);
  assert.equal(soon.acknowledged, true);
  assert.equal(soon.request.status, "pending");
  assert.equal(data.events.length, 0);
  assert.equal(data.mail.length, 2);
  const listed = logic.handleRequest({ method: "POST", path: "/api/pto", token: "joe-token-123456789", body: {} }, deps);
  assert.equal(listed.requests.length, 0);
  assert.equal(listed.canApprove, false);
  assert.equal(listed.pending, undefined);
  const crewDecision = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "jarred-token-123456", body: { requestId: "pto_1" }
  }, deps);
  assert.equal(crewDecision.status, 403);
  assert.equal(crewDecision.error, "owner-only");
  assert.equal(data.events.length, 0);
  both.directory.find((row) => row.name === "Joe").role = "owner";
  const jarred = logic.handleRequest({ method: "POST", path: "/api/pto", token: "jarred-token-123456", body: {} }, deps);
  assert.equal(jarred.requests.length, 2);
  assert.equal(jarred.balance.usedHours, 0);
  assert.equal(jarred.canApprove, false);
  const approvedFar = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "joe-token-123456789", body: { requestId: "pto_1" }
  }, deps);
  assert.equal(approvedFar.acknowledged, true);
  assert.equal(approvedFar.request.status, "scheduled");
  assert.equal(approvedFar.calendarSaved, true);
  assert.equal(data.events[0].title, "Jarred's time scheduled off");
  assert.equal(data.events[0].allDay, true);
  assert.equal(JSON.stringify(data.events[0]).includes("wage"), false);
  assert.equal(JSON.stringify(data.events[0]).includes("$"), false);
  assert.equal(data.mail.length, 2);
  const approvedSoon = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "joe-token-123456789", body: { requestId: "pto_2" }
  }, deps);
  assert.equal(approvedSoon.request.status, "scheduled");
  assert.equal(data.events[1].allDay, false);
  assert.equal(data.mail.length, 3);
  assert.equal(data.mail[2].to, "RobinsonElectricalLlc@gmail.com");
  assert.equal(data.mail[2].subject, "Jarred's time scheduled off");
  assert.equal(JSON.stringify(data.mail[2]).includes("wage"), false);
  const booked = logic.handleRequest({ method: "POST", path: "/api/pto", token: "jarred-token-123456", body: {} }, deps);
  assert.equal(booked.balance.usedHours, 12);
  const blocked = logic.handleRequest({
    method: "POST", path: "/api/pto/cancel", token: "joe-token-123456789", body: { requestId: "pto_1" }
  }, deps);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.error, "employee-isolation");
  assert.equal(data.rows.filter((row) => row.requestId === "pto_1" && row.status !== "cancelled").length, 1);
  const joeList = logic.handleRequest({ method: "POST", path: "/api/pto", token: "joe-token-123456789", body: {} }, deps);
  assert.equal(joeList.balance.allowanceHours, 40);
  assert.equal(joeList.balance.renewalDate, "2024-06-01");
  assert.equal(joeList.balance.usedHours, 0);
  assert.equal(joeList.canApprove, true);
  const mismatch = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_x", date: "2026-05-01", hours: 8, employeeId: "someone-else" }
  }, deps);
  assert.equal(mismatch.status, 403);
  const cancelled = logic.handleRequest({
    method: "POST", path: "/api/pto/cancel", token: "jarred-token-123456", body: { requestId: "pto_1" }
  }, deps);
  assert.equal(cancelled.acknowledged, true);
  assert.deepEqual(data.deleted, ["evt-1"]);
  const past = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_3", date: "2026-03-01", hours: 8 }
  }, deps);
  assert.equal(past.status, 400);
  const joeDay = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "joe-token-123456789",
    body: { requestId: "pto_joe", date: "2026-04-03", hours: 8 }
  }, deps);
  assert.equal(joeDay.acknowledged, true);
  assert.equal(joeDay.request.status, "pending");
  const joeApproved = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "joe-token-123456789", body: { requestId: "pto_joe" }
  }, deps);
  assert.equal(joeApproved.request.status, "scheduled");
  assert.equal(data.events[data.events.length - 1].title, "Joe's time scheduled off");
});

test("a new pending PTO request emails the owner once, and a mail failure still saves the request", () => {
  const directory = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 });
  const owner = logic.addEmployeeRecord(directory.directory, "Joe", "joe-token-123456789");
  owner.directory.find((row) => row.name === "Joe").role = "owner";
  const data = { rows: [], mail: [] };
  const deps = {
    employees: () => owner.directory,
    today: () => "2026-03-10",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; },
    notifyOwner: (notice) => { data.mail.push(notice); }
  };
  const first = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_mail", date: "2026-04-02", hours: 8, kind: "vacation" }
  }, deps);
  assert.equal(first.acknowledged, true);
  assert.equal(data.mail.length, 1);
  assert.equal(data.mail[0].to, "robinsonelectricalllc@gmail.com");
  assert.equal(data.mail[0].subject, "PTO request: Jarred 2026-04-02");
  assert.match(data.mail[0].body, /Name: Jarred/);
  assert.match(data.mail[0].body, /Date: 2026-04-02/);
  assert.match(data.mail[0].body, /Hours: 8/);
  assert.match(data.mail[0].body, /Type: vacation/);
  assert.match(data.mail[0].body, /Remaining vacation balance: 120 hours/);
  assert.match(data.mail[0].body, /Open the crew app PTO tab to approve or deny/);
  assert.equal(/wage|\$|pay rate/i.test(data.mail[0].body), false);
  const again = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_mail", date: "2026-04-02", hours: 8, kind: "vacation" }
  }, deps);
  assert.equal(again.acknowledged, true);
  assert.equal(data.mail.length, 1);
  deps.notifyOwner = () => { throw new Error("mail-down"); };
  const holiday = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_hol", date: "2026-04-03", hours: 8, kind: "holiday" }
  }, deps);
  assert.equal(holiday.acknowledged, true);
  assert.equal(holiday.request.status, "pending");
  assert.equal(data.rows.some((row) => row.requestId === "pto_hol"), true);
  const listed = logic.handleRequest({ method: "POST", path: "/api/pto", token: "joe-token-123456789", body: {} }, deps);
  assert.equal(listed.policy.configured, false);
  assert.equal(listed.canApprove, true);
  assert.equal(listed.pending.length, 2);
  assert.equal(Array.isArray(listed.roster), true);
  const blocked = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "joe-token-123456789",
    body: { requestId: "pto_joe", date: "2026-04-04", hours: 8 }
  }, deps);
  assert.equal(blocked.status, 400);
  assert.equal(blocked.error, "pto-not-set");
});

test("a multi-day PTO request is one group, one email, and one approve or deny", () => {
  const directory = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 });
  const owner = logic.addEmployeeRecord(directory.directory, "Joe", "joe-token-123456789");
  owner.directory.find((row) => row.name === "Joe").role = "owner";
  const data = { rows: [], mail: [], events: [] };
  const deps = {
    employees: () => owner.directory,
    today: () => "2027-01-04",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; },
    createPtoEvent: (spec) => { data.events.push(spec); return "evt-range"; },
    deletePtoEvent: () => {},
    notifyOwner: (notice) => { data.mail.push(notice); }
  };
  const days = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"].map((date, index) => ({
    requestId: "pto_d" + index, date, hours: 8
  }));
  const scheduled = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { groupId: "grp_jan", kind: "vacation", days }
  }, deps);
  assert.equal(scheduled.acknowledged, true);
  assert.equal(data.rows.length, 5);
  assert.equal(data.rows.every((row) => row.groupId === "grp_jan"), true);
  assert.equal(data.mail.length, 1);
  assert.equal(data.mail[0].subject, "PTO request: Jarred Jan 11–15 (5 days, 40 hrs)");
  const again = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { groupId: "grp_jan", kind: "vacation", days }
  }, deps);
  assert.equal(again.acknowledged, true);
  assert.equal(data.rows.length, 5);
  assert.equal(data.mail.length, 1);
  const listed = logic.handleRequest({ method: "POST", path: "/api/pto", token: "jarred-token-123456", body: {} }, deps);
  assert.equal(listed.requests.length, 5);
  assert.equal(listed.requests[0].groupId, "grp_jan");
  const tooMuch = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_big", date: "2027-02-01", hours: 8 }
  }, deps);
  assert.equal(tooMuch.acknowledged, true);
  const over = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: {
      groupId: "grp_over",
      kind: "vacation",
      days: Array.from({ length: 11 }, (_, index) => ({ requestId: "pto_o" + index, date: "2027-03-" + String(index + 1).padStart(2, "0"), hours: 8 }))
    }
  }, deps);
  assert.equal(over.status, 400);
  assert.equal(over.error, "not-enough-balance");
  const approved = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "joe-token-123456789", body: { groupId: "grp_jan" }
  }, deps);
  assert.equal(approved.acknowledged, true);
  assert.equal(data.rows.filter((row) => row.groupId === "grp_jan" && row.status === "scheduled").length, 5);
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].date, "2027-01-11");
  assert.equal(data.events[0].endDate, "2027-01-15");
  assert.equal(data.events[0].allDay, true);
  assert.equal(data.rows.filter((row) => row.groupId === "grp_jan").every((row) => row.calendarEventId === "evt-range"), true);
  const deniedSetup = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { groupId: "grp_deny", kind: "vacation", days: [{ requestId: "pto_n1", date: "2027-04-05", hours: 4 }, { requestId: "pto_n2", date: "2027-04-06", hours: 4 }] }
  }, deps);
  assert.equal(deniedSetup.acknowledged, true);
  const denied = logic.handleRequest({
    method: "POST", path: "/api/pto/deny", token: "joe-token-123456789", body: { groupId: "grp_deny" }
  }, deps);
  assert.equal(denied.acknowledged, true);
  assert.equal(data.rows.filter((row) => row.groupId === "grp_deny" && row.status === "denied").length, 2);
  const cancelled = logic.handleRequest({
    method: "POST", path: "/api/pto/cancel", token: "jarred-token-123456", body: { groupId: "grp_jan" }
  }, deps);
  assert.equal(cancelled.acknowledged, true);
  assert.equal(data.rows.filter((row) => row.groupId === "grp_jan" && row.status === "cancelled").length, 5);
});

test("PTO dates from the sheet become YYYY-MM-DD and duplicate request ids collapse", () => {
  assert.equal(logic.normalizePtoDate("Thu Jan 14 2027 00:00:00 GMT-0600 (Central Standard Time)"), "2027-01-14");
  assert.equal(logic.normalizePtoDate("2027-01-11"), "2027-01-11");
  const collapsed = logic.collapsePtoRows([
    { requestId: "pto_same", date: "Thu Jan 14 2027 00:00:00 GMT-0600 (Central Standard Time)", hours: 8, status: "pending" },
    { requestId: "pto_same", date: "2027-01-14", hours: 4, status: "pending", groupId: "grp_keep" },
    { requestId: "pto_old", date: "2027-01-12", hours: 8, status: "scheduled" }
  ]);
  assert.equal(collapsed.length, 2);
  assert.equal(collapsed[0].hours, 4);
  assert.equal(collapsed[0].date, "2027-01-14");
  assert.equal(collapsed[0].groupId, "grp_keep");
  assert.equal(collapsed[1].groupId, "");
  assert.equal(logic.ptoGroupId(collapsed[1]), "pto_old");
  const directory = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 });
  const data = { rows: [
    { requestId: "a", employeeId: directory.employee.employeeId, employeeName: "Jarred", date: "2027-01-11", hours: 8, status: "pending", kind: "vacation" },
    { requestId: "b", employeeId: directory.employee.employeeId, employeeName: "Jarred", date: "Thu Jan 14 2027 00:00:00 GMT-0600 (Central Standard Time)", hours: 8, status: "pending", kind: "vacation" },
    { requestId: "c", employeeId: directory.employee.employeeId, employeeName: "Jarred", date: "2027-01-15", hours: 8, status: "pending", kind: "vacation" }
  ] };
  const grouped = logic.assignPtoGroup(data.rows, "Jarred", "2027-01-11", "2027-01-15", directory.directory);
  assert.equal(grouped.ok, true);
  assert.equal(grouped.matched, 3);
  assert.equal(grouped.rows.every((row) => row.groupId === grouped.groupId), true);
  assert.equal(grouped.rows.find((row) => row.requestId === "b").date, "2027-01-14");
  const owner = logic.addEmployeeRecord(directory.directory, "Joe", "joe-token-123456789");
  owner.directory.find((row) => row.name === "Joe").role = "owner";
  const deps = {
    employees: () => owner.directory,
    today: () => "2027-01-04",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; }
  };
  const crew = logic.handleRequest({
    method: "POST", path: "/api/pto/group", token: "jarred-token-123456",
    body: { employeeId: "Jarred", startDate: "2027-01-11", endDate: "2027-01-15" }
  }, deps);
  assert.equal(crew.status, 403);
  const saved = logic.handleRequest({
    method: "POST", path: "/api/pto/group", token: "joe-token-123456789",
    body: { name: "Jarred", startDate: "2027-01-11", endDate: "2027-01-15" }
  }, deps);
  assert.equal(saved.ok, true);
  assert.equal(saved.matched, 3);
  const clash = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "jarred-token-123456",
    body: { requestId: "pto_clash", date: "Thu Jan 14 2027 00:00:00 GMT-0600 (Central Standard Time)", hours: 8 }
  }, deps);
  assert.equal(clash.status, 400);
  assert.equal(clash.error, "already-scheduled");
});

test("denying PTO does not book the day, and rows already scheduled stay approved", () => {
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678", { startDate: "2026-01-15", allowanceHours: 120, holidayHours: 56 });
  const owner = logic.assignEmployeeRole(added.directory, "Ada", "owner");
  const data = { rows: [
    { requestId: "old", employeeId: owner.employeeId, employeeName: "Ada", date: "2026-05-01", hours: 8, status: "scheduled", calendarEventId: "evt-old", notifiedAt: "2026-04-01T00:00:00Z" }
  ], events: [], mail: [] };
  const deps = {
    employees: () => owner.directory,
    today: () => "2026-04-01",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; },
    createPtoEvent: (spec) => { data.events.push(spec); return "evt-new"; },
    notifyOwner: (notice) => { data.mail.push(notice); },
    jobsCrewEdit: () => true
  };
  const asked = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "ada-token-12345678",
    body: { requestId: "new", date: "2026-04-08", hours: 8 }
  }, deps);
  assert.equal(asked.request.status, "pending");
  assert.equal(data.events.length, 0);
  const crew = logic.addEmployeeRecord(owner.directory, "Bea", "bea-token-12345678", { startDate: "2026-01-15", allowanceHours: 40, holidayHours: 0 });
  deps.employees = () => crew.directory;
  const crewDeny = logic.handleRequest({
    method: "POST", path: "/api/pto/deny", token: "bea-token-12345678", body: { requestId: "new" }
  }, deps);
  assert.equal(crewDeny.status, 403);
  assert.equal(crewDeny.error, "owner-only");
  deps.employees = () => owner.directory;
  const queue = logic.handleRequest({ method: "POST", path: "/api/pto", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(queue.canApprove, true);
  assert.equal(queue.pending.length, 1);
  assert.equal(queue.pending[0].employeeName, "Ada");
  assert.equal(queue.balance.usedHours, 8);
  const again = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "ada-token-12345678", body: { requestId: "old" }
  }, deps);
  assert.equal(again.status, 400);
  assert.equal(again.error, "not-pending");
  assert.equal(data.events.length, 0);
  const denied = logic.handleRequest({
    method: "POST", path: "/api/pto/deny", token: "ada-token-12345678", body: { requestId: "new" }
  }, deps);
  assert.equal(denied.request.status, "denied");
  assert.equal(denied.calendarSaved, false);
  assert.equal(denied.pending.length, 0);
  assert.equal(data.events.length, 0);
  const after = logic.handleRequest({ method: "POST", path: "/api/pto", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(after.balance.usedHours, 8);
  assert.equal(after.balance.holidayHours, 56);
  assert.equal(after.balance.allowanceHours, 120);
  const retry = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "ada-token-12345678",
    body: { requestId: "retry", date: "2026-04-08", hours: 4 }
  }, deps);
  assert.equal(retry.acknowledged, true);
  const due = logic.ptoRemindersDue(data.rows, "2026-04-01");
  assert.equal(due.some((item) => item.requestId === "retry"), false);
  assert.equal(due.some((item) => item.requestId === "old"), false);
});

test("holiday hours stay out of vacation, and a missed calendar is reported", () => {
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678", { startDate: "2026-01-15", allowanceHours: 40, holidayHours: 16 });
  const owner = logic.assignEmployeeRole(added.directory, "Ada", "owner");
  const data = { rows: [] };
  const deps = {
    employees: () => owner.directory,
    today: () => "2026-04-01",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; },
    createPtoEvent() {
      const err = new Error("calendar-not-shared");
      err.reason = "calendar-not-shared";
      throw err;
    }
  };
  const asked = logic.handleRequest({
    method: "POST", path: "/api/pto/schedule", token: "ada-token-12345678",
    body: { requestId: "h1", date: "2026-04-10", hours: 8, kind: "holiday" }
  }, deps);
  assert.equal(asked.request.kind, "holiday");
  assert.equal(asked.balance.usedHours, 0);
  assert.equal(asked.balance.holidayUsedHours, 0);
  const approved = logic.handleRequest({
    method: "POST", path: "/api/pto/approve", token: "ada-token-12345678", body: { requestId: "h1" }
  }, deps);
  assert.equal(approved.request.status, "scheduled");
  assert.equal(approved.calendarSaved, false);
  assert.equal(approved.calendarReason, "calendar-not-shared");
  const listed = logic.handleRequest({ method: "POST", path: "/api/pto", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(listed.balance.usedHours, 0);
  assert.equal(listed.balance.holidayUsedHours, 8);
  assert.equal(listed.balance.holidayRemainingHours, 8);
  assert.equal(listed.roster.length, 1);
  assert.equal(listed.roster[0].name, "Ada");
  const crew = logic.addEmployeeRecord(owner.directory, "Bea", "bea-token-12345678", { startDate: "2026-01-15", allowanceHours: 40, holidayHours: 0 });
  deps.employees = () => crew.directory;
  const bea = logic.handleRequest({ method: "POST", path: "/api/pto", token: "bea-token-12345678", body: {} }, deps);
  assert.equal(bea.roster, undefined);
  assert.equal(bea.canApprove, false);
  assert.equal(bea.requests.length, 0);
  const text = logic.sundayPtoLines(crew.directory, data.rows, "2026-04-01");
  assert.match(text, /Approved: Ada 2026-04-10 8 holiday hours/);
  assert.match(text, /Holiday 8 used, 8 left of 16/);
  assert.equal(text.includes("wage"), false);
  assert.equal(text.includes("$"), false);
  const missing = new Error("calendar-id-missing");
  assert.equal(logic.calendarReasonFrom(missing), "calendar-id-missing");
});

test("a revoked or unknown token is rejected on every employee endpoint and PTO rows stay", () => {
  const added = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 });
  const revoked = logic.revokeEmployee(added.directory, added.employee.employeeId);
  const rows = [{ requestId: "keep", employeeId: added.employee.employeeId, employeeName: "Jarred", date: "2026-12-01", hours: 8, status: "scheduled" }];
  const deps = {
    employees: () => revoked.directory,
    today: () => "2026-11-19",
    listTimecards: () => [],
    listMaterials: () => [],
    listPto: () => rows,
    savePto: () => { throw new Error("should-not-save"); },
    graphConfigured: () => true,
    graphList: () => []
  };
  for (const path of ["/api/timecards", "/api/timecards/confirm", "/api/materials", "/api/job-photos/contractors", "/api/pto", "/api/pto/schedule", "/api/pto/cancel", "/api/pto/approve", "/api/pto/deny", "/api/scope", "/api/jobs", "/api/jobs/upsert", "/api/jobs/archive", "/api/jobs/proposals", "/api/jobs/schedule"]) {
    const denied = logic.handleRequest({ method: "POST", path, token: "jarred-token-123456", body: { requestId: "keep" } }, deps);
    assert.equal(denied.status, 401, path);
    assert.equal(denied.error, "unauthenticated", path);
  }
  const unknown = logic.handleRequest({ method: "POST", path: "/api/pto", token: "missing-token-123456", body: {} }, deps);
  assert.equal(unknown.status, 401);
  assert.equal(rows[0].status, "scheduled");
  const unnamed = logic.addEmployeeRecord([], "Sam", "sam-token-1234567890");
  assert.equal(logic.employeePtoPolicy(unnamed.directory[0]).configured, false);
  assert.equal(logic.employeePtoPolicy(unnamed.directory[0]).renewalDate, "");
});

test("admin log lines show a new token once and never a token hash", () => {
  const lines = logic.adminResultLines("addJarred", {
    ok: true,
    name: "Jarred",
    employeeId: "emp_j",
    token: "plain-token-once",
    ptoStartDate: "2025-10-27",
    allowanceHours: 120,
    holidayHours: 56
  }, "https://script.google.com/macros/s/abc/exec");
  const text = lines.join("\n");
  assert.match(text, /NEW TOKEN for Jarred \(copy now, shown only once\): plain-token-once/);
  assert.match(text, /Web app address: https:\/\/script\.google\.com\/macros\/s\/abc\/exec/);
  assert.equal(text.includes("tokenHash"), false);
  const listed = logic.adminResultLines("showPtoPolicy", [
    { name: "Jarred", employeeId: "emp_j", revoked: false, ptoStartDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 },
    { name: "Sam", employeeId: "emp_s", revoked: false, configured: false, ptoStartDate: "", allowanceHours: null, holidayHours: null }
  ], "");
  assert.match(listed.join("\n"), /Jarred  id emp_j  PTO starts 2025-10-27/);
  assert.match(listed.join("\n"), /Sam  id emp_s  PTO not set up/);
  assert.equal(listed.join("\n").includes("tokenHash"), false);
  const missing = logic.adminResultLines("adminAddNewEmployee", { ok: false, reason: "fill in NEW_EMPLOYEE_NAME at the top of Code.js" }, "");
  assert.match(missing[0], /NEW_EMPLOYEE_NAME/);
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-123456789", { startDate: "2024-06-01", allowanceHours: 40, holidayHours: 8 });
  const revoked = logic.revokeEmployee(added.directory, "Ada");
  assert.equal(revoked.ok, true);
  assert.equal(revoked.directory[0].revoked, true);
  assert.equal(revoked.directory[0].ptoStartDate, "2024-06-01");
  assert.equal(logic.findEmployee(revoked.directory, "ada-token-123456789"), null);
});

test("admin log never hands out the /dev test address as the phone server", () => {
  const lines = logic.adminResultLines("addJarred", { token: "t".repeat(20), name: "Jarred", employeeId: "emp_x" }, "https://script.google.com/macros/s/ABC/dev");
  assert.equal(lines.some((line) => /macros\/s\/ABC\/dev/.test(line)), false);
  assert.equal(lines.some((line) => /\/exec address/.test(line)), true);
});

test("job addresses are geocoded for phone suggestions without the phone sending its position", () => {
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: added.directory });
  const asked = [];
  deps.geocode = (address) => { asked.push(address); return address === "1509 Mautenne Dr" ? { lat: 38.5951, lng: -90.5462 } : { lat: "", lng: "" }; };
  deps.listScopes = () => [{ address: "7500 Amherst", lat: 38.66, lng: -90.33 }, { address: "No Fix", lat: "", lng: "" }];
  const res = logic.handleRequest({ method: "POST", path: "/api/jobs/locate", token: "ada-token-12345678", body: { addresses: ["1509 Mautenne Dr", "Nowhere", "7500 Amherst", "1509 Mautenne Dr"] } }, deps);
  assert.equal(res.status, 200);
  assert.equal(JSON.stringify(res.jobs.map((j) => j.address).sort()), JSON.stringify(["1509 Mautenne Dr", "7500 Amherst"]));
  assert.deepEqual(asked, ["1509 Mautenne Dr", "Nowhere"]);
  const withPosition = logic.handleRequest({ method: "POST", path: "/api/jobs/locate", token: "ada-token-12345678", body: { addresses: [], lat: 38 } }, deps);
  assert.equal(withPosition.status, 400);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/locate", token: "nope-nope-nope-nope", body: { addresses: [] } }, deps).status, 401);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/locate", token: "ada-token-12345678", body: { addresses: "x" } }, deps).status, 400);
});

test("material lists keep listId and jobId and a trim list is separate", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const bea = logic.addEmployeeRecord(ada.directory, "Bea", "bea-token-12345678");
  const deps = memoryDeps({ employees: bea.directory });
  const jobId = logic.jobIdForLabel("123 Main St");
  const first = logic.handleRequest({
    method: "POST", path: "/api/materials", token: "ada-token-12345678",
    body: { listId: "L1", jobId, address: "123 Main St", listKind: "materials", items: [{ name: "Box", qty: 2, unit: "ea" }] }
  }, deps);
  assert.equal(first.status, 202);
  assert.equal(first.listId, "L1");
  assert.equal(first.jobId, jobId);
  logic.handleRequest({
    method: "POST", path: "/api/materials", token: "ada-token-12345678",
    body: { listId: "L1", jobId, address: "123 Main St", listKind: "materials", items: [{ name: "Box", qty: 9, unit: "ea" }] }
  }, deps);
  logic.handleRequest({
    method: "POST", path: "/api/materials", token: "ada-token-12345678",
    body: { listId: "L2", jobId, address: "123 Main St", listKind: "trim", items: [{ name: "Plate", qty: 4, unit: "ea" }] }
  }, deps);
  const seen = logic.handleRequest({
    method: "POST", path: "/api/materials", token: "bea-token-12345678",
    body: { jobId }
  }, deps);
  assert.equal(seen.status, 200);
  assert.equal(seen.lists.length, 2);
  const materials = seen.lists.find((row) => row.listKind === "materials");
  const trim = seen.lists.find((row) => row.listKind === "trim");
  assert.equal(materials.items[0].qty, 9);
  assert.equal(trim.items[0].name, "Plate");
  assert.equal(JSON.stringify(seen).includes("labor100"), false);
  assert.equal(logic.latestMaterial(deps.data.materials, jobId, "trim").listId, "L2");
  const own = logic.handleRequest({ method: "GET", path: "/api/materials", token: "bea-token-12345678", body: {} }, deps);
  assert.equal(own.lists.length, 0);
});

test("only an owner or admin can edit the shared job list", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const joe = logic.assignEmployeeRole(ada.directory, "Ada", "owner");
  assert.equal(joe.ok, true);
  assert.equal(joe.directory[0].role, "owner");
  const crew = logic.assignEmployeeRole(joe.directory, "Ada", "crew");
  assert.equal(crew.directory[0].role, undefined);
  const restored = logic.assignEmployeeRole(crew.directory, "Ada", "owner");
  const deps = memoryDeps({ employees: restored.directory });
  deps.listJobs = () => deps.data.jobs || [];
  deps.saveJobs = (rows) => { deps.data.jobs = rows; };
  deps.jobsCrewEdit = () => false;
  const denied = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { address: "123 Main St", client: "BluSky" }
  }, memoryDeps({ employees: ada.directory }));
  assert.equal(denied.status, 403);
  assert.equal(denied.error, "owner-only");
  const created = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { address: "123 Main St", client: "BluSky", projectManager: "Sam" }
  }, deps);
  assert.equal(created.status, 200);
  const jobId = created.job.jobId;
  assert.equal(jobId, logic.jobIdForLabel("123 Main St"));
  assert.equal(created.job.projectManager, "Sam");
  const renamed = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { jobId, address: "123 Main Street", client: "BluSky", projectManager: "Sam" }
  }, deps);
  assert.equal(renamed.job.jobId, jobId);
  assert.notEqual(jobId, logic.jobIdForLabel("123 Main Street"));
  const listed = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(listed.canEdit, true);
  assert.equal(listed.jobs.length, 1);
  assert.equal(listed.jobs[0].address, "123 Main Street");
  const dup = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { address: "123 Main Street", client: "Other" }
  }, deps);
  assert.equal(dup.status, 400);
  assert.equal(dup.error, "duplicate-address");
  const archived = logic.handleRequest({
    method: "POST", path: "/api/jobs/archive", token: "ada-token-12345678", body: { jobId }
  }, deps);
  assert.equal(archived.ok, true);
  const after = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(after.jobs.length, 0);
  const crewDeps = memoryDeps({ employees: ada.directory });
  crewDeps.listJobs = () => crewDeps.data.jobs || [];
  crewDeps.saveJobs = (rows) => { crewDeps.data.jobs = rows; };
  crewDeps.jobsCrewEdit = () => true;
  const allowed = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { address: "45 Oak Ave", client: "Horn Restoration" }
  }, crewDeps);
  assert.equal(allowed.status, 200);
  const money = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { address: "9 Pine", latitude: 1 }
  }, deps);
  assert.equal(money.status, 400);
});

test("proposal files match only the address in the file name and accounting stays blocked", () => {
  assert.equal(logic.assertProposalRead("Desktop/Robinson Electrical/Accounting/.Proposals").ok, true);
  assert.equal(logic.assertProposalRead("Desktop/Robinson Electrical/Accounting/.Proposals/Job Proposals").ok, true);
  for (const blocked of [
    "Desktop/Robinson Electrical/Accounting",
    "Desktop/Robinson Electrical/Accounting/Bids",
    "Desktop/Robinson Electrical/Accounting/Invoices",
    "Desktop/Robinson Electrical/Accounting/.Proposals/../Bids",
    "Desktop/Robinson Electrical/Accounting/.Proposals/secret.pdf",
    "Job Photos/BluSky/123 Main St/Rough-In"
  ]) {
    assert.equal(logic.assertProposalRead(blocked).ok, false, blocked);
  }
  assert.equal(logic.assertInsideJobPhotos("Desktop/Robinson Electrical/Accounting/.Proposals/Bid.pdf").ok, false);
  assert.equal(logic.graphUrlForPath("Desktop/Robinson Electrical/Accounting/.Proposals/Bid.pdf").ok, false);
  const jobs = [
    { jobId: "job_main", address: "123 Main St", status: "active" },
    { jobId: "job_oak", address: "45 Oak Ave", status: "active" },
    { jobId: "job_short", address: "10 Oak", status: "active" },
    { jobId: "job_long", address: "10 Oak St", status: "active" }
  ];
  const files = [
    { name: "Proposal 123 Main St.pdf", webUrl: "https://onedrive.example/123", id: "f1" },
    { name: "1042.pdf", webUrl: "https://onedrive.example/1042", id: "f2" },
    { name: "123 Main St and 45 Oak Ave.pdf", id: "f3" },
    { name: "10 Oak St panel.pdf", id: "f4" },
    { name: "Notes 123 Main Street.pdf", id: "f5" }
  ];
  const matched = logic.matchProposalsToJobs(files, jobs);
  assert.equal(matched.byJob.job_main.length, 2);
  assert.equal(matched.byJob.job_main[0].name, "Proposal 123 Main St.pdf");
  assert.equal(matched.byJob.job_main[0].webUrl, "https://onedrive.example/123");
  assert.equal(matched.byJob.job_main.some((file) => file.name === "Notes 123 Main Street.pdf"), true);
  assert.equal(matched.unmatched.includes("1042.pdf"), true);
  assert.equal(matched.ambiguous.includes("123 Main St and 45 Oak Ave.pdf"), true);
  assert.equal(matched.byJob.job_oak, undefined);
  assert.equal(matched.byJob.job_long.length, 1);
  assert.equal(matched.byJob.job_long[0].name, "10 Oak St panel.pdf");
  assert.equal(matched.byJob.job_short, undefined);
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const logged = [];
  const deps = memoryDeps({ employees: ada.directory });
  deps.listJobs = () => jobs;
  deps.listProposalFiles = () => ({ ok: true, files });
  deps.logProposals = (note) => logged.push(note);
  const res = logic.handleRequest({
    method: "POST", path: "/api/jobs/proposals", token: "ada-token-12345678", body: { jobId: "job_main" }
  }, deps);
  assert.equal(res.files.length, 2);
  assert.equal(res.reason, "");
  assert.equal(JSON.stringify(res).includes("1042.pdf"), false);
  assert.equal(JSON.stringify(res).includes("45 Oak Ave.pdf"), false);
  assert.equal(logged.length, 1);
  const missing = logic.handleRequest({
    method: "POST", path: "/api/jobs/proposals", token: "ada-token-12345678", body: { jobId: "job_main" }
  }, memoryDeps({ employees: ada.directory }));
  assert.equal(missing.files.length, 0);
  assert.equal(missing.reason, "not-connected");
});

test("calendar sync uses the trim list only when the event says trim and never guesses", () => {
  const jobs = [
    { jobId: "job_main", address: "123 Main St", client: "BluSky", projectManager: "Sam", status: "active" },
    { jobId: "job_oak", address: "45 Oak Ave", status: "active" }
  ];
  const materials = [
    { listId: "L1", jobId: "job_main", listKind: "materials", savedAt: "2026-12-01T00:00:00Z", itemsJson: JSON.stringify([{ name: "Box", qty: 2, unit: "ea" }]) },
    { listId: "L2", jobId: "job_main", listKind: "trim", savedAt: "2026-12-02T00:00:00Z", description: "Devices", itemsJson: JSON.stringify([{ name: "Plate", qty: 4, unit: "ea" }]) }
  ];
  const events = [
    { eventId: "e1", title: "Trim at 123 Main St", description: "Bring a ladder", start: "2026-12-10T15:00:00Z" },
    { eventId: "e2", title: "123 Main St panel", description: "", start: "2026-12-11T15:00:00Z" },
    { eventId: "e3", title: "Trim tomorrow", description: "", start: "2026-12-12T15:00:00Z" },
    { eventId: "e4", title: "123 Main St and 45 Oak Ave", description: "", start: "2026-12-13T15:00:00Z" },
    { eventId: "e5", title: "Dentist", description: "personal", start: "2026-12-14T15:00:00Z" }
  ];
  const plan = logic.planCalendarSync(events, jobs, materials);
  assert.equal(plan.updates.length, 2);
  const trim = plan.matched.find((row) => row.eventId === "e1");
  const rough = plan.matched.find((row) => row.eventId === "e2");
  assert.equal(trim.listKind, "trim");
  assert.equal(trim.items[0].name, "Plate");
  assert.match(trim.description, /List: Trim/);
  assert.match(trim.description, /Client: BluSky/);
  assert.match(trim.description, /Project manager: Sam/);
  assert.match(trim.description, /Bring a ladder/);
  assert.equal(rough.listKind, "materials");
  assert.equal(rough.items[0].name, "Box");
  assert.equal(plan.flagged.find((row) => row.eventId === "e3").reason, "unmatched");
  assert.equal(plan.flagged.find((row) => row.eventId === "e4").reason, "ambiguous");
  assert.equal(plan.flagged.some((row) => row.eventId === "e5"), false);
  assert.equal(plan.updates.some((row) => row.eventId === "e3" || row.eventId === "e4" || row.eventId === "e5"), false);
  const again = logic.planCalendarSync(events.map((event) => {
    const update = plan.updates.find((row) => row.eventId === event.eventId);
    return update ? Object.assign({}, event, { description: update.description }) : event;
  }), jobs, materials);
  assert.equal(again.updates.length, 0);
  assert.equal(again.matched.find((row) => row.eventId === "e2").listKind, "materials");
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: ada.directory, materials });
  deps.listJobs = () => jobs;
  deps.listJobEvents = () => ({ ok: false, reason: "calendar-not-shared" });
  const blocked = logic.handleRequest({ method: "POST", path: "/api/jobs/schedule", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, "calendar-not-shared");
  assert.equal(blocked.matched.length, 0);
  deps.listJobEvents = () => ({ ok: true, events });
  const live = logic.handleRequest({ method: "POST", path: "/api/jobs/schedule", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(live.ok, true);
  assert.equal(live.matched.length, 2);
  assert.equal(live.flagged.length, 2);
});

test("photo paths follow the Jobs folder tree and the migration does not guess", () => {
  assert.equal(logic.contractorFolderForClient("BluSky Restoration").folder, "BluSky");
  assert.equal(logic.contractorFolderForClient("  ").folder, "Homeowners");
  assert.equal(logic.contractorFolderForClient("homeowner").folder, "Homeowners");
  assert.equal(logic.contractorFolderForClient("PuroClean").folder, "PuroClean");
  assert.equal(logic.contractorFolderForClient("Togadere Properties").folder, "Togadere Properties");
  assert.equal(logic.contractorFolderForClient("Pleasant Valley").ok, false);
  assert.equal(logic.jobFolderName("2933 Mockingbird Dr, St. Charles, MO 63301").value, "2933 Mockingbird Dr, St. Charles");
  assert.equal(logic.jobFolderName("714 Albers Ln, Bethalto, IL 62010").value, "714 Albers Ln, Bethalto IL");
  assert.equal(logic.jobFolderName("405 Sue-Andra Dr, Collinsville IL").value, "405 Sue-Andra Dr, Collinsville IL");
  assert.equal(logic.resolveJobFolder("6 Crestwyck Ct, Lake Saint Louis, MO 63367", ["6 Crestwyck Ct, Lake St. Louis"]).value, "6 Crestwyck Ct, Lake St. Louis");
  assert.equal(logic.assertInsideJobPhotos("Job Photos/Other/99 Oak/Finished/99 Oak - Finished - 2026-11-01 - abc12345.jpg").ok, true);
  assert.equal(logic.assertNewJobPhotoPath("Job Photos/BluSky/123 Main St/Rough-In/a.jpg").ok, false);
  assert.equal(logic.assertInsideJobPhotos("Desktop/Robinson Electrical/Accounting/.Proposals/Bid.pdf").ok, false);
  assert.equal(logic.assertPhotoListPath("Desktop/Robinson Electrical/Jobs").ok, true);
  assert.equal(logic.assertPhotoListPath("Desktop/Robinson Electrical/Accounting").ok, false);
  assert.equal(logic.assertPhotoListPath("Desktop/Robinson Electrical/Jobs/Not A Contractor").ok, true);

  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const jobs = [{
    jobId: "job_mockingbird",
    address: "2933 Mockingbird Dr, St. Charles, MO 63301",
    client: "BluSky Restoration",
    status: "active"
  }, {
    jobId: "job_home",
    address: "1002 Barton St, St. Louis, MO 63104",
    client: "",
    status: "active"
  }, {
    jobId: "job_barton_scout",
    address: "1002 Barton St, St. Louis, MO 63104",
    client: "Scout Roe Construction",
    status: "active"
  }];
  const deps = memoryDeps({ employees: ada.directory, graph: true });
  deps.listJobs = () => jobs;
  const saved = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/Horn%20Restoration/jobs/wrong/stages/rough-in",
    token: "ada-token-12345678",
    body: { jobId: "job_mockingbird", dateStamp: "2026-12-12", uniqueId: "abc12345", contentBase64: "/9j/2Q==" }
  }, deps);
  assert.equal(saved.status, 202);
  assert.equal(saved.path, "Desktop/Robinson Electrical/Jobs/BluSky/2933 Mockingbird Dr, St. Charles/Photos/Rough-In/2933 Mockingbird Dr, St. Charles - Rough-In - 2026-12-12 - abc12345.jpg");
  const home = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/BluSky/jobs/1002%20Barton%20St/stages/trim",
    token: "ada-token-12345678",
    body: { jobId: "job_home", dateStamp: "2026-12-12", uniqueId: "abc12345", contentBase64: "/9j/2Q==" }
  }, deps);
  assert.equal(home.status, 202);
  assert.equal(home.path.startsWith("Desktop/Robinson Electrical/Jobs/Homeowners/1002 Barton St, St. Louis/Photos/Trim/"), true);
  const unknown = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/Acme%20Roofing/jobs/9%20Pine/stages/finished",
    token: "ada-token-12345678",
    body: { dateStamp: "2026-12-12", uniqueId: "abc12345", contentBase64: "/9j/2Q==" }
  }, deps);
  assert.equal(unknown.status, 400);
  assert.equal(unknown.error, "unmatched-contractor");

  const legacy = [
    { contractor: "BluSky", job: "2933 Mockingbird Dr, St. Charles", stage: "Rough-In", files: [{ id: "file-1", name: "panel.jpg" }] },
    { contractor: "Other", job: "1002 Barton St, St. Louis", stage: "Trim", files: [{ id: "file-2", name: "trim.jpg" }] },
    { contractor: "Horn Restoration", job: "7 Taylor Estates, St. Louis", stage: "Finished", files: [{ id: "file-3", name: "done.jpg" }] },
    { contractor: "BluSky", job: "2933 Mockingbird Dr, St. Charles", stage: "Notes", files: [{ id: "file-4", name: "note.jpg" }] }
  ];
  const calls = [];
  const plan = logic.planJobPhotoMigration(legacy, jobs);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.applied, false);
  assert.equal(plan.moves.length, 1);
  assert.equal(plan.moves[0].to, "Desktop/Robinson Electrical/Jobs/BluSky/2933 Mockingbird Dr, St. Charles/Photos/Rough-In/panel.jpg");
  assert.equal(plan.moves[0].jobId, "job_mockingbird");
  assert.equal(plan.ambiguous.length, 1);
  assert.equal(plan.ambiguous[0].job, "1002 Barton St, St. Louis");
  assert.equal(plan.unmatched.some((row) => row.job === "7 Taylor Estates, St. Louis"), true);
  assert.equal(plan.unmatched.some((row) => row.reason === "unknown-stage"), true);
  const lines = logic.jobPhotoMigrationLines(plan).join("\n");
  assert.match(lines, /DRY RUN/);
  assert.match(lines, /UNMATCHED/);
  assert.match(lines, /AMBIGUOUS/);
  assert.equal(/MOVED/.test(lines), false);
  const refused = logic.applyJobPhotoMigration(plan, {
    graphMove(move) { calls.push(move); return { id: "moved" }; },
    graphEnsureFolder(path) { calls.push(path); }
  }, false);
  assert.equal(refused.reason, "confirm-required");
  assert.equal(calls.length, 0);
  const applied = logic.applyJobPhotoMigration(plan, {
    graphMove(move) { calls.push(move); return { id: "moved" }; },
    graphEnsureFolder(path) { calls.push(path); }
  }, true);
  assert.equal(applied.applied, true);
  assert.equal(applied.moved.length, 1);
  assert.equal(calls[1].to, plan.moves[0].to);
  assert.equal(applied.moved.some((row) => String(row.to).indexOf("Taylor") !== -1), false);
  assert.equal(applied.moved.some((row) => String(row.to).indexOf("Barton") !== -1), false);
});

test("scope falls back to the owner's scope files by JR number, then by street address", () => {
  const fixture = (name) => ({ name, text: readFileSync(new URL("./fixtures/" + name, import.meta.url), "utf8") });
  const added = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: added.directory });
  const eason = jobIdForLabel("1222 Scenic Dr, Herculaneum, MO 63048");
  const lake = jobIdForLabel("29 Lakemont Drive, St. Charles");
  const unknown = jobIdForLabel("500 Nowhere Rd");
  deps.listScopes = () => [];
  deps.listJobs = () => [
    { jobId: eason, address: "1222 Scenic Dr, Herculaneum, MO 63048", status: "active" },
    { jobId: lake, address: "29 Lakemont Drive, St. Charles", status: "active" },
    { jobId: unknown, address: "500 Nowhere Rd", status: "active" }
  ];
  deps.listScopeFiles = () => ({ ok: true, files: [fixture("JR11526.txt"), fixture("JR10026.txt"), fixture("JR13526.txt")] });
  const ask = (body) => logic.handleRequest({ method: "POST", path: "/api/scope", token: "ada-token-12345678", body }, deps);

  const byAddress = ask({ jobId: eason });
  assert.equal(byAddress.reason, "scope-file");
  assert.equal(Object.keys(byAddress.scope).sort().join(","), "address,jobId,tasks");
  assert.ok(byAddress.scope.tasks.length >= 5);
  assert.ok(byAddress.scope.tasks[0].startsWith("Remove the existing 200 amp main breaker panel"));
  assert.ok(Math.max(...byAddress.scope.tasks.map((task) => task.length)) > 240, "long tasks are not cut at 240 characters");
  assert.equal(JSON.stringify(byAddress).includes("$"), false);
  assert.equal(JSON.stringify(byAddress).includes("SCOPE OF WORK"), false);

  const abbreviated = ask({ jobId: lake });
  assert.equal(abbreviated.reason, "scope-file");
  assert.ok(abbreviated.scope.tasks[0].includes("Ameren"));

  const byNumber = ask({ jobId: "JR13526" });
  assert.equal(byNumber.reason, "scope-file");

  const none = ask({ jobId: unknown });
  assert.equal(none.scope, null);
  assert.equal(none.reason, "no-scope");

  deps.listScopes = () => [{ jobId: eason, address: "1222 Scenic Dr", tasksJson: JSON.stringify(["Sheet task"]) }];
  assert.equal(ask({ jobId: eason }).scope.tasks[0], "Sheet task");
  deps.listScopes = () => [];

  deps.listScopeFiles = () => { throw new Error("graph-401"); };
  assert.equal(ask({ jobId: eason }).scope, null);
  deps.listScopeFiles = () => ({ ok: true, files: [{ name: "JR20000.txt", text: "JR20000 \u2013 A \u2013 1222 Scenic Dr\n\nSCOPE OF WORK\n\u2022 One\n" }, fixture("JR11526.txt")] });
  assert.equal(ask({ jobId: eason }).reason, "ambiguous");

  const priced = logic.parseScopeFile("JR99999.txt", "JR99999 \u2013 Cust \u2013 1 Main St\n\nSCOPE OF WORK\n\u2022 Install panel $1,200\n\u2022 Total $5,000\nwrapped line\n\u2022 Mount it\n");
  assert.equal(priced.number, "JR99999");
  assert.equal(JSON.stringify(logic.sanitizeScopeTasks(priced.tasks, 700)), JSON.stringify(["Install panel", "Mount it"]));
  assert.equal(logic.assertScopesRead("Desktop/Robinson Electrical/Accounting/Scopes").ok, true);
  assert.equal(logic.assertScopesRead("Desktop/Robinson Electrical/Accounting/Invoices").ok, false);
  assert.equal(logic.assertScopesRead("Desktop/Robinson Electrical/Accounting/Scopes/../Invoices").ok, false);
});

test("proposals match the street on real file names, T&M is filed, and only an owner can file a job", () => {
  const jobs = [
    { jobId: "job_brook", address: "125 Brookfield Blvd, Wentzville, MO 63385", client: "BluSky Restoration", status: "active" },
    { jobId: "job_scenic", address: "1222 Scenic Dr, Herculaneum, MO 63048", client: "", status: "active" },
    { jobId: "job_albers", address: "714 Albers Ln, Bethalto, IL 62010", client: "BluSky Restoration", status: "active" }
  ];
  const matched = logic.matchProposalsToJobs([
    { name: "Robinson_Electrical_Proposal_125_Brookfield_Blvd.pdf", webUrl: "https://onedrive.example/brook", id: "b" },
    { name: "Proposal - Eason Scenic Dr.pdf", id: "s" },
    { name: "Proposal - Albers JR12326.pdf", id: "a" },
    { name: "Proposal_TEMPLATE.pdf", id: "t" },
    { name: "Generator Options.pdf", id: "g" }
  ], jobs);
  assert.equal(matched.byJob.job_brook[0].name, "Robinson_Electrical_Proposal_125_Brookfield_Blvd.pdf");
  assert.equal(matched.byJob.job_scenic[0].name, "Proposal - Eason Scenic Dr.pdf");
  assert.equal(matched.byJob.job_albers[0].name, "Proposal - Albers JR12326.pdf");
  assert.equal(matched.unmatched.includes("Proposal_TEMPLATE.pdf"), true);
  assert.equal(matched.unmatched.includes("Generator Options.pdf"), true);
  const two = logic.matchProposalFile("Proposal - Scenic Dr.pdf", jobs.concat([
    { jobId: "job_scenic2", address: "9 Scenic Dr, O'Fallon, MO 63366", status: "active" }
  ]));
  assert.equal(two.ambiguous, true);

  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const ownerDir = logic.assignEmployeeRole(ada.directory, "Ada", "owner").directory;
  const deps = memoryDeps({ employees: ownerDir, graph: true });
  deps.listJobs = () => deps.data.jobs;
  deps.saveJobs = (rows) => { deps.data.jobs = rows; };
  deps.data.jobs = jobs.map((job) => Object.assign({}, job));
  deps.listProposalFiles = () => ({ ok: true, files: [] });
  const none = logic.handleRequest({ method: "POST", path: "/api/jobs/proposals", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  assert.equal(none.files.length, 0);
  assert.equal(none.reason, "none");
  const saved = [];
  deps.saveJobText = (path, text) => { saved.push({ path, text }); return { ok: true }; };
  const tm = logic.handleRequest({
    method: "POST", path: "/api/materials", token: "ada-token-12345678",
    body: { listId: "TM1", jobId: "job_brook", address: "125 Brookfield Blvd, Wentzville, MO 63385", listKind: "tm", items: [{ name: "Panel", qty: 1, unit: "ea" }], labor100: 4 }
  }, deps);
  assert.equal(tm.status, 202);
  assert.equal(tm.tmSaved, true);
  assert.equal(saved[0].path, "Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville/T&M/undated-TM1.txt");
  assert.equal(saved[0].text.includes("Panel"), true);
  assert.equal(saved[0].text.includes("labor"), false);
  const crew = logic.addEmployeeRecord([], "Bea", "bea-token-12345678");
  const crewDeps = memoryDeps({ employees: crew.directory });
  crewDeps.listJobs = () => deps.data.jobs;
  crewDeps.saveJobs = (rows) => { deps.data.jobs = rows; };
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/file", token: "bea-token-12345678", body: { jobId: "job_brook" } }, crewDeps).status, 403);
  const moves = [];
  deps.moveJobFolder = (from, to) => { moves.push({ from, to }); return { ok: true }; };
  const filed = logic.handleRequest({ method: "POST", path: "/api/jobs/file", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  assert.equal(filed.ok, true);
  assert.equal(filed.folderMoved, true);
  assert.equal(moves[0].to, "Desktop/Robinson Electrical/Jobs/BluSky/Completed/125 Brookfield Blvd, Wentzville");
  assert.equal(deps.data.jobs.find((job) => job.jobId === "job_brook").status, "filed");
  const listed = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(listed.jobs.find((job) => job.jobId === "job_brook").status, "filed");
  const back = logic.handleRequest({ method: "POST", path: "/api/jobs/unfile", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  assert.equal(back.ok, true);
  assert.equal(moves[1].to, "Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville");
  assert.equal(deps.data.jobs.find((job) => job.jobId === "job_brook").status, "active");
  deps.moveJobFolder = () => ({ ok: false, reason: "folder-missing" });
  const missing = logic.handleRequest({ method: "POST", path: "/api/jobs/file", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  assert.equal(missing.ok, true);
  assert.equal(missing.folderMoved, false);
  assert.equal(missing.folderReason, "folder-missing");
  assert.equal(deps.data.jobs.find((job) => job.jobId === "job_brook").status, "filed");
  logic.handleRequest({ method: "POST", path: "/api/jobs/unfile", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  const restoreMoves = [];
  deps.moveJobFolder = (from, to) => { restoreMoves.push({ from, to }); return { ok: true }; };
  logic.handleRequest({ method: "POST", path: "/api/jobs/archive", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  const restoredFolder = logic.handleRequest({ method: "POST", path: "/api/jobs/restore", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  assert.equal(restoredFolder.ok, true);
  assert.equal(restoreMoves[0].from, "Desktop/Robinson Electrical/Jobs/BluSky/Completed/125 Brookfield Blvd, Wentzville");
  assert.equal(restoreMoves[0].to, "Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville");
  assert.equal(deps.data.jobs.find((job) => job.jobId === "job_brook").status, "active");
  assert.equal(logic.jobPhotoPath({ client: "BluSky Restoration", jobAddress: "714 Albers Ln, Bethalto, IL 62010", stageLabel: "Pre", fileName: "a.jpg" }).path.endsWith("/Photos/Pre/a.jpg"), true);
});

test("a client maps to a contractor folder only when that folder already exists", () => {
  const names = ["BluSky", "Homeowners", "Mike Brigante", "Kyle Winters", "MAI Flips"];
  assert.equal(logic.contractorFolderForClient("Mike Brigante", names).folder, "Mike Brigante");
  assert.equal(logic.contractorFolderForClient("mai flips", names).folder, "MAI Flips");
  assert.equal(logic.contractorFolderForClient("Kyle Winters", names).folder, "Kyle Winters");
  assert.equal(logic.contractorFolderForClient("BluSky Restoration", names).folder, "BluSky");
  assert.equal(logic.contractorFolderForClient("", names).folder, "Homeowners");
  assert.equal(logic.contractorFolderForClient("Nope Restoration", names).ok, false);
  assert.equal(logic.contractorFolderForClient("Mike Brigante").ok, false);
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: ada.directory, graph: true });
  deps.listJobs = () => [{ jobId: "job_mike", address: "10 Pine St, Ballwin, MO 63011", client: "Mike Brigante", status: "active" }];
  deps.listContractorFolders = () => ({ ok: true, names: names });
  const saved = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/Mike%20Brigante/jobs/10%20Pine%20St/stages/rough-in",
    token: "ada-token-12345678",
    body: { jobId: "job_mike", dateStamp: "2026-12-12", uniqueId: "abc12345", contentBase64: "/9j/2Q==" }
  }, deps);
  assert.equal(saved.status, 202);
  assert.ok(saved.path.includes("/Jobs/Mike Brigante/10 Pine St, Ballwin/Photos/Rough-In/"));
  const refused = logic.handleRequest({
    method: "POST",
    path: "/api/job-photos/contractors/Nope/jobs/1%20Oak/stages/pre",
    token: "ada-token-12345678",
    body: { dateStamp: "2026-12-12", uniqueId: "abc12345", contentBase64: "/9j/2Q==" }
  }, deps);
  assert.equal(refused.status, 400);
  assert.equal(refused.error, "unmatched-contractor");
  assert.equal(deps.data.graphCalls.some((call) => String(call).indexOf("/Nope/") !== -1), false);
});

function fileItem(parent, name, extra) {
  return Object.assign({ ok: true, id: "ITEM123456", name, size: 410478, isFile: true, parentPath: "/drive/root:/" + parent.split("/").map(encodeURIComponent).join("/") }, extra || {});
}

test("the phone may open proposals and job files, and nothing else in OneDrive", () => {
  const P = "Desktop/Robinson Electrical/Accounting/.Proposals";
  const J = "Desktop/Robinson Electrical/Jobs";
  const ok = (parent, name, extra) => logic.assertJobFileItem(fileItem(parent, name, extra));
  assert.deepEqual(ok(P, "Robinson_Electrical_Proposal_125_Brookfield_Blvd.pdf").mimeType, "application/pdf");
  assert.equal(ok(P + "/BluSky", "BluSky - Joe Becerra.pdf").ok, true);
  assert.equal(ok(P + "/Job Proposals", "Estimate.pdf").ok, true);
  assert.equal(ok(J + "/BluSky/125 Brookfield Blvd, Wentzville", "Robinson_Electrical_Proposal_125_Brookfield_Blvd.pdf").ok, true);
  assert.equal(ok(J + "/BluSky/Completed/125 Brookfield Blvd, Wentzville", "Proposal.pdf").ok, true);
  assert.equal(ok(J + "/BluSky/125 Brookfield Blvd, Wentzville/T&M", "2026-12-12-TM1.txt").mimeType, "text/plain");
  assert.equal(ok(J + "/BluSky/Completed/125 Brookfield Blvd, Wentzville/T&M", "2026-12-12-TM1.txt").ok, true);
  assert.equal(ok(P, "PN3326.pdf.docx").mimeType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");

  const no = (parent, name, extra) => logic.assertJobFileItem(fileItem(parent, name, extra));
  assert.equal(no(J + "/BluSky/125 Brookfield Blvd, Wentzville/Photos/Pre-Job", "a.jpg").ok, false);
  assert.equal(no(J + "/BluSky/125 Brookfield Blvd, Wentzville/Photos/Pre-Job", "a.pdf").ok, false);
  assert.equal(no(J + "/BluSky/125 Brookfield Blvd, Wentzville/T&M", "bill.pdf").reason, "unsupported-file");
  assert.equal(no("Desktop/Robinson Electrical/Accounting/Invoices/Active Invoices", "JR14426.pdf").reason, "outside-job-files");
  assert.equal(no("Desktop/Robinson Electrical/Accounting", "2026_Business_Ledger.pdf").reason, "outside-job-files");
  assert.equal(no(P + "/BluSky/Deeper", "x.pdf").reason, "outside-job-files");
  assert.equal(no(J, "loose.pdf").reason, "outside-job-files");
  assert.equal(no(J + "/BluSky", "loose.pdf").reason, "outside-job-files");
  assert.equal(no(J + "/Accounting/Payroll/stub", "stub.pdf").reason, "outside-job-files");
  assert.equal(no("Desktop/Robinson Electrical/Bids/Job", "bid.pdf").reason, "outside-job-files");
  assert.equal(no("Documents", "notes.pdf").reason, "outside-job-files");
  assert.equal(no(P, "ledger.xlsx").reason, "unsupported-file");
  assert.equal(no(P, "noext").reason, "unsupported-file");
  assert.equal(no(P, "a/b.pdf").ok, false);
  assert.equal(no(P, "..").ok, false);
  assert.equal(no(P, "x.pdf", { isFile: false }).reason, "not-a-file");
  assert.equal(no(P, "x.pdf", { size: 11 * 1024 * 1024 }).reason, "file-too-large");
  assert.equal(logic.assertJobFileItem({ ok: false, reason: "file-not-found" }).reason, "file-not-found");
  assert.equal(logic.assertJobFileItem({ ok: true, name: "x.pdf", isFile: true, parentPath: "/drive/root:/Desktop/Robinson%20Electrical/Jobs/../Accounting" }).ok, false);
  assert.equal(logic.assertJobFileItem({ ok: true, name: "x.pdf", isFile: true, parentPath: "/drive/root:/%E0%A4%A" }).ok, false);
});

test("the file route needs the employee token, checks the folder first, and returns base64 with a name and type", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const P = "Desktop/Robinson Electrical/Accounting/.Proposals";
  const TM = "Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville/T&M";
  const items = {
    GOOD12345: fileItem(TM, "2026-12-12-TM1.txt", { id: "GOOD12345" }),
    PROP12345: fileItem(P, "Robinson_Electrical_Proposal_125_Brookfield_Blvd.pdf", { id: "PROP12345" }),
    JOBPDF123: fileItem("Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville", "Proposal.pdf", { id: "JOBPDF123" }),
    PHOTO1234: fileItem("Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville/Photos/Pre-Job", "a.pdf", { id: "PHOTO1234" }),
    BILL12345: fileItem("Desktop/Robinson Electrical/Accounting/Invoices/Active Invoices", "JR1.pdf", { id: "BILL12345" }),
    BIG123456: fileItem(P, "big.pdf", { id: "BIG123456", size: 20 * 1024 * 1024 })
  };
  const make = (extra) => {
    const deps = memoryDeps({ employees: ada.directory, graph: true });
    deps.contentCalls = [];
    deps.graphItemInfo = (id) => items[id] || { ok: false, reason: "file-not-found" };
    deps.graphItemContent = (id) => { deps.contentCalls.push(id); return { contentBase64: "JVBERi0xLjQK" }; };
    return Object.assign(deps, extra || {});
  };
  const call = (deps, body, token) => logic.handleRequest({ method: "POST", path: "/api/jobs/proposal-file", token: token === undefined ? "ada-token-12345678" : token, body }, deps);

  const deps = make();
  const good = call(deps, { id: "GOOD12345" });
  assert.equal(good.status, 200);
  assert.equal(good.ok, true);
  assert.equal(good.name, "2026-12-12-TM1.txt");
  assert.equal(good.mimeType, "text/plain");
  assert.equal(good.contentBase64, "JVBERi0xLjQK");
  assert.deepEqual(deps.contentCalls, ["GOOD12345"]);

  assert.equal(call(make(), { id: "GOOD12345" }, "").status, 401);
  assert.equal(call(make(), { id: "GOOD12345" }, "wrong-token-123456").status, 401);
  const unauth = make();
  call(unauth, { id: "GOOD12345" }, "wrong-token-123456");
  assert.deepEqual(unauth.contentCalls, []);

  // The priced proposal never reaches the phone, for any role: the file is not even downloaded.
  const owner = logic.assignEmployeeRole(ada.directory, "Ada", "owner").directory;
  for (const directory of [ada.directory, owner]) {
    const proposalDeps = make();
    proposalDeps.employees = () => directory;
    for (const id of ["PROP12345", "JOBPDF123"]) {
      const res = call(proposalDeps, { id });
      assert.equal(res.status, 403);
      assert.equal(res.error, "tasks-only");
      assert.equal(res.contentBase64, undefined);
    }
    assert.deepEqual(proposalDeps.contentCalls, []);
  }

  const refused = make();
  assert.equal(call(refused, { id: "PHOTO1234" }).status, 403);
  assert.equal(call(refused, { id: "PHOTO1234" }).error, "outside-job-files");
  assert.equal(call(refused, { id: "BILL12345" }).error, "outside-job-files");
  assert.equal(call(refused, { id: "BIG123456" }).status, 413);
  assert.equal(call(refused, { id: "NOPE12345" }).status, 404);
  assert.equal(call(refused, { id: "NOPE12345" }).error, "file-not-found");
  assert.equal(call(refused, { id: "../../etc/passwd" }).status, 400);
  assert.equal(call(refused, { id: "" }).status, 400);
  assert.equal(call(refused, {}).error, "bad-id");
  assert.deepEqual(refused.contentCalls, []);
  assert.equal(JSON.stringify(refused.data.graphCalls).includes("Accounting"), false);

  const off = logic.handleRequest({ method: "POST", path: "/api/jobs/proposal-file", token: "ada-token-12345678", body: { id: "GOOD12345" } }, memoryDeps({ employees: ada.directory }));
  assert.equal(off.status, 503);
  assert.equal(off.error, "not-connected");

  const broken = make({ graphItemContent() { throw new Error("graph-500"); } });
  assert.equal(call(broken, { id: "GOOD12345" }).status, 502);
  const infoBroken = make({ graphItemInfo() { throw new Error("graph-401"); } });
  assert.equal(call(infoBroken, { id: "GOOD12345" }).error, "file-unavailable");
  const empty = make({ graphItemContent() { return { contentBase64: "" }; } });
  assert.equal(call(empty, { id: "GOOD12345" }).status, 502);

  for (const method of ["PUT", "PATCH", "DELETE"]) {
    assert.equal(logic.handleRequest({ method, path: "/api/jobs/proposal-file", token: "ada-token-12345678", body: { id: "GOOD12345" } }, make()).status, 403);
  }
});

test("the proposal list carries no link to the priced document", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: ada.directory });
  deps.listJobs = () => [{ jobId: "job_brook", address: "125 Brookfield Blvd, Wentzville, MO 63385", client: "BluSky Restoration", status: "active" }];
  deps.listProposalFiles = () => ({ ok: true, files: [{ id: "GOOD12345", name: "Robinson_Electrical_Proposal_125_Brookfield_Blvd.pdf", webUrl: "https://onedrive.live.com?cid=1&id=2" }] });
  const res = logic.handleRequest({ method: "POST", path: "/api/jobs/proposals", token: "ada-token-12345678", body: { jobId: "job_brook" } }, deps);
  assert.equal(res.files[0].id, "GOOD12345");
  assert.equal(res.files[0].webUrl, "");
  assert.equal(res.tasksOnly, true);
  assert.equal(JSON.stringify(res).includes("onedrive.live.com"), false);
});


test("file failures carry a step code, are logged without secrets, and the log is owner-only", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const owner = logic.assignEmployeeRole(ada.directory, "Ada", "owner").directory;
  const withBea = logic.addEmployeeRecord(owner, "Bea", "bea-token-12345678").directory;
  const P = "Desktop/Robinson Electrical/Accounting/.Proposals";
  const logged = [];
  const make = (content, info) => {
    const deps = memoryDeps({ employees: withBea, graph: true });
    deps.graphItemInfo = info || (() => fileItem("Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville/T&M", "2026-12-12-TM1.txt", { id: "2B5D0A87E3E9B891!s2f1eb4c202e94fa9bcfad6ef84b712ce", downloadUrl: "https://my.microsoftpersonalcontent.com/x?tempauth=SECRET" }));
    deps.graphItemContent = content;
    deps.logFileFailure = (entry) => logged.push(entry);
    deps.readFileFailures = () => logged.slice();
    return deps;
  };
  const call = (deps, token) => logic.handleRequest({ method: "POST", path: "/api/jobs/proposal-file", token: token || "ada-token-12345678", body: { id: "2B5D0A87E3E9B891!s2f1eb4c202e94fa9bcfad6ef84b712ce" } }, deps);

  let seenInfo = null;
  const ok = call(make((id, info) => { seenInfo = info; return { contentBase64: "JVBERi0=" }; }));
  assert.equal(ok.status, 200);
  assert.equal(seenInfo.parentPath.includes("T%26M"), true);
  assert.equal(JSON.stringify(ok).includes("tempauth"), false);

  const failed = call(make(() => { throw new Error("download-401,content-401"); }));
  assert.equal(failed.status, 502);
  assert.equal(failed.error, "file-unavailable");
  assert.equal(failed.code, "download-401,content-401");
  const leaky = call(make(() => { throw new Error("Exception: Request failed for https://my.microsoftpersonalcontent.com/x?tempauth=SECRET returned code 401"); }));
  assert.equal(leaky.code, "exception");
  const infoFail = call(make(() => ({ contentBase64: "x" }), () => { throw new Error("info-401"); }));
  assert.equal(infoFail.code, "info-401");
  const empty = call(make(() => ({ contentBase64: "" })));
  assert.equal(empty.code, "content-empty");
  assert.equal(logged.length, 4);
  assert.equal(JSON.stringify(logged.map((row) => row.stage)), JSON.stringify(["content", "content", "info", "content"]));
  assert.equal(JSON.stringify(logged).includes("SECRET"), false);
  assert.equal(JSON.stringify(logged).includes("https://"), false);
  assert.equal(logged[0].item.length, 10);

  const log = logic.handleRequest({ method: "POST", path: "/api/debug/file-log", token: "ada-token-12345678", body: {} }, make(() => ({})));
  assert.equal(log.status, 200);
  assert.equal(log.failures.length, 4);
  const crewLog = logic.handleRequest({ method: "POST", path: "/api/debug/file-log", token: "bea-token-12345678", body: {} }, make(() => ({})));
  assert.equal(crewLog.status, 403);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/debug/file-log", token: "", body: {} }, make(() => ({}))).status, 401);
  assert.equal(logic.safeFailureCode("Error: download-403"), "download-403");
  assert.equal(logic.safeFailureCode("https://x"), "exception");
});

test("the job screen reads every folder in one parallel round and answers in one call", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const jobs = [{ jobId: "job_rush", address: "1201 Rushmore, Sikeston, MO 63801", client: "BluSky Restoration", status: "active" }];
  const paths = logic.jobDetailPrefetchPaths(jobs[0], ["BluSky", "MAI Flips"]);
  const root = "Desktop/Robinson Electrical/Jobs/BluSky";
  for (const want of [root, root + "/Completed", root + "/1201 Rushmore, Sikeston", root + "/1201 Rushmore, Sikeston/T&M", root + "/Completed/1201 Rushmore, Sikeston/T&M", root + "/1201 Rushmore, Sikeston/Photos/Pre", root + "/1201 Rushmore, Sikeston/Photos/Finished"]) {
    assert.ok(paths.includes(want), want);
  }
  assert.equal(paths.some((p) => /accounting|payroll|invoice/i.test(p)), false);
  assert.equal(new Set(paths).size, paths.length);
  for (const p of paths) assert.equal(logic.assertPhotoListPath(p).ok, true, p);

  const deps = memoryDeps({ employees: ada.directory, graph: true });
  deps.listJobs = () => jobs;
  deps.listContractorFolders = () => ({ ok: true, names: ["BluSky", "MAI Flips"] });
  deps.data.materials = [{ listId: "L1", jobId: "job_rush", listKind: "materials", savedAt: "2026-12-01T00:00:00Z", itemsJson: JSON.stringify([{ name: "Box", qty: 2, unit: "ea" }]) }];
  let manyCalls = 0;
  const listing = {};
  listing[root] = [{ id: "f1", name: "1201 Rushmore, Sikeston", folder: true }];
  listing[root + "/1201 Rushmore, Sikeston"] = [{ id: "2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713", name: "PN0226.pdf", webUrl: "https://onedrive.live.com/x" }, { id: "d1", name: "Photos", folder: true }];
  listing[root + "/1201 Rushmore, Sikeston/T&M"] = [{ id: "t1", name: "2026-12-12-TM1.txt" }];
  listing[root + "/1201 Rushmore, Sikeston/Photos/Pre"] = [{ id: "p1", name: "pre1.jpg" }, { id: "p2", name: "pre2.jpg" }];
  deps.graphListMany = (list) => {
    manyCalls += 1;
    const out = {};
    list.forEach((p) => { out[p] = listing[p] || []; });
    return out;
  };
  const serial = [];
  deps.graphList = (p) => { serial.push(p); return listing[p] || []; };
  deps.listJobFolderFiles = (list) => { serial.push("files:" + list.join("|")); return { ok: true, files: [] }; };
  let proposalReads = 0;
  deps.listProposalFiles = () => { proposalReads += 1; return { ok: true, files: [] }; };
  let jobReads = 0;
  const baseJobs = deps.listJobs;
  deps.listJobs = () => { jobReads += 1; return baseJobs(); };
  deps.listJobEvents = () => ({ ok: true, events: [] });
  const res = logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "ada-token-12345678", body: { jobId: "job_rush" } }, deps);
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(manyCalls, 1);
  assert.equal(serial.length, 0, serial.join(" ; "));
  assert.equal(proposalReads, 1);
  assert.ok(jobReads <= 2, "jobs sheet read " + jobReads + " times");
  assert.equal(res.proposals.files.length, 1);
  assert.equal(res.proposals.files[0].name, "PN0226.pdf");
  assert.equal(res.proposals.files[0].id, "2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713");
  assert.equal(res.proposals.tmFiles[0].name, "2026-12-12-TM1.txt");
  assert.equal(JSON.stringify(res.photos.pre.map((p) => p.name)), JSON.stringify(["pre1.jpg", "pre2.jpg"]));
  assert.equal(res.photos.finished.length, 0);
  assert.equal(res.lists.lists.length, 1);
  assert.equal(res.schedule.ok, true);
  assert.equal(res.job.client, "BluSky Restoration");
  assert.equal(typeof res.timing.total, "number");

  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "ada-token-12345678", body: { jobId: "nope" } }, deps).status, 404);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "ada-token-12345678", body: {} }, deps).status, 400);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "bad-token-123456", body: { jobId: "job_rush" } }, deps).status, 401);
  const off = memoryDeps({ employees: ada.directory });
  off.listJobs = () => jobs;
  const offline = logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "ada-token-12345678", body: { jobId: "job_rush", withSchedule: false } }, off);
  assert.equal(offline.status, 200);
  assert.equal(offline.photoReason, "not-connected");
  assert.equal(offline.schedule, null);
});

function loadGraph(fetchImpl, fetchAllImpl) {
  const logicCode = readFileSync(new URL("../apps-script/Logic.js", import.meta.url), "utf8");
  const graphCode = readFileSync(new URL("../apps-script/Graph.js", import.meta.url), "utf8");
  const context = {
    UrlFetchApp: { fetch: fetchImpl, fetchAll: fetchAllImpl || ((reqs) => reqs.map((r) => fetchImpl(r.url, r))) },
    Utilities: { base64Encode: (bytes) => Buffer.from(bytes).toString("base64") }
  };
  vm.createContext(context);
  vm.runInContext(logicCode, context);
  vm.runInContext(graphCode, context);
  vm.runInContext("microsoftService_ = function () { return { getAccessToken: function () { return 'FAKE-TOKEN'; } }; };", context);
  return context;
}

function fakeResponse(code, body, headers) {
  return {
    getResponseCode: () => code,
    getContent: () => Array.from(Buffer.from(body || "")),
    getContentText: () => String(body || ""),
    getAllHeaders: () => headers || {}
  };
}

test("file bytes come from the download link without Joe's token, then /content without following the redirect", () => {
  const calls = [];
  let g = loadGraph((url, opts) => {
    calls.push({ url, auth: !!(opts && opts.headers && opts.headers.Authorization), follow: opts && opts.followRedirects });
    if (url.startsWith("https://my.microsoftpersonalcontent.com/")) return fakeResponse(200, "%PDF-1.4");
    return fakeResponse(500, "");
  });
  const got = g.graphItemContent_("2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713", { downloadUrl: "https://my.microsoftpersonalcontent.com/personal/x/_layouts/15/download.aspx?UniqueId=1&tempauth=T" });
  assert.equal(Buffer.from(got.contentBase64, "base64").toString(), "%PDF-1.4");
  assert.equal(got.via, "download");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth, false);

  calls.length = 0;
  g = loadGraph((url, opts) => {
    calls.push({ url, auth: !!(opts && opts.headers && opts.headers.Authorization), follow: opts && opts.followRedirects });
    if (url.includes("download.aspx")) return fakeResponse(403, "");
    if (url.endsWith("/content")) return fakeResponse(302, "", { Location: "https://my.microsoftpersonalcontent.com/redirected" });
    if (url === "https://my.microsoftpersonalcontent.com/redirected") return fakeResponse(200, "%PDF-1.7");
    return fakeResponse(500, "");
  });
  const fallback = g.graphItemContent_("ITEM123456", { downloadUrl: "https://my.microsoftpersonalcontent.com/download.aspx?x=1" });
  assert.equal(fallback.via, "redirect");
  assert.deepEqual(calls.map((c) => [c.auth, c.follow]), [[false, true], [true, false], [false, true]]);

  g = loadGraph((url) => {
    if (url.endsWith("/content")) return fakeResponse(401, "");
    return fakeResponse(401, "");
  });
  assert.throws(() => g.graphItemContent_("ITEM123456", { downloadUrl: "https://my.microsoftpersonalcontent.com/d" }), /^Error: download-401,content-401$/);
  assert.throws(() => g.graphItemContent_("ITEM123456", {}), /download-missing,content-401/);
  g = loadGraph(() => { throw new Error("Address unavailable: https://secret"); });
  assert.throws(() => g.graphItemContent_("ITEM123456", { downloadUrl: "https://x/d" }), /^Error: download-exception,content-exception$/);
  assert.throws(() => g.graphItemContent_("../x", {}), /content-bad-id/);
});

test("item info keeps the download link for the server only, and folder listings run in parallel", () => {
  let g = loadGraph((url) => {
    if (url.includes("/items/")) return fakeResponse(200, JSON.stringify({ id: "A", name: "PN0226.pdf", size: 450824, file: {}, parentReference: { path: "/drive/root:/Desktop/Robinson Electrical/Jobs/BluSky/1201 Rushmore, Sikeston" }, "@microsoft.graph.downloadUrl": "https://my.microsoftpersonalcontent.com/d" }));
    return fakeResponse(404, "");
  });
  const info = g.graphItemInfo_("2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713");
  assert.equal(info.downloadUrl, "https://my.microsoftpersonalcontent.com/d");
  assert.equal(logic.assertJobFileItem(info).ok, true);
  g = loadGraph(() => fakeResponse(401, ""));
  assert.throws(() => g.graphItemInfo_("ITEM123456"), /info-401/);
  g = loadGraph(() => fakeResponse(404, ""));
  assert.equal(g.graphItemInfo_("ITEM123456").reason, "file-not-found");

  let batches = 0;
  g = loadGraph(() => fakeResponse(500, ""), (reqs) => {
    batches += 1;
    return reqs.map((r) => r.url.includes("T%26M") ? fakeResponse(404, "") : (r.url.includes("Photos") ? fakeResponse(500, "") : fakeResponse(200, JSON.stringify({ value: [{ id: "1", name: "PN0226.pdf" }] }))));
  });
  const root = "Desktop/Robinson Electrical/Jobs/BluSky/1201 Rushmore, Sikeston";
  const many = g.graphChildrenMany_([root, root + "/T&M", root + "/Photos/Pre", "Desktop/Robinson Electrical/Accounting/.Proposals"]);
  assert.equal(batches, 1);
  assert.equal(many[root][0].name, "PN0226.pdf");
  assert.equal(many[root + "/T&M"].length, 0);
  assert.equal(Object.prototype.hasOwnProperty.call(many, root + "/Photos/Pre"), false);
  assert.equal(Object.keys(many).some((k) => k.includes("Accounting")), false);
});



/* ---- 1.10.5: server cache for the jobs list and the job screen ---- */
function fakeCache(limit) {
  const store = new Map();
  const stats = { gets: 0, puts: 0, removes: 0, biggest: 0 };
  return {
    store, stats,
    get(key) { stats.gets += 1; return store.has(key) ? store.get(key) : null; },
    put(key, value) {
      if (String(value).length > (limit || 100000)) throw new Error("Argument too large: value");
      stats.puts += 1; stats.biggest = Math.max(stats.biggest, String(value).length); store.set(key, String(value));
    },
    remove(key) { stats.removes += 1; store.delete(key); }
  };
}

function cachedJobDeps(options) {
  const opts = options || {};
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  ada.directory[0].role = "owner";
  const jobs = [{ jobId: "job_rush", address: "1201 Rushmore, Sikeston, MO 63801", client: "BluSky Restoration", status: "active" }];
  const deps = memoryDeps({ employees: ada.directory, graph: true });
  const counts = { jobReads: 0, manyCalls: 0, proposalReads: 0 };
  deps.counts = counts;
  deps.jobsRows = jobs;
  deps.listJobs = () => { counts.jobReads += 1; return deps.jobsRows; };
  deps.saveJobs = (rows) => { deps.jobsRows = rows; };
  deps.listContractorFolders = () => ({ ok: true, names: ["BluSky", "MAI Flips"] });
  const root = "Desktop/Robinson Electrical/Jobs/BluSky";
  const listing = {};
  listing[root] = [{ id: "f1", name: "1201 Rushmore, Sikeston", folder: true }];
  listing[root + "/1201 Rushmore, Sikeston"] = [{ id: "2B5D0A87E3E9B891!s5a0fef6822cd417992dcd12b0f0c8713", name: "PN0226.pdf", webUrl: "https://onedrive.live.com/x" }, { id: "d1", name: "Photos", folder: true }];
  listing[root + "/1201 Rushmore, Sikeston/Photos/Pre"] = [{ id: "p1", name: "pre1.jpg" }];
  deps.listing = listing;
  deps.graphListMany = (list) => { counts.manyCalls += 1; const out = {}; list.forEach((p) => { out[p] = deps.listing[p] || []; }); return out; };
  deps.listJobFolderFiles = () => ({ ok: true, files: [] });
  deps.listProposalFiles = () => { counts.proposalReads += 1; return { ok: true, files: [] }; };
  deps.listJobEvents = () => ({ ok: true, events: [] });
  deps.data.materials = [{ listId: "L1", jobId: "job_rush", listKind: "materials", savedAt: "2026-12-01T00:00:00Z", itemsJson: JSON.stringify([{ name: "Box é", qty: 2, unit: "ea" }]) }];
  if (opts.cache !== false) deps.cache = opts.cache || fakeCache();
  return deps;
}
const detailReq = (token, extra) => ({ method: "POST", path: "/api/jobs/detail", token: token || "ada-token-12345678", body: Object.assign({ jobId: "job_rush" }, extra || {}) });

test("the job screen is cached about five minutes, timing says hit or miss, and a hit does no Graph work", () => {
  const deps = cachedJobDeps();
  const first = logic.handleRequest(detailReq(), deps);
  assert.equal(first.status, 200);
  assert.equal(first.timing.cache, "miss");
  const manyAfterFirst = deps.counts.manyCalls;
  assert.equal(manyAfterFirst, 1);
  const second = logic.handleRequest(detailReq(), deps);
  assert.equal(second.timing.cache, "hit");
  assert.equal(typeof second.timing.total, "number");
  assert.equal(deps.counts.manyCalls, manyAfterFirst, "a hit makes no Graph call");
  assert.equal(deps.counts.proposalReads, 1);
  const strip = (res) => JSON.stringify(Object.assign({}, res, { timing: null }));
  assert.equal(strip(second), strip(first));
  assert.equal(second.proposals.files[0].name, "PN0226.pdf");
  assert.equal(second.lists.lists[0].items[0].name, "Box é", "non-ASCII text survives the cache");
  const withoutSchedule = logic.handleRequest(detailReq("", { withSchedule: false }), deps);
  assert.equal(withoutSchedule.timing.cache, "miss");
  assert.equal(withoutSchedule.schedule, null);
  const plain = cachedJobDeps({ cache: false });
  assert.equal(logic.handleRequest(detailReq(), plain).timing.cache, "off");
});

test("the token is checked before any cache read, so a bad token never sees cached data", () => {
  const cache = fakeCache();
  const deps = cachedJobDeps({ cache });
  assert.equal(logic.handleRequest(detailReq(), deps).status, 200);
  const before = cache.stats.gets;
  for (const body of [detailReq("bad-token-123456"), detailReq("another-bad-token-1")]) {
    const res = logic.handleRequest(body, deps);
    assert.equal(res.status, 401);
    assert.equal(res.jobId, undefined);
    assert.equal(res.proposals, undefined);
  }
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs", token: "bad-token-123456", body: {} }, deps).status, 401);
  assert.equal(cache.stats.gets, before, "no cache read happened for the rejected calls");
});

test("a big job screen is split into chunks under the 100KB cache limit and comes back whole", () => {
  const cache = fakeCache(100000);
  const deps = cachedJobDeps({ cache });
  const items = [];
  for (let i = 0; i < 3500; i += 1) items.push({ name: "Item number " + i + " with a long description é", qty: i, unit: "ea" });
  deps.data.materials = [{ listId: "L1", jobId: "job_rush", listKind: "materials", savedAt: "2026-12-01T00:00:00Z", itemsJson: JSON.stringify(items) }];
  const first = logic.handleRequest(detailReq(), deps);
  assert.equal(first.status, 200);
  assert.equal(first.timing.cache, "miss");
  assert.ok(JSON.stringify(first).length > 100000, "the answer is over 100KB");
  assert.ok(cache.stats.biggest <= 90010, "no stored value is over the chunk size");
  assert.ok([...cache.store.keys()].some((key) => /#1$/.test(key)), "more than one chunk was stored");
  const second = logic.handleRequest(detailReq(), deps);
  assert.equal(second.timing.cache, "hit");
  assert.equal(second.lists.lists[0].items.length, 3500);
  assert.equal(second.lists.lists[0].items[3499].name, "Item number 3499 with a long description é");
  cache.store.delete([...cache.store.keys()].find((key) => /#1$/.test(key)));
  assert.equal(logic.handleRequest(detailReq(), deps).timing.cache, "miss", "a missing chunk is a miss, never half an answer");
});

test("uploads, list saves, and T&M saves drop that job's cached screen; file-away and job edits drop everything", () => {
  const deps = cachedJobDeps();
  const warm = () => { logic.handleRequest(detailReq(), deps); return logic.handleRequest(detailReq(), deps).timing.cache; };
  assert.equal(warm(), "hit");

  const upload = logic.handleRequest({ method: "POST", path: "/api/job-photos/contractors/BluSky%20Restoration/jobs/1201%20Rushmore%2C%20Sikeston%2C%20MO%2063801/stages/pre", token: "ada-token-12345678", body: { jobId: "job_rush", contentBase64: "QUJD", dateStamp: "2026-12-12", uniqueId: "u1" } }, deps);
  assert.equal(upload.status, 202, JSON.stringify(upload));
  assert.equal(logic.handleRequest(detailReq(), deps).timing.cache, "miss", "an upload clears the job");
  assert.equal(warm(), "hit");

  const saved = logic.handleRequest({ method: "POST", path: "/api/materials", token: "ada-token-12345678", body: { address: "1201 Rushmore, Sikeston, MO 63801", jobId: "job_rush", listKind: "materials", items: [{ name: "Box", qty: 1, unit: "ea" }] } }, deps);
  assert.equal(saved.status, 202, JSON.stringify(saved));
  assert.equal(logic.handleRequest(detailReq(), deps).timing.cache, "miss", "saving a list clears the job");
  assert.equal(warm(), "hit");

  const filed = logic.handleRequest({ method: "POST", path: "/api/jobs/file", token: "ada-token-12345678", body: { jobId: "job_rush" } }, deps);
  assert.equal(filed.status, 200, JSON.stringify(filed));
  assert.equal(logic.handleRequest(detailReq(), deps).timing.cache, "miss", "filing away clears the job screens");
  assert.equal(warm(), "hit");

  const edited = logic.handleRequest({ method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678", body: { address: "99 New St, Ballwin, MO 63011", client: "BluSky Restoration" } }, deps);
  assert.equal(edited.status, 200, JSON.stringify(edited));
  assert.equal(logic.handleRequest(detailReq(), deps).timing.cache, "miss", "a job edit clears the job screens");
});

test("the jobs list is cached about two minutes, edits read fresh rows, and any change shows on the next list", () => {
  const cache = fakeCache();
  const deps = cachedJobDeps({ cache });
  const list = () => logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, deps);
  const a = list();
  assert.equal(a.timing.cache, "miss");
  const reads = deps.counts.jobReads;
  const b = list();
  assert.equal(b.timing.cache, "hit");
  assert.equal(deps.counts.jobReads, reads, "the sheet is not read on a hit");
  assert.equal(b.jobs.length, 1);
  assert.equal(b.jobs[0].jobId, "job_rush");
  const before = deps.counts.jobReads;
  const added = logic.handleRequest({ method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678", body: { address: "99 New St, Ballwin, MO 63011", client: "BluSky Restoration" } }, deps);
  assert.equal(added.status, 200);
  assert.ok(deps.counts.jobReads > before, "an edit reads the sheet, not the cache");
  const c = list();
  assert.equal(c.timing.cache, "miss");
  assert.equal(c.jobs.length, 2);
  assert.equal(list().timing.cache, "hit");
  const archived = logic.handleRequest({ method: "POST", path: "/api/jobs/archive", token: "ada-token-12345678", body: { jobId: "job_rush" } }, deps);
  assert.equal(archived.status, 200);
  assert.equal(list().jobs.length, 1);
});

test("a detail answer with a failed part is not cached", () => {
  const deps = cachedJobDeps();
  deps.listProposalFiles = () => { throw new Error("graph down"); };
  const first = logic.handleRequest(detailReq(), deps);
  assert.equal(first.status, 200);
  assert.equal(first.timing.cache, "miss-not-stored");
  deps.listProposalFiles = () => ({ ok: true, files: [] });
  const second = logic.handleRequest(detailReq(), deps);
  assert.equal(second.timing.cache, "miss");
  assert.equal(second.proposals.files[0].name, "PN0226.pdf");
});

test("the live script wraps CacheService for the cache and the phone warm-up route needs no token", () => {
  const code = readFileSync(new URL("../apps-script/Code.js", import.meta.url), "utf8");
  assert.match(code, /cache: scriptCacheDep_\(\)/);
  assert.match(code, /CacheService\.getScriptCache\(\)/);
  assert.equal(logic.handleRequest({ method: "GET", path: "/api/health", token: "", body: {} }, memoryDeps({ employees: [] })).status, 200);
});



/* ---- 1.10.7: photo previews through the server ---- */
const PHOTO_PARENT = "/drive/root:/Desktop/Robinson Electrical/Jobs/BluSky/1201 Rushmore, Sikeston/Photos/Pre";
function photoDeps(extra) {
  const deps = cachedJobDeps();
  const state = { infoCalls: [], byteCalls: [], items: {} };
  const add = (id, fields) => { state.items[id] = Object.assign({ ok: true, id, name: id + ".jpg", size: 2000000, isFile: true, parentPath: PHOTO_PARENT, thumbUrl: "https://my.microsoftpersonalcontent.com/thumb/" + id + "?tempauth=SECRET" }, fields || {}); };
  add("PHOTO_ONE_1"); add("PHOTO_TWO_2");
  add("TM_FILE_001", { name: "tm.txt", parentPath: "/drive/root:/Desktop/Robinson Electrical/Jobs/BluSky/1201 Rushmore, Sikeston/T&M" });
  add("INVOICE_001", { name: "inv.jpg", parentPath: "/drive/root:/Desktop/Robinson Electrical/Accounting/Invoices/Active Invoices" });
  add("PROPOSAL_01", { name: "p.jpg", parentPath: "/drive/root:/Desktop/Robinson Electrical/.Proposals" });
  add("DOC_NOT_IMG", { name: "notes.pdf" });
  add("NO_THUMB_01", { thumbUrl: "" });
  add("BIG_NO_THUMB", { thumbUrl: "", size: 9000000 });
  add("FOLDER_0001", { isFile: false });
  deps.graphPhotoInfos = (ids, size) => { state.infoCalls.push({ ids: ids.slice(), size }); return ids.map((id) => state.items[id] || { ok: false, reason: "photo-not-found" }); };
  deps.graphFetchBytes = (urls) => { state.byteCalls.push(urls.slice()); return urls.map((url) => ({ ok: true, contentBase64: "QUJD" + url.split("?")[0].slice(-6), mimeType: "image/jpeg" })); };
  deps.graphItemContent = (id) => ({ contentBase64: "RklMRQ==" });
  deps.logFileFailure = (entry) => { (state.logged = state.logged || []).push(entry); };
  Object.assign(deps, extra || {});
  deps.photoState = state;
  return deps;
}
const thumbsReq = (ids, token) => ({ method: "POST", path: "/api/jobs/photo-thumbs", token: token || "ada-token-12345678", body: { ids } });
const viewReq = (id, token) => ({ method: "POST", path: "/api/jobs/photo-view", token: token || "ada-token-12345678", body: { id } });

test("photo previews come back as bytes in one parallel round, and no pre-signed link ever reaches the phone", () => {
  const deps = photoDeps();
  const res = logic.handleRequest(thumbsReq(["PHOTO_ONE_1", "PHOTO_TWO_2"]), deps);
  assert.equal(res.status, 200, JSON.stringify(res));
  assert.equal(res.photos.length, 2);
  assert.equal(res.photos[0].ok, true);
  assert.match(res.photos[0].contentBase64, /^QUJD/);
  assert.equal(res.photos[0].mimeType, "image/jpeg");
  assert.equal(deps.photoState.infoCalls.length, 1, "one info round for the whole batch");
  assert.equal(deps.photoState.byteCalls.length, 1, "one download round for the whole batch");
  assert.equal(deps.photoState.infoCalls[0].size, "medium");
  const text = JSON.stringify(res);
  assert.equal(/tempauth|microsoftpersonalcontent|https:\/\/|SECRET|webUrl|downloadUrl/i.test(text), false);
});

test("previews are refused outside a job's Photos folder, and those links are never downloaded", () => {
  const deps = photoDeps();
  const ids = ["INVOICE_001", "PROPOSAL_01", "TM_FILE_001", "DOC_NOT_IMG", "FOLDER_0001", "NO_THUMB_01", "MISSING_0001", "PHOTO_ONE_1"];
  const res = logic.handleRequest(thumbsReq(ids), deps);
  assert.equal(res.status, 200);
  const by = {};
  res.photos.forEach((p) => { by[p.id] = p; });
  assert.equal(by.INVOICE_001.ok, false);
  assert.equal(by.INVOICE_001.reason, "outside-job-photos");
  assert.equal(by.PROPOSAL_01.reason, "outside-job-photos");
  assert.equal(by.TM_FILE_001.reason, "unsupported-photo");
  assert.equal(by.DOC_NOT_IMG.reason, "unsupported-photo");
  assert.equal(by.FOLDER_0001.reason, "not-a-file");
  assert.equal(by.NO_THUMB_01.reason, "no-thumbnail");
  assert.equal(by.MISSING_0001.reason, "photo-not-found");
  assert.equal(by.PHOTO_ONE_1.ok, true);
  assert.deepEqual(deps.photoState.byteCalls.map((urls) => urls.length), [1], "only the allowed photo was downloaded");
  assert.ok(deps.photoState.byteCalls[0][0].indexOf("PHOTO_ONE_1") !== -1);
  const legacy = photoDeps();
  legacy.photoState.items.OLD_PHOTO_1 = { ok: true, id: "OLD_PHOTO_1", name: "a.jpg", size: 1000, isFile: true, parentPath: "/drive/root:/Job Photos/BluSky/1201 Rushmore, Sikeston/Pre", thumbUrl: "https://x.example/t" };
  assert.equal(logic.handleRequest(thumbsReq(["OLD_PHOTO_1"]), legacy).photos[0].ok, true, "the older Job Photos folder still previews");
});

test("previews need the token first, validate ids, and cap a batch at 12", () => {
  const deps = photoDeps();
  const cache = fakeCache();
  deps.cache = cache;
  const before = cache.stats.gets;
  assert.equal(logic.handleRequest(thumbsReq(["PHOTO_ONE_1"], "bad-token-123456"), deps).status, 401);
  assert.equal(logic.handleRequest(viewReq("PHOTO_ONE_1", "bad-token-123456"), deps).status, 401);
  assert.equal(cache.stats.gets, before);
  assert.equal(deps.photoState.infoCalls.length, 0);
  assert.equal(logic.handleRequest(thumbsReq([]), deps).status, 400);
  assert.equal(logic.handleRequest(thumbsReq(["a b/c"]), deps).error, "bad-id");
  const many = []; for (let i = 0; i < 13; i += 1) many.push("PHOTO_ID_" + i);
  assert.equal(logic.handleRequest(thumbsReq(many), deps).error, "too-many-ids");
  assert.equal(logic.handleRequest(viewReq("../x"), deps).error, "bad-id");
  const off = photoDeps({ graphConfigured: () => false });
  assert.equal(logic.handleRequest(thumbsReq(["PHOTO_ONE_1"]), off).status, 503);
});

test("a preview already fetched is served from the server cache the next time", () => {
  const deps = photoDeps();
  deps.cache = fakeCache();
  const first = logic.handleRequest(thumbsReq(["PHOTO_ONE_1", "PHOTO_TWO_2"]), deps);
  assert.equal(first.cacheHits, 0);
  const second = logic.handleRequest(thumbsReq(["PHOTO_ONE_1", "PHOTO_TWO_2"]), deps);
  assert.equal(second.cacheHits, 2);
  assert.equal(deps.photoState.infoCalls.length, 1, "no Graph call the second time");
  assert.equal(second.photos[1].contentBase64, first.photos[1].contentBase64);
  const failing = photoDeps();
  failing.cache = fakeCache();
  failing.graphFetchBytes = (urls) => urls.map(() => ({ ok: false, reason: "fetch-403" }));
  const bad = logic.handleRequest(thumbsReq(["PHOTO_ONE_1"]), failing);
  assert.equal(bad.photos[0].ok, false);
  assert.equal(bad.photos[0].reason, "fetch-403");
  assert.equal([...failing.cache.store.keys()].filter((key) => key.indexOf("pt1:") === 0).length, 0, "a failure is not cached");
  assert.equal([...deps.cache.store.keys()].filter((key) => key.indexOf("pt1:") === 0).length, 2, "a good preview is cached");
});

test("one photo opens at viewing size, falls back to a small file, and every failure has a step code", () => {
  const deps = photoDeps();
  const ok = logic.handleRequest(viewReq("PHOTO_ONE_1"), deps);
  assert.equal(ok.status, 200, JSON.stringify(ok));
  assert.equal(ok.via, "preview");
  assert.equal(ok.name, "PHOTO_ONE_1.jpg");
  assert.equal(deps.photoState.infoCalls[0].size, "large");
  assert.equal(/tempauth|https:\/\//.test(JSON.stringify(ok)), false);
  const small = logic.handleRequest(viewReq("NO_THUMB_01"), deps);
  assert.equal(small.status, 200);
  assert.equal(small.via, "file");
  assert.equal(small.mimeType, "image/jpeg");
  const big = logic.handleRequest(viewReq("BIG_NO_THUMB"), deps);
  assert.equal(big.status, 502);
  assert.match(big.code, /too-large-for-fallback/);
  assert.equal(logic.handleRequest(viewReq("INVOICE_001"), deps).status, 403);
  assert.equal(logic.handleRequest(viewReq("MISSING_0001"), deps).status, 404);
  const down = photoDeps({ graphFetchBytes: () => [{ ok: false, reason: "fetch-403" }], graphItemContent: () => { throw new Error("download-401,content-401"); } });
  const lost = logic.handleRequest(viewReq("PHOTO_ONE_1"), down);
  assert.equal(lost.status, 502);
  assert.match(lost.code, /fetch-403/);
  assert.ok(down.photoState.logged && down.photoState.logged.length >= 1, "failures are logged for the owner's file log");
  const crash = photoDeps({ graphPhotoInfos: () => { throw new Error("info-500"); } });
  const crashed = logic.handleRequest(viewReq("PHOTO_ONE_1"), crash);
  assert.equal(crashed.status, 502);
  assert.match(crashed.code, /info-500/);
});

test("saved material items keep the part number and the catalog route has no prices", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: ada.directory });
  const saved = logic.handleRequest({
    method: "POST", path: "/api/materials", token: "ada-token-12345678",
    body: { listId: "LPN", address: "123 Main St", items: [{ id: "qty_12_2_romex", name: "12-2 Romex", qty: 50, unit: "ft", pn: "13790" }] }
  }, deps);
  assert.equal(saved.status, 202);
  const seen = logic.handleRequest({ method: "POST", path: "/api/materials", token: "ada-token-12345678", body: { jobId: saved.jobId } }, deps);
  assert.equal(seen.lists[0].items[0].name, "12-2 Romex");
  assert.equal(seen.lists[0].items[0].pn, "13790");
  const catalog = logic.handleRequest({ method: "POST", path: "/api/catalog", body: {} }, deps);
  assert.equal(catalog.status, 200);
  assert.equal(JSON.stringify(catalog).includes("unit cost"), false);
  assert.equal(/\$\s*\d/.test(JSON.stringify(catalog.catalog || {})), false);
});

test("the live script wires the preview helpers and never returns a link", () => {
  const code = readFileSync(new URL("../apps-script/Code.js", import.meta.url), "utf8");
  assert.match(code, /graphPhotoInfos: function/);
  assert.match(code, /graphFetchBytes: function/);
  const graph = readFileSync(new URL("../apps-script/Graph.js", import.meta.url), "utf8");
  const fetchBytes = graph.slice(graph.indexOf("function graphFetchBytes_"), graph.indexOf("function headerValue_"));
  assert.equal(/Authorization/.test(fetchBytes), false, "pre-signed links are fetched without a token");
  assert.match(graph, /fetchAll\(requests\)/);
});


test("the latest app version is public, and unset properties publish no update", () => {
  const deps = memoryDeps({ employees: [] });
  const empty = logic.handleRequest({ method: "POST", path: "/api/app-version", body: {} }, deps);
  assert.equal(empty.status, 200);
  assert.equal(empty.update, null);
  deps.latestApp = () => ({ versionCode: "34", versionName: "1.10.17", url: "https://example.com/crew.apk" });
  const ready = logic.handleRequest({ method: "GET", path: "/api/app-version", body: {} }, deps);
  assert.equal(ready.status, 200);
  assert.equal(ready.update.versionCode, 34);
  assert.equal(ready.update.versionName, "1.10.17");
  assert.equal(ready.update.url, "https://example.com/crew.apk");
  assert.equal(logic.saveLatestAppVersion(34, "1.10.17", "https://example.com/crew.apk").ok, true);
  assert.equal(logic.saveLatestAppVersion(0, "1.10.17", "https://example.com/crew.apk").ok, false);
  assert.equal(logic.saveLatestAppVersion(34, "1.10.17", "http://example.com/crew.apk").reason, "https-url");
  const code = readFileSync(new URL("../apps-script/Code.js", import.meta.url), "utf8");
  assert.match(code, /function setLatestAppVersion\(code, name, url\)/);
  assert.match(code, /LATEST_APP_VERSION_CODE/);
  assert.match(code, /LATEST_APP_URL/);
});

test("job tracker items are shared, can be checked off, and can be reopened", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const deps = memoryDeps({ employees: ada.directory });
  deps.data.tracker = [];
  deps.listTracker = () => deps.data.tracker;
  deps.saveTracker = (rows) => { deps.data.tracker = rows; };
  const added = logic.handleRequest({
    method: "POST", path: "/api/tracker/add", token: "ada-token-12345678",
    body: { jobId: "job_ac", text: "Fire up the AC", category: "Startup/Fire-up", note: "Thermostat is in" }
  }, deps);
  assert.equal(added.status, 200);
  assert.equal(added.item.text, "Fire up the AC");
  assert.equal(added.item.status, "open");
  assert.equal(added.item.addedByName, "Ada");
  const listed = logic.handleRequest({ method: "POST", path: "/api/tracker", token: "ada-token-12345678", body: { jobId: "job_ac" } }, deps);
  assert.equal(listed.items.length, 1);
  const done = logic.handleRequest({
    method: "POST", path: "/api/tracker/status", token: "ada-token-12345678",
    body: { itemId: added.item.itemId, status: "done" }
  }, deps);
  assert.equal(done.item.status, "done");
  assert.equal(done.item.doneBy, "Ada");
  const reopened = logic.handleRequest({
    method: "POST", path: "/api/tracker/status", token: "ada-token-12345678",
    body: { itemId: added.item.itemId, status: "open" }
  }, deps);
  assert.equal(reopened.item.status, "open");
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/tracker/add", token: "ada-token-12345678", body: { jobId: "job_ac", text: "" } }, deps).status, 400);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/tracker", token: "nope", body: {} }, deps).status, 401);
  assert.equal(JSON.stringify(listed).includes("price"), false);
});

test("job contacts are additive, visible to crew, and kept when an older app saves the job", () => {
  assert.equal(Array.prototype.join.call(logic.JOB_HEADERS, ","), "jobId,address,client,projectManager,status,createdAt,updatedAt,pmPhone,customerName,customerPhone,lockboxCode,proposalNumber,proposalAmount,restoreStatus");
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const owner = logic.assignEmployeeRole(ada.directory, "Ada", "owner");
  const deps = memoryDeps({ employees: owner.directory });
  deps.listJobs = () => deps.data.jobs || [];
  deps.saveJobs = (rows) => { deps.data.jobs = rows; };
  deps.jobsCrewEdit = () => false;
  const created = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: {
      address: "11879 Beaverton Dr, Bridgeton",
      client: "Scout Roe Construction",
      projectManager: "Terry Umphrey",
      pmPhone: "314-555-0100",
      customerName: "Mary",
      customerPhone: "314-555-0199",
      lockboxCode: "2468"
    }
  }, deps);
  assert.equal(created.status, 200);
  assert.equal(created.job.lockboxCode, "2468");
  assert.equal(created.job.customerName, "Mary");
  const renamed = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { jobId: created.job.jobId, address: "11879 Beaverton Dr, Bridgeton", client: "Scout Roe Construction", projectManager: "Terry Umphrey" }
  }, deps);
  assert.equal(renamed.job.pmPhone, "314-555-0100");
  assert.equal(renamed.job.customerPhone, "314-555-0199");
  assert.equal(renamed.job.lockboxCode, "2468");
  const crew = logic.assignEmployeeRole(owner.directory, "Ada", "crew");
  const crewDeps = memoryDeps({ employees: crew.directory });
  crewDeps.listJobs = () => deps.data.jobs || [];
  crewDeps.jobsCrewEdit = () => false;
  const listed = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, crewDeps);
  assert.equal(listed.canEdit, false);
  assert.equal(listed.jobs[0].lockboxCode, "2468");
  assert.equal(listed.jobs[0].customerName, "Mary");
  const denied = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { jobId: created.job.jobId, lockboxCode: "0000" }
  }, crewDeps);
  assert.equal(denied.status, 403);
  const oldRow = logic.publicJobRecord({ jobId: "job_old", address: "1 Oak", client: "PuroClean", projectManager: "", status: "active" });
  assert.equal(oldRow.pmPhone, "");
  assert.equal(oldRow.lockboxCode, "");
});

test("proposals stay hidden from older apps, and only the owner can accept or archive them", () => {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const owner = logic.assignEmployeeRole(ada.directory, "Ada", "owner");
  const deps = memoryDeps({ employees: owner.directory });
  deps.listJobs = () => deps.data.jobs || [];
  deps.saveJobs = (rows) => { deps.data.jobs = rows; };
  deps.jobsCrewEdit = () => false;
  const created = logic.handleRequest({
    method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678",
    body: { address: "9 Proposal Ln", client: "Collison Contracting", status: "proposal", proposal_number: "JR19999", amount: "1200" }
  }, deps);
  assert.equal(created.status, 200);
  assert.equal(created.job.status, "proposal");
  assert.equal(created.job.proposalNumber, "JR19999");
  assert.equal(created.job.proposalAmount, "1200");
  const oldList = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(oldList.jobs.some((job) => job.jobId === created.job.jobId), false);
  const newList = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: { includeProposals: true } }, deps);
  assert.equal(newList.jobs.some((job) => job.status === "proposal" && job.proposalNumber === "JR19999"), true);
  const crew = logic.assignEmployeeRole(owner.directory, "Ada", "crew");
  const crewDeps = memoryDeps({ employees: crew.directory });
  crewDeps.listJobs = () => deps.data.jobs || [];
  crewDeps.saveJobs = (rows) => { deps.data.jobs = rows; };
  crewDeps.jobsCrewEdit = () => false;
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678", body: { jobId: created.job.jobId, status: "active" } }, crewDeps).status, 403);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/jobs/archive", token: "ada-token-12345678", body: { jobId: created.job.jobId } }, crewDeps).status, 403);
  const accepted = logic.handleRequest({ method: "POST", path: "/api/jobs/upsert", token: "ada-token-12345678", body: { jobId: created.job.jobId, status: "active" } }, deps);
  assert.equal(accepted.job.status, "active");
  const archived = logic.handleRequest({ method: "POST", path: "/api/jobs/archive", token: "ada-token-12345678", body: { jobId: created.job.jobId } }, deps);
  assert.equal(archived.ok, true);
  const hidden = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: { includeProposals: true } }, deps);
  assert.equal(hidden.jobs.some((job) => job.jobId === created.job.jobId), false);
  const withArchived = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: { includeArchived: true } }, deps);
  assert.equal(withArchived.jobs.some((job) => job.jobId === created.job.jobId && job.status === "archived"), true);
  const restored = logic.handleRequest({ method: "POST", path: "/api/jobs/restore", token: "ada-token-12345678", body: { jobId: created.job.jobId } }, deps);
  assert.equal(restored.ok, true);
  const back = logic.handleRequest({ method: "POST", path: "/api/jobs", token: "ada-token-12345678", body: {} }, deps);
  assert.equal(back.jobs.some((job) => job.jobId === created.job.jobId && job.status === "active"), true);
});

test("Beaverton tracker seed adds each punch item once and can attach the missing job", () => {
  const seed = logic.beavertonTrackerSeed();
  assert.equal(seed.items.length, 23);
  assert.equal(seed.items.some((item) => /Wire up the AC/.test(item.text)), true);
  const first = logic.planBeavertonTrackerSeed([], [], "2026-12-29T00:00:00.000Z");
  assert.equal(first.createdJob.address, "11879 Beaverton Dr, Bridgeton");
  assert.equal(first.createdJob.client, "Scout Roe Construction");
  assert.equal(first.createdJob.projectManager, "Terry Umphrey");
  assert.equal(first.added.length, 23);
  assert.equal(first.added.every((item) => item.status === "open" && item.jobId === first.job.jobId), true);
  const again = logic.planBeavertonTrackerSeed([first.createdJob], first.added, "2026-12-30T00:00:00.000Z");
  assert.equal(again.createdJob, null);
  assert.equal(again.added.length, 0);
  assert.equal(again.skipped, 23);
  const file = JSON.parse(readFileSync(new URL("../../data/tracker-seed-beaverton.json", import.meta.url), "utf8"));
  assert.equal(file.items.length, 23);
  assert.equal(file.jobAddress, seed.jobAddress);
});

test("a request body that did not parse is a 400, never a fake sign-out", () => {
  const deps = { employees: () => [] };
  const bad = logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "", body: { invalidJson: true } }, deps);
  assert.equal(bad.status, 400);
  assert.equal(bad.error, "invalid-request");
  const unknown = logic.handleRequest({ method: "POST", path: "/api/jobs/detail", token: "nobody-0000000000000000", body: {} }, deps);
  assert.equal(unknown.status, 401);
});


test("owner PTO log: Joe logs his own days, no approval or calendar, and Jarred can never see or touch them", () => {
  const jarred = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 });
  const joeAdded = logic.addEmployeeRecord(jarred.directory, "Joe", "joe-token-123456789");
  const owner = logic.assignEmployeeRole(joeAdded.directory, "Joe", "owner");
  assert.equal(owner.ok, true);
  const data = { rows: [{ requestId: "pto_j1", employeeId: jarred.employee.employeeId, employeeName: "Jarred", date: "2027-01-11", hours: 8, status: "pending", kind: "vacation", groupId: "" }], events: [], mail: [] };
  const deps = {
    employees: () => owner.directory,
    today: () => "2027-01-01",
    listPto: () => data.rows,
    savePto: (rows) => { data.rows = rows; },
    createPtoEvent: (spec) => { data.events.push(spec); return "evt"; },
    deletePtoEvent: () => {},
    notifyOwner: (notice) => { data.mail.push(notice); }
  };
  const logged = logic.handleRequest({ method: "POST", path: "/api/pto/log", token: "joe-token-123456789", body: { startDate: "2026-12-24", endDate: "2026-12-28" } }, deps);
  assert.equal(logged.status, 200);
  assert.equal(logged.added, 3, "Thu, Fri, Mon (weekend skipped)");
  assert.equal(data.events.length, 0);
  assert.equal(data.mail.length, 0);
  const again = logic.handleRequest({ method: "POST", path: "/api/pto/log", token: "joe-token-123456789", body: { date: "2026-12-24", hours: 4 } }, deps);
  assert.equal(again.added, 0);
  assert.deepEqual(Array.from(again.skipped), ["2026-12-24"]);
  logic.handleRequest({ method: "POST", path: "/api/pto/log", token: "joe-token-123456789", body: { date: "2027-01-02", hours: 4, skipWeekends: false } }, deps);
  const joe = logic.handleRequest({ method: "POST", path: "/api/pto", token: "joe-token-123456789", body: {} }, deps);
  assert.equal(joe.canApprove, true);
  assert.equal(joe.ownLog.days.length, 4);
  assert.equal(joe.ownLog.calendarYear.label, "Calendar year 2027");
  assert.equal(joe.ownLog.calendarYear.hours, 4);
  assert.equal(joe.ownLog.calendarYear.days, 0.5);
  assert.equal(joe.ownLog.ptoYear.start, "2026-10-27");
  assert.equal(joe.ownLog.ptoYear.hours, 28);
  assert.equal(joe.ownLog.ptoYear.days, 3.5);
  assert.equal(joe.requests.some((row) => row.status === "logged"), false, "owner log rows stay out of the request list");
  assert.equal(joe.pending.length, 1, "Jarred's pending request still shows for approval");
  assert.equal(JSON.stringify(joe.roster).includes("logged"), false);
  const jarredView = logic.handleRequest({ method: "POST", path: "/api/pto", token: "jarred-token-123456", body: {} }, deps);
  const seen = JSON.stringify(jarredView);
  assert.equal(seen.includes("own_"), false);
  assert.equal(seen.includes("2026-12-24"), false);
  assert.equal(jarredView.ownLog, undefined);
  assert.equal(jarredView.roster, undefined);
  assert.equal(jarredView.balance.usedHours, 0, "Joe's days never count against Jarred");
  const jarredLog = logic.handleRequest({ method: "POST", path: "/api/pto/log", token: "jarred-token-123456", body: { date: "2027-01-05" } }, deps);
  assert.equal(jarredLog.status, 403);
  const someId = joe.ownLog.days[0].requestId;
  const jarredUnlog = logic.handleRequest({ method: "POST", path: "/api/pto/unlog", token: "jarred-token-123456", body: { requestId: someId } }, deps);
  assert.equal(jarredUnlog.status, 403);
  const jarredCancel = logic.handleRequest({ method: "POST", path: "/api/pto/cancel", token: "jarred-token-123456", body: { requestId: someId } }, deps);
  assert.notEqual(jarredCancel.status, 202);
  assert.equal(data.rows.filter((row) => row.status === "logged").length, 4);
  // Even as an admin, Jarred only ever sees his own log rows (none), never Joe's.
  const admin = logic.assignEmployeeRole(owner.directory, "Jarred", "admin");
  deps.employees = () => admin.directory;
  const adminView = logic.handleRequest({ method: "POST", path: "/api/pto", token: "jarred-token-123456", body: {} }, deps);
  assert.equal(JSON.stringify(adminView).includes("own_"), false, "an admin Jarred still never sees Joe's days");
  assert.equal(adminView.ownLog.days.length, 0);
  deps.employees = () => owner.directory;
  // Approving Jarred keeps Joe's rows.
  const approved = logic.handleRequest({ method: "POST", path: "/api/pto/approve", token: "joe-token-123456789", body: { requestId: "pto_j1" } }, deps);
  assert.equal(approved.acknowledged, true);
  assert.equal(data.rows.filter((row) => row.status === "logged").length, 4);
  const removed = logic.handleRequest({ method: "POST", path: "/api/pto/unlog", token: "joe-token-123456789", body: { requestId: someId } }, deps);
  assert.equal(removed.status, 200);
  assert.equal(removed.ownLog.days.length, 3);
  assert.equal(logic.sundayPtoLines(owner.directory, data.rows, "2027-01-03").includes("own_"), false);
});

test("timecard job addresses: one day split across addresses, saved apart from the Timecards rows", () => {
  const added = logic.addEmployeeRecord([], "Jarred", "jarred-token-123456");
  const deps = memoryDeps({ employees: added.directory });
  deps.data.dayJobs = [];
  deps.listDayJobs = () => deps.data.dayJobs;
  deps.saveDayJobs = (employeeId, dutyDate, rows) => {
    deps.data.dayJobs = deps.data.dayJobs.filter((row) => !(row.employeeId === employeeId && row.dutyDate === dutyDate)).concat(rows);
  };
  const saved = logic.handleRequest({ method: "POST", path: "/api/timecards/day-jobs", token: "jarred-token-123456", body: {
    dutyDate: "2027-01-04", dayJobs: [{ address: "  11879 Beaverton Dr,  Bridgeton, MO 63044 ", hours: 5 }, { address: "Mrs. Smith's garage (free text)", hours: "3.5" }, { address: "", hours: "" }]
  } }, deps);
  assert.equal(saved.status, 202);
  assert.equal(saved.saved, 2);
  assert.equal(saved.totalHours, 8.5);
  assert.equal(deps.data.dayJobs[0].address, "11879 Beaverton Dr, Bridgeton, MO 63044");
  assert.equal(deps.data.timecards.length, 0, "the Timecards tab is untouched");
  const replaced = logic.handleRequest({ method: "POST", path: "/api/timecards/day-jobs", token: "jarred-token-123456", body: { dutyDate: "2027-01-04", dayJobs: [{ address: "414 Doral Dr", hours: 8 }] } }, deps);
  assert.equal(replaced.saved, 1);
  assert.equal(deps.data.dayJobs.length, 1);
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/timecards/day-jobs", token: "jarred-token-123456", body: { dutyDate: "2027-01-04", dayJobs: [{ address: "", hours: 3 }] } }, deps).error, "address-required");
  assert.equal(logic.handleRequest({ method: "POST", path: "/api/timecards/day-jobs", token: "jarred-token-123456", body: { dutyDate: "2027-01-04", dayJobs: [{ address: "a", hours: 20 }, { address: "b", hours: 5 }] } }, deps).error, "hours-over-24");
  const listed = logic.handleRequest({ method: "POST", path: "/api/timecards", token: "jarred-token-123456", body: {} }, deps);
  assert.equal(listed.dayJobs.length, 1);
  assert.equal(listed.dayJobs[0].hours, 8);
  // Confirm still works with no dayJobs (older phones), and with them.
  const oldPhone = logic.handleRequest({ method: "POST", path: "/api/timecards/confirm", token: "jarred-token-123456", body: { dutyDate: "2027-01-05", entries: [] } }, deps);
  assert.equal(oldPhone.acknowledged, true);
  assert.equal(oldPhone.dayJobsSaved, 0);
  const withJobs = logic.handleRequest({ method: "POST", path: "/api/timecards/confirm", token: "jarred-token-123456", body: { dutyDate: "2027-01-05", entries: [], dayJobs: [{ address: "414 Doral Dr", hours: 2 }, { address: "1588 Adgers Wharf Dr", hours: 6 }] } }, deps);
  assert.equal(withJobs.dayJobsSaved, 2);
  const packets = logic.weeklyPackets([], { weekStart: "2027-01-04", weekEnd: "2027-01-09" }, deps.data.dayJobs);
  const jobFile = packets.files.find((file) => /^job-hours-/.test(file.name));
  assert.ok(jobFile);
  assert.match(jobFile.csv, /1588 Adgers Wharf Dr,[^,]*,6,/);
});

