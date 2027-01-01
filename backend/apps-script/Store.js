/** Private Google Sheet. Created in the company account. No wages and no GPS columns. */

function ensureSpreadsheet_() {
  var props = scriptProperties_();
  var id = props.getProperty("SPREADSHEET_ID");
  var book;
  if (id) book = SpreadsheetApp.openById(id);
  else {
    book = SpreadsheetApp.create("Robinson Electrical private records");
    props.setProperty("SPREADSHEET_ID", book.getId());
  }
  ensureTab_(book, "Timecards", TIMECARD_HEADERS);
  ensureTab_(book, "Materials", MATERIAL_HEADERS);
  ensureTab_(book, "Scopes", SCOPE_HEADERS);
  ensureTab_(book, "Pto", PTO_HEADERS);
  ensureTab_(book, "Jobs", JOB_HEADERS);
  ensureTab_(book, "Tracker", TRACKER_HEADERS);
  ensureTab_(book, "DayJobs", DAY_JOB_HEADERS);
  return book.getId();
}

function columnLetter_(index) {
  var n = index;
  var letters = "";
  while (n > 0) {
    var rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function ensureTab_(book, name, headers) {
  var sheet = book.getSheetByName(name) || book.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    return;
  }
  var width = Math.max(sheet.getLastColumn(), 1);
  var head = sheet.getRange(1, 1, 1, width).getValues()[0];
  var present = {};
  var used = 0;
  for (var i = 0; i < head.length; i++) {
    if (head[i] !== "" && head[i] != null) {
      present[String(head[i])] = true;
      used = i + 1;
    }
  }
  var missing = [];
  for (var h = 0; h < headers.length; h++) {
    if (!present[headers[h]]) missing.push(headers[h]);
  }
  if (missing.length) {
    var start = columnLetter_(used + 1);
    var end = columnLetter_(used + missing.length);
    sheet.getRange(start + "1:" + end + "1").setValues([missing]);
  }
  if (name === "Jobs") keepJobTextColumns_(sheet);
}

function keepJobTextColumns_(sheet) {
  var width = Math.max(sheet.getLastColumn(), 1);
  var head = sheet.getRange(1, 1, 1, width).getValues()[0];
  var rows = Math.max(sheet.getMaxRows(), 1);
  for (var i = 0; i < head.length; i++) {
    if (JOB_TEXT_HEADERS.indexOf(String(head[i])) === -1) continue;
    sheet.getRange(1, i + 1, rows, 1).setNumberFormat("@");
  }
}

function openTab_(name, headers) {
  var id = scriptProperties_().getProperty("SPREADSHEET_ID");
  if (!id) ensureSpreadsheet_();
  id = scriptProperties_().getProperty("SPREADSHEET_ID");
  var book = SpreadsheetApp.openById(id);
  ensureTab_(book, name, headers);
  return book.getSheetByName(name);
}

function readSheet_(name, headers) {
  var sheet = openTab_(name, headers);
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var head = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = {};
    var blank = true;
    for (var c = 0; c < head.length; c++) {
      row[head[c]] = values[r][c];
      if (values[r][c] !== "" && values[r][c] != null) blank = false;
    }
    if (!blank) rows.push(row);
  }
  return rows;
}

function appendRow_(name, headers, row) {
  var sheet = openTab_(name, headers);
  sheet.appendRow(headers.map(function (key) { return row[key] == null ? "" : row[key]; }));
}

function replaceDay_(employeeId, dutyDate, rows) {
  var existing = readSheet_("Timecards", TIMECARD_HEADERS).filter(function (row) {
    return !(row.employeeId === employeeId && String(row.dutyDate) === String(dutyDate));
  });
  var kept = cleanupProvisional(existing.concat(rows)).kept;
  var sheet = openTab_("Timecards", TIMECARD_HEADERS);
  sheet.clearContents();
  sheet.appendRow(TIMECARD_HEADERS);
  kept.forEach(function (row) { appendRow_("Timecards", TIMECARD_HEADERS, row); });
}

function cleanupSheetProvisional_() {
  var rows = readSheet_("Timecards", TIMECARD_HEADERS);
  var cleaned = cleanupProvisional(rows);
  if (!cleaned.removed) return 0;
  var sheet = openTab_("Timecards", TIMECARD_HEADERS);
  sheet.clearContents();
  sheet.appendRow(TIMECARD_HEADERS);
  cleaned.kept.forEach(function (row) { appendRow_("Timecards", TIMECARD_HEADERS, row); });
  return cleaned.removed;
}

function saveScope_(record) {
  var rows = readSheet_("Scopes", SCOPE_HEADERS).filter(function (row) {
    return row.jobId !== record.jobId;
  });
  rows.push(record);
  var sheet = openTab_("Scopes", SCOPE_HEADERS);
  sheet.clearContents();
  sheet.appendRow(SCOPE_HEADERS);
  rows.forEach(function (row) { appendRow_("Scopes", SCOPE_HEADERS, row); });
}

function readPto_() {
  return collapsePtoRows(readSheet_("Pto", PTO_HEADERS));
}

function savePto_(rows) {
  var clean = collapsePtoRows(rows);
  saveRows_("Pto", PTO_HEADERS, clean);
  var sheet = openTab_("Pto", PTO_HEADERS);
  var width = Math.max(sheet.getLastColumn(), 1);
  var head = sheet.getRange(1, 1, 1, width).getValues()[0];
  for (var i = 0; i < head.length; i++) {
    if (String(head[i]) !== "date") continue;
    sheet.getRange(1, i + 1, Math.max(sheet.getMaxRows(), 1), 1).setNumberFormat("@");
  }
}

function saveRows_(name, headers, rows) {
  var sheet = openTab_(name, headers);
  // One write for the whole tab instead of one appendRow per row: fast, and never half-written.
  var values = [headers.slice()];
  (rows || []).forEach(function (row) {
    values.push(headers.map(function (key) { return row[key] == null ? "" : row[key]; }));
  });
  sheet.clearContents();
  sheet.getRange(1, 1, values.length, headers.length).setValues(values);
}

function saveJobs_(rows) {
  saveRows_("Jobs", JOB_HEADERS, rows);
  keepJobTextColumns_(openTab_("Jobs", JOB_HEADERS));
}

function readTracker_() {
  return readSheet_("Tracker", TRACKER_HEADERS);
}

function saveTracker_(rows) {
  saveRows_("Tracker", TRACKER_HEADERS, rows);
}

function readEmployees_() {
  var raw = scriptProperties_().getProperty("EMPLOYEE_DIRECTORY") || "[]";
  try { return JSON.parse(raw); } catch (err) { return []; }
}

function writeEmployees_(directory) {
  var stored = (directory || []).map(persistableEmployee);
  scriptProperties_().setProperty("EMPLOYEE_DIRECTORY", JSON.stringify(stored));
}

/** Replace one person's job-address rows for one day. Other people and other days stay as they were. */
function replaceDayJobs_(employeeId, dutyDate, rows) {
  var day = String(dutyDate || "").slice(0, 10);
  var kept = readSheet_("DayJobs", DAY_JOB_HEADERS).filter(function (row) {
    var rowDay = row.dutyDate instanceof Date ? Utilities.formatDate(row.dutyDate, "America/Chicago", "yyyy-MM-dd") : String(row.dutyDate || "").slice(0, 10);
    return !(row.employeeId === employeeId && rowDay === day);
  });
  // Plain text dates, set before the write so the sheet never turns them into Date cells.
  var sheet = openTab_("DayJobs", DAY_JOB_HEADERS);
  sheet.getRange(1, 3, Math.max(sheet.getMaxRows(), 1), 1).setNumberFormat("@");
  kept = kept.map(function (row) {
    var copy = {};
    Object.keys(row).forEach(function (key) { copy[key] = row[key]; });
    if (copy.dutyDate instanceof Date) copy.dutyDate = Utilities.formatDate(copy.dutyDate, "America/Chicago", "yyyy-MM-dd");
    return copy;
  });
  saveRows_("DayJobs", DAY_JOB_HEADERS, kept.concat(rows || []));
}
