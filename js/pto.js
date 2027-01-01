/** Vacation PTO for one employee. Paid holidays are a separate hour total.
 * Allowance and the anniversary live on that employee's record. A missing
 * policy is not filled in from anyone else's dates. */

import { createId } from "./ids.js";

export const DAY_HOURS = 8;
export const DEFAULT_ALLOWANCE_HOURS = 120;
export const DEFAULT_HOLIDAY_HOURS = 56;
export const DEFAULT_RENEWAL_DATE = "2025-10-27";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatPtoDay(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!match) return "";
  return MONTHS[Number(match[2]) - 1] + " " + Number(match[3]) + ", " + match[1];
}

export function unsetPtoPolicy() {
  return {
    configured: false,
    allowanceHours: null,
    holidayHours: null,
    dayHours: DAY_HOURS,
    renewalDate: "",
    renewalDateSet: false,
    renewalPlaceholder: "PTO not set up yet, ask Joe"
  };
}

export function defaultPtoPolicy() {
  return unsetPtoPolicy();
}

export function normalizePolicy(raw) {
  if (!raw || raw.configured === false) return unsetPtoPolicy();
  const allowance = Number(raw.allowanceHours);
  const holidays = Number(raw.holidayHours);
  const renewal = String(raw.renewalDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renewal) || !Number.isFinite(allowance) || allowance <= 0) return unsetPtoPolicy();
  return {
    configured: true,
    allowanceHours: allowance,
    holidayHours: Number.isFinite(holidays) && holidays >= 0 ? holidays : 0,
    dayHours: DAY_HOURS,
    renewalDate: renewal,
    renewalDateSet: true,
    renewalPlaceholder: ""
  };
}

export function forgetEmployeeSession(state) {
  const next = state ? Object.assign({}, state) : {};
  next.entries = [];
  next.confirmations = [];
  next.queue = [];
  next.audit = [];
  next.ptoRequests = [];
  next.ptoPolicy = unsetPtoPolicy();
  return next;
}

export function ptoYearWindow(renewalDate, asOf) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renewalDate || "") || !/^\d{4}-\d{2}-\d{2}$/.test(asOf || "")) return null;
  if (asOf < renewalDate) return null;
  const monthDay = renewalDate.slice(5);
  let year = Number(asOf.slice(0, 4));
  let start = year + "-" + monthDay;
  if (start > asOf) start = (year - 1) + "-" + monthDay;
  if (start < renewalDate) start = renewalDate;
  return { start, end: addYear(start) };
}

function addYear(dutyDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dutyDate || "");
  if (!match) return "";
  const dt = new Date(Date.UTC(Number(match[1]) + 1, Number(match[2]) - 1, Number(match[3])));
  return dt.toISOString().slice(0, 10);
}

export function activeHours(requests, window, kind = "vacation") {
  const wanted = kind === "holiday" ? "holiday" : "vacation";
  return (requests || []).reduce((sum, row) => {
    if (!row || row.status === "cancelled" || row.status === "pending" || row.status === "denied") return sum;
    const rowKind = row.kind === "holiday" ? "holiday" : "vacation";
    if (rowKind !== wanted) return sum;
    if (window && (row.date < window.start || row.date >= window.end)) return sum;
    const hours = Number(row.hours);
    return sum + (Number.isFinite(hours) ? hours : 0);
  }, 0);
}

export function calendarFailureText(reason) {
  if (reason === "calendar-id-missing") return "Approved, but it is not on Joe's calendar yet. In Apps Script, set JOB_CALENDAR_ID to josephrobinson2003@gmail.com (or the Calendar ID from that calendar's settings).";
  if (reason === "calendar-not-shared") return "Approved, but the company account cannot edit Joe's calendar. Share josephrobinson2003@gmail.com with RobinsonElectricalLlc@gmail.com and choose Make changes to events.";
  if (reason === "calendar-not-configured") return "Approved, but the calendar write is not set up on the server.";
  return "";
}

export function summarizePto(requests, policy, asOf) {
  const rules = normalizePolicy(policy);
  const window = rules.configured ? ptoYearWindow(rules.renewalDate, asOf) : null;
  const used = window ? activeHours(requests, window, "vacation") : null;
  const holidayUsed = window ? activeHours(requests, window, "holiday") : null;
  const remaining = used == null ? null : Math.round((rules.allowanceHours - used) * 100) / 100;
  const holidayRemaining = holidayUsed == null ? null : Math.round((rules.holidayHours - holidayUsed) * 100) / 100;
  return {
    configured: rules.configured,
    allowanceHours: rules.allowanceHours,
    allowanceDays: rules.configured ? rules.allowanceHours / DAY_HOURS : null,
    holidayHours: rules.holidayHours,
    holidayUsedHours: holidayUsed,
    holidayRemainingHours: holidayRemaining,
    dayHours: DAY_HOURS,
    renewalDate: rules.renewalDate,
    renewalDateSet: rules.renewalDateSet,
    renewalPlaceholder: rules.renewalPlaceholder,
    yearStart: window ? window.start : "",
    yearEnd: window ? window.end : "",
    usedHours: used,
    remainingHours: remaining,
    remainingDays: remaining == null ? null : Math.round((remaining / DAY_HOURS) * 100) / 100
  };
}

export function validHours(hours) {
  const value = Number(hours);
  if (!Number.isFinite(value) || value < 0.5 || value > DAY_HOURS) return false;
  return Math.round(value * 2) === value * 2;
}

export function normalizePtoDate(value) {
  if (value == null || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(parsed);
  }
  return "";
}

export function ptoGroupKey(row) {
  return String((row && row.groupId) || (row && row.requestId) || "");
}

function addPtoDay(iso, days) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!match) return "";
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return dt.toISOString().slice(0, 10);
}

function ptoWeekday(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!match) return -1;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
}

/** Dates in the range. Skip Saturday and Sunday when skipWeekends is true. */
export function ptoRangeDays(start, end, skipWeekends) {
  const from = normalizePtoDate(start);
  const to = normalizePtoDate(end);
  if (!from || !to || to < from) return [];
  const days = [];
  let cursor = from;
  while (cursor && cursor <= to && days.length < 60) {
    const weekday = ptoWeekday(cursor);
    if (!skipWeekends || (weekday !== 0 && weekday !== 6)) days.push(cursor);
    cursor = addPtoDay(cursor, 1);
  }
  return days;
}

export function schedulePtoRange(requests, input, today) {
  const hours = Number(input && input.hours);
  const kind = input && input.kind === "holiday" ? "holiday" : "vacation";
  const skip = !input || input.skipWeekends !== false;
  const dates = ptoRangeDays(input && input.start, input && input.end, skip);
  if (!dates.length) return { ok: false, reason: "date-required", requests };
  if (dates[0] < today) return { ok: false, reason: "past-date", requests };
  if (!validHours(hours)) return { ok: false, reason: "hours", requests };
  const groupId = (input && input.groupId) || createId("grp");
  let rows = (requests || []).slice();
  const made = [];
  for (const date of dates) {
    const result = schedulePtoRequest(rows, { date, hours, kind, groupId }, today);
    if (!result.ok) return { ok: false, reason: result.reason, requests };
    rows = result.requests;
    made.push(result.request);
  }
  return { ok: true, requests: rows, requestsMade: made, groupId };
}

export function groupPtoBlocks(requests) {
  const groups = [];
  const index = {};
  (requests || []).forEach((row) => {
    if (!row || row.status === "cancelled") return;
    const key = ptoGroupKey(row);
    if (index[key] == null) {
      index[key] = groups.length;
      groups.push({ groupId: key, rows: [] });
    }
    groups[index[key]].rows.push(row);
  });
  groups.forEach((group) => group.rows.sort((a, b) => String(a.date).localeCompare(String(b.date))));
  return groups;
}

export function schedulePtoRequest(requests, input, today) {
  const date = String((input && input.date) || "");
  const hours = Number(input && input.hours);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, reason: "date-required", requests };
  if (date < today) return { ok: false, reason: "past-date", requests };
  if (!validHours(hours)) return { ok: false, reason: "hours", requests };
  const rows = (requests || []).slice();
  const clash = rows.some((row) => row && row.status !== "cancelled" && row.status !== "denied" && normalizePtoDate(row.date) === date);
  if (clash) return { ok: false, reason: "already-scheduled", requests: rows };
  const request = {
    requestId: (input && input.requestId) || createId("pto"),
    date,
    hours,
    status: "pending",
    kind: input && input.kind === "holiday" ? "holiday" : "vacation",
    syncStatus: "saved-on-phone",
    calendarEventId: "",
    createdAt: (input && input.createdAt) || new Date().toISOString(),
    cancelledAt: "",
    groupId: (input && input.groupId) || ""
  };
  if (!request.groupId) request.groupId = request.requestId;
  rows.push(request);
  return { ok: true, requests: rows, request };
}

export function cancelPtoRequest(requests, requestId, today, groupId) {
  const rows = (requests || []).map((row) => Object.assign({}, row));
  const seed = rows.find((row) => row.requestId === requestId) || rows.find((row) => groupId && ptoGroupKey(row) === groupId);
  if (!seed) return { ok: false, reason: "not-found", requests };
  const key = groupId || ptoGroupKey(seed);
  let cancelled = null;
  rows.forEach((row) => {
    if (ptoGroupKey(row) !== key || row.status === "cancelled" || row.status === "denied") return;
    if (normalizePtoDate(row.date) < today) return;
    row.status = "cancelled";
    row.cancelledAt = new Date().toISOString();
    row.syncStatus = "saved-on-phone";
    cancelled = row;
  });
  if (!cancelled) return { ok: false, reason: "past-date", requests };
  return { ok: true, requests: rows, request: cancelled, groupId: key };
}

/** Owner screens stay available when the viewer has no PTO allowance of their own. */
export function ptoScreenPlan(configured, canApprove) {
  const own = configured === true;
  const owner = canApprove === true;
  return {
    showWarning: !own && !owner,
    showOwnerCards: owner,
    showOwnBalance: own,
    showNoAllowance: !own && owner
  };
}

export function mergePtoRequests(local, remote) {
  const pending = (local || []).filter((row) => row && row.syncStatus !== "uploaded");
  const remoteIds = new Set((remote || []).map((row) => row.requestId));
  const kept = pending.filter((row) => !remoteIds.has(row.requestId));
  const synced = (remote || []).map((row) => Object.assign({}, row, { syncStatus: "uploaded" }));
  return synced.concat(kept);
}
