/** Pure rules for the company Apps Script. No sheet, mail, or Microsoft calls. */

var TIMECARD_HEADERS = [
  "employeeId", "employeeName", "dutyDate", "jobId", "jobLabel", "kind",
  "start", "end", "elapsedMinutes", "travelMinutes", "travelFromJobId",
  "billableMinutes", "confirmedAt", "entryId", "revision", "workNote"
];

/** Job addresses for a day, with hours at each. Kept in its own tab so the Timecards rows stay as they were. */
var DAY_JOB_HEADERS = ["employeeId", "employeeName", "dutyDate", "address", "jobId", "hours", "savedAt"];
var DAY_JOB_MAX_ROWS = 12;

var MATERIAL_HEADERS = [
  "listId", "employeeId", "employeeName", "date", "jobId", "address",
  "customer", "description", "notes", "itemsJson", "savedAt", "listKind"
];

var SCOPE_HEADERS = ["jobId", "address", "lat", "lng", "contractor", "tasksJson", "updatedAt"];

var JOB_HEADERS = ["jobId", "address", "client", "projectManager", "status", "createdAt", "updatedAt", "pmPhone", "customerName", "customerPhone", "lockboxCode", "proposalNumber", "proposalAmount", "restoreStatus"];
var JOB_TEXT_HEADERS = ["pmPhone", "customerPhone", "lockboxCode"];
var TRACKER_HEADERS = ["itemId", "jobId", "text", "category", "status", "note", "addedBy", "addedByName", "addedAt", "updatedAt", "doneBy", "doneAt"];
var TRACKER_CATEGORIES = { Trim: true, "Startup/Fire-up": true, Inspection: true, "Waiting on others": true, Other: true };

/** Read-only JR scope files. Nothing in this folder is written. */
var SCOPES_FOLDER = "Desktop/Robinson Electrical/Accounting/Scopes";

/** Read-only. These two proposal folders only. Bids, invoices, and the rest of Accounting stay closed, and nothing here is written. */
var PROPOSAL_FOLDERS = [
  "Desktop/Robinson Electrical/Accounting/.Proposals",
  "Desktop/Robinson Electrical/Accounting/.Proposals/Job Proposals"
];

var JOB_BLOCK_START = "--- Robinson Electrical ---";
var JOB_BLOCK_END = "--- end Robinson Electrical ---";

var PTO_HEADERS = [
  "requestId", "employeeId", "employeeName", "date", "hours", "status",
  "calendarEventId", "createdAt", "cancelledAt", "notifiedAt", "kind", "groupId"
];
var PTO_OWNER_EMAIL = "RobinsonElectricalLlc@gmail.com";
var PTO_DAY_HOURS = 8;
var PTO_DEFAULT_RENEWAL = "2025-10-27";

var FORBIDDEN_KEYS = {
  payRate: true, wage: true, wages: true, loadedCost: true, loadedLabor: true,
  actualCost: true, bidAmount: true, bidPrice: true, bid: true, bids: true,
  margin: true, profit: true, billingRate: true, costRate: true, hourlyCost: true,
  markup: true, latitude: true, longitude: true,
  lat: true, lon: true, lng: true, refreshToken: true, access_token: true,
  clientSecret: true, client_secret: true
};

var PHOTO_STAGES = { "pre": "Pre", "rough-in": "Rough-In", "trim": "Trim", "finished": "Finished", "Pre": "Pre", "Rough-In": "Rough-In", "Trim": "Trim", "Finished": "Finished" };
var BLOCKED_SEGMENT = /^(accounting|payroll|financial|bids?|invoices?)$/i;

/** Exact OneDrive folder names under Desktop/Robinson Electrical/Jobs.
 *  Keep this list identical to CONTRACTOR_FOLDERS in js/photo-paths.js. */
var LEGACY_JOB_PHOTOS_ROOT = "Job Photos";
var JOB_TREE_ROOT = "Desktop/Robinson Electrical/Jobs";
var PHOTOS_DIR = "Photos";
var HOMEOWNERS_FOLDER = "Homeowners";
var CONTRACTOR_FOLDERS = [
  "BluSky",
  "Chris Neff Contracting",
  "Collison Contracting",
  "Homeowners",
  "Horn Restoration",
  "MCK Designs",
  "PuroClean",
  "Scout Roe Construction",
  "Storyboard Living",
  "Terra Nova",
  "Togadere Properties",
  "Winters Real Estate LLC"
];
var CLIENT_FOLDER_ALIASES = { "blusky restoration": "BluSky" };
var JOB_TREE_PARTS = JOB_TREE_ROOT.split("/");

function hashToken(token) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token || ""), Utilities.Charset.UTF_8);
  var out = "";
  for (var i = 0; i < bytes.length; i++) {
    var value = bytes[i];
    if (value < 0) value += 256;
    var hex = value.toString(16);
    out += hex.length === 1 ? "0" + hex : hex;
  }
  return out;
}

function findEmployee(directory, token) {
  if (!token) return null;
  var hash = hashToken(token);
  var rows = directory || [];
  for (var i = 0; i < rows.length; i++) {
    if (rows[i] && rows[i].tokenHash === hash && !rows[i].revoked) return rows[i];
  }
  return null;
}

function addEmployeeRecord(directory, name, token, policy) {
  var clean = String(name || "").trim();
  if (!clean) return { ok: false, reason: "name-required" };
  if (!token || String(token).length < 16) return { ok: false, reason: "token-too-short" };
  var next = (directory || []).slice();
  var employeeId = "emp_" + hashToken(clean + "|" + token).slice(0, 12);
  var row = { employeeId: employeeId, name: clean, tokenHash: hashToken(token), revoked: false };
  var assigned = applyPtoFields(row, policy);
  if (policy && !assigned.ok) return assigned;
  next.push(assigned.row || row);
  return { ok: true, directory: next, employee: { employeeId: employeeId, name: clean, revoked: false } };
}

function applyPtoFields(row, policy) {
  if (!policy) return { ok: true, row: row };
  var start = String(policy.startDate || policy.ptoStartDate || policy.renewalDate || "").trim();
  var allowance = Number(policy.allowanceHours != null ? policy.allowanceHours : policy.ptoAllowanceHours);
  var holidays = Number(policy.holidayHours != null ? policy.holidayHours : policy.ptoHolidayHours);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return { ok: false, reason: "date-required" };
  if (!isFinite(allowance) || allowance <= 0) return { ok: false, reason: "allowance" };
  if (!isFinite(holidays) || holidays < 0) return { ok: false, reason: "holiday-hours" };
  var copy = {};
  Object.keys(row || {}).forEach(function (key) { copy[key] = row[key]; });
  copy.ptoStartDate = start;
  copy.ptoAllowanceHours = allowance;
  copy.ptoHolidayHours = holidays;
  return { ok: true, row: copy };
}

function assignEmployeePtoPolicy(directory, who, startDate, allowanceHours, holidayHours) {
  var key = String(who || "").trim();
  var matches = (directory || []).filter(function (row) {
    return row && (row.employeeId === key || String(row.name || "").toLowerCase() === key.toLowerCase());
  });
  if (matches.length !== 1) return { ok: false, reason: matches.length ? "ambiguous" : "unknown-employee" };
  var applied = applyPtoFields(matches[0], { startDate: startDate, allowanceHours: allowanceHours, holidayHours: holidayHours });
  if (!applied.ok) return applied;
  var next = (directory || []).map(function (row) {
    return row && row.employeeId === matches[0].employeeId ? applied.row : row;
  });
  return { ok: true, directory: next, employeeId: matches[0].employeeId };
}

function persistableEmployee(row) {
  var copy = { employeeId: row.employeeId, name: row.name, tokenHash: row.tokenHash, revoked: !!row.revoked };
  var policy = employeePtoPolicy(row);
  if (policy.configured) {
    copy.ptoStartDate = policy.renewalDate;
    copy.ptoAllowanceHours = policy.allowanceHours;
    copy.ptoHolidayHours = policy.holidayHours;
  }
  if (row && (row.role === "owner" || row.role === "admin")) copy.role = row.role;
  return copy;
}

function assignEmployeeRole(directory, who, role) {
  var clean = String(role || "").trim().toLowerCase();
  if (clean !== "owner" && clean !== "admin" && clean !== "crew") return { ok: false, reason: "role" };
  var key = String(who || "").trim();
  var matches = (directory || []).filter(function (row) {
    return row && (row.employeeId === key || String(row.name || "").toLowerCase() === key.toLowerCase());
  });
  if (matches.length !== 1) return { ok: false, reason: matches.length ? "ambiguous" : "unknown-employee" };
  var next = (directory || []).map(function (row) {
    if (!row || row.employeeId !== matches[0].employeeId) return row;
    var copy = persistableEmployee(row);
    if (clean === "crew") delete copy.role;
    else copy.role = clean;
    return copy;
  });
  return { ok: true, directory: next, employeeId: matches[0].employeeId, name: matches[0].name, role: clean };
}

function canEditJobs(employee, crewEdit) {
  if (!employee || employee.revoked) return false;
  var role = String(employee.role || "").toLowerCase();
  if (role === "owner" || role === "admin") return true;
  return crewEdit === true;
}

function canApprovePto(employee) {
  if (!employee || employee.revoked) return false;
  var role = String(employee.role || "").toLowerCase();
  return role === "owner" || role === "admin";
}

function revokeEmployee(directory, who) {
  var key = String(who || "").trim();
  var matches = (directory || []).filter(function (row) {
    return row && (row.employeeId === key || String(row.name || "").toLowerCase() === key.toLowerCase());
  });
  if (!key || matches.length !== 1) return { ok: false, reason: !key || !matches.length ? "unknown-employee" : "ambiguous" };
  var next = (directory || []).map(function (row) {
    if (!row || row.employeeId !== matches[0].employeeId) return row;
    var copy = persistableEmployee(row);
    copy.revoked = true;
    return copy;
  });
  return { ok: true, directory: next, employeeId: matches[0].employeeId, name: matches[0].name };
}

function adminResultLines(kind, result, webAppUrl) {
  var lines = [];
  if (webAppUrl && /\/dev$/.test(webAppUrl)) {
    lines.push("Web app address: this run only knows the /dev test address, which phones cannot use. Give phones the /exec address from Deploy > Manage deployments.");
  } else if (webAppUrl) lines.push("Web app address: " + webAppUrl);
  if (!result) {
    lines.push(kind + " returned nothing.");
    return lines;
  }
  if (result.ok === false) {
    lines.push(kind + " did not finish: " + (result.reason || "failed") + ".");
    return lines;
  }
  if (result.token) {
    lines.push("NEW TOKEN for " + (result.name || "employee") + " (copy now, shown only once): " + result.token);
    lines.push("Employee id: " + (result.employeeId || ""));
    if (result.ptoStartDate) lines.push("PTO start " + result.ptoStartDate + ". Vacation hours " + result.allowanceHours + ". Holiday hours " + result.holidayHours + ".");
    else lines.push("PTO is not set yet. Run setEmployeePtoPolicy or fill in the ADMIN SETTINGS dates and hours.");
    lines.push("The script stores only a hash of this token. This log is the only copy.");
    return lines;
  }
  if (Object.prototype.toString.call(result) === "[object Array]") {
    if (!result.length) {
      lines.push(kind + ": no employees yet.");
      return lines;
    }
    result.forEach(function (row) {
      var line = (row.name || "") + "  id " + (row.employeeId || "");
      if (row.revoked) line += "  REVOKED";
      if (row.ptoStartDate) line += "  PTO starts " + row.ptoStartDate + ", vacation " + row.allowanceHours + " hours, holidays " + row.holidayHours + " hours";
      else if (row.configured === false || row.allowanceHours == null) line += "  PTO not set up";
      if (row.role === "owner" || row.role === "admin") line += "  " + row.role;
      lines.push(line);
    });
    return lines;
  }
  if (result.ok === true) {
    lines.push(kind + " ok" + (result.name ? " for " + result.name : "") + (result.employeeId ? " (" + result.employeeId + ")" : "") + ".");
    if (result.ptoStartDate) lines.push("PTO start " + result.ptoStartDate + ". Vacation hours " + result.allowanceHours + ". Holiday hours " + result.holidayHours + ".");
    if (result.role) lines.push("Role: " + result.role + ".");
    return lines;
  }
  lines.push(kind + " finished.");
  return lines;
}

function publicEmployees(directory) {
  return (directory || []).map(function (row) {
    return { employeeId: row.employeeId, name: row.name, revoked: !!row.revoked };
  });
}

function weekdayOfDutyDate(dutyDate) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dutyDate || "");
  if (!match) return "";
  var utcGuess = Date.UTC(+match[1], +match[2] - 1, +match[3], 12, 0, 0);
  var fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", hourCycle: "h23" });
  var bag = {};
  fmt.formatToParts(new Date(utcGuess)).forEach(function (part) { bag[part.type] = part.value; });
  return bag.weekday || "";
}

function addCalendarDays(dutyDate, days) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dutyDate || "");
  if (!match) return "";
  var dt = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3] + days));
  return dt.toISOString().slice(0, 10);
}

function payWeekContaining(dutyDate) {
  var order = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  var weekday = weekdayOfDutyDate(dutyDate);
  if (!weekday || weekday === "Sun") {
    return { inPayWeek: false, weekStart: null, weekEnd: null, sendOn: null, weekStartRule: "monday-saturday" };
  }
  var weekStart = addCalendarDays(dutyDate, -order[weekday]);
  return {
    inPayWeek: true,
    weekStart: weekStart,
    weekEnd: addCalendarDays(weekStart, 5),
    sendOn: addCalendarDays(weekStart, 6),
    weekStartRule: "monday-saturday"
  };
}

function reportWeekFromDutyDate(dutyDate) {
  var anchor = weekdayOfDutyDate(dutyDate) === "Sun" ? addCalendarDays(dutyDate, -1) : dutyDate;
  return payWeekContaining(anchor);
}

/** Sheet date cells come back as Date objects or as strings like
 * "Thu Jan 14 2027 00:00:00 GMT-0600 (Central Standard Time)". Always YYYY-MM-DD in Chicago. */
function normalizePtoDate(value) {
  if (value == null || value === "") return "";
  if (Object.prototype.toString.call(value) === "[object Date]" && !isNaN(value.getTime())) return dutyDateInChicago(value);
  var text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    var iso = new Date(text);
    if (!isNaN(iso.getTime())) return dutyDateInChicago(iso);
  }
  var parsed = new Date(text);
  if (!isNaN(parsed.getTime())) return dutyDateInChicago(parsed);
  return "";
}

function ptoGroupId(row) {
  var group = String((row && row.groupId) || "").trim();
  if (group) return group;
  return String((row && row.requestId) || "");
}

/** Keep the last row for each requestId, and store every date as YYYY-MM-DD. */
function collapsePtoRows(rows) {
  var order = [];
  var byId = {};
  (rows || []).forEach(function (row) {
    if (!row || !row.requestId) return;
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    copy.date = normalizePtoDate(copy.date);
    copy.groupId = String(copy.groupId || "");
    if (!byId[copy.requestId]) order.push(copy.requestId);
    byId[copy.requestId] = copy;
  });
  return order.map(function (id) { return byId[id]; });
}

function dutyDateInChicago(date) {
  var fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  var bag = {};
  fmt.formatToParts(date).forEach(function (part) { bag[part.type] = part.value; });
  return bag.year + "-" + bag.month + "-" + bag.day;
}

function reportWeek(asOf) {
  return reportWeekFromDutyDate(dutyDateInChicago(asOf instanceof Date ? asOf : new Date(asOf)));
}

function inPayWeek(dutyDate, week) {
  return !!(dutyDate && week && week.weekStart && dutyDate >= week.weekStart && dutyDate <= week.weekEnd);
}

function containsForbidden(value, found) {
  found = found || [];
  if (!value || typeof value !== "object") return found;
  if (Object.prototype.toString.call(value) === "[object Array]") {
    value.forEach(function (item) { containsForbidden(item, found); });
    return found;
  }
  Object.keys(value).forEach(function (key) {
    if (FORBIDDEN_KEYS[key]) found.push(key);
    else containsForbidden(value[key], found);
  });
  return found;
}

function elapsedMinutes(start, end) {
  if (!start || !end) return 0;
  var ms = new Date(end).getTime() - new Date(start).getTime();
  if (!isFinite(ms) || ms < 0) return 0;
  return Math.round(ms / 60000);
}

function cleanupProvisional(rows) {
  var kept = [];
  var removed = 0;
  (rows || []).forEach(function (row) {
    if (row && row.confirmationState === "confirmed" && row.status !== "void" && row.status !== "suggested" && row.start && row.end) kept.push(row);
    else removed++;
  });
  return { kept: kept, removed: removed };
}

function rowsForEmployee(rows, employeeId) {
  return (rows || []).filter(function (row) { return row && row.employeeId === employeeId; });
}

function csvCell(value) {
  var text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function buildWeeklyCsv(rows) {
  var lines = [TIMECARD_HEADERS.join(",")];
  (rows || []).forEach(function (row) {
    lines.push(TIMECARD_HEADERS.map(function (key) { return csvCell(row[key]); }).join(","));
  });
  return lines.join("\n") + "\n";
}

function subjectForWeek(week) {
  return "Robinson Electrical Weekly Timecards " + week.weekStart + " to " + week.weekEnd;
}

function weeklyPackets(rows, week, dayJobs) {
  var mine = (rows || []).filter(function (row) { return inPayWeek(row.dutyDate, week); });
  var byPerson = {};
  mine.forEach(function (row) {
    if (!byPerson[row.employeeId]) byPerson[row.employeeId] = [];
    byPerson[row.employeeId].push(row);
  });
  var files = Object.keys(byPerson).sort().map(function (employeeId) {
    return {
      name: "timecard-" + employeeId + "-" + week.weekStart + ".csv",
      csv: buildWeeklyCsv(byPerson[employeeId])
    };
  });
  files.push({ name: "timecard-all-" + week.weekStart + "-to-" + week.weekEnd + ".csv", csv: buildWeeklyCsv(mine) });
  var jobDays = (dayJobs || []).filter(function (row) { return row && inPayWeek(String(row.dutyDate || "").slice(0, 10), week); });
  if (jobDays.length) files.push({ name: "job-hours-" + week.weekStart + "-to-" + week.weekEnd + ".csv", csv: buildDayJobsCsv(jobDays) });
  return { subject: subjectForWeek(week), files: files };
}

function cleanSegment(value) {
  var text = String(value || "").replace(/\\/g, "/").trim();
  if (!text || text === "." || text === ".." || text.indexOf("..") !== -1) return { ok: false, reason: "path-traversal" };
  if (text.indexOf("/") !== -1 || text.indexOf("\0") !== -1) return { ok: false, reason: "path-traversal" };
  if (BLOCKED_SEGMENT.test(text)) return { ok: false, reason: "accounting-blocked" };
  return { ok: true, value: text };
}

function photoStageLabel(stageId) {
  return PHOTO_STAGES[stageId] || "";
}

function folderMatchKey(value) {
  return String(value || "").toLowerCase().replace(/\./g, "").replace(/\bsaint\b/g, "st").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function listedFolder_(existingNames, key) {
  if (!existingNames) return "";
  for (var i = 0; i < existingNames.length; i++) {
    if (String(existingNames[i] || "").toLowerCase() === key) return existingNames[i];
  }
  return "";
}

/** Blank client and "homeowner" use Homeowners. "BluSky Restoration" uses BluSky.
 *  Any other client must already be a folder under Jobs. A missing list falls back
 *  to the built-in names and does not invent a contractor folder. */
function contractorFolderForClient(client, existingNames) {
  var text = String(client || "").replace(/\s+/g, " ").trim();
  var listed = Object.prototype.toString.call(existingNames) === "[object Array]";
  function allow(folder, source) {
    if (!listed) return { ok: true, folder: folder, source: source };
    var actual = listedFolder_(existingNames, folder.toLowerCase());
    if (!actual) return { ok: false, reason: "unmatched-contractor", client: text || folder };
    return { ok: true, folder: actual, source: source };
  }
  if (!text) return allow(HOMEOWNERS_FOLDER, "no-contractor");
  if (text.indexOf("..") !== -1 || text.indexOf("/") !== -1 || text.indexOf("\\") !== -1 || text.indexOf("\0") !== -1) {
    return { ok: false, reason: "path-traversal" };
  }
  if (BLOCKED_SEGMENT.test(text)) return { ok: false, reason: "accounting-blocked" };
  var key = text.toLowerCase();
  if (key === "homeowner" || key === "home owner") return allow(HOMEOWNERS_FOLDER, "homeowner");
  if (CLIENT_FOLDER_ALIASES[key]) return allow(CLIENT_FOLDER_ALIASES[key], "alias");
  if (listed) {
    var found = listedFolder_(existingNames, key);
    if (found) return { ok: true, folder: found, source: "listed" };
    return { ok: false, reason: "unmatched-contractor", client: text };
  }
  for (var i = 0; i < CONTRACTOR_FOLDERS.length; i++) {
    if (CONTRACTOR_FOLDERS[i].toLowerCase() === key) return { ok: true, folder: CONTRACTOR_FOLDERS[i], source: "exact" };
  }
  return { ok: false, reason: "unmatched-contractor", client: text };
}

function contractorFolderNames(deps) {
  if (!deps || !deps.listContractorFolders) return null;
  try {
    var listed = deps.listContractorFolders();
    if (!listed || listed.ok === false) return null;
    return listed.names || [];
  } catch (err) { return null; }
}

function knownContractorFolder(name) {
  var cleaned = cleanSegment(name);
  return !!(cleaned.ok && cleaned.value === name && name !== "Completed" && name !== "Photos" && name !== "T&M");
}

function jobFolderName(address) {
  var text = String(address || "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, reason: "address-required" };
  var parts = text.split(",");
  var cleanedParts = [];
  for (var i = 0; i < parts.length; i++) {
    var piece = parts[i].replace(/^\s+|\s+$/g, "");
    if (piece) cleanedParts.push(piece);
  }
  parts = cleanedParts;
  if (parts.length >= 4 && /^\d{5}(?:-\d{4})?$/.test(parts[parts.length - 1]) && /^[A-Za-z]{2}$/.test(parts[parts.length - 2])) {
    parts = parts.slice(0, -2).concat(parts[parts.length - 2] + " " + parts[parts.length - 1]);
  }
  var name = parts.join(", ");
  if (parts.length >= 3 && /^[A-Za-z]{2}(?:\s+\d{5}(?:-\d{4})?)?$/.test(parts[parts.length - 1])) {
    var state = parts[parts.length - 1].slice(0, 2).toUpperCase();
    var city = parts[parts.length - 2];
    var street = parts.slice(0, -2).join(", ");
    name = state === "IL" ? street + ", " + city + " IL" : street + ", " + city;
  } else if (parts.length >= 2) {
    var cityState = parts[parts.length - 1].match(/^(.*?)[\s,]+([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
    if (cityState && cityState[1].replace(/^\s+|\s+$/g, "")) {
      var state2 = cityState[2].toUpperCase();
      var city2 = cityState[1].replace(/^\s+|\s+$/g, "");
      var street2 = parts.slice(0, -1).join(", ");
      name = state2 === "IL" ? street2 + ", " + city2 + " IL" : street2 + ", " + city2;
    }
  }
  var cleaned = cleanSegment(name);
  if (!cleaned.ok) return cleaned;
  return { ok: true, value: cleaned.value };
}

function resolveJobFolder(address, existingNames) {
  var named = jobFolderName(address);
  if (!named.ok) return named;
  var key = folderMatchKey(named.value);
  var hits = [];
  var names = existingNames || [];
  for (var i = 0; i < names.length; i++) {
    if (folderMatchKey(names[i]) === key) hits.push(names[i]);
  }
  if (hits.length > 1) return { ok: false, reason: "ambiguous-job-folder", matches: hits };
  if (hits.length === 1) return { ok: true, value: hits[0], created: false };
  return { ok: true, value: named.value, created: true };
}

function decodePhotoPath(path) {
  var text = String(path || "").replace(/^\s+|\s+$/g, "");
  if (!text) return { ok: false, reason: "outside-job-photos" };
  try { text = decodeURIComponent(text); } catch (err) { return { ok: false, reason: "bad-path" }; }
  text = text.replace(/\\/g, "/");
  if (text.charAt(0) === "/" || /^[a-z]:/i.test(text) || text.indexOf("..") !== -1 || text.indexOf("//") !== -1) {
    return { ok: false, reason: "path-traversal" };
  }
  var parts = text.split("/");
  for (var i = 0; i < parts.length; i++) {
    if (BLOCKED_SEGMENT.test(parts[i])) return { ok: false, reason: "accounting-blocked" };
  }
  return { ok: true, path: parts.join("/"), parts: parts };
}

function legacyFilePath(parts) {
  if (parts[0] !== LEGACY_JOB_PHOTOS_ROOT || parts.length < 4 || parts.length > 5) return false;
  for (var i = 1; i < parts.length; i++) {
    if (!cleanSegment(parts[i]).ok) return false;
  }
  return !!photoStageLabel(parts[3]);
}

function splitCabinet(parts) {
  if (parts.length < JOB_TREE_PARTS.length) return null;
  for (var i = 0; i < JOB_TREE_PARTS.length; i++) if (parts[i] !== JOB_TREE_PARTS[i]) return null;
  var n = JOB_TREE_PARTS.length;
  if (n >= parts.length) return { root: true };
  if (!knownContractorFolder(parts[n])) return null;
  var contractor = parts[n];
  n += 1;
  var completed = false;
  if (parts[n] === "Completed") { completed = true; n += 1; }
  if (n >= parts.length) return { contractor: contractor, completed: completed, job: "" };
  var job = parts[n];
  if (!cleanSegment(job).ok || job === "Photos" || job === "T&M" || job === "Completed") return null;
  return { contractor: contractor, completed: completed, job: job, tail: parts.slice(n + 1) };
}

function newPhotoPath(parts, withFile) {
  var cab = splitCabinet(parts);
  if (!cab || !cab.job) return false;
  var tail = cab.tail || [];
  if (tail[0] !== PHOTOS_DIR || !photoStageLabel(tail[1])) return false;
  if (tail.length === 2) return !withFile;
  if (tail.length !== 3) return false;
  var file = cleanSegment(tail[2]);
  return file.ok && file.value.toLowerCase().slice(-4) === ".jpg";
}

function assertJobTextPath(path) {
  var decoded = decodePhotoPath(path);
  if (!decoded.ok) return decoded;
  var cab = splitCabinet(decoded.parts);
  if (!cab || !cab.job) return { ok: false, reason: "outside-job-photos" };
  var tail = cab.tail || [];
  if (tail.length !== 2 || tail[0] !== "T&M") return { ok: false, reason: "outside-job-photos" };
  var file = cleanSegment(tail[1]);
  if (!file.ok || file.value.toLowerCase().slice(-4) !== ".txt") return { ok: false, reason: "bad-filename" };
  return { ok: true, path: decoded.path };
}

function assertJobCabinetFolder(path) {
  var decoded = decodePhotoPath(path);
  if (!decoded.ok) return decoded;
  var cab = splitCabinet(decoded.parts);
  if (!cab || !cab.job || (cab.tail && cab.tail.length)) return { ok: false, reason: "outside-job-photos" };
  return { ok: true, path: decoded.path, contractor: cab.contractor, job: cab.job, completed: !!cab.completed };
}

function assertInsideJobPhotos(path) {
  var decoded = decodePhotoPath(path);
  if (!decoded.ok) return decoded;
  if (legacyFilePath(decoded.parts) || newPhotoPath(decoded.parts, false)) return { ok: true, path: decoded.path };
  return { ok: false, reason: "outside-job-photos" };
}

function assertNewJobPhotoPath(path) {
  var decoded = decodePhotoPath(path);
  if (!decoded.ok) return decoded;
  if (!newPhotoPath(decoded.parts, true)) return { ok: false, reason: "outside-job-photos" };
  return { ok: true, path: decoded.path };
}

function jobPhotoFileName(jobLabel, stageLabel, dateStamp, uniqueId) {
  var address = String(jobLabel || "Job").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "").slice(0, 60);
  var id = String(uniqueId || "").replace(/[^a-z0-9]/gi, "").slice(-8) || "photo";
  return address + " - " + (stageLabel || "Stage") + " - " + (dateStamp || "date-unknown") + " - " + id + ".jpg";
}

function jobPhotoPath(input) {
  input = input || {};
  var mapped = contractorFolderForClient(input.client != null ? input.client : input.contractor, input.existingNames);
  if (!mapped.ok) return mapped;
  var place = resolveJobFolder(input.jobAddress, input.existingFolders);
  if (!place.ok) return place;
  var stage = photoStageLabel(input.stageLabel);
  if (!stage) return { ok: false, reason: "bad-stage" };
  var segments = JOB_TREE_PARTS.concat([mapped.folder]);
  if (input.filed) segments.push("Completed");
  segments.push(place.value, PHOTOS_DIR, stage);
  if (input.fileName != null && input.fileName !== "") {
    var file = cleanSegment(input.fileName);
    if (!file.ok) return file;
    if (file.value.toLowerCase().slice(-4) !== ".jpg") return { ok: false, reason: "bad-filename" };
    segments.push(file.value);
  }
  return { ok: true, path: segments.join("/"), folder: mapped.folder, jobFolder: place.value, stage: stage };
}

function legacyStagePaths(contractor, jobAddress, stageLabel) {
  var stage = photoStageLabel(stageLabel);
  if (!stage) return [];
  var mapped = contractorFolderForClient(contractor);
  var folder = mapped.ok ? mapped.folder : "";
  var raw = cleanSegment(jobAddress);
  var place = jobFolderName(jobAddress);
  var names = [];
  function add(contractorName, jobName) {
    var people = cleanSegment(contractorName);
    var where = cleanSegment(jobName);
    if (!people.ok || !where.ok) return;
    var path = [LEGACY_JOB_PHOTOS_ROOT, people.value, where.value, stage].join("/");
    if (names.indexOf(path) === -1) names.push(path);
  }
  if (raw.ok) {
    if (folder) add(folder, raw.value);
    if (contractor && contractor !== folder) add(contractor, raw.value);
  }
  if (place.ok && place.value !== (raw.ok ? raw.value : "")) {
    if (folder) add(folder, place.value);
    else if (contractor) add(contractor, place.value);
  }
  return names;
}

function graphUrlForPath(path, suffix) {
  var check = assertInsideJobPhotos(path);
  if (!check.ok) return check;
  var encoded = check.path.split("/").map(encodeURIComponent).join("/");
  return { ok: true, url: "https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + (suffix || "") };
}

function sanitizeMaterial(body, employee) {
  var items = [];
  var source = (body && body.items) || (body && body.lines) || [];
  source.forEach(function (item) {
    if (!item) return;
    var saved = { name: String(item.name || "").slice(0, 120), qty: Number(item.qty) || 0, unit: String(item.unit || "ea").slice(0, 20) };
    if (item.pn) saved.pn = String(item.pn).slice(0, 40);
    if (item.id) saved.id = String(item.id).slice(0, 80);
    items.push(saved);
  });
  return {
    listId: String((body && body.listId) || "").slice(0, 80),
    employeeId: employee.employeeId,
    employeeName: employee.name,
    date: String((body && body.date) || "").slice(0, 10),
    jobId: String((body && body.jobId) || "").slice(0, 80),
    address: String((body && (body.address || body.jobLabel)) || "").slice(0, 160),
    customer: String((body && body.customer) || "").slice(0, 120),
    description: String((body && body.description) || "").slice(0, 500),
    notes: String((body && body.notes) || "").slice(0, 1000),
    itemsJson: JSON.stringify(items),
    savedAt: new Date().toISOString(),
    listKind: materialKind_(body && body.listKind)
  };
}

function sanitizeDayJobs(list, employee, dutyDate, savedAt) {
  var day = String(dutyDate || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, reason: "duty-date" };
  if (list != null && Object.prototype.toString.call(list) !== "[object Array]") return { ok: false, reason: "day-jobs" };
  var rows = [];
  var total = 0;
  var bad = "";
  (list || []).forEach(function (item) {
    if (!item || bad) return;
    var address = String(item.address || item.jobLabel || "").replace(/\s+/g, " ").trim().slice(0, 160);
    var raw = item.hours;
    var hours = raw === "" || raw == null ? 0 : Number(raw);
    if (!address && !hours) return;
    if (!address) { bad = "address-required"; return; }
    if (!isFinite(hours) || hours < 0 || hours > 24) { bad = "hours"; return; }
    hours = Math.round(hours * 100) / 100;
    total += hours;
    rows.push({
      employeeId: employee.employeeId,
      employeeName: employee.name || "",
      dutyDate: day,
      address: address,
      jobId: String(item.jobId || jobIdForLabel(address) || "").slice(0, 80),
      hours: hours,
      savedAt: savedAt
    });
  });
  if (bad) return { ok: false, reason: bad };
  if (rows.length > DAY_JOB_MAX_ROWS) return { ok: false, reason: "too-many-addresses" };
  if (total > 24) return { ok: false, reason: "hours-over-24" };
  return { ok: true, rows: rows, dutyDate: day, totalHours: Math.round(total * 100) / 100 };
}

function publicDayJob(row) {
  return { dutyDate: String(row.dutyDate || "").slice(0, 10), address: String(row.address || ""), jobId: String(row.jobId || ""), hours: Number(row.hours) || 0, savedAt: String(row.savedAt || "") };
}

function buildDayJobsCsv(rows) {
  var lines = [DAY_JOB_HEADERS.join(",")];
  (rows || []).forEach(function (row) {
    lines.push(DAY_JOB_HEADERS.map(function (key) { return csvCell(row[key]); }).join(","));
  });
  return lines.join("\n") + "\n";
}

function sanitizeConfirmedEntry(row, employee, confirmedAt) {
  if (!row || row.confirmationState !== "confirmed" || row.status === "void" || row.status === "suggested") return null;
  if (!row.start || !row.end || !row.jobId) return null;
  var onSite = elapsedMinutes(row.start, row.end);
  var travel = Number(row.travelMinutes) || 0;
  if (travel < 0) travel = 0;
  return {
    employeeId: employee.employeeId,
    employeeName: employee.name,
    dutyDate: String(row.dutyDate || "").slice(0, 10),
    jobId: String(row.jobId).slice(0, 80),
    jobLabel: String(row.jobLabel || "").slice(0, 160),
    kind: row.kind === "break" ? "break" : "work",
    start: row.start,
    end: row.end,
    elapsedMinutes: onSite,
    travelMinutes: row.kind === "break" ? 0 : travel,
    travelFromJobId: row.kind === "break" ? "" : String(row.travelFromJobId || ""),
    billableMinutes: row.kind === "break" ? onSite : onSite + travel,
    confirmedAt: confirmedAt,
    entryId: String(row.entryId || ""),
    revision: Number(row.revision) || 1,
    workNote: String(row.workNote || "").slice(0, 200),
    confirmationState: "confirmed"
  };
}

function jobIdForLabel(label) {
  var norm = String(label || "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!norm) return "";
  var h = 0x811c9dc5;
  for (var i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  var hex = (h >>> 0).toString(16);
  while (hex.length < 8) hex = "0" + hex;
  return "job_" + hex;
}

function sanitizeScopeTasks(input, maxLen) {
  var limit = maxLen > 0 ? maxLen : 240;
  var lines = Object.prototype.toString.call(input) === "[object Array]" ? input : String(input || "").split(/\r?\n/);
  var tasks = [];
  for (var i = 0; i < lines.length; i++) {
    var text = String(lines[i] == null ? "" : lines[i]).replace(/[ \t]+/g, " ").trim();
    if (!text) continue;
    if (isFinancialLine(text)) continue;
    text = text.replace(/\$\s*\d[\d,]*(?:\.\d+)?/g, "");
    text = text.replace(/\s{2,}/g, " ").replace(/[\s,;:\-–—]+$/g, "").trim();
    if (!text || isFinancialLine(text)) continue;
    tasks.push(text.slice(0, limit));
  }
  return tasks;
}

function isFinancialLine(text) {
  return /^(sub\s*total|grand\s*total|total|markup|tax|price|unit\s*price|labor\s*rate|labour\s*rate|labor\s*hours|labour\s*hours|margin)\b/i.test(text);
}

function publicScope(row) {
  if (!row) return null;
  var tasks = [];
  try { tasks = JSON.parse(row.tasksJson || "[]"); } catch (err) { tasks = []; }
  return {
    jobId: String(row.jobId || ""),
    address: String(row.address || ""),
    tasks: sanitizeScopeTasks(tasks)
  };
}

function buildScopeRecord(input, geo) {
  var address = String((input && input.address) || "").trim().replace(/\s+/g, " ");
  if (!address) return { ok: false, reason: "address-required" };
  var tasks = sanitizeScopeTasks((input && (input.tasks || input.text)) || "");
  if (!tasks.length) return { ok: false, reason: "no-tasks" };
  var jobId = (input && input.jobId) || jobIdForLabel(address);
  var lat = geo && isFinite(Number(geo.lat)) ? Number(geo.lat) : "";
  var lng = geo && isFinite(Number(geo.lng)) ? Number(geo.lng) : "";
  return {
    ok: true,
    record: {
      jobId: jobId,
      address: address,
      lat: lat,
      lng: lng,
      contractor: String((input && input.contractor) || "").slice(0, 120),
      tasksJson: JSON.stringify(tasks),
      updatedAt: new Date().toISOString()
    },
    publicView: { jobId: jobId, address: address, tasks: tasks }
  };
}

function scopeDistance(aLat, aLng, bLat, bLng) {
  var toRad = function (deg) { return deg * Math.PI / 180; };
  var dLat = toRad(bLat - aLat);
  var dLng = toRad(bLng - aLng);
  var lat1 = toRad(aLat);
  var lat2 = toRad(bLat);
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function matchScope(rows, query) {
  query = query || {};
  if (query.jobId) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].jobId === query.jobId) return { row: rows[i], reason: "job-id" };
    }
    return { row: null, reason: "no-scope" };
  }
  var lat = Number(query.lat);
  var lng = Number(query.lng);
  var accuracy = Number(query.accuracyMeters);
  if (!isFinite(lat) || !isFinite(lng)) return { row: null, reason: "no-fix" };
  if (!isFinite(accuracy) || accuracy > 150) return { row: null, reason: "low-accuracy" };
  var hits = [];
  for (var j = 0; j < rows.length; j++) {
    var row = rows[j];
    if (!row || !isFinite(Number(row.lat)) || !isFinite(Number(row.lng))) continue;
    if (scopeDistance(lat, lng, Number(row.lat), Number(row.lng)) + accuracy <= 150) hits.push(row);
  }
  if (hits.length === 1) return { row: hits[0], reason: "one-saved-job" };
  if (hits.length > 1) return { row: null, reason: "ambiguous" };
  return { row: null, reason: "none-nearby" };
}

function scopeQuery(req) {
  var body = (req && req.body) || {};
  var query = (req && req.query) || {};
  return {
    jobId: body.jobId || query.jobId || "",
    lat: body.lat != null ? body.lat : query.lat,
    lng: body.lng != null ? body.lng : query.lng,
    accuracyMeters: body.accuracyMeters != null ? body.accuracyMeters : query.accuracyMeters
  };
}

function bodyWithoutMatchFix(body) {
  if (!body) return body;
  var copy = {};
  Object.keys(body).forEach(function (key) {
    if (key === "lat" || key === "lng" || key === "latitude" || key === "longitude" || key === "accuracyMeters") return;
    copy[key] = body[key];
  });
  return copy;
}

var THEME_IDS = [
  "new-year", "mlk", "groundhog", "valentines", "presidents", "st-patricks", "easter",
  "arbor-day", "earth-day", "mothers-day", "memorial-day", "fathers-day", "juneteenth",
  "july-4", "labor-day", "columbus", "halloween", "veterans", "thanksgiving", "christmas"
];

function publicTheme(value) {
  var raw = String(value == null ? "" : value).trim().toLowerCase();
  if (!raw || raw === "auto") return "auto";
  if (raw === "off") return "off";
  if (raw === "fall" || raw === "winter" || raw === "happy-holidays") return raw;
  if (raw.indexOf("subtle-") === 0 && THEME_IDS.indexOf(raw.slice(7)) !== -1) return raw;
  return THEME_IDS.indexOf(raw) === -1 ? "auto" : raw;
}

function employeePtoPolicy(employee) {
  var start = String((employee && (employee.ptoStartDate || employee.renewalDate)) || "").trim();
  var allowance = Number(employee && (employee.ptoAllowanceHours != null ? employee.ptoAllowanceHours : employee.allowanceHours));
  var holidays = Number(employee && (employee.ptoHolidayHours != null ? employee.ptoHolidayHours : employee.holidayHours));
  if (!employee || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !isFinite(allowance) || allowance <= 0 || !isFinite(holidays) || holidays < 0) {
    return { configured: false, allowanceHours: null, holidayHours: null, dayHours: PTO_DAY_HOURS, renewalDate: "", renewalDateSet: false };
  }
  return {
    configured: true,
    allowanceHours: allowance,
    holidayHours: holidays,
    dayHours: PTO_DAY_HOURS,
    renewalDate: start,
    renewalDateSet: true,
    renewalPlaceholder: ""
  };
}

function ptoAddDays(dutyDate, days) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dutyDate || "");
  if (!match) return "";
  var dt = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3] + days));
  return dt.toISOString().slice(0, 10);
}

function ptoAddYear(dutyDate) {
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dutyDate || "");
  if (!match) return "";
  var dt = new Date(Date.UTC(+match[1] + 1, +match[2] - 1, +match[3]));
  return dt.toISOString().slice(0, 10);
}

function ptoYearWindow(renewalDate, asOf) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renewalDate || "") || !/^\d{4}-\d{2}-\d{2}$/.test(asOf || "")) return null;
  if (asOf < renewalDate) return null;
  var monthDay = renewalDate.slice(5);
  var year = +asOf.slice(0, 4);
  var start = year + "-" + monthDay;
  if (start > asOf) start = (year - 1) + "-" + monthDay;
  if (start < renewalDate) start = renewalDate;
  return { start: start, end: ptoAddYear(start) };
}

function ptoHoursOk(hours) {
  var value = Number(hours);
  if (!isFinite(value) || value < 0.5 || value > PTO_DAY_HOURS) return false;
  return Math.round(value * 2) === value * 2;
}

function ptoTitle(employeeName) {
  if (String(employeeName || "").trim().toLowerCase() === "jarred") return "Jarred's time scheduled off";
  var name = String(employeeName || "").trim() || "Employee";
  return name + "'s time scheduled off";
}

function ptoKind(row) {
  return row && (row.kind === "holiday" || row.hoursKind === "holiday") ? "holiday" : "vacation";
}

function ptoEventSpec(employee, date, hours, kind) {
  var amount = Number(hours);
  var label = kind === "holiday" ? "holiday hours" : "hours";
  return {
    title: ptoTitle(employee && employee.name),
    date: date,
    hours: amount,
    allDay: amount >= PTO_DAY_HOURS,
    description: amount + " " + label + " scheduled off."
  };
}

function ptoNotice(employee, date, hours, kind) {
  var name = (employee && employee.name) || "Employee";
  var label = kind === "holiday" ? "holiday hours" : "hours";
  return {
    to: PTO_OWNER_EMAIL,
    subject: ptoTitle(name),
    body: name + " has time scheduled off on " + date + " (" + hours + " " + label + "). This note stays with Robinson Electrical. Nothing is sent to a customer."
  };
}

function ptoRequestNotice(employee, row, balance) {
  var name = (employee && employee.name) || (row && row.employeeName) || "Employee";
  var kind = ptoKind(row) === "holiday" ? "holiday" : "vacation";
  var remaining = "Remaining balance: not set up.";
  if (balance && balance.configured) {
    remaining = kind === "holiday"
      ? "Remaining holiday balance: " + balance.holidayRemainingHours + " hours."
      : "Remaining vacation balance: " + balance.remainingHours + " hours.";
  }
  return {
    to: "robinsonelectricalllc@gmail.com",
    subject: "PTO request: " + name + " " + row.date,
    body: [
      "Name: " + name,
      "Date: " + row.date,
      "Hours: " + row.hours,
      "Type: " + kind,
      remaining,
      "Open the crew app PTO tab to approve or deny."
    ].join("\n")
  };
}

function ptoBalance(rows, employeeId, policy, asOf) {
  var rules = policy && policy.configured ? policy : { configured: false };
  var window = rules.configured ? ptoYearWindow(rules.renewalDate, asOf) : null;
  if (!rules.configured) {
    return {
      configured: false, allowanceHours: null, holidayHours: null, dayHours: PTO_DAY_HOURS,
      renewalDate: "", renewalDateSet: false, yearStart: "", yearEnd: "",
      usedHours: null, remainingHours: null, remainingDays: null,
      holidayUsedHours: null, holidayRemainingHours: null
    };
  }
  var used = null;
  var holidayUsed = null;
  if (window) {
    used = 0;
    holidayUsed = 0;
    (rows || []).forEach(function (row) {
      if (!row || row.employeeId !== employeeId || !ptoUsesBalance(row.status)) return;
      if (row.date < window.start || row.date >= window.end) return;
      var hours = Number(row.hours) || 0;
      if (ptoKind(row) === "holiday") holidayUsed += hours;
      else used += hours;
    });
    used = Math.round(used * 100) / 100;
    holidayUsed = Math.round(holidayUsed * 100) / 100;
  }
  var remaining = used == null ? null : Math.round((rules.allowanceHours - used) * 100) / 100;
  var holidayRemaining = holidayUsed == null ? null : Math.round((rules.holidayHours - holidayUsed) * 100) / 100;
  return {
    configured: true,
    allowanceHours: rules.allowanceHours,
    holidayHours: rules.holidayHours,
    dayHours: PTO_DAY_HOURS,
    renewalDate: rules.renewalDate,
    renewalDateSet: rules.renewalDateSet,
    renewalPlaceholder: rules.renewalPlaceholder,
    yearStart: window ? window.start : "",
    yearEnd: window ? window.end : "",
    usedHours: used,
    remainingHours: remaining,
    remainingDays: remaining == null ? null : Math.round((remaining / PTO_DAY_HOURS) * 100) / 100,
    holidayUsedHours: holidayUsed,
    holidayRemainingHours: holidayRemaining
  };
}

function ptoUsesBalance(status) {
  return status !== "cancelled" && status !== "pending" && status !== "denied" && status !== "logged";
}

function publicPtoStatus(status) {
  if (status === OWNER_PTO_STATUS) return OWNER_PTO_STATUS;
  if (status === "pending" || status === "denied" || status === "cancelled" || status === "scheduled") return status;
  return "scheduled";
}

function publicPtoRow(row) {
  return {
    requestId: row.requestId,
    date: normalizePtoDate(row.date),
    hours: Number(row.hours) || 0,
    status: publicPtoStatus(row.status),
    kind: ptoKind(row),
    calendarEventId: row.calendarEventId || "",
    createdAt: row.createdAt || "",
    cancelledAt: row.cancelledAt || "",
    groupId: ptoGroupId(row)
  };
}

function publicPtoPending(row) {
  return {
    requestId: row.requestId,
    employeeName: String(row.employeeName || ""),
    date: normalizePtoDate(row.date),
    hours: Number(row.hours) || 0,
    kind: ptoKind(row),
    status: "pending",
    groupId: ptoGroupId(row)
  };
}

function ptoLeadDays(today, date) {
  var daysUntil = 0;
  var cursor = today;
  while (cursor < date) {
    daysUntil += 1;
    cursor = ptoAddDays(cursor, 1);
    if (daysUntil > 400) break;
  }
  return daysUntil;
}

function ptoPendingHours(rows, employeeId, policy, asOf, kind) {
  var window = policy && policy.configured ? ptoYearWindow(policy.renewalDate, asOf) : null;
  var sum = 0;
  (rows || []).forEach(function (row) {
    if (!row || row.employeeId !== employeeId || row.status !== "pending") return;
    if (ptoKind(row) !== kind) return;
    var date = normalizePtoDate(row.date);
    if (window && (date < window.start || date >= window.end)) return;
    sum += Number(row.hours) || 0;
  });
  return Math.round(sum * 100) / 100;
}

function ptoBlockFits(rows, employee, policy, days, kind, today, ignoreIds) {
  var balance = ptoBalance(rows, employee.employeeId, policy, today);
  if (!balance.configured) return { ok: false, reason: "pto-not-set" };
  var need = 0;
  (days || []).forEach(function (day) { need += Number(day.hours) || 0; });
  var left = kind === "holiday" ? balance.holidayRemainingHours : balance.remainingHours;
  var pending = ptoPendingHours(rows, employee.employeeId, policy, today, kind);
  var ignore = {};
  (ignoreIds || []).forEach(function (id) { ignore[id] = true; });
  (rows || []).forEach(function (row) {
    if (!row || !ignore[row.requestId] || row.status !== "pending" || ptoKind(row) !== kind) return;
    pending -= Number(row.hours) || 0;
  });
  if (need > (left - pending) + 0.001) return { ok: false, reason: "not-enough-balance" };
  return { ok: true };
}

function buildPtoSchedule(rows, employee, body, today) {
  body = body || {};
  rows = collapsePtoRows(rows);
  if (body.days && body.days.length) return buildPtoGroupSchedule(rows, employee, body, today);
  var date = normalizePtoDate(body.date);
  var hours = Number(body.hours);
  var requestId = String(body.requestId || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, reason: "date-required" };
  if (date < today) return { ok: false, reason: "past-date" };
  if (!ptoHoursOk(hours)) return { ok: false, reason: "hours" };
  if (!requestId) return { ok: false, reason: "request-required" };
  var mine = (rows || []).filter(function (row) { return row && row.employeeId === employee.employeeId; });
  for (var i = 0; i < mine.length; i++) {
    if (mine[i].status !== "cancelled" && mine[i].status !== "denied" && normalizePtoDate(mine[i].date) === date && mine[i].requestId !== requestId) {
      return { ok: false, reason: "already-scheduled" };
    }
  }
  var kind = body.kind === "holiday" ? "holiday" : "vacation";
  var policy = employeePtoPolicy(employee);
  var fits = ptoBlockFits(rows, employee, policy, [{ hours: hours }], kind, today, [requestId]);
  if (!fits.ok) return fits;
  var existing = null;
  (rows || []).forEach(function (item) { if (item && item.requestId === requestId) existing = item; });
  var row = {
    requestId: requestId,
    employeeId: employee.employeeId,
    employeeName: employee.name,
    date: date,
    hours: hours,
    status: existing && existing.status && existing.status !== "pending" ? existing.status : "pending",
    kind: kind,
    calendarEventId: existing ? (existing.calendarEventId || "") : "",
    createdAt: existing && existing.createdAt ? existing.createdAt : new Date().toISOString(),
    cancelledAt: existing ? (existing.cancelledAt || "") : "",
    notifiedAt: existing ? (existing.notifiedAt || "") : "",
    groupId: String(body.groupId || (existing && existing.groupId) || requestId)
  };
  if (existing && existing.status && existing.status !== "pending" && existing.status !== "cancelled") row.status = existing.status;
  var next = (rows || []).filter(function (item) { return !item || item.requestId !== requestId; }).concat([row]);
  return { ok: true, rows: next, row: row, created: !existing, groupId: row.groupId };
}

function buildPtoGroupSchedule(rows, employee, body, today) {
  var days = body.days || [];
  if (!days.length) return { ok: false, reason: "date-required" };
  var kind = body.kind === "holiday" ? "holiday" : "vacation";
  var groupId = String(body.groupId || "");
  if (!groupId) return { ok: false, reason: "group-required" };
  var prepared = [];
  var seenDate = {};
  var seenId = {};
  for (var d = 0; d < days.length; d++) {
    var date = normalizePtoDate(days[d] && days[d].date);
    var hours = Number(days[d] && days[d].hours);
    var requestId = String((days[d] && days[d].requestId) || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, reason: "date-required" };
    if (date < today) return { ok: false, reason: "past-date" };
    if (!ptoHoursOk(hours)) return { ok: false, reason: "hours" };
    if (!requestId) return { ok: false, reason: "request-required" };
    if (seenDate[date] || seenId[requestId]) return { ok: false, reason: "already-scheduled" };
    seenDate[date] = true;
    seenId[requestId] = true;
    prepared.push({ date: date, hours: hours, requestId: requestId });
  }
  var ignore = prepared.map(function (day) { return day.requestId; });
  var mine = (rows || []).filter(function (row) { return row && row.employeeId === employee.employeeId; });
  for (var i = 0; i < mine.length; i++) {
    if (mine[i].status === "cancelled" || mine[i].status === "denied") continue;
    if (ignore.indexOf(mine[i].requestId) !== -1) continue;
    if (seenDate[normalizePtoDate(mine[i].date)]) return { ok: false, reason: "already-scheduled" };
  }
  var fits = ptoBlockFits(rows, employee, employeePtoPolicy(employee), prepared, kind, today, ignore);
  if (!fits.ok) return fits;
  var existingIds = {};
  (rows || []).forEach(function (row) { if (row && row.requestId) existingIds[row.requestId] = row; });
  var created = prepared.some(function (day) { return !existingIds[day.requestId]; });
  var next = (rows || []).filter(function (row) { return !row || !seenId[row.requestId]; });
  var saved = [];
  prepared.forEach(function (day) {
    var prior = existingIds[day.requestId];
    var row = {
      requestId: day.requestId,
      employeeId: employee.employeeId,
      employeeName: employee.name,
      date: day.date,
      hours: day.hours,
      status: "pending",
      kind: kind,
      calendarEventId: prior ? (prior.calendarEventId || "") : "",
      createdAt: prior && prior.createdAt ? prior.createdAt : new Date().toISOString(),
      cancelledAt: "",
      notifiedAt: prior ? (prior.notifiedAt || "") : "",
      groupId: groupId
    };
    next.push(row);
    saved.push(row);
  });
  return { ok: true, rows: next, row: saved[0], rowsSaved: saved, created: created, groupId: groupId };
}

function buildPtoCancel(rows, employee, requestId, today, groupId) {
  rows = collapsePtoRows(rows);
  var targetGroup = String(groupId || "");
  if (!targetGroup && requestId) {
    (rows || []).forEach(function (row) {
      if (row && row.requestId === requestId) targetGroup = ptoGroupId(row);
    });
  }
  if (!targetGroup) return { ok: false, status: 404, reason: "not-found" };
  var found = null;
  var deleteEventId = "";
  var cancelledAny = false;
  var foreign = false;
  var next = (rows || []).map(function (row) {
    if (!row || ptoGroupId(row) !== targetGroup) return row;
    if (row.employeeId !== employee.employeeId) { foreign = true; return row; }
    var date = normalizePtoDate(row.date);
    if (row.status === "cancelled" || row.status === "denied" || date < today) {
      if (row.requestId === requestId || !requestId) found = found || row;
      return row;
    }
    cancelledAny = true;
    if (row.status === "scheduled" && row.calendarEventId) deleteEventId = row.calendarEventId;
    var copy = {
      requestId: row.requestId,
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      date: date,
      hours: Number(row.hours) || 0,
      status: "cancelled",
      kind: ptoKind(row),
      calendarEventId: row.calendarEventId || "",
      createdAt: row.createdAt || "",
      cancelledAt: new Date().toISOString(),
      notifiedAt: row.notifiedAt || "",
      groupId: String(row.groupId || "")
    };
    found = copy;
    return copy;
  });
  if (!cancelledAny) {
    if (foreign && !found) return { ok: false, status: 403, reason: "employee-isolation" };
    if (!found) return { ok: false, status: 404, reason: "not-found" };
    if (found.employeeId && found.employeeId !== employee.employeeId) return { ok: false, status: 403, reason: "employee-isolation" };
    return { ok: false, reason: found.status === "denied" ? "denied" : "past-date" };
  }
  var stillBooked = next.some(function (row) {
    return row && ptoGroupId(row) === targetGroup && row.status === "scheduled" && row.calendarEventId;
  });
  return { ok: true, rows: next, row: found, deleteEventId: stillBooked ? "" : deleteEventId };
}

function ptoRemindersDue(rows, today) {
  var target = ptoAddDays(today, 14);
  var due = [];
  (rows || []).forEach(function (row) {
    if (!row || row.status !== "scheduled" || row.notifiedAt) return;
    var date = String(row.date || "");
    if (date < today) return;
    if (date === target || date < target) {
      due.push({
        requestId: row.requestId,
        to: PTO_OWNER_EMAIL,
        subject: ptoTitle(row.employeeName),
        body: (row.employeeName || "Employee") + " has time scheduled off on " + date + " (" + row.hours + " " + (ptoKind(row) === "holiday" ? "holiday hours" : "hours") + "). This note stays with Robinson Electrical. Nothing is sent to a customer."
      });
    }
  });
  return due;
}

function buildPtoDecision(rows, requestId, decision, today, groupId) {
  if (decision !== "approve" && decision !== "deny") return { ok: false, reason: "decision" };
  rows = collapsePtoRows(rows);
  var targetGroup = String(groupId || "");
  if (!targetGroup && requestId) {
    (rows || []).forEach(function (row) {
      if (row && row.requestId === requestId) targetGroup = ptoGroupId(row);
    });
  }
  var chosen = [];
  var next = (rows || []).map(function (row) {
    if (!row || ptoGroupId(row) !== targetGroup || row.status !== "pending") return row;
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    copy.date = normalizePtoDate(copy.date);
    copy.status = decision === "approve" ? "scheduled" : "denied";
    chosen.push(copy);
    return copy;
  });
  if (!chosen.length) {
    var known = (rows || []).some(function (row) { return row && ptoGroupId(row) === targetGroup; });
    return { ok: false, status: known ? 400 : 404, reason: known ? "not-pending" : "not-found" };
  }
  chosen.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  var found = chosen[0];
  if (decision === "deny") return { ok: true, rows: next, row: found, rowsDecided: chosen, groupId: targetGroup };
  var employee = { name: found.employeeName };
  var last = chosen[chosen.length - 1];
  var hours = 0;
  chosen.forEach(function (row) { hours += Number(row.hours) || 0; });
  var event = ptoEventSpec(employee, found.date, chosen.length === 1 ? found.hours : hours, ptoKind(found));
  if (chosen.length > 1) {
    event.allDay = true;
    event.endDate = last.date;
    event.description = chosen.length + " days, " + hours + " " + (ptoKind(found) === "holiday" ? "holiday hours" : "hours") + " scheduled off.";
  }
  var lead = ptoLeadDays(today, String(found.date || ""));
  return {
    ok: true,
    rows: next,
    row: found,
    rowsDecided: chosen,
    groupId: targetGroup,
    event: event,
    notifyNow: lead < 14,
    notice: ptoNotice(employee, found.date, found.hours, ptoKind(found))
  };
}

function ptoGroupNotice(employee, rows, balance) {
  var days = (rows || []).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  if (days.length <= 1) return ptoRequestNotice(employee, days[0], balance);
  var name = (employee && employee.name) || days[0].employeeName || "Employee";
  var hours = 0;
  days.forEach(function (row) { hours += Number(row.hours) || 0; });
  var kind = ptoKind(days[0]) === "holiday" ? "holiday" : "vacation";
  var start = normalizePtoDate(days[0].date);
  var end = normalizePtoDate(days[days.length - 1].date);
  var label = start.slice(0, 7) === end.slice(0, 7)
    ? ptoShortDay(start) + "–" + Number(end.slice(8))
    : ptoShortDay(start) + "–" + ptoShortDay(end);
  return {
    to: "robinsonelectricalllc@gmail.com",
    subject: "PTO request: " + name + " " + label + " (" + days.length + " days, " + hours + " hrs)",
    body: [
      "Name: " + name,
      "Dates: " + start + " to " + end,
      "Days: " + days.length,
      "Hours: " + hours,
      "Type: " + kind,
      balance && balance.configured
        ? (kind === "holiday" ? "Remaining holiday balance: " + balance.holidayRemainingHours + " hours." : "Remaining vacation balance: " + balance.remainingHours + " hours.")
        : "Remaining balance: not set up.",
      "Open the crew app PTO tab to approve or deny."
    ].join("\n")
  };
}

function ptoShortDay(iso) {
  var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!match) return iso || "";
  return months[Number(match[2]) - 1] + " " + Number(match[3]);
}

/** Assign one new groupId to an employee's pending rows in a date range. */
function assignPtoGroup(rows, employeeKey, startDate, endDate, directory) {
  rows = collapsePtoRows(rows);
  var start = normalizePtoDate(startDate);
  var end = normalizePtoDate(endDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) return { ok: false, reason: "date-required" };
  var key = String(employeeKey || "").trim().toLowerCase();
  var employeeId = String(employeeKey || "").trim();
  (directory || []).forEach(function (person) {
    if (!person) return;
    if (String(person.employeeId || "").toLowerCase() === key || String(person.name || "").toLowerCase() === key) employeeId = person.employeeId;
  });
  var rawId = (typeof Utilities !== "undefined" && Utilities.getUuid) ? Utilities.getUuid() : String(Date.now()) + Math.random();
  var groupId = "grp_" + String(rawId).replace(/-/g, "").slice(0, 16);
  var matched = 0;
  var next = rows.map(function (row) {
    if (!row || row.employeeId !== employeeId || row.status !== "pending") return row;
    var date = normalizePtoDate(row.date);
    if (date < start || date > end) return row;
    matched += 1;
    var copy = {};
    Object.keys(row).forEach(function (name) { copy[name] = row[name]; });
    copy.groupId = groupId;
    copy.date = date;
    return copy;
  });
  if (!matched) return { ok: false, reason: "not-found" };
  return { ok: true, rows: next, groupId: groupId, matched: matched, employeeId: employeeId };
}

function markPtoNotified(rows, requestIds, at) {
  var wanted = {};
  (requestIds || []).forEach(function (id) { wanted[id] = true; });
  return (rows || []).map(function (row) {
    if (!row || !wanted[row.requestId]) return row;
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    copy.notifiedAt = at;
    return copy;
  });
}

/** The owner's price-free scope files: Accounting/Scopes/JR#####.txt. Read only. */
function assertScopesRead(path) {
  var text = String(path || "").trim().replace(/\\/g, "/");
  if (text.indexOf("..") !== -1 || text.indexOf("//") !== -1) return { ok: false, reason: "path-traversal" };
  if (text !== SCOPES_FOLDER) return { ok: false, reason: "outside-scopes" };
  return { ok: true, path: text };
}

var SCOPE_SUFFIX_ = { street: "street", st: "street", drive: "drive", dr: "drive", circle: "circle", cir: "circle", court: "court", ct: "court", lane: "lane", ln: "lane", avenue: "avenue", ave: "avenue", boulevard: "boulevard", blvd: "boulevard", road: "road", rd: "road", place: "place", pl: "place", way: "way", terrace: "terrace", ter: "terrace" };

function scopeWords_(text) {
  var raw = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!raw) return [];
  return raw.split(" ").map(function (word) { return SCOPE_SUFFIX_.hasOwnProperty(word) ? SCOPE_SUFFIX_[word] : word; });
}

/** One scope file: first line is the JR number, then customer and address, then the Scope of Work. */
function parseScopeFile(name, text) {
  var lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  var header = String(lines[0] || "").trim();
  var numberMatch = /^\s*(JR\d{3,7})\b/i.exec(header) || /^(JR\d{3,7})/i.exec(String(name || ""));
  if (!numberMatch) return { ok: false };
  var start = 1;
  for (var i = 1; i < lines.length; i++) {
    if (/^\s*scope of work\s*:?\s*$/i.test(lines[i])) { start = i + 1; break; }
  }
  var items = [];
  var current = null;
  var prevEnd = true;
  for (var j = start; j < lines.length; j++) {
    var line = String(lines[j] || "").replace(/[ \t]+/g, " ").trim();
    if (!line) { current = null; prevEnd = true; continue; }
    var bullet = /^[•·*\-]\s+/.test(line);
    var heading = /^\d+\.\s+\S/.test(line) || (/^[A-Z0-9 &\/,.:()\-]{6,70}$/.test(line) && !/[a-z]/.test(line));
    var continues = current !== null && !bullet && !heading && (/^[a-z(]/.test(line) || !prevEnd);
    if (continues) {
      items[items.length - 1] += " " + line;
    } else {
      items.push(line.replace(/^[•·*\-]\s+/, ""));
      current = true;
    }
    prevEnd = /[.:;]$/.test(line);
  }
  var after = header.replace(/^\s*JR\d{3,7}\s*[–—-]?\s*/i, "");
  return { ok: true, number: numberMatch[1].toUpperCase(), headerWords: " " + scopeWords_(after).join(" ") + " ", tasks: items };
}

function scopeNumbersFor_(jobId, job) {
  var numbers = [];
  var texts = [jobId, job && job.address, job && job.jobNumber, job && job.number, job && job.jr];
  texts.forEach(function (value) {
    var hit = /JR\d{3,7}/i.exec(String(value || ""));
    if (hit && numbers.indexOf(hit[0].toUpperCase()) === -1) numbers.push(hit[0].toUpperCase());
  });
  return numbers;
}

/** Fallback when the Scopes sheet has nothing for a job: look in the owner's scope files by JR number, then by street address. One clear match only; never a guess. */
function scopeFromFiles(query, deps) {
  var jobId = String((query && query.jobId) || "");
  if (!jobId || !deps || !deps.listScopeFiles) return { scope: null, reason: "no-scope" };
  var job = null;
  try {
    var jobs = deps.listJobs ? deps.listJobs() : [];
    for (var i = 0; i < jobs.length; i++) if (jobs[i] && jobs[i].jobId === jobId) { job = jobs[i]; break; }
  } catch (err) { job = null; }
  var listed;
  try { listed = deps.listScopeFiles(); } catch (err2) { return { scope: null, reason: "no-scope" }; }
  var parsed = ((listed && listed.files) || []).map(function (file) { return parseScopeFile(file.name, file.text); }).filter(function (item) { return item.ok && item.tasks.length; });
  var numbers = scopeNumbersFor_(jobId, job);
  var hits = parsed.filter(function (item) { return numbers.indexOf(item.number) !== -1; });
  if (!hits.length && job && job.address) {
    var words = scopeWords_(String(job.address).split(",")[0]);
    if (words.length >= 3 && /^\d+$/.test(words[0])) {
      var needle = " " + words.join(" ") + " ";
      hits = parsed.filter(function (item) { return item.headerWords.indexOf(needle) !== -1; });
    }
  }
  if (hits.length > 1) return { scope: null, reason: "ambiguous" };
  if (hits.length !== 1) return { scope: null, reason: "no-scope" };
  var tasks = sanitizeScopeTasks(hits[0].tasks, 700);
  if (!tasks.length) return { scope: null, reason: "no-scope" };
  return { scope: { jobId: jobId, address: String((job && job.address) || ""), tasks: tasks }, reason: "scope-file" };
}

/** Largest file the phone may open. Apps Script answers are capped near 50 MB and base64 adds a third. */
var JOB_FILE_MAX_BYTES = 10 * 1024 * 1024;

var JOB_FILE_TYPES = {
  pdf: "application/pdf",
  txt: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
};

/** Graph gives a parent path such as /drive/root:/Desktop/Robinson%20Electrical/Jobs/BluSky. Return it decoded, without the drive prefix. */
/** A failure code safe to show and log: letters, digits, dash and comma only. Never a URL or a token. */
function safeFailureCode(value) {
  var text = String(value || "").toLowerCase().replace(/^error:\s*/, "");
  if (/^[a-z0-9,-]{1,80}$/.test(text)) return text;
  return "exception";
}

function graphParentToPath(parentPath) {
  var text = String(parentPath || "");
  var marker = text.indexOf(":/");
  var rest = marker === -1 ? text : text.slice(marker + 2);
  try { rest = decodeURIComponent(rest); } catch (err) { return { ok: false, reason: "bad-path" }; }
  rest = rest.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!rest || rest.indexOf("..") !== -1 || rest.indexOf("//") !== -1) return { ok: false, reason: "path-traversal" };
  return { ok: true, path: rest };
}

/** One level of subfolders under .Proposals is read by the proposal list, so a file there may be opened too. */
function proposalParentOk_(rest) {
  if (rest === PROPOSAL_FOLDERS[0] || rest === PROPOSAL_FOLDERS[1]) return true;
  var root = PROPOSAL_FOLDERS[0] + "/";
  if (rest.indexOf(root) !== 0) return false;
  var name = rest.slice(root.length);
  return !!name && name.indexOf("/") === -1 && cleanSegment(name).ok;
}

/** Decide, from Graph metadata alone, whether the phone may read this file.
 * Allowed: a document in .Proposals (or one subfolder of it), a proposal or document in Jobs/<contractor>/<job> or its Completed twin,
 * and a .txt in that job's T&M folder. Photos, Accounting, bids, invoices, payroll, and everything else are refused. */
function assertJobFileItem(info) {
  if (!info || info.ok === false) return { ok: false, reason: "file-not-found" };
  if (!info.isFile) return { ok: false, reason: "not-a-file" };
  var parent = graphParentToPath(info.parentPath);
  if (!parent.ok) return { ok: false, reason: "outside-job-files" };
  var name = cleanSegment(info.name);
  if (!name.ok) return { ok: false, reason: "outside-job-files" };
  var dot = name.value.lastIndexOf(".");
  var ext = dot === -1 ? "" : name.value.slice(dot + 1).toLowerCase();
  var mime = JOB_FILE_TYPES.hasOwnProperty(ext) ? JOB_FILE_TYPES[ext] : "";
  if (!mime) return { ok: false, reason: "unsupported-file" };
  var inProposals = proposalParentOk_(parent.path);
  var inJob = false;
  var inTm = false;
  if (!inProposals) {
    var decoded = decodePhotoPath(parent.path);
    if (!decoded.ok) return { ok: false, reason: "outside-job-files" };
    var cab = splitCabinet(decoded.parts);
    var tail = (cab && cab.tail) || [];
    if (cab && cab.job && !tail.length) inJob = true;
    else if (cab && cab.job && tail.length === 1 && tail[0] === "T&M") inTm = true;
  }
  if (!inProposals && !inJob && !inTm) return { ok: false, reason: "outside-job-files" };
  if (inTm && ext !== "txt") return { ok: false, reason: "unsupported-file" };
  var size = Number(info.size);
  if (isFinite(size) && size > JOB_FILE_MAX_BYTES) return { ok: false, reason: "file-too-large" };
  return { ok: true, name: name.value, mimeType: mime, size: isFinite(size) ? size : 0, tm: inTm, ext: ext };
}

function assertProposalRead(path) {
  var text = String(path || "").trim().replace(/\\/g, "/");
  if (text.indexOf("..") !== -1 || text.indexOf("//") !== -1) return { ok: false, reason: "path-traversal" };
  if (text !== PROPOSAL_FOLDERS[0] && text !== PROPOSAL_FOLDERS[1]) return { ok: false, reason: "outside-proposals" };
  return { ok: true, path: text };
}

function normalizePhrase(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
}

function phraseInText(phrase, text) {
  var needle = normalizePhrase(phrase);
  if (!needle) return false;
  var hay = " " + normalizePhrase(text) + " ";
  return hay.indexOf(" " + needle + " ") !== -1;
}

function activeJobRows(jobs) {
  return (jobs || []).filter(function (job) {
    return job && job.jobId && String(job.address || job.jobLabel || "").trim() && job.status !== "archived";
  });
}

function jobAddress(job) {
  return String((job && (job.address || job.jobLabel)) || "");
}

/** Full address phrase only. A shorter address that is only a prefix of a longer one loses to that longer one. */
function matchJobsInText(jobs, text) {
  var hits = activeJobRows(jobs).filter(function (job) {
    return phraseInText(jobAddress(job), text);
  });
  if (hits.length <= 1) return hits;
  var ranked = hits.slice().sort(function (a, b) {
    return normalizePhrase(jobAddress(b)).length - normalizePhrase(jobAddress(a)).length;
  });
  var longest = normalizePhrase(jobAddress(ranked[0]));
  var top = ranked.filter(function (job) { return normalizePhrase(jobAddress(job)).length === longest.length; });
  if (top.length !== 1) return hits;
  var contained = hits.every(function (job) { return longest.indexOf(normalizePhrase(jobAddress(job))) !== -1; });
  return contained ? top : hits;
}

function materialItems(row) {
  if (!row) return [];
  var items = row.items;
  if (!items) {
    try { items = JSON.parse(row.itemsJson || "[]"); } catch (err) { items = []; }
  }
  if (!items || !items.length) return [];
  return items.map(function (item) {
    if (!item) return null;
    var name = String(item.name || "").slice(0, 120);
    if (!name) return null;
    var out = { name: name, qty: Number(item.qty) || 0, unit: String(item.unit || "ea").slice(0, 20) };
    if (item.pn) out.pn = String(item.pn).slice(0, 40);
    if (item.id) out.id = String(item.id).slice(0, 80);
    return out;
  }).filter(function (item) { return item; });
}

function publicMaterial(row) {
  if (!row) return null;
  return {
    listId: String(row.listId || ""),
    jobId: String(row.jobId || ""),
    listKind: materialKind_(row.listKind),
    date: String(row.date || ""),
    address: String(row.address || ""),
    customer: String(row.customer || ""),
    description: String(row.description || ""),
    notes: String(row.notes || ""),
    employeeName: String(row.employeeName || ""),
    savedAt: String(row.savedAt || ""),
    items: materialItems(row)
  };
}

function latestMaterialRows(rows) {
  var best = {};
  var order = [];
  (rows || []).forEach(function (row, index) {
    if (!row) return;
    var key = row.listId ? "id:" + row.listId : "row:" + index;
    if (!best[key]) order.push(key);
    var prev = best[key];
    if (!prev || String(row.savedAt || "") >= String(prev.savedAt || "")) best[key] = row;
  });
  return order.map(function (key) { return best[key]; });
}

function latestMaterial(lists, jobId, kind) {
  var wanted = kind === "trim" ? "trim" : "materials";
  var rows = latestMaterialRows(lists).filter(function (row) {
    if (!row || row.jobId !== jobId) return false;
    return materialKind_(row.listKind) === wanted;
  });
  rows.sort(function (a, b) { return String(b.savedAt || "").localeCompare(String(a.savedAt || "")); });
  return rows[0] || null;
}

function jobFieldText(value, max) {
  return String(value == null ? "" : value).trim().replace(/\s+/g, " ").slice(0, max);
}

function keptJobField(input, key, found, max) {
  if (input && Object.prototype.hasOwnProperty.call(input, key) && input[key] != null) return jobFieldText(input[key], max);
  return jobFieldText(found && found[key], max);
}

function publicJobRecord(row) {
  if (!row) return null;
  var address = String(row.address || row.jobLabel || "").trim().replace(/\s+/g, " ");
  return {
    jobId: String(row.jobId || ""),
    address: address,
    jobLabel: address,
    client: String(row.client || "").slice(0, 120),
    projectManager: String(row.projectManager || "").slice(0, 120),
    pmPhone: jobFieldText(row.pmPhone, 40),
    customerName: jobFieldText(row.customerName, 120),
    customerPhone: jobFieldText(row.customerPhone, 40),
    lockboxCode: jobFieldText(row.lockboxCode, 40),
    proposalNumber: jobFieldText(row.proposalNumber || row.proposal_number, 40),
    proposalAmount: jobFieldText(row.proposalAmount || row.amount, 40),
    restoreStatus: jobFieldText(row.restoreStatus, 20),
    status: row.status === "archived" ? "archived" : (row.status === "filed" ? "filed" : (row.status === "proposal" ? "proposal" : "active"))
  };
}

function jobStatusOf(value, fallback) {
  var status = String(value || "").trim().toLowerCase();
  if (status === "proposal" || status === "active" || status === "filed" || status === "archived") return status;
  return fallback || "active";
}

function upsertJobRecord(jobs, input, now) {
  input = input || {};
  var rows = (jobs || []).slice();
  var jobId = String(input.jobId || "").trim();
  var address = String(input.address || "").trim().replace(/\s+/g, " ").slice(0, 160);
  var client = String(input.client || "").trim().slice(0, 120);
  var pm = String(input.projectManager != null ? input.projectManager : (input.pm || "")).trim().slice(0, 120);
  if (jobId) {
    var found = null;
    for (var i = 0; i < rows.length; i++) if (rows[i] && rows[i].jobId === jobId) found = rows[i];
    if (!found) return { ok: false, reason: "unknown-job" };
    if (!address) address = String(found.address || "");
    var clash = rows.some(function (row) {
      return row && row.jobId !== jobId && row.status !== "archived" && normalizePhrase(row.address) === normalizePhrase(address);
    });
    if (clash) return { ok: false, reason: "duplicate-address" };
    var updated = {
      jobId: found.jobId,
      address: address,
      client: input.client != null ? client : String(found.client || ""),
      projectManager: (input.projectManager != null || input.pm != null) ? pm : String(found.projectManager || ""),
      pmPhone: keptJobField(input, "pmPhone", found, 40),
      customerName: keptJobField(input, "customerName", found, 120),
      customerPhone: keptJobField(input, "customerPhone", found, 40),
      lockboxCode: keptJobField(input, "lockboxCode", found, 40),
      proposalNumber: (input.proposalNumber != null || input.proposal_number != null) ? jobFieldText(input.proposalNumber || input.proposal_number, 40) : jobFieldText(found.proposalNumber, 40),
      proposalAmount: (input.proposalAmount != null || input.amount != null) ? jobFieldText(input.proposalAmount || input.amount, 40) : jobFieldText(found.proposalAmount, 40),
      restoreStatus: String(found.restoreStatus || ""),
      status: input.status != null ? jobStatusOf(input.status, found.status || "active") : jobStatusOf(found.status, "active"),
      createdAt: found.createdAt || now,
      updatedAt: now
    };
    return {
      ok: true,
      jobs: rows.map(function (row) { return row && row.jobId === jobId ? updated : row; }),
      job: publicJobRecord(updated)
    };
  }
  if (!address) return { ok: false, reason: "address-required" };
  var id = jobIdForLabel(address);
  var duplicate = rows.some(function (row) {
    return row && row.status !== "archived" && (row.jobId === id || normalizePhrase(row.address) === normalizePhrase(address));
  });
  if (duplicate) return { ok: false, reason: "duplicate-address" };
  var prior = null;
  rows.forEach(function (row) { if (row && row.jobId === id) prior = row; });
  var created = {
    jobId: id,
    address: address,
    client: client,
    projectManager: pm,
    pmPhone: keptJobField(input, "pmPhone", prior, 40),
    customerName: keptJobField(input, "customerName", prior, 120),
    customerPhone: keptJobField(input, "customerPhone", prior, 40),
    lockboxCode: keptJobField(input, "lockboxCode", prior, 40),
    proposalNumber: jobFieldText(input.proposalNumber || input.proposal_number, 40),
    proposalAmount: jobFieldText(input.proposalAmount || input.amount, 40),
    restoreStatus: "",
    status: jobStatusOf(input.status, "active"),
    createdAt: prior && prior.createdAt ? prior.createdAt : now,
    updatedAt: now
  };
  var next = rows.filter(function (row) { return !row || row.jobId !== id; });
  next.push(created);
  return { ok: true, jobs: next, job: publicJobRecord(created) };
}

function archiveJobRecord(jobs, jobId, now) {
  var id = String(jobId || "");
  var found = false;
  var next = (jobs || []).map(function (row) {
    if (!row || row.jobId !== id) return row;
    found = true;
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    copy.restoreStatus = row.status === "archived" ? (row.restoreStatus || "active") : (row.status || "active");
    copy.status = "archived";
    copy.updatedAt = now;
    return copy;
  });
  if (!found) return { ok: false, reason: "unknown-job" };
  return { ok: true, jobs: next };
}

function restoreJobRecord(jobs, jobId, now) {
  var id = String(jobId || "");
  var found = false;
  var next = (jobs || []).map(function (row) {
    if (!row || row.jobId !== id) return row;
    found = true;
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    copy.status = jobStatusOf(row.restoreStatus, "active");
    if (copy.status === "archived") copy.status = "active";
    copy.restoreStatus = "";
    copy.updatedAt = now;
    return copy;
  });
  if (!found) return { ok: false, reason: "unknown-job" };
  return { ok: true, jobs: next };
}

function materialKind_(value) {
  var kind = String(value || "").toLowerCase();
  if (kind === "trim") return "trim";
  if (kind === "tm" || kind === "t&m" || kind === "tandm") return "tm";
  return "materials";
}

function streetWords_(address) {
  return scopeWords_(String(address || "").split(",")[0]);
}

function wordsContain_(hay, needle) {
  if (!needle.length || hay.length < needle.length) return false;
  for (var i = 0; i + needle.length <= hay.length; i++) {
    var same = true;
    for (var j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) { same = false; break; }
    if (same) return true;
  }
  return false;
}

function fileWords_(name) {
  return scopeWords_(String(name || "").replace(/\.[^.]+$/, ""));
}

function suffixWord_(word) {
  var values = { street: 1, drive: 1, circle: 1, court: 1, lane: 1, avenue: 1, boulevard: 1, road: 1, place: 1, way: 1, terrace: 1 };
  return !!values[word];
}

function distinctiveStreetWord_(words) {
  var best = "";
  (words || []).forEach(function (word, index) {
    if (index === 0 && /^\d+$/.test(word)) return;
    if (suffixWord_(word)) return;
    if (word.length >= 5 && word.length > best.length) best = word;
  });
  return best;
}

function preferLongestStreet_(hits) {
  if (hits.length <= 1) return hits;
  var ranked = hits.slice().sort(function (a, b) {
    return streetWords_(a.address || a.jobLabel).length - streetWords_(b.address || b.jobLabel).length;
  });
  var longest = streetWords_(ranked[ranked.length - 1].address || ranked[ranked.length - 1].jobLabel);
  var top = ranked.filter(function (job) {
    return streetWords_(job.address || job.jobLabel).length === longest.length;
  });
  if (top.length !== 1) return hits;
  var contained = hits.every(function (job) { return wordsContain_(longest, streetWords_(job.address || job.jobLabel)); });
  return contained ? top : hits;
}

/** A proposal file matches the street line, not the city and ZIP. One job only. */
function matchProposalFile(name, jobs) {
  var hay = fileWords_(name);
  var active = activeJobRows(jobs);
  var strong = active.filter(function (job) {
    var words = streetWords_(job.address || job.jobLabel);
    return words.length >= 2 && /^\d+$/.test(words[0]) && wordsContain_(hay, words);
  });
  strong = preferLongestStreet_(strong);
  if (strong.length === 1) return { job: strong[0] };
  if (strong.length > 1) return { ambiguous: true };
  var weak = [];
  active.forEach(function (job) {
    var word = distinctiveStreetWord_(streetWords_(job.address || job.jobLabel));
    if (word && hay.indexOf(word) !== -1) weak.push(job);
  });
  if (weak.length === 1) return { job: weak[0] };
  if (weak.length > 1) return { ambiguous: true };
  return { job: null };
}

function matchProposalsToJobs(files, jobs) {
  var byJob = {};
  var unmatched = [];
  var ambiguous = [];
  (files || []).forEach(function (file) {
    if (!file || !file.name || file.folder) return;
    var found = matchProposalFile(file.name, jobs);
    if (found.ambiguous) { ambiguous.push(file.name); return; }
    if (!found.job) { unmatched.push(file.name); return; }
    var id = found.job.jobId;
    if (!byJob[id]) byJob[id] = [];
    byJob[id].push({ name: String(file.name), webUrl: String(file.webUrl || ""), id: String(file.id || "") });
  });
  return { byJob: byJob, unmatched: unmatched, ambiguous: ambiguous };
}

function jobCabinetPaths(job, existingNames) {
  var mapped = contractorFolderForClient(job && job.client, existingNames);
  if (!mapped.ok) return { ok: false, reason: mapped.reason || "unmatched-contractor" };
  var place = jobFolderName(job && (job.address || job.jobLabel));
  if (!place.ok) return place;
  var active = JOB_TREE_ROOT + "/" + mapped.folder + "/" + place.value;
  var filed = JOB_TREE_ROOT + "/" + mapped.folder + "/Completed/" + place.value;
  return { ok: true, active: active, filed: filed, folder: mapped.folder, jobFolder: place.value };
}

function tmSavePath(job, material, existingNames) {
  var cabinet = jobCabinetPaths(job, existingNames);
  if (!cabinet.ok) return cabinet;
  var base = job && job.status === "filed" ? cabinet.filed : cabinet.active;
  var stamp = String((material && material.date) || "undated").replace(/[^0-9-]/g, "") || "undated";
  var id = String((material && material.listId) || "list").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "list";
  return { ok: true, path: base + "/T&M/" + stamp + "-" + id + ".txt" };
}

function tmBody_(material) {
  var lines = ["T&M", String(material.address || ""), String(material.date || ""), String(material.customer || "")];
  if (material.description) lines.push(String(material.description));
  var items = [];
  try { items = JSON.parse(material.itemsJson || "[]"); } catch (err) { items = []; }
  (items || []).forEach(function (item) {
    if (!item || !item.name) return;
    var label = String(item.name);
    if (item.pn && label.indexOf("PN ") < 0) label += " (PN " + String(item.pn) + ")";
    lines.push(label + " — " + (Number(item.qty) || 0) + " " + String(item.unit || "ea"));
  });
  if (material.notes) lines.push(String(material.notes));
  return lines.join("\n");
}

function stripJobBlock(text) {
  var src = String(text || "");
  var start = src.indexOf(JOB_BLOCK_START);
  var end = src.indexOf(JOB_BLOCK_END);
  if (start === -1 || end === -1 || end < start) return src;
  return (src.slice(0, start) + src.slice(end + JOB_BLOCK_END.length)).replace(/\n{3,}/g, "\n\n");
}

function eventMatchText(event) {
  return stripJobBlock(event && event.title) + "\n" + stripJobBlock(event && event.description);
}

function listKindForEvent(event) {
  return /\btrim\b/i.test(eventMatchText(event)) ? "trim" : "materials";
}

function jobBlock(job, kind, material) {
  var lines = [JOB_BLOCK_START, "Job: " + jobAddress(job)];
  if (job.client) lines.push("Client: " + job.client);
  if (job.projectManager) lines.push("Project manager: " + job.projectManager);
  lines.push("List: " + (kind === "trim" ? "Trim" : "Materials"));
  if (material && material.description) lines.push("Description: " + String(material.description).slice(0, 200));
  var items = materialItems(material);
  if (!items.length) lines.push("No " + (kind === "trim" ? "trim" : "materials") + " list saved for this job.");
  else items.forEach(function (item) { lines.push(item.name + " \u2014 " + item.qty + " " + item.unit); });
  lines.push(JOB_BLOCK_END);
  return lines.join("\n");
}

function mergeJobBlock(description, block) {
  var base = stripJobBlock(description).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/^\s+|\s+$/g, "");
  return base ? base + "\n\n" + block : block;
}

/** Personal events with no job address and no trim tag are left alone.
 * Trim with no single address, or text that matches two jobs, is flagged and not written. */
function planCalendarSync(events, jobs, materials) {
  var updates = [];
  var flagged = [];
  var matched = [];
  (events || []).forEach(function (event) {
    if (!event || !event.eventId) return;
    var text = eventMatchText(event);
    var hits = matchJobsInText(jobs, text);
    var tagged = /\btrim\b/i.test(text);
    if (!hits.length && !tagged) return;
    if (!hits.length) {
      flagged.push({ eventId: event.eventId, title: String(event.title || ""), start: event.start || "", reason: "unmatched" });
      return;
    }
    if (hits.length > 1) {
      flagged.push({
        eventId: event.eventId,
        title: String(event.title || ""),
        start: event.start || "",
        reason: "ambiguous",
        jobIds: hits.map(function (job) { return job.jobId; })
      });
      return;
    }
    var job = hits[0];
    var kind = listKindForEvent(event);
    var list = latestMaterial(materials, job.jobId, kind);
    var description = mergeJobBlock(event.description, jobBlock(job, kind, list));
    if (description !== String(event.description || "")) updates.push({ eventId: event.eventId, description: description });
    matched.push({
      eventId: event.eventId,
      title: String(event.title || ""),
      start: event.start || "",
      end: event.end || "",
      jobId: job.jobId,
      address: jobAddress(job),
      client: String(job.client || ""),
      projectManager: String(job.projectManager || ""),
      listKind: kind,
      items: materialItems(list),
      description: description
    });
  });
  return { updates: updates, flagged: flagged, matched: matched };
}

var JOB_STAGE_IDS = ["pre", "rough-in", "trim", "finished"];

/** Every folder the job screen reads, so the server can list them in one parallel round instead of one at a time. */
function jobDetailPrefetchPaths(job, folderNames) {
  var out = [];
  var seen = {};
  function add(path) {
    var check = assertPhotoListPath(path);
    if (!check.ok || seen[check.path]) return;
    seen[check.path] = true;
    out.push(check.path);
  }
  if (!job) return out;
  var address = job.address || job.jobLabel;
  var cab = jobCabinetPaths(job, folderNames);
  if (cab.ok) {
    add(JOB_TREE_ROOT + "/" + cab.folder);
    add(JOB_TREE_ROOT + "/" + cab.folder + "/Completed");
    add(cab.active);
    add(cab.filed);
    add(cab.active + "/T&M");
    add(cab.filed + "/T&M");
  }
  JOB_STAGE_IDS.forEach(function (stageId) {
    var stage = photoStageLabel(stageId);
    [false, true].forEach(function (filed) {
      var placed = jobPhotoPath({ client: job.client, jobAddress: address, stageLabel: stage, existingNames: folderNames, filed: filed });
      if (placed.ok) add(placed.path);
    });
    legacyStagePaths(job.client || HOMEOWNERS_FOLDER, address, stage).forEach(add);
    legacyStagePaths(job.client, address, stage).forEach(add);
  });
  return out;
}

/** Same deps, but folder listings come from one parallel prefetch, and sheet reads happen once per request. */
function prefetchedDeps(deps, paths) {
  var listed = {};
  if (deps.graphListMany && paths && paths.length) {
    try {
      var got = deps.graphListMany(paths) || {};
      Object.keys(got).forEach(function (key) { if (got[key]) listed[key] = got[key]; });
    } catch (err) { listed = {}; }
  }
  var fast = {};
  Object.keys(deps).forEach(function (key) { fast[key] = deps[key]; });
  ["employees", "listJobs", "listMaterials", "listScopes", "listContractorFolders", "listProposalFiles", "listJobEvents"].forEach(function (key) {
    if (typeof deps[key] !== "function") return;
    var done = false;
    var value;
    fast[key] = function () {
      if (!done) { value = deps[key](); done = true; }
      return value;
    };
  });
  if (deps.graphList) {
    fast.graphList = function (path) {
      if (Object.prototype.hasOwnProperty.call(listed, path)) return listed[path];
      return deps.graphList(path);
    };
  }
  if (deps.listJobFolderFiles) {
    fast.listJobFolderFiles = function (list) {
      var files = [];
      var missing = [];
      (list || []).forEach(function (path) {
        var check = assertPhotoListPath(path);
        if (!check.ok) return;
        if (!Object.prototype.hasOwnProperty.call(listed, check.path)) { missing.push(path); return; }
        listed[check.path].forEach(function (item) {
          if (item && !item.folder) files.push({ id: item.id || "", name: item.name || "", webUrl: item.webUrl || "", path: check.path });
        });
      });
      if (missing.length) {
        var more = deps.listJobFolderFiles(missing);
        ((more && more.files) || []).forEach(function (file) { files.push(file); });
      }
      return { ok: true, files: files };
    };
  }
  fast.prefetchedCount = function () { return Object.keys(listed).length; };
  return fast;
}

/** One call for the whole job screen: scope, lists, proposals, T&M files, photos by stage, and the calendar. */
/* ---- Short-lived server cache (CacheService behind deps.cache). Auth is always checked before any read here. ---- */
var JOB_DETAIL_CACHE_SECONDS = 300;
var JOBS_LIST_CACHE_SECONDS = 120;
var CACHE_CHUNK_CHARS = 90000;
var JOBS_EPOCH_KEY = "jobs-epoch-v1";

function cacheOf_(deps) {
  return deps && deps.cache && typeof deps.cache.get === "function" && typeof deps.cache.put === "function" ? deps.cache : null;
}

/** JSON with every non-ASCII character escaped, so one character is one byte and a 90000-character chunk stays under the 100KB value limit. */
function asciiJson_(value) {
  return JSON.stringify(value).replace(/[\u0080-\uffff]/g, function (ch) {
    return "\\u" + ("0000" + ch.charCodeAt(0).toString(16)).slice(-4);
  });
}

/** Store text under key, split in chunks when it is over 90000 characters. The small index entry is written last. */
function bigCachePut(cache, key, text, seconds) {
  var count = Math.max(1, Math.ceil(text.length / CACHE_CHUNK_CHARS));
  for (var i = 0; i < count; i++) cache.put(key + "#" + i, text.slice(i * CACHE_CHUNK_CHARS, (i + 1) * CACHE_CHUNK_CHARS), seconds + 10);
  cache.put(key, JSON.stringify({ n: count, len: text.length, at: Date.now() }), seconds);
  return count;
}

/** Returns { text, ageSec } or null when anything is missing. */
function bigCacheGet(cache, key) {
  var index = null;
  try { index = JSON.parse(cache.get(key) || "null"); } catch (err) { index = null; }
  if (!index || !(index.n >= 1) || index.n > 50) return null;
  var parts = [];
  for (var i = 0; i < index.n; i++) {
    var chunk = cache.get(key + "#" + i);
    if (chunk == null) return null;
    parts.push(chunk);
  }
  var text = parts.join("");
  if (text.length !== index.len) return null;
  return { text: text, ageSec: Math.max(0, Math.round((Date.now() - (index.at || 0)) / 1000)) };
}

function bigCacheRemove(cache, key) {
  var index = null;
  try { index = JSON.parse(cache.get(key) || "null"); } catch (err) { index = null; }
  var remove = cache.remove ? function (k) { cache.remove(k); } : function (k) { cache.put(k, "", 1); };
  remove(key);
  if (index && index.n >= 1 && index.n <= 50) for (var i = 0; i < index.n; i++) remove(key + "#" + i);
}

function jobsEpoch_(cache) {
  var epoch = "";
  try { epoch = cache.get(JOBS_EPOCH_KEY) || ""; } catch (err) { epoch = ""; }
  return epoch || "0";
}

/** A job edit, filing, or scope change: every cached jobs list and job screen stops matching at once. */
function bumpJobsEpoch(deps) {
  var cache = cacheOf_(deps);
  if (!cache) return;
  try { cache.put(JOBS_EPOCH_KEY, String(Date.now()) + "." + Math.floor(Math.random() * 1000000), 21600); } catch (err) { /* entries expire by themselves */ }
}

function jobDetailCacheKey_(cache, jobId, withSchedule) {
  return "jd6:" + jobsEpoch_(cache) + ":" + String(jobId).slice(0, 80) + (withSchedule ? ":s" : ":n");
}

/** An upload, a list save, or a T&M save for one job: drop only that job's cached screen. */
function invalidateJobDetail(deps, jobId) {
  var cache = cacheOf_(deps);
  if (!cache) return;
  if (!jobId) { bumpJobsEpoch(deps); return; }
  try {
    bigCacheRemove(cache, jobDetailCacheKey_(cache, jobId, true));
    bigCacheRemove(cache, jobDetailCacheKey_(cache, jobId, false));
  } catch (err) { bumpJobsEpoch(deps); }
}

/** The shared jobs list, cached about 2 minutes. Only called after the token check. */
function cachedJobRows_(deps) {
  var cache = cacheOf_(deps);
  if (!cache) return { rows: deps.listJobs ? deps.listJobs() : [], cache: "off" };
  var key = "jobs-list-v1:" + jobsEpoch_(cache);
  try {
    var hit = bigCacheGet(cache, key);
    if (hit) {
      var rows = JSON.parse(hit.text);
      if (rows && rows.length != null) return { rows: rows, cache: "hit", ageSec: hit.ageSec };
    }
  } catch (err) { /* read the sheet instead */ }
  var fresh = deps.listJobs ? deps.listJobs() : [];
  try { bigCachePut(cache, key, asciiJson_(fresh), JOBS_LIST_CACHE_SECONDS); } catch (err2) { /* read again next time */ }
  return { rows: fresh, cache: "miss" };
}

function jobDetailRequest(req, deps, jobs) {
  var started = Date.now();
  var jobId = String((req.body && req.body.jobId) || (req.query && req.query.jobId) || "");
  if (!jobId) return { status: 400, error: "job-required" };
  var row = null;
  for (var i = 0; i < jobs.length; i++) if (jobs[i] && jobs[i].jobId === jobId) row = jobs[i];
  if (!row) return { status: 404, error: "unknown-job" };
  var withSchedule = !(req.body && req.body.withSchedule === false);
  var detailCache = cacheOf_(deps);
  var detailKey = detailCache ? jobDetailCacheKey_(detailCache, jobId, withSchedule) : "";
  if (detailCache) {
    try {
      var cachedDetail = bigCacheGet(detailCache, detailKey);
      if (cachedDetail) {
        var served = JSON.parse(cachedDetail.text);
        served.job = publicJobRecord(row);
        served.timing = { cache: "hit", ageSec: cachedDetail.ageSec, total: Date.now() - started };
        return served;
      }
    } catch (err) { /* build it fresh */ }
  }
  var graphOn = !!(deps.graphConfigured && deps.graphConfigured());
  var folderNames = contractorFolderNames(deps);
  var paths = graphOn ? jobDetailPrefetchPaths(row, folderNames) : [];
  var fast = prefetchedDeps(graphOn ? deps : Object.assign({}, deps, { graphListMany: null }), paths);
  var timing = { cache: detailCache ? "miss" : "off", prefetch: Date.now() - started, prefetchedFolders: fast.prefetchedCount() };
  var partFailed = false;
  function part(name, subPath, body) {
    var t = Date.now();
    var out;
    try { out = handleRequest({ method: "POST", path: subPath, token: req.token, body: body, query: {} }, fast); }
    catch (err) { out = { status: 502, error: "server-error" }; }
    timing[name] = Date.now() - t;
    if ((!out || out.status !== 200) && (name === "scope" || name === "lists" || name === "proposals")) partFailed = true;
    return out || { status: 502, error: "server-error" };
  }
  var scope = part("scope", "/api/scope", { jobId: jobId });
  var lists = part("lists", "/api/materials", { jobId: jobId });
  var proposals = part("proposals", "/api/jobs/proposals", { jobId: jobId });
  var photos = {};
  var photoReason = graphOn ? "" : "not-connected";
  if (graphOn) {
    var contractorSeg = encodeURIComponent(row.client || HOMEOWNERS_FOLDER);
    var jobSeg = encodeURIComponent(row.address || row.jobLabel || "");
    JOB_STAGE_IDS.forEach(function (stageId) {
      var got = part("photos-" + stageId, "/api/job-photos/contractors/" + contractorSeg + "/jobs/" + jobSeg + "/stages/" + stageId + "/photos", { jobId: jobId });
      photos[stageId] = got.status === 200 ? (got.photos || []).map(function (item) { return { id: String(item.id || ""), name: String(item.name || "") }; }) : [];
    });
  }
  var schedule = withSchedule ? part("schedule", "/api/jobs/schedule", {}) : null;
  timing.total = Date.now() - started;
  function strip(res) {
    var copy = {};
    Object.keys(res || {}).forEach(function (key) { copy[key] = res[key]; });
    return copy;
  }
  var detail = {
    status: 200,
    ok: true,
    jobId: jobId,
    job: publicJobRecord(row),
    scope: strip(scope),
    lists: strip(lists),
    proposals: strip(proposals),
    photos: photos,
    photoReason: photoReason,
    schedule: schedule ? strip(schedule) : null,
    timing: timing
  };
  var proposalWhy = (proposals && proposals.reason) || "";
  var cacheable = !partFailed && (proposalWhy === "" || proposalWhy === "none");
  if (detailCache && cacheable) {
    try {
      var toStore = {};
      Object.keys(detail).forEach(function (key) { if (key !== "timing") toStore[key] = detail[key]; });
      bigCachePut(detailCache, detailKey, asciiJson_(toStore), JOB_DETAIL_CACHE_SECONDS);
    } catch (err) { timing.cache = "miss-not-stored"; }
  } else if (detailCache) {
    timing.cache = "miss-not-stored";
  }
  return detail;
}

/* ---- Proposal task lists: tasks and their descriptions only, never a price. ---- */
var PROPOSAL_TASKS_CACHE_SECONDS = 6 * 60 * 60;
var PROPOSAL_TASKS_LEAK_ = /\$|dollar|\d\s*\/\s*100\b|\b\d{1,3},\d{3}\.\d{2}\b|\b\d+\.00\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+thousand\b/i;

function proposalTasksUnavailable_(name, number, jobAddress, why) {
  return { status: 200, ok: false, reason: "not-available", why: why || "", name: String(name || ""), number: String(number || ""), jobAddress: String(jobAddress || "") };
}

/** Only these fields leave the server, each as plain text. Anything that looks like money voids the whole answer. */
function publicProposalTasks_(parsed, name, jobAddress) {
  if (!parsed || parsed.ok !== true || !parsed.tasks || !parsed.tasks.length) return null;
  var tasks = [];
  for (var i = 0; i < parsed.tasks.length && i < 60; i++) {
    var item = parsed.tasks[i] || {};
    var title = String(item.title || "").replace(/\s+/g, " ").trim().slice(0, 200);
    var text = String(item.text || "").replace(/\s+/g, " ").trim().slice(0, 3000);
    if (!title && !text) continue;
    tasks.push({ n: tasks.length + 1, title: title, text: text });
  }
  if (!tasks.length) return null;
  var out = {
    name: String(name || ""),
    number: String(parsed.number || "").slice(0, 20),
    title: String(parsed.title || "").slice(0, 200),
    address: String(parsed.address || "").slice(0, 200),
    jobAddress: String(jobAddress || ""),
    tasks: tasks
  };
  if (PROPOSAL_TASKS_LEAK_.test(JSON.stringify({ n: out.number, t: out.title, a: out.address, k: out.tasks }))) return null;
  return out;
}

function proposalTasksRequest_(req, deps, employee, jobs) {
  var itemId = String((req.body && req.body.id) || (req.query && req.query.id) || "");
  if (!/^[A-Za-z0-9!_-]{6,100}$/.test(itemId)) return { status: 400, error: "bad-id" };
  if (!deps.graphItemInfo || !deps.graphItemContent || (deps.graphConfigured && !deps.graphConfigured())) return { status: 503, error: "not-connected" };
  var wantedJob = String((req.body && req.body.jobId) || "");
  var jobAddress = "";
  for (var j = 0; j < (jobs || []).length; j++) if (jobs[j] && wantedJob && jobs[j].jobId === wantedJob) jobAddress = String(jobs[j].address || "");
  var fail = function (stage, code, status, error) {
    var entry = { at: new Date().toISOString(), stage: "tasks-" + stage, code: safeFailureCode(code), item: itemId.slice(-10), employeeId: String(employee.employeeId || "") };
    if (deps.logFileFailure) { try { deps.logFileFailure(entry); } catch (logErr) { /* logging never blocks the answer */ } }
    return { status: status || 502, error: error || "file-unavailable", code: entry.code };
  };
  var info;
  try { info = deps.graphItemInfo(itemId); }
  catch (err) { return fail("info", (err && err.message) || "info-exception"); }
  var check = assertJobFileItem(info);
  if (!check.ok) {
    var checkStatus = check.reason === "file-not-found" ? 404 : (check.reason === "file-too-large" ? 413 : 403);
    return fail("check", check.reason, checkStatus, check.reason);
  }
  var numberFromName = (/\b(JR\d{4,6}|PN\d{3,5})\b/i.exec(check.name) || [""])[0].toUpperCase();
  if (check.tm || check.ext !== "pdf" || !deps.parseProposalTasks) return proposalTasksUnavailable_(check.name, numberFromName, jobAddress, check.tm ? "tm-file" : "not-a-pdf");
  var cache = cacheOf_(deps);
  var key = "pt1:" + itemId + ":" + String(info.lastModified || "").slice(0, 40) + ":" + String(info.size || "");
  if (cache) {
    try {
      var hit = bigCacheGet(cache, key);
      if (hit) {
        var stored = JSON.parse(hit.text);
        if (stored && stored.ok === true && stored.tasks) {
          var again = publicProposalTasks_({ ok: true, number: stored.number, title: stored.title, address: stored.address, tasks: stored.tasks }, check.name, jobAddress);
          if (again) return Object.assign({ status: 200, ok: true, cache: "hit" }, again);
        } else if (stored && stored.ok === false) {
          return proposalTasksUnavailable_(check.name, numberFromName, jobAddress, "cached-" + String(stored.why || "").slice(0, 30));
        }
      }
    } catch (err) { /* parse it fresh */ }
  }
  var body;
  try { body = deps.graphItemContent(itemId, info); }
  catch (err) { return fail("content", (err && err.message) || "content-exception"); }
  var base64 = String((body && body.contentBase64) || "");
  if (!base64) return fail("content", "content-empty");
  if (base64.length > Math.ceil(JOB_FILE_MAX_BYTES * 4 / 3) + 8) return fail("content", "too-large-after-download", 413, "file-too-large");
  var parsed;
  try { parsed = deps.parseProposalTasks(base64, check.name); }
  catch (err) { parsed = { ok: false, reason: "parse-exception" }; }
  var pub = publicProposalTasks_(parsed, check.name, jobAddress);
  if (!pub) {
    var why = safeFailureCode((parsed && parsed.reason) || "not-clean");
    if (cache) { try { bigCachePut(cache, key, asciiJson_({ ok: false, why: why }), PROPOSAL_TASKS_CACHE_SECONDS); } catch (err) { /* uncached */ } }
    return proposalTasksUnavailable_(check.name, (parsed && parsed.number) || numberFromName, jobAddress, why);
  }
  if (cache) {
    try { bigCachePut(cache, key, asciiJson_({ ok: true, number: pub.number, title: pub.title, address: pub.address, tasks: pub.tasks }), PROPOSAL_TASKS_CACHE_SECONDS); }
    catch (err) { /* uncached */ }
  }
  return Object.assign({ status: 200, ok: true, cache: "miss" }, pub);
}

function publicLatestApp(deps) {
  var info = deps && typeof deps.latestApp === "function" ? deps.latestApp() : null;
  var code = Number(info && info.versionCode);
  var name = String((info && info.versionName) || "").trim().slice(0, 40);
  var url = String((info && info.url) || "").trim();
  if (!isFinite(code) || code <= 0 || !/^https:\/\//i.test(url)) return { status: 200, ok: true, update: null };
  return { status: 200, ok: true, update: { versionCode: Math.round(code), versionName: name, url: url.slice(0, 500) } };
}

function saveLatestAppVersion(code, name, url) {
  var versionCode = Number(code);
  var versionName = String(name || "").trim();
  var href = String(url || "").trim();
  if (!isFinite(versionCode) || versionCode <= 0 || Math.round(versionCode) !== versionCode) return { ok: false, reason: "version-code" };
  if (!versionName) return { ok: false, reason: "version-name" };
  if (!/^https:\/\//i.test(href)) return { ok: false, reason: "https-url" };
  return { ok: true, versionCode: versionCode, versionName: versionName.slice(0, 40), url: href.slice(0, 500) };
}

function handleRequest(req, deps) {
  var path = (req && req.path) || "/api/health";
  if (path.charAt(0) !== "/") path = "/" + path;
  if (path === "/api/catalog") {
    var catalog = typeof CREW_CATALOG === "object" && CREW_CATALOG ? CREW_CATALOG : { version: "", menus: [] };
    return { status: 200, ok: true, catalog: catalog };
  }
  if (path === "/api/app-version") return publicLatestApp(deps);
  if (path === "/api/health" || path === "/health" || path === "/api/theme") {
    var theme = deps && typeof deps.theme === "function" ? publicTheme(deps.theme()) : "auto";
    if (path === "/api/theme") return { status: 200, theme: theme };
    return { status: 200, ok: true, photos: !!(deps && deps.graphConfigured && deps.graphConfigured()), email: "not-sent-by-health", timezone: "America/Chicago", theme: theme };
  }
  // A body that did not parse (cut off or too big) has no token in it. Say so instead of "unauthenticated",
  // which a phone takes to mean its token was refused.
  if (req.body && req.body.invalidJson === true && !req.token) return { status: 400, error: "invalid-request" };
  if (path === "/api/scope/upsert") return upsertScopeRequest(req, deps);
  var employee = findEmployee(deps.employees(), req.token);
  if (!employee) return { status: 401, error: "unauthenticated" };
  if (req.body && req.body.employeeId && req.body.employeeId !== employee.employeeId) return { status: 403, error: "employee-isolation" };
  var forbidden = containsForbidden(path === "/api/scope" ? bodyWithoutMatchFix(req.body) : req.body);
  if (forbidden.length) return { status: 400, error: "financial-or-location-rejected", keys: forbidden };
  if (req.method === "DELETE" || req.method === "PATCH" || req.method === "PUT") return { status: 403, error: "employees-cannot-change-photos" };

  if (req.method === "POST" && path === "/api/timecards/confirm") {
    var confirmedAt = (req.body && req.body.confirmedAt) || new Date().toISOString();
    var kept = [];
    ((req.body && req.body.entries) || []).forEach(function (row) {
      var clean = sanitizeConfirmedEntry(row, employee, confirmedAt);
      if (clean) kept.push(clean);
    });
    var confirmDayJobs = null;
    if (req.body && req.body.dayJobs != null) {
      confirmDayJobs = sanitizeDayJobs(req.body.dayJobs, employee, req.body.dutyDate, confirmedAt);
      if (!confirmDayJobs.ok) return { status: 400, error: confirmDayJobs.reason };
    }
    deps.saveTimecards(employee.employeeId, req.body.dutyDate, kept);
    if (confirmDayJobs && deps.saveDayJobs) deps.saveDayJobs(employee.employeeId, confirmDayJobs.dutyDate, confirmDayJobs.rows);
    return { status: 202, acknowledged: true, saved: kept.length, dayJobsSaved: confirmDayJobs ? confirmDayJobs.rows.length : 0 };
  }

  if (req.method === "POST" && path === "/api/timecards/day-jobs") {
    if (!deps.saveDayJobs) return { status: 503, error: "day-jobs-not-configured" };
    var dayJobs = sanitizeDayJobs(req.body && req.body.dayJobs, employee, req.body && req.body.dutyDate, new Date().toISOString());
    if (!dayJobs.ok) return { status: 400, error: dayJobs.reason };
    deps.saveDayJobs(employee.employeeId, dayJobs.dutyDate, dayJobs.rows);
    return { status: 202, acknowledged: true, dutyDate: dayJobs.dutyDate, saved: dayJobs.rows.length, totalHours: dayJobs.totalHours, dayJobs: dayJobs.rows.map(publicDayJob) };
  }

  if ((req.method === "GET" || req.method === "POST") && path === "/api/timecards") {
    var listed = { status: 200, entries: rowsForEmployee(deps.listTimecards(), employee.employeeId) };
    if (deps.listDayJobs) listed.dayJobs = rowsForEmployee(deps.listDayJobs(), employee.employeeId).map(publicDayJob);
    return listed;
  }

  if (req.method === "POST" && path === "/api/materials") {
    if (req.body && req.body.jobId && !req.body.address) {
      var wanted = String(req.body.jobId);
      var shared = latestMaterialRows(deps.listMaterials()).filter(function (row) { return row && row.jobId === wanted; });
      shared.sort(function (a, b) { return String(b.savedAt || "").localeCompare(String(a.savedAt || "")); });
      return { status: 200, lists: shared.map(publicMaterial) };
    }
    if (!req.body || !req.body.address) return { status: 400, error: "address-required" };
    var material = sanitizeMaterial(req.body, employee);
    if (!material.jobId) material.jobId = jobIdForLabel(material.address);
    deps.saveMaterial(material);
    invalidateJobDetail(deps, material.jobId);
    var tmSaved = false;
    if (material.listKind === "tm" && deps.saveJobText) {
      var tmJobs = deps.listJobs ? deps.listJobs() : [];
      var tmJob = null;
      for (var t = 0; t < tmJobs.length; t++) if (tmJobs[t] && tmJobs[t].jobId === material.jobId) tmJob = tmJobs[t];
      if (!tmJob) tmJob = { address: material.address, client: "", status: "active" };
      var tmPath = tmSavePath(tmJob, material, contractorFolderNames(deps));
      if (tmPath.ok) {
        try { deps.saveJobText(tmPath.path, tmBody_(material)); tmSaved = true; }
        catch (err) { tmSaved = false; }
      }
    }
    if (tmSaved) invalidateJobDetail(deps, material.jobId);
    return { status: 202, acknowledged: true, listId: material.listId, jobId: material.jobId, tmSaved: material.listKind === "tm" ? tmSaved : undefined };
  }

  if ((req.method === "GET" || req.method === "POST") && path === "/api/materials") {
    return { status: 200, lists: rowsForEmployee(deps.listMaterials(), employee.employeeId) };
  }

  if ((req.method === "GET" || req.method === "POST") && path === "/api/scope") {
    var found = matchScope(deps.listScopes ? deps.listScopes() : [], scopeQuery(req));
    var shown = publicScope(found.row);
    var why = found.reason;
    if (!shown && why === "no-scope") {
      var fromFile = scopeFromFiles(scopeQuery(req), deps);
      if (fromFile.scope) return { status: 200, scope: fromFile.scope, reason: "scope-file" };
      why = fromFile.reason || why;
    }
    return { status: 200, scope: shown, reason: why };
  }

  if ((req.method === "GET" || req.method === "POST") && path === "/api/debug/file-log") {
    if (!canEditJobs(employee, false)) return { status: 403, error: "owner-only" };
    var failures = [];
    try { failures = deps.readFileFailures ? (deps.readFileFailures() || []) : []; } catch (err) { failures = []; }
    return { status: 200, ok: true, failures: failures.slice(0, 25) };
  }
  if (path.indexOf("/api/job-photos") === 0) return handlePhotoRoute(req, deps, employee, path);
  if ((req.method === "POST" || req.method === "GET") && path === "/api/jobs/locate") return locateJobs(req, deps);
  if (path.indexOf("/api/tracker") === 0) return handleTrackerRoute(req, deps, employee, path);
  if (path.indexOf("/api/jobs") === 0) return handleJobsRoute(req, deps, employee, path);
  if (path.indexOf("/api/pto") === 0) return handlePtoRoute(req, deps, employee, path);
  return { status: 404, error: "not-found" };
}

function calendarReasonFrom(err) {
  var text = String((err && (err.reason || err.message)) || "");
  if (text === "calendar-id-missing" || text === "calendar-not-shared" || text === "calendar-not-configured") return text;
  return "calendar-not-shared";
}

function ptoRoster(directory, rows, today) {
  return (directory || []).filter(function (person) { return person && !person.revoked; }).map(function (person) {
    var policy = employeePtoPolicy(person);
    var balance = ptoBalance(rows, person.employeeId, policy, today);
    var days = (rows || []).filter(function (row) {
      return row && row.employeeId === person.employeeId && row.status !== "cancelled";
    }).map(function (row) {
      return { date: String(row.date || ""), hours: Number(row.hours) || 0, status: publicPtoStatus(row.status), kind: ptoKind(row) };
    });
    return {
      employeeId: person.employeeId,
      name: person.name,
      configured: !!balance.configured,
      allowanceHours: balance.allowanceHours,
      usedHours: balance.usedHours,
      remainingHours: balance.remainingHours,
      holidayHours: balance.holidayHours,
      holidayUsedHours: balance.holidayUsedHours,
      holidayRemainingHours: balance.holidayRemainingHours,
      days: days
    };
  });
}

function sundayPtoLines(directory, rows, asOf) {
  var lines = ["PTO"];
  var pending = (rows || []).filter(function (row) { return row && row.status === "pending"; });
  if (!pending.length) lines.push("No requests are waiting for approval.");
  else pending.forEach(function (row) {
    lines.push("Pending: " + (row.employeeName || "Employee") + " " + row.date + " " + row.hours + " " + (ptoKind(row) === "holiday" ? "holiday hours" : "vacation hours") + ".");
  });
  var end = addCalendarDays(asOf, 14);
  var upcoming = (rows || []).filter(function (row) {
    return row && row.status === "scheduled" && String(row.date || "") >= asOf && String(row.date || "") < end;
  });
  if (!upcoming.length) lines.push("No approved days in the next 14 days.");
  else upcoming.forEach(function (row) {
    lines.push("Approved: " + (row.employeeName || "Employee") + " " + row.date + " " + row.hours + " " + (ptoKind(row) === "holiday" ? "holiday hours" : "vacation hours") + ".");
  });
  (directory || []).forEach(function (person) {
    if (!person || person.revoked) return;
    var balance = ptoBalance(rows, person.employeeId, employeePtoPolicy(person), asOf);
    if (!balance.configured) {
      lines.push((person.name || "Employee") + ": PTO is not set up.");
      return;
    }
    lines.push((person.name || "Employee") + ": vacation " + balance.usedHours + " used, " + balance.remainingHours + " left of " + balance.allowanceHours + ". Holiday " + balance.holidayUsedHours + " used, " + balance.holidayRemainingHours + " left of " + balance.holidayHours + ".");
  });
  return lines.join("\n");
}

/* ---- Owner PTO log: Joe's own days off. Tracking only: no allowance, no approval, no calendar event, no email.
   Only the owner's token can write or read these rows. Crew and admin answers never include them. ---- */
var OWNER_PTO_STATUS = "logged";
var OWNER_PTO_MAX_DAYS = 62;

/** Who may keep a personal PTO log: the owner (and an admin login, which Joe may use). Each login only ever
 *  reads and changes its own log rows, matched by employeeId, so no one can see anyone else's log. */
function isOwnerRole(employee) {
  var role = String((employee && employee.role) || "").toLowerCase();
  return !!employee && !employee.revoked && (role === "owner" || role === "admin");
}

function isOwnerLogRow(row) {
  return !!row && row.status === OWNER_PTO_STATUS;
}

function ownerPtoYearWindow(today) {
  // Same PTO year as the crew policy: it renews every October 27.
  var monthDay = PTO_DEFAULT_RENEWAL.slice(5);
  var year = +String(today || "").slice(0, 4);
  if (!year) return null;
  var start = year + "-" + monthDay;
  if (start > today) start = (year - 1) + "-" + monthDay;
  return { start: start, end: ptoAddYear(start) };
}

function ownerPtoLog(rows, employee, today) {
  var mine = (rows || []).filter(function (row) {
    return isOwnerLogRow(row) && row.employeeId === employee.employeeId;
  }).map(function (row) {
    return { requestId: row.requestId, date: normalizePtoDate(row.date), hours: Number(row.hours) || 0, createdAt: row.createdAt || "" };
  }).sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
  function tally(from, to) {
    var hours = 0;
    var dates = {};
    mine.forEach(function (row) {
      if (row.date >= from && row.date < to) { hours += row.hours; dates[row.date] = true; }
    });
    hours = Math.round(hours * 100) / 100;
    return { start: from, end: to, hours: hours, days: Math.round((hours / PTO_DAY_HOURS) * 100) / 100, dates: Object.keys(dates).length };
  }
  var year = String(today || "").slice(0, 4);
  var calendar = tally(year + "-01-01", (+year + 1) + "-01-01");
  calendar.label = "Calendar year " + year;
  var window = ownerPtoYearWindow(today);
  var ptoYear = window ? tally(window.start, window.end) : null;
  if (ptoYear) ptoYear.label = "PTO year " + window.start + " to " + ptoAddDays(window.end, -1);
  return { dayHours: PTO_DAY_HOURS, days: mine, calendarYear: calendar, ptoYear: ptoYear };
}

function ownerPtoDates(body) {
  var start = normalizePtoDate(body && (body.startDate || body.date));
  var end = normalizePtoDate(body && (body.endDate || body.startDate || body.date));
  if (!start || !end) return { ok: false, reason: "date" };
  if (end < start) return { ok: false, reason: "end-before-start" };
  var skipWeekends = !(body && body.skipWeekends === false);
  var dates = [];
  var day = start;
  var guard = 0;
  while (day <= end && guard < 400) {
    guard += 1;
    var dow = new Date(day + "T12:00:00Z").getUTCDay();
    if (!skipWeekends || (dow !== 0 && dow !== 6)) dates.push(day);
    day = ptoAddDays(day, 1);
  }
  if (!dates.length) return { ok: false, reason: "no-days" };
  if (dates.length > OWNER_PTO_MAX_DAYS) return { ok: false, reason: "too-many-days" };
  return { ok: true, dates: dates };
}

function buildOwnerPtoLog(rows, employee, body, now) {
  var picked = ownerPtoDates(body);
  if (!picked.ok) return picked;
  var hours = body && body.hours != null && body.hours !== "" ? Number(body.hours) : PTO_DAY_HOURS;
  if (!isFinite(hours) || hours <= 0 || hours > 24) return { ok: false, reason: "hours" };
  var taken = {};
  (rows || []).forEach(function (row) {
    if (isOwnerLogRow(row) && row.employeeId === employee.employeeId) taken[normalizePtoDate(row.date)] = true;
  });
  var stamp = now || new Date().toISOString();
  var added = [];
  var skipped = [];
  picked.dates.forEach(function (date, index) {
    if (taken[date]) { skipped.push(date); return; }
    added.push({
      requestId: "own_" + date.replace(/-/g, "") + "_" + String(stamp).replace(/[^0-9]/g, "").slice(-9) + "_" + index,
      employeeId: employee.employeeId,
      employeeName: employee.name || "",
      date: date,
      hours: hours,
      status: OWNER_PTO_STATUS,
      calendarEventId: "",
      createdAt: stamp,
      cancelledAt: "",
      notifiedAt: "",
      kind: "owner",
      groupId: ""
    });
  });
  return { ok: true, rows: (rows || []).concat(added), added: added, skipped: skipped };
}

function buildOwnerPtoUnlog(rows, employee, requestId, now) {
  var found = false;
  var next = (rows || []).map(function (row) {
    if (!row || row.requestId !== requestId) return row;
    if (!isOwnerLogRow(row) || row.employeeId !== employee.employeeId) return row;
    found = true;
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    copy.status = "cancelled";
    copy.cancelledAt = now || new Date().toISOString();
    return copy;
  });
  if (!found) return { ok: false, status: 404, reason: "not-found" };
  return { ok: true, rows: next };
}

function handlePtoRoute(req, deps, employee, path) {
  var today = deps.today ? deps.today() : dutyDateInChicago(new Date());
  var policy = employeePtoPolicy(employee);
  var allRows = collapsePtoRows(deps.listPto ? deps.listPto() : []);
  // Owner log rows never enter the crew PTO rules, lists, roster, or balances.
  var rows = allRows.filter(function (row) { return !isOwnerLogRow(row); });
  var ownerRows = allRows.filter(isOwnerLogRow);
  function savePtoRows(crewRows) { deps.savePto(collapsePtoRows((crewRows || []).concat(ownerRows))); }
  if (path === "/api/pto/log" || path === "/api/pto/unlog") {
    if (req.method !== "POST") return { status: 404, error: "not-found" };
    if (!isOwnerRole(employee)) return { status: 403, error: "owner-only" };
    var ownChange = path === "/api/pto/log"
      ? buildOwnerPtoLog(allRows, employee, req.body || {}, new Date().toISOString())
      : buildOwnerPtoUnlog(allRows, employee, String((req.body && req.body.requestId) || ""), new Date().toISOString());
    if (!ownChange.ok) return { status: ownChange.status || 400, error: ownChange.reason };
    deps.savePto(collapsePtoRows(ownChange.rows));
    var ownAfter = collapsePtoRows(ownChange.rows);
    return { status: 200, ok: true, added: (ownChange.added || []).length, skipped: ownChange.skipped || [], ownLog: ownerPtoLog(ownAfter, employee, today) };
  }
  if (!policy.configured && path === "/api/pto/schedule") return { status: 400, error: "pto-not-set" };
  if (req.method === "POST" && path === "/api/pto/group") {
    if (!canApprovePto(employee)) return { status: 403, error: "owner-only" };
    var grouped = assignPtoGroup(rows, req.body && (req.body.employeeId || req.body.name), req.body && req.body.startDate, req.body && req.body.endDate, deps.employees ? deps.employees() : []);
    if (!grouped.ok) return { status: 400, error: grouped.reason };
    savePtoRows(grouped.rows);
    return { status: 200, ok: true, groupId: grouped.groupId, matched: grouped.matched, employeeId: grouped.employeeId };
  }
  if ((req.method === "GET" || req.method === "POST") && path === "/api/pto") {
    var mine = rowsForEmployee(rows, employee.employeeId).map(publicPtoRow);
    var listed = { status: 200, ok: true, policy: policy, requests: mine, balance: ptoBalance(rows, employee.employeeId, policy, today), canApprove: canApprovePto(employee) };
    if (listed.canApprove) {
      listed.pending = rows.filter(function (row) { return row && row.status === "pending"; }).map(publicPtoPending);
      listed.roster = ptoRoster(deps.employees ? deps.employees() : [], rows, today);
    }
    if (isOwnerRole(employee)) listed.ownLog = ownerPtoLog(allRows, employee, today);
    return listed;
  }
  if (req.method === "POST" && (path === "/api/pto/approve" || path === "/api/pto/deny")) {
    if (!canApprovePto(employee)) return { status: 403, error: "owner-only" };
    var decision = path === "/api/pto/approve" ? "approve" : "deny";
    var decided = buildPtoDecision(rows, req.body && req.body.requestId, decision, today, req.body && req.body.groupId);
    if (!decided.ok) return { status: decided.status || 400, error: decided.reason };
    var calendarReason = "";
    if (decision === "approve") {
      var bookedId = "";
      if (!deps.createPtoEvent) calendarReason = "calendar-not-configured";
      else {
        try { bookedId = deps.createPtoEvent(decided.event) || ""; }
        catch (err) {
          bookedId = "";
          calendarReason = calendarReasonFrom(err);
        }
        if (!bookedId && !calendarReason) calendarReason = "calendar-not-shared";
      }
      var decidedIds = {};
      (decided.rowsDecided || [decided.row]).forEach(function (row) { decidedIds[row.requestId] = true; });
      decided.rows = decided.rows.map(function (row) {
        if (!row || !decidedIds[row.requestId]) return row;
        row.calendarEventId = bookedId;
        return row;
      });
      decided.row.calendarEventId = bookedId;
      if (decided.notifyNow && deps.notifyOwner) {
        try {
          deps.notifyOwner(decided.notice);
          decided.row.notifiedAt = new Date().toISOString();
        } catch (err) { decided.row.notifiedAt = ""; }
      }
    }
    var decidedRows = decided.rows;
    savePtoRows(decidedRows);
    var waiting = decidedRows.filter(function (row) { return row && row.status === "pending"; }).map(publicPtoPending);
    var approved = { status: 202, acknowledged: true, request: publicPtoRow(decided.row), pending: waiting, calendarSaved: !!(decided.row.calendarEventId) };
    if (calendarReason) approved.calendarReason = calendarReason;
    return approved;
  }
  if (req.method === "POST" && path === "/api/pto/schedule") {
    var built = buildPtoSchedule(rows, employee, req.body, today);
    if (!built.ok) return { status: 400, error: built.reason };
    var saved = collapsePtoRows(built.rows);
    savePtoRows(saved);
    var balance = ptoBalance(saved, employee.employeeId, policy, today);
    if (built.created && built.row && built.row.status === "pending" && deps.notifyOwner) {
      try {
        var mailed = built.rowsSaved && built.rowsSaved.length > 1
          ? ptoGroupNotice(employee, built.rowsSaved, balance)
          : ptoRequestNotice(employee, built.row, balance);
        deps.notifyOwner(mailed);
      } catch (err) { /* a mail failure must not fail the request */ }
    }
    return { status: 202, acknowledged: true, request: publicPtoRow(built.row), groupId: built.groupId || "", policy: policy, balance: balance, calendarSaved: false };
  }
  if (req.method === "POST" && path === "/api/pto/cancel") {
    var cancelled = buildPtoCancel(rows, employee, req.body && req.body.requestId, today, req.body && req.body.groupId);
    if (!cancelled.ok) return { status: cancelled.status || 400, error: cancelled.reason };
    var cancelReason = "";
    if (cancelled.deleteEventId && deps.deletePtoEvent) {
      try { deps.deletePtoEvent(cancelled.deleteEventId); }
      catch (err) { cancelReason = calendarReasonFrom(err); }
    }
    if (cancelled.deleteEventId) {
      cancelled.rows = cancelled.rows.map(function (row) {
        if (!row || row.calendarEventId !== cancelled.deleteEventId) return row;
        row.calendarEventId = "";
        return row;
      });
    }
    var after = cancelled.rows;
    savePtoRows(after);
    var cancelResult = { status: 202, acknowledged: true, request: publicPtoRow(cancelled.row), policy: policy, balance: ptoBalance(after, employee.employeeId, policy, today), calendarSaved: !cancelReason };
    if (cancelReason) cancelResult.calendarReason = cancelReason;
    return cancelResult;
  }
  return { status: 404, error: "not-found" };
}

/* ---- Photo previews for the job screen. Read only, through the server, never a OneDrive page or a pre-signed link. ---- */
var JOB_PHOTO_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/jpeg", heif: "image/jpeg", bmp: "image/jpeg", tif: "image/jpeg", tiff: "image/jpeg" };
var PHOTO_THUMB_BATCH = 12;
var PHOTO_THUMB_CACHE_SECONDS = 21600;
var PHOTO_FALLBACK_MAX_BYTES = 5 * 1024 * 1024;

/** A photo may be previewed only when it sits in a job's Photos folder (or the older Job Photos folder). */
function assertJobPhotoItem(info) {
  if (!info || info.ok === false) return { ok: false, reason: "photo-not-found" };
  if (!info.isFile) return { ok: false, reason: "not-a-file" };
  var name = cleanSegment(info.name);
  if (!name.ok) return { ok: false, reason: "outside-job-photos" };
  var dot = name.value.lastIndexOf(".");
  var ext = dot === -1 ? "" : name.value.slice(dot + 1).toLowerCase();
  if (!JOB_PHOTO_TYPES.hasOwnProperty(ext)) return { ok: false, reason: "unsupported-photo" };
  var parent = graphParentToPath(info.parentPath);
  if (!parent.ok) return { ok: false, reason: "outside-job-photos" };
  var decoded = decodePhotoPath(parent.path);
  if (!decoded.ok) return { ok: false, reason: "outside-job-photos" };
  var parts = decoded.parts;
  var allowed = false;
  if (parts[0] === LEGACY_JOB_PHOTOS_ROOT) {
    allowed = legacyFilePath(parts.concat([name.value]));
  } else {
    var cab = splitCabinet(parts);
    var tail = (cab && cab.tail) || [];
    allowed = !!(cab && cab.job && tail[0] === PHOTOS_DIR && (tail.length === 1 || (tail.length === 2 && !!photoStageLabel(tail[1]))));
  }
  if (!allowed) return { ok: false, reason: "outside-job-photos" };
  return { ok: true, name: name.value, mimeType: JOB_PHOTO_TYPES[ext], size: Number(info.size) || 0 };
}

function photoThumbCacheKey_(id) { return "pt1:" + id; }

/** Many small previews in one answer, for the photo grid. The links Graph gives the server never go to the phone. */
function photoThumbsRequest(req, deps) {
  var raw = (req.body && req.body.ids) || (req.query && req.query.ids) || [];
  if (typeof raw === "string") raw = raw.split(",");
  var ids = [];
  (Array.isArray(raw) ? raw : []).forEach(function (item) {
    var id = String(item || "");
    if (ids.indexOf(id) === -1) ids.push(id);
  });
  if (!ids.length) return { status: 400, error: "ids-required" };
  if (ids.length > PHOTO_THUMB_BATCH) return { status: 400, error: "too-many-ids" };
  for (var i = 0; i < ids.length; i++) if (!/^[A-Za-z0-9!_-]{6,100}$/.test(ids[i])) return { status: 400, error: "bad-id" };
  if (!deps.graphPhotoInfos || !deps.graphFetchBytes || (deps.graphConfigured && !deps.graphConfigured())) return { status: 503, error: "not-connected" };
  var cache = cacheOf_(deps);
  var results = {};
  var missing = [];
  var hits = 0;
  ids.forEach(function (id) {
    var cached = null;
    if (cache) { try { cached = JSON.parse(cache.get(photoThumbCacheKey_(id)) || "null"); } catch (err) { cached = null; } }
    if (cached && cached.contentBase64) { results[id] = cached; hits += 1; }
    else missing.push(id);
  });
  var failedStep = "";
  if (missing.length) {
    var infos;
    try { infos = deps.graphPhotoInfos(missing, "medium") || []; }
    catch (err) { return { status: 502, error: "thumbs-unavailable", code: safeFailureCode((err && err.message) || "info-exception") }; }
    var toFetch = [];
    var fetchIds = [];
    var checks = {};
    missing.forEach(function (id, index) {
      var info = infos[index];
      var check = assertJobPhotoItem(info);
      checks[id] = check;
      if (!check.ok) { results[id] = { id: id, ok: false, reason: check.reason }; return; }
      var link = String((info && info.thumbUrl) || "");
      if (!/^https:\/\//i.test(link)) { results[id] = { id: id, ok: false, reason: "no-thumbnail", name: check.name }; return; }
      toFetch.push(link);
      fetchIds.push(id);
    });
    if (toFetch.length) {
      var bytes;
      try { bytes = deps.graphFetchBytes(toFetch) || []; }
      catch (err) { bytes = []; failedStep = safeFailureCode((err && err.message) || "fetch-exception"); }
      fetchIds.forEach(function (id, index) {
        var got = bytes[index];
        var check = checks[id];
        if (got && got.ok && got.contentBase64) {
          var entry = { id: id, ok: true, name: check.name, mimeType: got.mimeType || "image/jpeg", contentBase64: got.contentBase64 };
          results[id] = entry;
          if (cache && entry.contentBase64.length < 90000) {
            try { cache.put(photoThumbCacheKey_(id), JSON.stringify(entry), PHOTO_THUMB_CACHE_SECONDS); } catch (err) { /* shown next time */ }
          }
        } else {
          results[id] = { id: id, ok: false, reason: (got && got.reason) || failedStep || "thumb-failed", name: check.name };
        }
      });
    }
  }
  return { status: 200, ok: true, size: "medium", cacheHits: hits, photos: ids.map(function (id) { return results[id] || { id: id, ok: false, reason: "thumb-failed" }; }) };
}

/** One photo at viewing size (Graph's large preview, about 800 pixels). Falls back to the file itself only when it is small. */
function photoViewRequest(req, deps, employee) {
  var id = String((req.body && req.body.id) || (req.query && req.query.id) || "");
  if (!/^[A-Za-z0-9!_-]{6,100}$/.test(id)) return { status: 400, error: "bad-id" };
  if (!deps.graphPhotoInfos || !deps.graphFetchBytes || (deps.graphConfigured && !deps.graphConfigured())) return { status: 503, error: "not-connected" };
  var fail = function (stage, code, status, error) {
    var entry = { at: new Date().toISOString(), stage: "photo-" + stage, code: safeFailureCode(code), item: id.slice(-10), employeeId: String((employee && employee.employeeId) || "") };
    if (deps.logFileFailure) { try { deps.logFileFailure(entry); } catch (logErr) { /* logging never blocks the answer */ } }
    return { status: status || 502, error: error || "photo-unavailable", code: entry.code };
  };
  var infos;
  try { infos = deps.graphPhotoInfos([id], "large") || []; }
  catch (err) { return fail("info", (err && err.message) || "info-exception"); }
  var info = infos[0];
  var check = assertJobPhotoItem(info);
  if (!check.ok) return fail("check", check.reason, check.reason === "photo-not-found" ? 404 : 403, check.reason);
  var link = String((info && info.thumbUrl) || "");
  var tried = [];
  if (/^https:\/\//i.test(link)) {
    var got = null;
    try { got = (deps.graphFetchBytes([link]) || [])[0]; } catch (err) { tried.push("preview-exception"); }
    if (got && got.ok && got.contentBase64) {
      return { status: 200, ok: true, id: id, name: check.name, mimeType: got.mimeType || "image/jpeg", via: "preview", contentBase64: got.contentBase64 };
    }
    if (got) tried.push((got.reason || "preview-failed"));
  } else {
    tried.push("no-preview");
  }
  if (deps.graphItemContent && check.size > 0 && check.size <= PHOTO_FALLBACK_MAX_BYTES) {
    try {
      var body = deps.graphItemContent(id, info) || {};
      if (body.contentBase64) return { status: 200, ok: true, id: id, name: check.name, mimeType: check.mimeType, via: "file", contentBase64: body.contentBase64 };
      tried.push("file-empty");
    } catch (err) { tried.push("file-" + String((err && err.message) || "failed").slice(0, 30)); }
  } else if (check.size > PHOTO_FALLBACK_MAX_BYTES) {
    tried.push("too-large-for-fallback");
  }
  return fail("view", tried.join(",") || "preview-failed");
}

function publicTrackerItem(row) {
  if (!row || !row.itemId) return null;
  return {
    itemId: String(row.itemId),
    jobId: String(row.jobId || ""),
    text: String(row.text || ""),
    category: String(row.category || ""),
    status: row.status === "done" ? "done" : "open",
    note: String(row.note || ""),
    addedBy: String(row.addedBy || ""),
    addedByName: String(row.addedByName || ""),
    addedAt: String(row.addedAt || ""),
    updatedAt: String(row.updatedAt || ""),
    doneBy: String(row.doneBy || ""),
    doneAt: String(row.doneAt || "")
  };
}

function beavertonTrackerSeed() {
  return {
    jobAddress: "11879 Beaverton Dr, Bridgeton",
    client: "Scout Roe Construction",
    projectManager: "Terry Umphrey",
    fallbackJobId: "job_d7296113",
    addedByName: "Joe",
    items: [
      { itemId: "trk_beaverton_01", text: "First floor: Plate out first floor", category: "Trim", note: "Some plates are on. The rest, including specialty plates, are in the cabinet with the remotes." },
      { itemId: "trk_beaverton_02", text: "First floor: Island outlets", category: "Trim", note: "Overhang is on one side only. Place outlets accordingly." },
      { itemId: "trk_beaverton_03", text: "First floor: Laundry room outlets", category: "Other", note: "2 new outlets and 1 existing outlet at cabinet height. Extras JR15526." },
      { itemId: "trk_beaverton_04", text: "First floor: Laundry room can lights", category: "Other", note: "4 can lights. Extras JR15526." },
      { itemId: "trk_beaverton_05", text: "First floor: Laundry/closet light with switch", category: "Other", note: "Extras JR15526." },
      { itemId: "trk_beaverton_06", text: "First floor: Install tape light", category: "Other", note: "3 j-boxes and a non-dimmable transformer on a GFI. Materials arriving Jan 5-6." },
      { itemId: "trk_beaverton_07", text: "First floor: Move fan from living room to dining room", category: "Other", note: "" },
      { itemId: "trk_beaverton_08", text: "First floor: Hang dining room light", category: "Other", note: "Needs fan bolt." },
      { itemId: "trk_beaverton_09", text: "First floor: Rehang master bath vanity light", category: "Other", note: "Box already raised and patched." },
      { itemId: "trk_beaverton_10", text: "First floor: Kitchen sink light", category: "Waiting on others", note: "Hang after backsplash is tiled. Fixture from customer." },
      { itemId: "trk_beaverton_11", text: "First floor: Disposal", category: "Waiting on others", note: "Not on site. Check for or bring disposal whip and hardwire when it arrives." },
      { itemId: "trk_beaverton_12", text: "First floor: Thermostat", category: "Waiting on others", note: "Temp installed. Confirm HVAC handles thermostat and furnace wiring." },
      { itemId: "trk_beaverton_13", text: "First floor: Garage sconces (2)", category: "Other", note: "OK to hammer drill onto brick." },
      { itemId: "trk_beaverton_14", text: "First floor: Floodlight on garage soffit (switched)", category: "Waiting on others", note: "Mary buying her own." },
      { itemId: "trk_beaverton_15", text: "First floor: Ask Mary whether bulbs are needed", category: "Waiting on others", note: "" },
      { itemId: "trk_beaverton_16", text: "Basement: Install breakers in basement panel", category: "Other", note: "" },
      { itemId: "trk_beaverton_17", text: "Basement: Label the panel", category: "Other", note: "Bring panel stickers." },
      { itemId: "trk_beaverton_18", text: "Basement: Plate out basement", category: "Trim", note: "Unfinished area: 4 decor plates and 3 switch plates." },
      { itemId: "trk_beaverton_19", text: "Basement: Basement bath sconces", category: "Waiting on others", note: "Hang 2 sconces once Terry's replacements arrive." },
      { itemId: "trk_beaverton_20", text: "Basement: Disc light", category: "Other", note: "Joe bringing 12/30." },
      { itemId: "trk_beaverton_21", text: "Basement: Rough in basement unfinished area", category: "Other", note: "" },
      { itemId: "trk_beaverton_22", text: "Basement: Wire up the AC", category: "Startup/Fire-up", note: "" },
      { itemId: "trk_beaverton_23", text: "Bring tomorrow (12/30)", category: "Other", note: "Disc light, 1 single-gang box, 1 GFI, 1 black outlet, panel stickers, 4 decor plates, 3 switch plates." }
    ]
  };
}

function planBeavertonTrackerSeed(jobs, trackerRows, now) {
  var seed = beavertonTrackerSeed();
  var job = null;
  (jobs || []).forEach(function (row) {
    if (row && /beaverton/i.test(String(row.address || ""))) job = row;
  });
  var createdJob = null;
  if (!job) {
    createdJob = {
      jobId: seed.fallbackJobId,
      address: seed.jobAddress,
      client: seed.client,
      projectManager: seed.projectManager,
      status: "active",
      createdAt: now,
      updatedAt: now
    };
    job = createdJob;
  }
  var have = {};
  (trackerRows || []).forEach(function (row) { if (row && row.itemId) have[row.itemId] = true; });
  var added = [];
  seed.items.forEach(function (item) {
    if (have[item.itemId]) return;
    added.push({
      itemId: item.itemId,
      jobId: job.jobId,
      text: item.text,
      category: item.category,
      status: "open",
      note: item.note || "",
      addedBy: "owner",
      addedByName: seed.addedByName,
      addedAt: now,
      updatedAt: now,
      doneBy: "",
      doneAt: ""
    });
  });
  return { job: job, createdJob: createdJob, added: added, skipped: seed.items.length - added.length };
}

function handleTrackerRoute(req, deps, employee, path) {
  if (!deps.listTracker || !deps.saveTracker) return { status: 503, error: "tracker-not-ready" };
  var rows = deps.listTracker() || [];
  if ((req.method === "GET" || req.method === "POST") && path === "/api/tracker") {
    var jobId = String((req.body && req.body.jobId) || "");
    var items = rows.map(publicTrackerItem).filter(function (item) { return item && (!jobId || item.jobId === jobId); });
    return { status: 200, ok: true, items: items };
  }
  if (req.method === "POST" && path === "/api/tracker/add") {
    var addJob = String((req.body && req.body.jobId) || "");
    var text = String((req.body && req.body.text) || "").replace(/\s+/g, " ").trim().slice(0, 200);
    var category = String((req.body && req.body.category) || "").trim();
    var note = String((req.body && req.body.note) || "").trim().slice(0, 300);
    if (!addJob) return { status: 400, error: "job-required" };
    if (!text) return { status: 400, error: "text-required" };
    if (category && !TRACKER_CATEGORIES[category]) return { status: 400, error: "bad-category" };
    var now = new Date().toISOString();
    var item = {
      itemId: "trk_" + String(new Date().getTime()) + "_" + String(Math.floor(Math.random() * 100000)),
      jobId: addJob,
      text: text,
      category: category,
      status: "open",
      note: note,
      addedBy: employee.employeeId,
      addedByName: employee.name || "",
      addedAt: now,
      updatedAt: now,
      doneBy: "",
      doneAt: ""
    };
    rows.push(item);
    deps.saveTracker(rows);
    return { status: 200, ok: true, item: publicTrackerItem(item) };
  }
  if (req.method === "POST" && path === "/api/tracker/status") {
    var itemId = String((req.body && req.body.itemId) || "");
    var status = (req.body && req.body.status) === "done" ? "done" : ((req.body && req.body.status) === "open" ? "open" : "");
    if (!itemId || !status) return { status: 400, error: "status-required" };
    var found = null;
    for (var i = 0; i < rows.length; i++) if (rows[i] && rows[i].itemId === itemId) found = rows[i];
    if (!found) return { status: 404, error: "unknown-item" };
    var stamp = new Date().toISOString();
    found.status = status;
    found.updatedAt = stamp;
    if (status === "done") {
      found.doneBy = employee.name || employee.employeeId;
      found.doneAt = stamp;
    } else {
      found.doneBy = "";
      found.doneAt = "";
    }
    if (req.body && typeof req.body.note === "string") found.note = String(req.body.note).trim().slice(0, 300);
    deps.saveTracker(rows);
    return { status: 200, ok: true, item: publicTrackerItem(found) };
  }
  return { status: 404, error: "not-found" };
}

function handleJobsRoute(req, deps, employee, path) {
  var crewEdit = deps.jobsCrewEdit && deps.jobsCrewEdit() === true;
  var editing = path === "/api/jobs/upsert" || path === "/api/jobs/archive" || path === "/api/jobs/restore" || path === "/api/jobs/file" || path === "/api/jobs/unfile";
  var jobsRead = editing ? { rows: (deps.listJobs ? deps.listJobs() : []), cache: "off" } : cachedJobRows_(deps);
  var jobs = jobsRead.rows;
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs") {
    return {
      status: 200,
      jobs: jobs.filter(function (row) {
        if (!row || row.status === "archived") return !!(req.body && req.body.includeArchived) && row && row.status === "archived";
        if (row.status === "proposal") return !!(req.body && req.body.includeProposals);
        return true;
      }).map(publicJobRecord),
      canEdit: canEditJobs(employee, crewEdit),
      timing: { cache: jobsRead.cache }
    };
  }
  if (req.method === "POST" && (path === "/api/jobs/upsert" || path === "/api/jobs/archive" || path === "/api/jobs/restore" || path === "/api/jobs/file" || path === "/api/jobs/unfile")) {
    if (!canEditJobs(employee, crewEdit)) return { status: 403, error: "owner-only" };
    if (!deps.saveJobs) return { status: 500, error: "jobs-not-ready" };
    var now = new Date().toISOString();
    if (path === "/api/jobs/archive") {
      var archived = archiveJobRecord(jobs, req.body && req.body.jobId, now);
      if (!archived.ok) return { status: 400, error: archived.reason };
      deps.saveJobs(archived.jobs);
      bumpJobsEpoch(deps);
      return { status: 200, ok: true };
    }
    if (path === "/api/jobs/restore") {
      var restoreId = String((req.body && req.body.jobId) || "");
      var restoreRow = null;
      for (var r = 0; r < jobs.length; r++) if (jobs[r] && jobs[r].jobId === restoreId) restoreRow = jobs[r];
      var restored = restoreJobRecord(jobs, restoreId, now);
      if (!restored.ok) return { status: 400, error: restored.reason };
      var restoreMoved = false;
      var restoreReason = "";
      if (restoreRow && deps.moveJobFolder) {
        var restorePlan = jobCabinetPaths(restoreRow, contractorFolderNames(deps));
        if (restorePlan.ok) {
          try {
            var restoreMove = deps.moveJobFolder(restorePlan.filed, restorePlan.active) || {};
            restoreMoved = restoreMove.ok !== false && restoreMove.reason !== "folder-missing";
            if (restoreMove.reason === "folder-missing") restoreReason = "folder-missing";
          } catch (err) { restoreReason = "folder-move-failed"; }
        } else restoreReason = restorePlan.reason || "unmatched-contractor";
      }
      deps.saveJobs(restored.jobs);
      bumpJobsEpoch(deps);
      return { status: 200, ok: true, folderMoved: restoreMoved, folderReason: restoreReason };
    }
    if (path === "/api/jobs/file" || path === "/api/jobs/unfile") {
      var filing = path === "/api/jobs/file";
      var fileId = String((req.body && req.body.jobId) || "");
      var fileRow = null;
      for (var f = 0; f < jobs.length; f++) if (jobs[f] && jobs[f].jobId === fileId) fileRow = jobs[f];
      if (!fileRow || fileRow.status === "archived") return { status: 400, error: "unknown-job" };
      var plan = jobCabinetPaths(fileRow, contractorFolderNames(deps));
      if (!plan.ok) return { status: 400, error: plan.reason };
      var from = filing ? plan.active : plan.filed;
      var to = filing ? plan.filed : plan.active;
      var moved = false;
      var moveReason = "";
      if (deps.moveJobFolder) {
        try {
          var move = deps.moveJobFolder(from, to) || {};
          moved = move.ok !== false && move.reason !== "folder-missing";
          if (move.reason === "folder-missing") moveReason = "folder-missing";
        } catch (err) { moveReason = "folder-move-failed"; }
      }
      var nextStatus = filing ? "filed" : "active";
      var nextJobs = jobs.map(function (row) {
        if (!row || row.jobId !== fileId) return row;
        var copy = {};
        Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
        copy.status = nextStatus;
        copy.updatedAt = now;
        return copy;
      });
      deps.saveJobs(nextJobs);
      bumpJobsEpoch(deps);
      return { status: 200, ok: true, jobStatus: nextStatus, folderMoved: moved, folderReason: moveReason };
    }
    var built = upsertJobRecord(jobs, req.body || {}, now);
    if (!built.ok) return { status: 400, error: built.reason };
    deps.saveJobs(built.jobs);
    bumpJobsEpoch(deps);
    return { status: 200, ok: true, job: built.job };
  }
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/detail") {
    return jobDetailRequest(req, deps, jobs);
  }
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/photo-thumbs") return photoThumbsRequest(req, deps);
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/photo-view") return photoViewRequest(req, deps, employee);
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/proposal-file") {
    var fileItemId = String((req.body && req.body.id) || (req.query && req.query.id) || "");
    if (!/^[A-Za-z0-9!_-]{6,100}$/.test(fileItemId)) return { status: 400, error: "bad-id" };
    if (!deps.graphItemInfo || !deps.graphItemContent || (deps.graphConfigured && !deps.graphConfigured())) return { status: 503, error: "not-connected" };
    var fileFail = function (stage, code, status, error) {
      var entry = { at: new Date().toISOString(), stage: stage, code: safeFailureCode(code), item: fileItemId.slice(-10), employeeId: String(employee.employeeId || "") };
      if (deps.logFileFailure) { try { deps.logFileFailure(entry); } catch (logErr) { /* logging never blocks the answer */ } }
      return { status: status || 502, error: error || "file-unavailable", code: entry.code };
    };
    var fileInfo;
    try { fileInfo = deps.graphItemInfo(fileItemId); }
    catch (err) { return fileFail("info", (err && err.message) || "info-exception"); }
    var fileCheck = assertJobFileItem(fileInfo);
    if (!fileCheck.ok) {
      var checkStatus = fileCheck.reason === "file-not-found" ? 404 : (fileCheck.reason === "file-too-large" ? 413 : 403);
      return fileFail("check", fileCheck.reason, checkStatus, fileCheck.reason);
    }
    // Proposals show their task list only (/api/jobs/proposal-tasks). The priced PDF is never sent to the app, for any role.
    if (!fileCheck.tm) return fileFail("check", "tasks-only", 403, "tasks-only");
    var fileBody;
    try { fileBody = deps.graphItemContent(fileItemId, fileInfo); }
    catch (err) { return fileFail("content", (err && err.message) || "content-exception"); }
    var fileBase64 = String((fileBody && fileBody.contentBase64) || "");
    if (!fileBase64) return fileFail("content", "content-empty");
    if (fileBase64.length > Math.ceil(JOB_FILE_MAX_BYTES * 4 / 3) + 8) return fileFail("content", "too-large-after-download", 413, "file-too-large");
    return { status: 200, ok: true, id: fileItemId, name: fileCheck.name, mimeType: fileCheck.mimeType, size: fileCheck.size, contentBase64: fileBase64 };
  }
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/proposal-tasks") return proposalTasksRequest_(req, deps, employee, jobs);
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/proposals") {
    var proposalJob = String((req.body && req.body.jobId) || "");
    if (!proposalJob) return { status: 400, error: "job-required" };
    if (!deps.listProposalFiles) return { status: 200, files: [], reason: "not-connected" };
    var listed;
    try { listed = deps.listProposalFiles(); }
    catch (err) { return { status: 502, error: "proposals-unavailable" }; }
    if (listed && listed.ok === false && (!listed.files || !listed.files.length)) {
      return { status: 200, files: [], reason: listed.reason || "not-connected" };
    }
    var files = (listed && listed.files) || [];
    var jobRow = null;
    for (var p = 0; p < jobs.length; p++) if (jobs[p] && jobs[p].jobId === proposalJob) jobRow = jobs[p];
    if (jobRow && deps.listJobFolderFiles) {
      var cabinet = jobCabinetPaths(jobRow, contractorFolderNames(deps));
      if (cabinet.ok) {
        try {
          var folderListed = deps.listJobFolderFiles([cabinet.active, cabinet.filed, cabinet.active + "/T&M", cabinet.filed + "/T&M"]);
          ((folderListed && folderListed.files) || []).forEach(function (item) {
            if (!item || !item.name) return;
            var inTm = /\/T&M$/.test(item.path || "");
            if (!inTm && !/\.(pdf|docx?|txt)$/i.test(item.name)) return;
            files.push({ id: item.id || "", name: item.name, webUrl: item.webUrl || "", tm: inTm, inJobFolder: !inTm });
          });
        } catch (err) { /* the accounting list still stands */ }
      }
    }
    var proposalFiles = files.filter(function (file) { return file && !file.tm; });
    var tmFiles = files.filter(function (file) { return file && file.tm; }).map(function (file) {
      return { name: String(file.name), webUrl: String(file.webUrl || ""), id: String(file.id || "") };
    });
    // The app shows tasks only, so a proposal never carries a link to the priced document.
    proposalFiles = proposalFiles.map(function (file) { return Object.assign({}, file, { webUrl: "" }); });
    var matched = matchProposalsToJobs(proposalFiles, jobs);
    if (deps.logProposals && (matched.unmatched.length || matched.ambiguous.length)) deps.logProposals(matched);
    var attached = (matched.byJob[proposalJob] || []).slice();
    proposalFiles.forEach(function (file) {
      if (!file.inJobFolder) return;
      if (attached.some(function (row) { return row.name === file.name; })) return;
      attached.push({ name: String(file.name), webUrl: "", id: String(file.id || "") });
    });
    attached = attached.map(function (file) { return Object.assign({}, file, { webUrl: "" }); });
    return { status: 200, files: attached, tmFiles: tmFiles, tasksOnly: true, reason: attached.length ? "" : "none" };
  }
  if ((req.method === "GET" || req.method === "POST") && path === "/api/jobs/schedule") {
    if (!deps.listJobEvents) return { status: 200, ok: false, reason: "calendar-not-configured", matched: [], flagged: [] };
    var events;
    try { events = deps.listJobEvents(); }
    catch (err) { return { status: 200, ok: false, reason: "calendar-not-shared", matched: [], flagged: [] }; }
    if (!events || events.ok === false) {
      return { status: 200, ok: false, reason: (events && events.reason) || "calendar-not-shared", matched: [], flagged: [] };
    }
    var plan = planCalendarSync(events.events || [], jobs, deps.listMaterials ? deps.listMaterials() : []);
    return { status: 200, ok: true, matched: plan.matched, flagged: plan.flagged, updates: plan.updates.length };
  }
  return { status: 404, error: "not-found" };
}

function upsertScopeRequest(req, deps) {
  var key = req.body && req.body.adminKey;
  if (!deps.adminKeyOk || !deps.adminKeyOk(key)) return { status: 403, error: "admin-only" };
  var geo = { lat: req.body && req.body.lat, lng: req.body && req.body.lng };
  if ((!isFinite(Number(geo.lat)) || !isFinite(Number(geo.lng))) && deps.geocode) geo = deps.geocode(req.body && req.body.address) || {};
  var built = buildScopeRecord(req.body || {}, geo);
  if (!built.ok) return { status: 400, error: built.reason };
  deps.saveScope(built.record);
  bumpJobsEpoch(deps);
  return { status: 200, ok: true, scope: built.publicView };
}

function assertPhotoListPath(path) {
  var decoded = decodePhotoPath(path);
  if (!decoded.ok) return decoded;
  var parts = decoded.parts;
  if (parts[0] === LEGACY_JOB_PHOTOS_ROOT) {
    if (parts.length > 4) return { ok: false, reason: "outside-job-photos" };
    for (var i = 1; i < parts.length; i++) {
      if (!cleanSegment(parts[i]).ok) return { ok: false, reason: "outside-job-photos" };
    }
    if (parts.length === 4 && !photoStageLabel(parts[3])) return { ok: false, reason: "bad-stage" };
    return { ok: true, path: decoded.path };
  }
  if (parts.length === JOB_TREE_PARTS.length) {
    for (var j = 0; j < JOB_TREE_PARTS.length; j++) if (parts[j] !== JOB_TREE_PARTS[j]) return { ok: false, reason: "outside-job-photos" };
    return { ok: true, path: decoded.path };
  }
  var cab = splitCabinet(parts);
  if (!cab || cab.root) return { ok: false, reason: "outside-job-photos" };
  var tail = cab.tail || [];
  if (!cab.job) return tail.length ? { ok: false, reason: "outside-job-photos" } : { ok: true, path: decoded.path };
  if (!tail.length) return { ok: true, path: decoded.path };
  if (tail[0] === "T&M" && tail.length === 1) return { ok: true, path: decoded.path };
  if (tail[0] === PHOTOS_DIR && tail.length === 1) return { ok: true, path: decoded.path };
  if (tail[0] === PHOTOS_DIR && tail.length === 2 && photoStageLabel(tail[1])) return { ok: true, path: decoded.path };
  return { ok: false, reason: "outside-job-photos" };
}

function assertJobPhotosPrefix(path) {
  return assertPhotoListPath(path);
}

function graphListChecked(deps, path) {
  var check = assertJobPhotosPrefix(path);
  if (!check.ok) return check;
  return { ok: true, items: deps.graphList(check.path) };
}

function mergeNamedItems(lists) {
  var seen = {};
  var out = [];
  (lists || []).forEach(function (items) {
    (items || []).forEach(function (item) {
      if (!item || !item.name) return;
      var key = item.id || item.name;
      if (seen[key]) return;
      seen[key] = true;
      out.push(item);
    });
  });
  return out;
}

function folderNamesFrom(listed) {
  var names = [];
  ((listed && listed.items) || []).forEach(function (item) {
    if (item && item.folder && item.name) names.push(item.name);
  });
  return names;
}

function activeJobs(jobs) {
  return (jobs || []).filter(function (row) {
    return row && row.status !== "archived" && String(row.address || "").trim();
  });
}

function jobsMatchingAddress(jobs, address) {
  var wanted = folderMatchKey(address);
  var folder = jobFolderName(address);
  var folderKey = folder.ok ? folderMatchKey(folder.value) : "";
  return activeJobs(jobs).filter(function (row) {
    var named = jobFolderName(row.address);
    if (folderMatchKey(row.address) === wanted) return true;
    if (named.ok && folderKey && folderMatchKey(named.value) === folderKey) return true;
    if (named.ok && folderMatchKey(named.value) === wanted) return true;
    return false;
  });
}

function photoJobFromRequest(req, deps, urlContractor, urlJob) {
  var jobs = deps.listJobs ? deps.listJobs() : [];
  var jobId = String((req.body && req.body.jobId) || "");
  var row = null;
  if (jobId) {
    for (var i = 0; i < jobs.length; i++) {
      if (jobs[i] && jobs[i].jobId === jobId) row = jobs[i];
    }
  }
  if (!row && urlJob) {
    var hits = jobsMatchingAddress(jobs, urlJob);
    if (hits.length === 1) row = hits[0];
  }
  return {
    row: row,
    client: row ? row.client : urlContractor,
    address: row ? row.address : urlJob
  };
}

function handlePhotoRoute(req, deps, employee, path) {
  var folderNames = contractorFolderNames(deps);
  if (!deps.graphConfigured || !deps.graphConfigured()) return { status: 503, error: "not-connected", contractors: [], jobs: [], photos: [] };
  if ((req.method === "GET" || req.method === "POST") && path === "/api/job-photos/contractors") {
    var legacyContractors = graphListChecked(deps, LEGACY_JOB_PHOTOS_ROOT);
    var treeContractors = graphListChecked(deps, JOB_TREE_ROOT);
    if (!legacyContractors.ok && !treeContractors.ok) return { status: 403, error: (treeContractors.reason || legacyContractors.reason) };
    return { status: 200, contractors: mergeNamedItems([treeContractors.items, legacyContractors.items]) };
  }
  var jobs = path.match(/^\/api\/job-photos\/contractors\/([^/]+)\/jobs$/);
  if ((req.method === "GET" || req.method === "POST") && jobs) {
    var contractor = decodeURIComponent(jobs[1]);
    if (!cleanSegment(contractor).ok) return { status: 403, error: cleanSegment(contractor).reason };
    var mapped = contractorFolderForClient(contractor, folderNames);
    var lists = [];
    if (mapped.ok) {
      var treeJobs = graphListChecked(deps, JOB_TREE_ROOT + "/" + mapped.folder);
      if (treeJobs.ok) lists.push(treeJobs.items);
    }
    var legacyJobs = graphListChecked(deps, LEGACY_JOB_PHOTOS_ROOT + "/" + contractor);
    if (legacyJobs.ok) lists.push(legacyJobs.items);
    if (mapped.ok && mapped.folder !== contractor) {
      var legacyMapped = graphListChecked(deps, LEGACY_JOB_PHOTOS_ROOT + "/" + mapped.folder);
      if (legacyMapped.ok) lists.push(legacyMapped.items);
    }
    if (!lists.length) return { status: 403, error: mapped.ok ? "outside-job-photos" : mapped.reason };
    return { status: 200, jobs: mergeNamedItems(lists) };
  }
  var photos = path.match(/^\/api\/job-photos\/contractors\/([^/]+)\/jobs\/([^/]+)\/stages\/([^/]+)\/photos$/);
  if ((req.method === "GET" || req.method === "POST") && photos) {
    var stage = photoStageLabel(decodeURIComponent(photos[3]));
    if (!stage) return { status: 403, error: "bad-stage" };
    var urlContractor = decodeURIComponent(photos[1]);
    var urlJob = decodeURIComponent(photos[2]);
    var target = photoJobFromRequest(req, deps, urlContractor, urlJob);
    var mappedFolder = contractorFolderForClient(target.client, folderNames);
    var readPaths = [];
    if (mappedFolder.ok) {
      var filed = !!(target.row && target.row.status === "filed");
      var existing = folderNamesFrom(graphListChecked(deps, JOB_TREE_ROOT + "/" + mappedFolder.folder + (filed ? "/Completed" : "")));
      var placed = jobPhotoPath({ client: target.client, jobAddress: target.address, stageLabel: stage, existingFolders: existing, existingNames: folderNames, filed: filed });
      var other = jobPhotoPath({ client: target.client, jobAddress: target.address, stageLabel: stage, existingNames: folderNames, filed: !filed });
      if (placed.ok) readPaths.push(placed.path);
      if (other.ok) readPaths.push(other.path);
    }
    legacyStagePaths(urlContractor, urlJob, stage).forEach(function (legacyPath) { readPaths.push(legacyPath); });
    legacyStagePaths(target.client, target.address, stage).forEach(function (legacyPath) { readPaths.push(legacyPath); });
    var photoLists = [];
    var saw = {};
    for (var p = 0; p < readPaths.length; p++) {
      if (saw[readPaths[p]]) continue;
      saw[readPaths[p]] = true;
      var folderCheck = assertPhotoListPath(readPaths[p]);
      if (!folderCheck.ok) continue;
      var listed = graphListChecked(deps, folderCheck.path);
      if (listed.ok) photoLists.push(listed.items);
    }
    if (!photoLists.length) return { status: 403, error: mappedFolder.ok ? "outside-job-photos" : mappedFolder.reason };
    return { status: 200, photos: mergeNamedItems(photoLists) };
  }
  var one = path.match(/^\/api\/job-photos\/photos\/([^/]+)$/);
  if ((req.method === "GET" || req.method === "POST") && one) {
    var photoId = decodeURIComponent(one[1]);
    if (!cleanSegment(photoId).ok) return { status: 403, error: "bad-path" };
    var size = (req.query && req.query.size) || (req.body && req.body.size) || "thumb";
    if (size !== "thumb" && size !== "full") return { status: 400, error: "bad-size" };
    return { status: 200, photo: deps.graphGet(photoId, size) };
  }
  var upload = path.match(/^\/api\/job-photos\/contractors\/([^/]+)\/jobs\/([^/]+)\/stages\/([^/]+)$/);
  if (req.method === "POST" && upload) {
    var stageLabel = photoStageLabel(decodeURIComponent(upload[3]));
    if (!stageLabel) return { status: 403, error: "bad-stage" };
    var uploadContractor = decodeURIComponent(upload[1]);
    var uploadJob = decodeURIComponent(upload[2]);
    if (!cleanSegment(uploadContractor).ok) return { status: 403, error: cleanSegment(uploadContractor).reason };
    if (!cleanSegment(uploadJob).ok) return { status: 403, error: cleanSegment(uploadJob).reason };
    var chosen = photoJobFromRequest(req, deps, uploadContractor, uploadJob);
    var folderMatch = contractorFolderForClient(chosen.client, folderNames);
    if (!folderMatch.ok) return { status: folderMatch.reason === "unmatched-contractor" ? 400 : 403, error: folderMatch.reason, client: folderMatch.client };
    if (!req.body || !req.body.contentBase64) return { status: 400, error: "empty-file" };
    var uploadFiled = !!(chosen.row && chosen.row.status === "filed");
    var existingFolders = folderNamesFrom(graphListChecked(deps, JOB_TREE_ROOT + "/" + folderMatch.folder + (uploadFiled ? "/Completed" : "")));
    var resolved = jobPhotoPath({
      client: chosen.client,
      jobAddress: chosen.address,
      stageLabel: stageLabel,
      existingFolders: existingFolders,
      existingNames: folderNames,
      filed: uploadFiled
    });
    if (!resolved.ok) return { status: resolved.reason === "unmatched-contractor" ? 400 : 403, error: resolved.reason };
    var fileName = jobPhotoFileName(resolved.jobFolder, stageLabel, (req.body && req.body.dateStamp), (req.body && req.body.uniqueId));
    var withFile = jobPhotoPath({
      client: chosen.client,
      jobAddress: chosen.address,
      stageLabel: stageLabel,
      fileName: fileName,
      existingFolders: existingFolders,
      existingNames: folderNames,
      filed: uploadFiled,
      existingFolders: existingFolders
    });
    var placedCheck = assertNewJobPhotoPath(withFile.ok ? withFile.path : "");
    if (!placedCheck.ok) return { status: 403, error: placedCheck.reason };
    var stored;
    try { stored = deps.graphUpload(placedCheck.path, req.body.contentBase64) || {}; }
    catch (err) { return { status: 502, error: "upload-failed", detail: String((err && err.message) || err).slice(0, 80) }; }
    invalidateJobDetail(deps, chosen.row ? chosen.row.jobId : "");
    return { status: 202, acknowledged: true, path: placedCheck.path, fileName: fileName, remoteItemId: stored.id || placedCheck.path, uploadedAt: stored.uploadedAt || new Date().toISOString(), employeeId: employee.employeeId, employeeMicrosoftSignIn: false };
  }
  return { status: 404, error: "not-found" };
}

function addressMatchesJobFolder(job, jobFolder) {
  if (!job || !job.address || !jobFolder) return false;
  var named = jobFolderName(job.address);
  var wanted = folderMatchKey(jobFolder);
  if (folderMatchKey(job.address) === wanted) return true;
  return !!(named.ok && folderMatchKey(named.value) === wanted);
}

function matchLegacyPhotoJob(contractorFolder, jobFolder, jobs) {
  var candidates = activeJobs(jobs).filter(function (row) { return addressMatchesJobFolder(row, jobFolder); });
  var mapped = contractorFolderForClient(contractorFolder);
  if (mapped.ok && mapped.source !== "no-contractor") {
    var same = candidates.filter(function (row) {
      var clientFolder = contractorFolderForClient(row.client);
      return clientFolder.ok && clientFolder.folder === mapped.folder;
    });
    if (same.length === 1) {
      var place = jobFolderName(same[0].address);
      return { ok: true, job: same[0], folder: mapped.folder, jobFolder: place.ok ? place.value : jobFolder };
    }
    if (same.length > 1) return { ok: false, reason: "ambiguous", jobIds: same.map(function (row) { return row.jobId; }) };
    return { ok: false, reason: "unmatched", detail: "no-job-for-contractor" };
  }
  if (candidates.length === 1) {
    var only = contractorFolderForClient(candidates[0].client);
    if (!only.ok) return { ok: false, reason: "unmatched", detail: "job-client-unmapped", client: candidates[0].client };
    var onlyPlace = jobFolderName(candidates[0].address);
    return { ok: true, job: candidates[0], folder: only.folder, jobFolder: onlyPlace.ok ? onlyPlace.value : jobFolder };
  }
  if (candidates.length > 1) return { ok: false, reason: "ambiguous", jobIds: candidates.map(function (row) { return row.jobId; }) };
  return { ok: false, reason: "unmatched" };
}

function migrationDestination(folder, jobFolder, stage, fileName) {
  var file = cleanSegment(fileName);
  if (!file.ok) return file;
  var segments = JOB_TREE_PARTS.concat([folder, jobFolder, PHOTOS_DIR]);
  if (stage) {
    var stageLabel = photoStageLabel(stage);
    if (!stageLabel) return { ok: false, reason: "unknown-stage", stage: stage };
    segments.push(stageLabel);
  }
  segments.push(file.value);
  var path = segments.join("/");
  if (stage) {
    var check = assertNewJobPhotoPath(path);
    if (!check.ok) return check;
    return { ok: true, path: check.path };
  }
  var loose = assertPhotoListPath(segments.slice(0, -1).join("/"));
  if (!loose.ok) return loose;
  return { ok: true, path: path };
}

function legacyItemPath(item, fileName) {
  var parts = [LEGACY_JOB_PHOTOS_ROOT];
  if (item.contractor) parts.push(item.contractor);
  if (item.job) parts.push(item.job);
  if (item.stage) parts.push(item.stage);
  parts.push(fileName);
  return parts.join("/");
}

/** Lists moves. Does not move anything. Unmatched and ambiguous jobs are flagged, not guessed. */
function planJobPhotoMigration(items, jobs) {
  var moves = [];
  var unmatched = [];
  var ambiguous = [];
  (items || []).forEach(function (item) {
    var files = (item && item.files) || [];
    var names = files.filter(function (file) { return file && !file.folder; }).map(function (file) { return file.name || ""; });
    if (!item || !item.job) {
      unmatched.push({ contractor: (item && item.contractor) || "", job: "", reason: "no-job-folder", files: names });
      return;
    }
    var match = matchLegacyPhotoJob(item.contractor, item.job, jobs);
    if (!match.ok && match.reason === "ambiguous") {
      ambiguous.push({ contractor: item.contractor, job: item.job, reason: "ambiguous", jobIds: match.jobIds || [], files: names });
      return;
    }
    if (!match.ok) {
      unmatched.push({ contractor: item.contractor, job: item.job, reason: match.reason || "unmatched", detail: match.detail || "", client: match.client || "", files: names });
      return;
    }
    files.forEach(function (file) {
      if (!file || file.folder) return;
      var dest = migrationDestination(match.folder, match.jobFolder, item.stage, file.name);
      if (!dest.ok) {
        unmatched.push({ contractor: item.contractor, job: item.job, stage: item.stage || "", reason: dest.reason, files: [file.name || ""] });
        return;
      }
      moves.push({
        from: legacyItemPath(item, file.name),
        to: dest.path,
        jobId: match.job.jobId,
        itemId: file.id || "",
        fileName: file.name || ""
      });
    });
  });
  return { ok: true, dryRun: true, applied: false, moves: moves, unmatched: unmatched, ambiguous: ambiguous };
}

/** Moves only the planned files, and only when confirm is exactly true. */
function applyJobPhotoMigration(plan, deps, confirm) {
  var base = {
    dryRun: true,
    applied: false,
    moves: (plan && plan.moves) || [],
    unmatched: (plan && plan.unmatched) || [],
    ambiguous: (plan && plan.ambiguous) || [],
    moved: [],
    failed: []
  };
  if (confirm !== true) return { ok: false, reason: "confirm-required", dryRun: true, applied: false, moves: base.moves, unmatched: base.unmatched, ambiguous: base.ambiguous, moved: [], failed: [] };
  if (!plan || !deps || !deps.graphMove) return { ok: false, reason: "not-ready", dryRun: true, applied: false, moves: base.moves, unmatched: base.unmatched, ambiguous: base.ambiguous, moved: [], failed: [] };
  var moved = [];
  var failed = [];
  base.moves.forEach(function (move) {
    var parent = move.to.split("/").slice(0, -1).join("/");
    try {
      if (deps.graphEnsureFolder) deps.graphEnsureFolder(parent);
      var result = deps.graphMove(move) || {};
      moved.push({ from: move.from, to: move.to, id: result.id || move.itemId || "" });
    } catch (err) {
      failed.push({ from: move.from, to: move.to, reason: String((err && err.message) || err).slice(0, 80) });
    }
  });
  return { ok: failed.length === 0, dryRun: false, applied: true, moves: base.moves, unmatched: base.unmatched, ambiguous: base.ambiguous, moved: moved, failed: failed };
}

function jobPhotoMigrationLines(result) {
  var lines = [];
  var plan = result || {};
  if (plan.applied) lines.push("APPLIED. Files were moved.");
  else lines.push("DRY RUN. No files were moved.");
  if (plan.reason) lines.push("Stopped: " + plan.reason + ".");
  (plan.moves || []).forEach(function (move) {
    lines.push("MOVE " + move.from + " -> " + move.to + (move.jobId ? " (" + move.jobId + ")" : ""));
  });
  (plan.moved || []).forEach(function (move) {
    lines.push("MOVED " + move.from + " -> " + move.to);
  });
  (plan.failed || []).forEach(function (move) {
    lines.push("FAILED " + move.from + " -> " + move.to + " (" + move.reason + ")");
  });
  (plan.unmatched || []).forEach(function (row) {
    lines.push("UNMATCHED " + (row.contractor || "(no contractor)") + " / " + (row.job || "(no job folder)") + " — " + (row.detail || row.reason || "unmatched") + (row.files && row.files.length ? " — " + row.files.join(", ") : ""));
  });
  (plan.ambiguous || []).forEach(function (row) {
    lines.push("AMBIGUOUS " + (row.contractor || "") + " / " + (row.job || "") + " — jobs " + (row.jobIds || []).join(", ") + ". Not moved.");
  });
  if (!(plan.moves || []).length && !(plan.unmatched || []).length && !(plan.ambiguous || []).length) {
    lines.push("Nothing under Job Photos to move.");
  }
  lines.push("Moves: " + ((plan.moves || []).length) + ". Unmatched: " + ((plan.unmatched || []).length) + ". Ambiguous: " + ((plan.ambiguous || []).length) + ".");
  return lines;
}

/** Job addresses to map points, so the phone can suggest a job near where it is.
 * The phone sends addresses only, never its own position. */
var LOCATE_LIMIT = 60;

function validPoint(lat, lng) {
  lat = Number(lat); lng = Number(lng);
  if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { latitude: lat, longitude: lng };
}

function locateJobs(req, deps) {
  var asked = (req.body && req.body.addresses) || [];
  if (Object.prototype.toString.call(asked) !== "[object Array]") return { status: 400, error: "addresses-required" };
  var seen = {};
  var out = [];
  (deps.listScopes ? deps.listScopes() : []).forEach(function (row) {
    var point = row && row.address && validPoint(row.lat, row.lng);
    if (!point || seen[row.address]) return;
    seen[row.address] = true;
    out.push({ address: row.address, latitude: point.latitude, longitude: point.longitude, source: "scope" });
  });
  asked.slice(0, LOCATE_LIMIT).forEach(function (raw) {
    var address = String(raw || "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!address || seen[address]) return;
    seen[address] = true;
    var geo = deps.geocode ? (deps.geocode(address) || {}) : {};
    var point = validPoint(geo.lat, geo.lng);
    if (point) out.push({ address: address, latitude: point.latitude, longitude: point.longitude, source: "geocode" });
  });
  return { status: 200, ok: true, jobs: out };
}
