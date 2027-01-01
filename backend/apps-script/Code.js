/** Apps Script entry points. Secrets stay in Script Properties, not in this file.
 *
 * ADMIN SETTINGS — edit the values below, then choose a function and press Run.
 * Open Executions, or View > Execution log, to read the result. A new token
 * is printed once. The script does not keep the token itself.
 *
 *   adminAddNewEmployee   uses NEW_EMPLOYEE_NAME and the three PTO values
 *   adminRevokeEmployee   uses EMPLOYEE_TO_REVOKE (name or employee id)
 *   adminListEmployees    no values needed
 *   addJarred             creates Jarred with his October 27, 2025 policy
 *   setJarredPtoPolicy    sets that policy on the Jarred who already exists
 *   setLatestAppVersion   setLatestAppVersion(36, "1.10.19", "https://...") stores the phone update link
 *   seedBeavertonTracker  loads the Beaverton left-to-do items after the Tracker tab exists. Run only after Joe approves the rollout.
 *   showPtoPolicy         lists each person's PTO, no tokens
 *   setEmployeeRole       setEmployeeRole("Joe", "owner") or "admin" or "crew"
 *   groupPtoRequests      groupPtoRequests("Jarred", "2027-01-11", "2027-01-15") puts those pending days in one group
 *   installJobCalendarTrigger   hourly sync onto JOB_CALENDAR_ID (not turned on here)
 *   migrateJobPhotosDryRun      lists Job Photos moves. Does not move files.
 *   migrateJobPhotosApply       pass true only after reading the dry run. Not called by the web app.
 */
var NEW_EMPLOYEE_NAME = "";
var NEW_EMPLOYEE_START_DATE = "";
var NEW_EMPLOYEE_VACATION_HOURS = "";
var NEW_EMPLOYEE_HOLIDAY_HOURS = "";
var EMPLOYEE_TO_REVOKE = "";

function logAdmin(lines) {
  (lines || []).forEach(function (line) {
    Logger.log(line);
    console.log(line);
  });
}

/** The address phones save. Run from the editor, getUrl() gives the /dev test
 * address, which only the script owner can open, so prefer the /exec one. */
function webAppUrl_() {
  var fixed = typeof PHONE_SERVER_URL === "string" ? PHONE_SERVER_URL : "";
  if (/\/exec$/.test(fixed)) return fixed;
  var saved = "";
  try { saved = scriptProperties_().getProperty("WEB_APP_URL") || ""; } catch (err) { saved = ""; }
  if (/\/exec$/.test(saved)) return saved;
  try {
    var service = ScriptApp.getService();
    if (service && service.getUrl) return service.getUrl() || "";
  } catch (err) { /* not deployed yet */ }
  return "";
}

function reportAdmin(kind, result) {
  logAdmin(adminResultLines(kind, result, webAppUrl_()));
  return result;
}

function adminAddNewEmployee() {
  var name = String(NEW_EMPLOYEE_NAME || "").trim();
  var start = String(NEW_EMPLOYEE_START_DATE || "").trim();
  if (!name) return reportAdmin("adminAddNewEmployee", { ok: false, reason: "fill in NEW_EMPLOYEE_NAME at the top of Code.js" });
  if (!start) return reportAdmin("adminAddNewEmployee", { ok: false, reason: "fill in NEW_EMPLOYEE_START_DATE as YYYY-MM-DD" });
  return addEmployee(name, {
    startDate: start,
    allowanceHours: NEW_EMPLOYEE_VACATION_HOURS,
    holidayHours: NEW_EMPLOYEE_HOLIDAY_HOURS
  });
}

function adminRevokeEmployee() {
  var who = String(EMPLOYEE_TO_REVOKE || "").trim();
  if (!who) return reportAdmin("adminRevokeEmployee", { ok: false, reason: "fill in EMPLOYEE_TO_REVOKE with a name or employee id" });
  return revokeEmployeeToken(who);
}

function adminListEmployees() {
  return listEmployees();
}

function walkLegacyJobPhotos_() {
  var contractors = graphChildren_(LEGACY_JOB_PHOTOS_ROOT);
  var items = [];
  (contractors || []).forEach(function (contractor) {
    if (!contractor || !contractor.name) return;
    if (!contractor.folder) {
      items.push({ contractor: "", job: "", stage: "", files: [contractor] });
      return;
    }
    var jobs = graphChildren_(LEGACY_JOB_PHOTOS_ROOT + "/" + contractor.name);
    (jobs || []).forEach(function (job) {
      if (!job || !job.name) return;
      if (!job.folder) {
        items.push({ contractor: contractor.name, job: "", stage: "", files: [job] });
        return;
      }
      var children = graphChildren_(LEGACY_JOB_PHOTOS_ROOT + "/" + contractor.name + "/" + job.name);
      var loose = [];
      (children || []).forEach(function (child) {
        if (!child || !child.name) return;
        if (!child.folder) { loose.push(child); return; }
        var files = graphChildren_(LEGACY_JOB_PHOTOS_ROOT + "/" + contractor.name + "/" + job.name + "/" + child.name);
        items.push({
          contractor: contractor.name,
          job: job.name,
          stage: child.name,
          files: (files || []).filter(function (file) { return file && !file.folder; })
        });
      });
      if (loose.length) items.push({ contractor: contractor.name, job: job.name, stage: "", files: loose });
    });
  });
  return items;
}

/** Read-only. Run this from the editor and read the execution log before moving anything. */
function migrateJobPhotosDryRun() {
  if (!microsoftConfigured_()) {
    var offline = { ok: false, reason: "not-connected", dryRun: true, applied: false, moves: [], unmatched: [], ambiguous: [] };
    logAdmin(jobPhotoMigrationLines(offline));
    return offline;
  }
  var plan;
  try { plan = planJobPhotoMigration(walkLegacyJobPhotos_(), readSheet_("Jobs", JOB_HEADERS)); }
  catch (err) {
    plan = { ok: false, reason: String((err && err.message) || err).slice(0, 120), dryRun: true, applied: false, moves: [], unmatched: [], ambiguous: [] };
  }
  logAdmin(jobPhotoMigrationLines(plan));
  return plan;
}

/** Does not move files unless confirm is exactly true. The web app never calls this. */
function migrateJobPhotosApply(confirm) {
  if (confirm !== true) {
    Logger.log("No files were moved. Run migrateJobPhotosDryRun, read the log, then run migrateJobPhotosApply(true) only if that listing is right.");
    return migrateJobPhotosDryRun();
  }
  if (!microsoftConfigured_()) {
    var offline = { ok: false, reason: "not-connected", dryRun: true, applied: false, moves: [], unmatched: [], ambiguous: [] };
    logAdmin(jobPhotoMigrationLines(offline));
    return offline;
  }
  var plan = planJobPhotoMigration(walkLegacyJobPhotos_(), readSheet_("Jobs", JOB_HEADERS));
  var applied = applyJobPhotoMigration(plan, {
    graphEnsureFolder: function (path) { return graphEnsureFolder_(path); },
    graphMove: function (move) { return graphMoveItem_(move); }
  }, true);
  logAdmin(jobPhotoMigrationLines(applied));
  return applied;
}

function scriptProperties_() {
  return PropertiesService.getScriptProperties();
}

/** Thin wrapper over CacheService for the job screen and jobs list. Any failure reads as a cache miss. */
function scriptCacheDep_() {
  var store = null;
  try { store = CacheService.getScriptCache(); } catch (err) { store = null; }
  if (!store) return null;
  return {
    get: function (key) { try { return store.get(key); } catch (err) { return null; } },
    put: function (key, value, seconds) { try { store.put(key, value, seconds); } catch (err) { /* too big or busy: skip */ } },
    remove: function (key) { try { store.remove(key); } catch (err) { /* it expires by itself */ } }
  };
}

function liveDeps() {
  return {
    employees: function () { return readEmployees_(); },
    listTimecards: function () { return readSheet_("Timecards", TIMECARD_HEADERS); },
    saveTimecards: function (employeeId, dutyDate, rows) { replaceDay_(employeeId, dutyDate, rows); },
    listDayJobs: function () { return readSheet_("DayJobs", DAY_JOB_HEADERS); },
    saveDayJobs: function (employeeId, dutyDate, rows) { replaceDayJobs_(employeeId, dutyDate, rows); },
    listMaterials: function () { return readSheet_("Materials", MATERIAL_HEADERS); },
    saveMaterial: function (row) { appendRow_("Materials", MATERIAL_HEADERS, row); },
    cache: scriptCacheDep_(),
    listJobs: function () { return readSheet_("Jobs", JOB_HEADERS); },
    saveJobs: function (rows) { saveJobs_(rows); },
    listTracker: function () { return readTracker_(); },
    saveTracker: function (rows) { saveTracker_(rows); },
    jobsCrewEdit: function () { return (scriptProperties_().getProperty("JOBS_CREW_EDIT") || "") === "yes"; },
    latestApp: function () {
      var props = scriptProperties_();
      return {
        versionCode: props.getProperty("LATEST_APP_VERSION_CODE") || "",
        versionName: props.getProperty("LATEST_APP_VERSION_NAME") || "",
        url: props.getProperty("LATEST_APP_URL") || ""
      };
    },
    listProposalFiles: function () {
      if (!microsoftConfigured_()) return { ok: false, reason: "not-connected", files: [] };
      var proposalCache = null;
      try { proposalCache = CacheService.getScriptCache(); } catch (err) { proposalCache = null; }
      var hit = proposalCache ? proposalCache.get("proposal-files-v1") : null;
      if (hit) {
        try { return JSON.parse(hit); } catch (err) { /* read again */ }
      }
      var listedProposals = graphListProposals_();
      if (proposalCache) {
        try {
          var text = JSON.stringify(listedProposals);
          if (text.length < 95000) proposalCache.put("proposal-files-v1", text, 120);
        } catch (err) { /* too big to cache: read each time */ }
      }
      return listedProposals;
    },
    logProposals: function (note) {
      var unmatched = (note && note.unmatched) || [];
      var ambiguous = (note && note.ambiguous) || [];
      if (unmatched.length) Logger.log("Unmatched proposals: " + unmatched.join(" | "));
      if (ambiguous.length) Logger.log("Ambiguous proposals: " + ambiguous.join(" | "));
    },
    listContractorFolders: function () {
      if (!microsoftConfigured_()) return { ok: false, reason: "not-connected", names: [] };
      var cache = null;
      try {
        cache = CacheService.getScriptCache();
        var hit = cache.get("job-contractor-folders-v1");
        if (hit) return { ok: true, names: JSON.parse(hit) };
      } catch (err) { cache = null; }
      var names = [];
      graphChildren_(JOB_TREE_ROOT).forEach(function (item) {
        if (item && item.folder && item.name && cleanSegment(item.name).ok) names.push(item.name);
      });
      if (cache) {
        try { cache.put("job-contractor-folders-v1", JSON.stringify(names), 300); } catch (err2) { /* read again next time */ }
      }
      return { ok: true, names: names };
    },
    listScopeFiles: function () {
      if (!microsoftConfigured_()) return { ok: false, reason: "not-connected", files: [] };
      return graphReadScopes_();
    },
    listJobFolderFiles: function (paths) {
      if (!microsoftConfigured_()) return { ok: false, reason: "not-connected", files: [] };
      var files = [];
      (paths || []).forEach(function (path) {
        var check = assertPhotoListPath(path);
        if (!check.ok) return;
        try {
          graphChildren_(check.path).forEach(function (item) {
            if (item && !item.folder) files.push({ id: item.id || "", name: item.name || "", webUrl: item.webUrl || "", path: check.path });
          });
        } catch (err) { /* the folder is not there yet */ }
      });
      return { ok: true, files: files };
    },
    saveJobText: function (path, text) { return graphPutText_(path, text); },
    moveJobFolder: function (fromPath, toPath) { return graphMoveJobFolder_(fromPath, toPath); },
    listJobEvents: function () { return listJobEvents_(); },
    graphConfigured: function () { return microsoftConfigured_(); },
    graphList: function (path) { return graphChildren_(path); },
    graphGet: function (photoId, size) { return graphPhoto_(photoId, size); },
    graphItemInfo: function (itemId) { return graphItemInfo_(itemId); },
    graphItemContent: function (itemId, info) { return graphItemContent_(itemId, info); },
    parseProposalTasks: function (base64, name) { return proposalTasksFromPdf_(new Uint8Array(Utilities.base64Decode(base64)), name); },
    graphPhotoInfos: function (ids, size) { return graphPhotoInfos_(ids, size); },
    graphFetchBytes: function (urls) { return graphFetchBytes_(urls); },
    graphListMany: function (paths) {
      if (!microsoftConfigured_()) return {};
      return graphChildrenMany_(paths);
    },
    logFileFailure: function (entry) {
      console.warn("proposal-file failed: " + JSON.stringify(entry));
      try {
        var failCache = CacheService.getScriptCache();
        var list = JSON.parse(failCache.get("file-failures-v1") || "[]");
        list.unshift(entry);
        failCache.put("file-failures-v1", JSON.stringify(list.slice(0, 25)), 21600);
      } catch (err) { /* the console line above is enough */ }
    },
    readFileFailures: function () {
      try { return JSON.parse(CacheService.getScriptCache().get("file-failures-v1") || "[]"); } catch (err) { return []; }
    },
    graphUpload: function (path, contentBase64) { return graphPut_(path, contentBase64); },
    listScopes: function () { return readSheet_("Scopes", SCOPE_HEADERS); },
    saveScope: function (record) { saveScope_(record); },
    adminKeyOk: function (key) { return adminKeyOk_(key); },
    geocode: function (address) { return geocodeAddress_(address); },
    theme: function () { return themeOverride_(); },
    listPto: function () { return readPto_(); },
    savePto: function (rows) { savePto_(rows); },
    today: function () { return dutyDateInChicago(new Date()); },
    createPtoEvent: function (spec) { return createPtoEvent_(spec); },
    deletePtoEvent: function (eventId) { deletePtoEvent_(eventId); },
    notifyOwner: function (notice) { notifyPtoOwner_(notice); }
  };
}

function calendarFailure_(reason) {
  var err = new Error(reason || "calendar-not-shared");
  err.reason = reason || "calendar-not-shared";
  return err;
}

/** Approved PTO is written to Joe's calendar, the same id as job events.
 * getCalendarById returns null until that calendar is shared with this account. */
function ptoCalendar_() {
  return jobCalendar_();
}

function createPtoEvent_(spec) {
  if (!spec || !spec.date || !spec.title) throw calendarFailure_("calendar-not-configured");
  var opened = ptoCalendar_();
  if (!opened.ok) throw calendarFailure_(opened.reason);
  var parts = String(spec.date).split("-");
  var day = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  var calendar = opened.calendar;
  var event;
  if (spec.allDay && spec.endDate && spec.endDate !== spec.date) {
    var endParts = String(spec.endDate).split("-");
    var endDay = new Date(Number(endParts[0]), Number(endParts[1]) - 1, Number(endParts[2]) + 1);
    event = calendar.createAllDayEvent(spec.title, day, endDay);
  } else if (spec.allDay) event = calendar.createAllDayEvent(spec.title, day);
  else {
    var start = new Date(day.getTime());
    start.setHours(8, 0, 0, 0);
    var end = new Date(start.getTime() + Number(spec.hours || 8) * 3600000);
    event = calendar.createEvent(spec.title, start, end);
  }
  event.setDescription(spec.description || (spec.hours + " hours scheduled off."));
  try {
    event.addEmailReminder(14 * 24 * 60);
    event.addPopupReminder(14 * 24 * 60);
  } catch (err) { /* a reminder that cannot be set still leaves the event */ }
  return event.getId();
}

function deletePtoEvent_(eventId) {
  if (!eventId) return;
  var opened = ptoCalendar_();
  if (!opened.ok) throw calendarFailure_(opened.reason);
  var event = opened.calendar.getEventById(eventId);
  if (event) event.deleteEvent();
}

function notifyPtoOwner_(notice) {
  if (!notice || !notice.to) return;
  try { MailApp.sendEmail({ to: notice.to, subject: notice.subject, body: notice.body }); }
  catch (err) { /* a mail failure must not fail the PTO request */ }
}

function themeOverride_() {
  var raw = "";
  try { raw = scriptProperties_().getProperty("THEME_OVERRIDE") || ""; }
  catch (err) { raw = ""; }
  return publicTheme(raw);
}

function geocodeAddress_(address) {
  if (!address) return { lat: "", lng: "" };
  var cache = null;
  var key = "geo:" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(address).toLowerCase()));
  try { cache = CacheService.getScriptCache(); } catch (err) { cache = null; }
  if (cache) {
    var hit = cache.get(key);
    if (hit) { try { return JSON.parse(hit); } catch (err) { /* refetch */ } }
  }
  try {
    /* Bias to the St. Louis area so "1509 Mautenne Dr" finds Ballwin, not another state. */
    var result = Maps.newGeocoder().setRegion("us").setBounds(38.2, -91.3, 39.2, -89.8).geocode(address);
    var loc = result && result.results && result.results[0] && result.results[0].geometry && result.results[0].geometry.location;
    var found = loc ? { lat: loc.lat, lng: loc.lng } : { lat: "", lng: "" };
    if (cache) cache.put(key, JSON.stringify(found), loc ? 21600 : 3600);
    return found;
  } catch (err) {
    return { lat: "", lng: "" };
  }
}

function parseRequest_(e, method) {
  var body = {};
  if (e && e.postData && e.postData.contents) {
    try { body = JSON.parse(e.postData.contents); }
    catch (err) { body = { invalidJson: true }; }
  }
  var path = "";
  if (e && e.pathInfo) path = "/" + String(e.pathInfo).replace(/^\/+/, "");
  else if (e && e.parameter && e.parameter.path) path = e.parameter.path;
  else if (body.path) path = body.path;
  else path = "/api/health";
  if (path.charAt(0) !== "/") path = "/" + path;
  var token = (body && body.token) || (e && e.parameter && e.parameter.token) || "";
  return { method: method, path: path, token: token, body: body, query: (e && e.parameter) || {} };
}

function jsonOut(result) {
  var status = result && result.status ? result.status : 200;
  var copy = {};
  Object.keys(result || {}).forEach(function (key) {
    if (key !== "status") copy[key] = result[key];
  });
  copy.status = status;
  return ContentService.createTextOutput(JSON.stringify(copy)).setMimeType(ContentService.MimeType.JSON);
}

// Saves rewrite a whole tab, so two saves at once can scramble or drop rows. These requests take turns.
var WRITE_PATHS_ = {
  "/api/jobs/upsert": true, "/api/jobs/archive": true, "/api/jobs/restore": true, "/api/jobs/file": true, "/api/jobs/unfile": true,
  "/api/tracker/add": true, "/api/tracker/status": true,
  "/api/pto/schedule": true, "/api/pto/cancel": true, "/api/pto/approve": true, "/api/pto/deny": true, "/api/pto/group": true, "/api/pto/log": true, "/api/pto/unlog": true,
  "/api/timecards/confirm": true, "/api/timecards/day-jobs": true
};

function safeHandle_(e, method) {
  var lock = null;
  try {
    var req = parseRequest_(e, method);
    if (method === "POST" && WRITE_PATHS_[req.path]) {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(45000)) { lock = null; return { status: 503, error: "busy-try-again" }; }
    }
    return handleRequest(req, liveDeps());
  }
  catch (err) {
    console.error("request failed: " + ((err && err.message) || err));
    return { status: 502, error: "server-error", detail: String((err && err.message) || err).slice(0, 80) };
  }
  finally {
    if (lock) { try { SpreadsheetApp.flush(); } catch (flushErr) { /* nothing pending */ } try { lock.releaseLock(); } catch (relErr) { /* expires by itself */ } }
  }
}

function doGet(e) {
  var params = (e && e.parameter) || {};
  if (params.adminKey && adminKeyOk_(params.adminKey)) return HtmlService.createHtmlOutput(adminPage_());
  return jsonOut(safeHandle_(e, "GET"));
}

function doPost(e) {
  return jsonOut(safeHandle_(e, "POST"));
}

function adminKeyOk_(given) {
  var expected = scriptProperties_().getProperty("ADMIN_KEY") || "";
  if (!expected || !given || expected.length !== String(given).length) return false;
  var mismatch = 0;
  for (var i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ String(given).charCodeAt(i);
  return mismatch === 0;
}

function adminPage_() {
  var service = microsoftService_();
  var link = service.getAuthorizationUrl();
  return "<p>Robinson Electrical photo connection.</p><p><a href=\"" + link + "\">Authorize Microsoft once</a></p><p>Employees never open this page.</p>";
}

function authCallback(request) {
  var service = microsoftService_();
  var ok = service.handleCallback(request);
  return HtmlService.createHtmlOutput(ok ? "Microsoft connected for Job Photos." : "Microsoft authorization failed.");
}

function seedBeavertonTracker() {
  ensureSpreadsheet_();
  var plan = planBeavertonTrackerSeed(readSheet_("Jobs", JOB_HEADERS), readTracker_(), new Date().toISOString());
  if (plan.createdJob) {
    var jobs = readSheet_("Jobs", JOB_HEADERS);
    jobs.push(plan.createdJob);
    saveJobs_(jobs);
  }
  if (plan.added.length) saveTracker_(readTracker_().concat(plan.added));
  return reportAdmin("seedBeavertonTracker", {
    ok: true,
    name: plan.job.address,
    employeeId: plan.job.jobId,
    added: plan.added.length,
    skipped: plan.skipped
  });
}

function setLatestAppVersion(code, name, url) {
  var saved = saveLatestAppVersion(code, name, url);
  if (!saved.ok) return reportAdmin("setLatestAppVersion", saved);
  var props = scriptProperties_();
  props.setProperty("LATEST_APP_VERSION_CODE", String(saved.versionCode));
  props.setProperty("LATEST_APP_VERSION_NAME", saved.versionName);
  props.setProperty("LATEST_APP_URL", saved.url);
  return reportAdmin("setLatestAppVersion", saved);
}

function addJarred() {
  return reportAdmin("addJarred", createEmployee_("Jarred", { startDate: "2025-10-27", allowanceHours: 120, holidayHours: 56 }));
}

function addEmployee(name, policy) {
  return reportAdmin("addEmployee", createEmployee_(name, policy));
}

function createEmployee_(name, policy) {
  var token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  var directory = readEmployees_();
  var added = addEmployeeRecord(directory, name, token, policy);
  if (!added.ok) return added;
  writeEmployees_(added.directory);
  var result = { ok: true, employeeId: added.employee.employeeId, name: added.employee.name, token: token };
  if (policy && policy.startDate) {
    result.ptoStartDate = String(policy.startDate);
    result.allowanceHours = Number(policy.allowanceHours);
    result.holidayHours = Number(policy.holidayHours);
  }
  return result;
}

/** Group one employee's pending PTO rows in a date range under one groupId.
 * Example: groupPtoRequests("Jarred", "2027-01-11", "2027-01-15") */
function groupPtoRequests(employeeId, startDate, endDate) {
  var grouped = assignPtoGroup(readPto_(), employeeId, startDate, endDate, readEmployees_());
  if (!grouped.ok) return reportAdmin("groupPtoRequests", grouped);
  savePto_(grouped.rows);
  return reportAdmin("groupPtoRequests", grouped);
}

function setEmployeePtoPolicy(who, startDate, allowanceHours, holidayHours) {
  var updated = assignEmployeePtoPolicy(readEmployees_(), who, startDate, allowanceHours, holidayHours);
  if (!updated.ok) return reportAdmin("setEmployeePtoPolicy", updated);
  writeEmployees_(updated.directory);
  return reportAdmin("setEmployeePtoPolicy", {
    ok: true,
    employeeId: updated.employeeId,
    name: String(who || ""),
    ptoStartDate: String(startDate || ""),
    allowanceHours: Number(allowanceHours),
    holidayHours: Number(holidayHours)
  });
}

function setJarredPtoPolicy() {
  var updated = assignEmployeePtoPolicy(readEmployees_(), "Jarred", "2025-10-27", 120, 56);
  if (!updated.ok) return reportAdmin("setJarredPtoPolicy", updated);
  writeEmployees_(updated.directory);
  return reportAdmin("setJarredPtoPolicy", {
    ok: true,
    name: "Jarred",
    employeeId: updated.employeeId,
    ptoStartDate: "2025-10-27",
    allowanceHours: 120,
    holidayHours: 56
  });
}

function revokeEmployeeToken(who) {
  var updated = revokeEmployee(readEmployees_(), who);
  if (!updated.ok) return reportAdmin("revokeEmployeeToken", updated);
  writeEmployees_(updated.directory);
  return reportAdmin("revokeEmployeeToken", { ok: true, employeeId: updated.employeeId, name: updated.name });
}

function listEmployees() {
  return reportAdmin("listEmployees", ptoPolicyRows_());
}

function installSundayTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "sendWeeklyReports") ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger("sendWeeklyReports").timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(8).create();
  return sundayTriggerSpec();
}

function sundayTriggerSpec() {
  return { handler: "sendWeeklyReports", weekday: "SUNDAY", hour: 8, timezone: "America/Chicago" };
}

function ptoPolicyRows_() {
  return readEmployees_().map(function (row) {
    var policy = employeePtoPolicy(row);
    return {
      employeeId: row.employeeId,
      name: row.name,
      revoked: !!row.revoked,
      configured: policy.configured,
      ptoStartDate: policy.renewalDate || "",
      allowanceHours: policy.allowanceHours,
      holidayHours: policy.holidayHours,
      role: row.role === "owner" || row.role === "admin" ? row.role : ""
    };
  });
}

function setEmployeeRole(who, role) {
  var updated = assignEmployeeRole(readEmployees_(), who, role);
  if (!updated.ok) return reportAdmin("setEmployeeRole", updated);
  writeEmployees_(updated.directory);
  return reportAdmin("setEmployeeRole", { ok: true, name: updated.name, employeeId: updated.employeeId, role: updated.role });
}

function showPtoPolicy() {
  return reportAdmin("showPtoPolicy", ptoPolicyRows_());
}

function jobCalendar_() {
  var id = "";
  try { id = scriptProperties_().getProperty("JOB_CALENDAR_ID") || ""; } catch (err) { id = ""; }
  id = String(id || "").trim();
  if (!id) return { ok: false, reason: "calendar-id-missing" };
  var calendar = null;
  try { calendar = CalendarApp.getCalendarById(id); } catch (err) { calendar = null; }
  if (!calendar) return { ok: false, reason: "calendar-not-shared" };
  return { ok: true, calendar: calendar };
}

function listJobEvents_() {
  var opened = jobCalendar_();
  if (!opened.ok) return opened;
  var start = new Date();
  start.setHours(0, 0, 0, 0);
  var end = new Date(start.getTime() + 21 * 24 * 3600 * 1000);
  var events = opened.calendar.getEvents(start, end) || [];
  return {
    ok: true,
    events: events.map(function (event) {
      return {
        eventId: event.getId(),
        title: event.getTitle(),
        description: event.getDescription() || "",
        start: event.getStartTime() ? event.getStartTime().toISOString() : "",
        end: event.getEndTime() ? event.getEndTime().toISOString() : ""
      };
    })
  };
}

function updateJobEvent_(eventId, description) {
  var opened = jobCalendar_();
  if (!opened.ok || !eventId) return false;
  var event = opened.calendar.getEventById(eventId);
  if (!event) return false;
  event.setDescription(description || "");
  return true;
}

/** Run once from the editor after JOB_CALENDAR_ID is set and Joe has shared his calendar.
 * This does not create the trigger by itself when the script is pasted. */
function installJobCalendarTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "syncJobCalendar") ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger("syncJobCalendar").timeBased().everyHours(1).create();
  return { handler: "syncJobCalendar", everyHours: 1, timezone: "America/Chicago", calendarProperty: "JOB_CALENDAR_ID" };
}

function syncJobCalendar() {
  var deps = liveDeps();
  var events = deps.listJobEvents();
  if (!events || events.ok === false) return { ok: false, reason: (events && events.reason) || "calendar-not-shared", updated: 0, flagged: 0 };
  var plan = planCalendarSync(events.events || [], deps.listJobs(), deps.listMaterials());
  var updated = 0;
  (plan.updates || []).forEach(function (update) {
    if (updateJobEvent_(update.eventId, update.description)) updated += 1;
  });
  (plan.flagged || []).forEach(function (flag) {
    Logger.log("Calendar " + flag.reason + ": " + (flag.title || flag.eventId));
  });
  return { ok: true, updated: updated, flagged: (plan.flagged || []).length };
}

function installPtoReminderTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "remindUpcomingPto") ScriptApp.deleteTrigger(triggers[i]);
  }
  ScriptApp.newTrigger("remindUpcomingPto").timeBased().everyDays(1).atHour(7).create();
  return { handler: "remindUpcomingPto", everyDays: 1, hour: 7, timezone: "America/Chicago" };
}

function remindUpcomingPto() {
  var rows = readPto_();
  var today = dutyDateInChicago(new Date());
  var due = ptoRemindersDue(rows, today);
  due.forEach(function (item) {
    MailApp.sendEmail({ to: item.to, subject: item.subject, body: item.body });
  });
  if (due.length) savePto_(markPtoNotified(rows, due.map(function (item) { return item.requestId; }), new Date().toISOString()));
  return { sent: due.length };
}

function sendWeeklyReports() {
  var removed = cleanupSheetProvisional_();
  var week = reportWeek(new Date());
  var dayJobRows = [];
  try { dayJobRows = readSheet_("DayJobs", DAY_JOB_HEADERS); } catch (err) { dayJobRows = []; }
  var packets = weeklyPackets(readSheet_("Timecards", TIMECARD_HEADERS), week, dayJobRows);
  var attachments = packets.files.map(function (file) {
    return Utilities.newBlob(file.csv, "text/csv", file.name);
  });
  var ptoNote = "";
  try { ptoNote = "\n\n" + sundayPtoLines(readEmployees_(), readPto_(), dutyDateInChicago(new Date())); }
  catch (err) { ptoNote = "\n\nPTO summary did not run."; }
  MailApp.sendEmail({
    to: "RobinsonElectricalLlc@gmail.com",
    subject: packets.subject,
    body: "Monday through Saturday hours for " + week.weekStart + " to " + week.weekEnd + ". Breaks are included. Travel minutes are on the next job. No wages are in these files. Provisional rows removed: " + removed + "." + ptoNote,
    attachments: attachments
  });
  return { sent: true, subject: packets.subject, removed: removed };
}

function ensureCompanySheet() {
  return ensureSpreadsheet_();
}
