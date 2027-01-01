import { unconfiguredBackend } from "./backend.js";
import { APP_VERSION_CODE, APP_VERSION_NAME, openUpdateUrl, updateOffer } from "./app-update.js";
import { TRACKER_CATEGORIES, clientChoices, itemsForJob, trackerJobs } from "./job-tracker.js";
import { clearDeviceToken, materialPayload, postBackend, readDeviceConfig, saveDeviceConfig } from "./device-config.js";
import { readableLines, toCsv, buildEmployeeExport } from "./export-contract.js";
import { jobIdForLabel } from "./ids.js";
import { groupJobsByContractor, jobDetailNote, jobsForMaterials, loadJobBook, mergeServerJobs, rememberJob, saveJobBook, serverFailure, telHref } from "./jobs.js";
import { photoManifest, planPhoto, uploadPhoto, STAGES } from "./job-photos.js";
import { contractorFolderForClient, jobFolderName } from "./photo-paths.js";
import { photoServiceStatus } from "./photo-backend.js";
import { armTracking, geofenceCapabilities, getNativeGeofence, requestNativeLocation, suggestJobFromFix } from "./native-bridge.js";
import { addressPinsFromServer, combinePins } from "./geofence-policy.js";
import { resolveTheme, themeBanner, themeDecor, themeGreeting, themeRing, PREVIEW_IDS, previewLabel } from "./holiday-theme.js";
import { calendarFailureText, cancelPtoRequest, forgetEmployeeSession, formatPtoDay, groupPtoBlocks, mergePtoRequests, normalizePolicy, normalizePtoDate, ptoScreenPlan, schedulePtoRange, schedulePtoRequest, summarizePto } from "./pto.js";
import { markPrivacyNoticeRead, privacyNoticeSeen, privacyParagraphs } from "./privacy-notice.js";
import { createWebSecureStore } from "./secure-store.js";
import { createBrowserBlobStore, createBrowserStore } from "./storage.js";
import { flushQueue } from "./sync-queue.js";
import { loadingHtml, safeSection } from "./loading.js";
import { createJobCache, createPrefetcher, signatureOf } from "./job-cache.js";
import { openJobFile } from "./file-viewer.js";
import { loadProposalTasks, proposalTasksHtml } from "./proposal-tasks.js";
import { sendMany, shrinkPhoto, summarizeFailures } from "./photo-upload.js";
import { applyResults, handOff, queueStatusText, uploaderFromCapacitor } from "./background-upload.js";
import { filesFromPick, pickerFromCapacitor, pickProblemText } from "./photo-picker.js";
import { THUMB_BATCH, chunkIds, createPhotoViewer, dataUrl, describeRemote, photoSectionHtml, tileInnerHtml } from "./photo-view.js";
import {
  acceptSuggestion, acknowledgePrivacy, applyGeofenceEvent, confirmDay, confirmDidNotWork,
  confirmJob, deletePin, editEntry, emptyState, manualStart, rejectSuggestion, reviewDay,
  savePin, setEmployeeName, setJobDraft, setLocationOptIn, stopInterval, switchOrInsert,
  dayJobsFor, setDayJobs, dayJobsPayload, dayJobsTotal
} from "./timecard-model.js";
import { formatChicagoDay, formatChicagoLabel, dutyDateOf, reportWeek, chicagoParts, elapsedMinutes, chicagoWallToUtc, weekdayOfDutyDate } from "./chicago-time.js";
import { billableMinutes } from "./pay-rules.js";
import { trackingLabel } from "./tracking-status.js";

const secure = createWebSecureStore();
let state = emptyState();
let jobs = { jobs: [] };
let tracking = null;
let suggestion = null;
let photoMessage = "";
/** The Rough-In / Pre / Trim / Finished choice for the job screen, kept across redraws so a background refresh cannot reset it to Pre. */
let jobPhotoStage = "";
// Photo sections: which stages are open (kept across redraws), the previews fetched so far, and the viewer.
const photoOpen = new Set();
const photoThumbs = new Map();
const photoThumbBusy = new Set();
const photoLarge = new Map();
let photoViewer = null;
let photoSectionsWired = false;
/** What the last pick did, shown under the picker on the job screen. kind: "" | "ok" | "warn" | "busy". */
let jobPhotoStatus = { text: "", kind: "" };
let jobPhotoBusy = false;
let timeMessage = "";
let scopeView = null;
let scopeMessage = "";
/** Jobs with a File away or Restore call in flight, and the last error per job, shown right on the row. */
const filingJobs = new Set();
/** Jobs filed on tap whose server call has not answered yet. A list refresh must not bring them back. */
const optimisticFiled = new Set();
function keepOptimisticFiled() {
  if (!optimisticFiled.size) return;
  ((jobs && jobs.jobs) || []).forEach((job) => { if (job && optimisticFiled.has(job.jobId)) job.status = "filed"; });
}
const fileErrors = {};
let jobMessage = "";
let canEditJobs = false;
let serverJobIds = null;
let openJobId = "";
let scopeSeq = 0;
let jobDetail = null;
let fileOpenNote = { id: "", text: "" };
let fileOpenBusy = "";
/** The tasks-only proposal screen: { file, jobId, result }. Null when the job screen itself is showing. */
let proposalView = null;
let proposalHistoryPushed = false;
let proposalSeq = 0;
/** Where to return when the full-screen job view closes: open contractor groups, scroll, and the job that was open. */
let jobReturn = { groups: [], scrollY: 0, jobId: "" };
let jobHistoryPushed = false;
/** Startup: nothing is drawn until the phone's copy and the server's jobs are read, so show the loading ring first. */
let appStarting = true;
let jobsLoading = true;
/** Stale-while-revalidate: true while a saved copy is on screen and the server is being asked again. */
let jobsUpdating = false;
let listSignature = "";
let jobsListChanged = false;
const inflightDetail = new Map();
const detailStamps = new Map();
let allStamp = 0;
let prefetcher = null;
let prefetchWired = false;
const REVALIDATE_AFTER_MS = 15000;
let ptoInitialLoading = false;
let tcInitialLoading = true;
let materialsInitialLoading = true;
let scheduleView = { matched: [], flagged: [], reason: "" };
let scheduleLoaded = false;
let ptoMessage = "";
let ptoPending = [];
let ptoRoster = [];
let ptoOwnLog = null;
let ownPtoMessage = "";
let ownPtoBusy = false;
let dayJobDate = "";
let dayJobMessage = "";
let canApprovePto = false;
let ptoMonth = "";
let ptoQuiet = false;
let signedOutMessage = "";
let privacyOpen = false;
let serverHealthy = false;
let photosConnected = false;
let serverOpen = false;
let themeOverride = "";
let logoTaps = 0;
let moreOpen = false;
let confirmOutOpen = false;
let jobPickerOpen = false;
let punchFlash = "";
let punchBusy = false;
let pickerNote = "Pick the job, then punch in.";
let blobStore = null;
let bookStore = null;

function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

function $(id) { return document.getElementById(id); }
/** A time label that never throws on a missing or bad date from storage or the server. */
function safeLabel(value) {
  try { return value ? formatChicagoLabel(value) : "time unknown"; } catch { return "time unknown"; }
}
const NO_ELEMENT = { addEventListener() {}, removeEventListener() {}, value: "", files: [] };
/** For event wiring after a draw: a missing element is skipped, never a crash that blanks every tab. */
function $on(id) { return $(id) || NO_ELEMENT; }

/* ---- Errors are kept and shown, never swallowed into a blank screen. ---- */
let lastAppError = "";
function errorText(err) {
  const text = String((err && (err.message || err.reason)) || err || "unknown error");
  const where = err && err.stack ? String(err.stack).split("\n").slice(1, 2).join("").trim().replace(/^at\s+/, "").replace(/https?:\/\/[^/]+\//, "") : "";
  return (text + (where ? " (" + where + ")" : "")).slice(0, 240);
}
let appToastTimer = null;
function ensureAppChrome() {
  if (typeof document === "undefined" || !document.body) return;
  if (!document.getElementById("re_chrome_style")) {
    const style = document.createElement("style");
    style.id = "re_chrome_style";
    style.textContent = [
      "#app_version_tag{position:fixed;right:6px;bottom:4px;font-size:11px;color:#8a8a8a;opacity:.85;z-index:9998;pointer-events:none;font-family:inherit}",
      "#app_toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);max-width:92vw;padding:10px 14px;border-radius:10px;font-size:15px;z-index:9999;box-shadow:0 4px 14px rgba(0,0,0,.25);background:#222;color:#fff;display:flex;gap:8px;align-items:center}",
      "#app_toast.ok{background:#1f6f3a}#app_toast.error{background:#a32020}#app_toast[hidden]{display:none}",
      ".re-spin{display:inline-block;width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:re-spin .8s linear infinite;vertical-align:-2px}",
      "@keyframes re-spin{to{transform:rotate(360deg)}}",
      ".job-row.re-leaving{transition:opacity .28s ease,transform .28s ease;opacity:0;transform:translateX(24px)}",
      ".re-row-error{color:#c62828;font-size:13px;margin:4px 0 8px;flex-basis:100%}",
      ".dayjob-row{display:grid;grid-template-columns:1fr 5.2em auto;gap:6px;align-items:center;margin:6px 0}",
      ".dayjob-row .t{margin:0}.own-pto-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}",
      ".own-pto-stats div{border:1px solid rgba(128,128,128,.35);border-radius:8px;padding:8px}.own-pto-stats b{display:block;font-size:20px}"
    ].join("\n");
    document.head.appendChild(style);
  }
  if (!document.getElementById("app_version_tag")) {
    const tag = document.createElement("div");
    tag.id = "app_version_tag";
    tag.textContent = "v" + APP_VERSION_NAME;
    document.body.appendChild(tag);
  }
}

function showAppToast(text, kind) {
  ensureAppChrome();
  let box = document.getElementById("app_toast");
  if (!box) {
    box = document.createElement("div");
    box.id = "app_toast";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    document.body.appendChild(box);
  }
  box.className = kind || "";
  box.innerHTML = (kind === "busy" ? '<span class="re-spin" aria-hidden="true"></span>' : "") + "<span>" + esc(text) + "</span>";
  box.hidden = false;
  if (appToastTimer) clearTimeout(appToastTimer);
  appToastTimer = kind === "busy" ? null : setTimeout(hideAppToast, kind === "error" ? 8000 : 4000);
}

function hideAppToast() {
  const box = typeof document !== "undefined" && document.getElementById("app_toast");
  if (box) box.hidden = true;
}

function reportError(where, err) {
  lastAppError = where + ": " + errorText(err);
  try { localStorage.setItem("re_last_error", JSON.stringify({ at: new Date().toISOString(), where, text: errorText(err) })); } catch { /* storage full */ }
  try { console.error("[crew] " + lastAppError); } catch { /* no console */ }
}
let sectionFaultForTest = "";
/** Tests only: make one section fail on purpose to prove the others still draw. */
export function setSectionFaultForTest(label) { sectionFaultForTest = String(label || ""); }
function guardHtml(label, build) {
  try {
    if (sectionFaultForTest && sectionFaultForTest === label) throw new Error("test fault in " + label);
    return build();
  }
  catch (err) {
    reportError(label, err);
    return '<section class="card"><h2>' + esc(label) + '</h2><p class="warn">This part could not open: ' + esc(errorText(err)) + '. The other tabs still work.</p><div class="actions"><button type="button" class="btn secondary" data-app-reload="1">Try again</button></div></section>';
  }
}
function guardStep(label, fn) {
  try { return fn(); } catch (err) { reportError(label, err); return undefined; }
}

/** A saved state from any older version, or a half-written one, becomes a complete state: missing or wrong-typed fields get their defaults. */
export function normalizeLoadedState(loaded) {
  const base = emptyState();
  if (!loaded || typeof loaded !== "object" || Array.isArray(loaded)) return base;
  const out = Object.assign({}, base, loaded);
  Object.keys(base).forEach((key) => {
    const want = base[key];
    if (Array.isArray(want) && !Array.isArray(out[key])) out[key] = want;
    else if (want && typeof want === "object" && !Array.isArray(want) && (!out[key] || typeof out[key] !== "object" || Array.isArray(out[key]))) out[key] = want;
  });
  return out;
}

export async function startCrewApp() {
  // Warm-up: the health call goes out first so the server container is awake before the jobs call needs it.
  const healthWarm = refreshServerHealth();
  bookStore = createBrowserStore();
  blobStore = createBrowserBlobStore();
  let loaded = null;
  try { loaded = await bookStore.load(); } catch (err) { reportError("load", err); }
  state = normalizeLoadedState(loaded);
  // Leftovers from older versions or a half-finished photo batch must not stop the app from opening.
  state.photos = Array.isArray(state.photos) ? state.photos.filter((photo) => photo && typeof photo === "object" && photo.photoId) : [];
  state.ptoRequests = Array.isArray(state.ptoRequests) ? state.ptoRequests : [];
  if (!state.employeeId) state = setEmployeeName(state, "").state;
  if (!state.employeeName) {
    try {
      const prior = localStorage.getItem("re_employee_name") || "";
      if (prior) state = setEmployeeName(state, prior).state;
    } catch { /* keep blank */ }
  }
  jobs = guardStep("job book", () => loadJobBook()) || jobs;
  guardStep("saved jobs", () => applyCachedJobList());
  guardStep("prefetch", () => wirePrefetch());
  guardStep("photo sections", () => wirePhotoSections());
  try { privacyOpen = !privacyNoticeSeen(localStorage); } catch { privacyOpen = true; }
  try { draw(); restoreTab(); } catch { /* the loading ring in the page stays until the first good draw */ }
  try { await Promise.all([healthWarm.catch(() => {}), refreshSharedJobs(), checkAppUpdate()]); } catch (err) { reportError("jobs", err); }
  appStarting = false;
  jobsLoading = false;
  jobsUpdating = false;
  tcInitialLoading = false;
  materialsInitialLoading = false;
  try { draw(); restoreTab(); } catch { /* the full draw below runs again */ }
  try {
    const flushed = await flushQueue(state, unconfiguredBackend());
    if (flushed && flushed.state) state = flushed.state;
  } catch (err) { reportError("queue", err); }
  try {
    tracking = await geofenceCapabilities();
  } catch {
    tracking = null;
  }
  try {
    await drainNativeEvents();
  } catch { /* saved native events can wait for the next launch */ }
  draw();
  guardStep("theme", () => paintHoliday(themeOverride));
  setInterval(() => guardStep("clock", () => paintClock()), 1000);
  const logo = document.getElementById("logo_wrap");
  if (logo) logo.addEventListener("click", () => {
    logoTaps += 1;
    if (logoTaps < 5) return;
    logoTaps = 0;
    openHolidayPreview();
  });
  guardStep("materials", () => wireMaterials());
  guardStep("background uploads", () => { syncUploaderAuth(); pollNative(true).catch((err) => reportError("uploader", err)); });
  window.RobinsonBackend = {
    submitMaterial(list) {
      const config = readDeviceConfig(localStorage);
      if (!config.configured) return Promise.resolve({ ok: false, reason: "not-configured" });
      const savedJob = (list && (list.jobId || (list.address ? jobIdForLabel(list.address) : ""))) || "";
      invalidateJob(savedJob);
      return callBackend("/api/materials", materialPayload(list)).then((result) => { invalidateJob(savedJob); return result; });
    },
    fetchCatalog() {
      const config = readDeviceConfig(localStorage);
      if (!config.configured) return Promise.resolve(null);
      return callBackend("/api/catalog", {}).then((result) => (result && result.data && result.data.catalog) || null);
    }
  };
  if (window.RobinsonMaterials && window.RobinsonMaterials.refreshCatalog) window.RobinsonMaterials.refreshCatalog().catch(() => {});
  window.RobinsonJobs = {
    idFor: jobIdForLabel,
    list() { return jobsForMaterials(jobs, serverJobIds); },
    remember(label) {
      const result = rememberJob(jobs, label);
      jobs = result.book;
      saveJobBook(jobs);
      fillJobList();
      return result.job;
    }
  };
}

function fillJobList() {
  const matLoading = $("materials_loading");
  if (matLoading) {
    const waiting = materialsInitialLoading && jobsForMaterials(jobs, serverJobIds).length === 0;
    matLoading.innerHTML = waiting ? loadingHtml({ inline: true, size: 28, label: "Loading jobs…" }) : "";
  }
  const list = $("shared_jobs");
  const visible = (jobs.jobs || []).filter((job) => job.status !== "archived");
  if (list) list.innerHTML = visible.map((job) => '<option value="' + esc(job.jobLabel) + '"></option>').join("");
  const choices = jobsForMaterials(jobs, serverJobIds);
  const pick = $("h_job_pick");
  if (pick) {
    const previous = pick.value;
    pick.innerHTML = '<option value="">Or pick a listed job</option>' + choices.map((job) => {
      const extra = job.client ? " — " + job.client : "";
      return '<option value="' + esc(job.jobId) + '" data-address="' + esc(job.jobLabel) + '" data-client="' + esc(job.client || "") + '">' + esc(job.jobLabel + extra) + "</option>";
    }).join("");
    if (previous) pick.value = previous;
  }
  const contractor = $("h_contractor");
  if (contractor) {
    const previous = contractor.value;
    const names = [];
    choices.forEach((job) => {
      const name = String(job.client || "").trim();
      if (name && names.indexOf(name) === -1) names.push(name);
    });
    names.sort((a, b) => a.localeCompare(b));
    contractor.innerHTML = '<option value="">Contractor, if you know it</option>' + names.map((name) => '<option value="' + esc(name) + '">' + esc(name) + "</option>").join("");
    if (previous) contractor.value = previous;
  }
}

function wireMaterials() {
  fillJobList();
}

async function refreshSharedJobs() {
  const config = readDeviceConfig(localStorage);
  if (!config.configured) return false;
  try {
    const remote = await callBackend("/api/jobs", { includeProposals: true, includeArchived: true });
    if (!remote.ok || !remote.data || !Array.isArray(remote.data.jobs)) { jobsUpdating = false; clearUpdatingHints(); return false; }
    const signature = signatureOf(remote.data);
    const unchanged = !!listSignature && signature === listSignature;
    listSignature = signature;
    jobsListChanged = !unchanged;
    try { jobCache().putList(remote.data); } catch { /* the phone copy is only a speed-up */ }
    jobsUpdating = false;
    if (unchanged) { clearUpdatingHints(); return true; }
    serverJobIds = remote.data.jobs.filter((job) => job.status !== "filed" && job.status !== "proposal" && job.status !== "archived").map((job) => job.jobId);
    canEditJobs = remote.data.canEdit === true;
    jobs = mergeServerJobs(jobs, remote.data.jobs);
    keepOptimisticFiled();
    saveJobBook(jobs);
    fillJobList();
    return true;
  } catch {
    jobsUpdating = false;
    clearUpdatingHints();
    return false;
  }
}

/** The phone's per-user cache. It does nothing until a server address and token are saved. */
function jobCache() {
  const config = readDeviceConfig(localStorage);
  return createJobCache(localStorage, config.configured ? config.token : "");
}

function applyCachedJobList() {
  try {
    const cache = jobCache();
    if (!cache.enabled) return;
    cache.pruneOtherUsers();
    const entry = cache.getList();
    if (!entry || !entry.data || !Array.isArray(entry.data.jobs)) return;
    serverJobIds = entry.data.jobs.filter((job) => job.status !== "filed" && job.status !== "proposal" && job.status !== "archived").map((job) => job.jobId);
    canEditJobs = entry.data.canEdit === true;
    jobs = mergeServerJobs(jobs, entry.data.jobs);
    listSignature = signatureOf(entry.data);
    jobsUpdating = true;
  } catch { /* no saved copy: the server answer fills the list */ }
}

function updatingHintHtml() {
  return '<p class="updating-hint" data-updating="1" role="status">Updating…</p>';
}

function clearUpdatingHints() {
  try { document.querySelectorAll("[data-updating]").forEach((node) => node.remove()); } catch { /* nothing drawn */ }
}

function detailStamp(jobId) {
  return allStamp + ":" + (detailStamps.get(jobId) || 0);
}

/** A change on this phone (upload, filing, list save): forget that job's saved screen, and ignore any answer already on its way. */
function invalidateJob(jobId) {
  if (!jobId) { invalidateAllJobs(); return; }
  detailStamps.set(jobId, (detailStamps.get(jobId) || 0) + 1);
  try { jobCache().dropDetail(jobId); } catch { /* nothing saved */ }
}

function invalidateAllJobs() {
  allStamp += 1;
  listSignature = "";
  try { const cache = jobCache(); cache.dropAllDetails(); cache.dropList(); } catch { /* nothing saved */ }
}

/** One server call per job at a time: a prefetch and a tap on the same job share it. */
function fetchJobDetail(jobId) {
  if (inflightDetail.has(jobId)) return inflightDetail.get(jobId);
  const request = callBackend("/api/jobs/detail", { jobId });
  inflightDetail.set(jobId, request);
  const clear = () => { if (inflightDetail.get(jobId) === request) inflightDetail.delete(jobId); };
  request.then(clear, clear);
  return request;
}

async function prefetchJobDetail(jobId) {
  const cache = jobCache();
  if (!cache.enabled || cache.isFresh(jobId)) return;
  const stamp = detailStamp(jobId);
  const remote = await fetchJobDetail(jobId);
  if (!remote || remote.signedOut) return;
  const data = remote.data;
  if (data && data.ok === true && detailStamp(jobId) === stamp) jobCache().putDetail(jobId, data);
}

function queuePrefetch(ids) {
  if (!readDeviceConfig(localStorage).configured) return;
  if (!prefetcher) prefetcher = createPrefetcher(3, prefetchJobDetail);
  prefetcher.add(ids);
}

/** Open a contractor and its jobs load in the background (3 at a time). Touching a job row loads that one right away. */
function wirePrefetch() {
  if (prefetchWired || typeof document === "undefined") return;
  prefetchWired = true;
  document.addEventListener("toggle", (event) => {
    const node = event.target;
    if (!node || !node.matches || !node.matches("details[data-group]") || !node.open) return;
    const ids = Array.from(node.children)
      .filter((child) => child.matches && child.matches("[data-scope-job]"))
      .map((child) => child.getAttribute("data-scope-job"))
      .slice(0, 15);
    if (ids.length) queuePrefetch(ids);
  }, true);
  const early = (event) => {
    const row = event.target && event.target.closest ? event.target.closest("[data-scope-job]") : null;
    if (row) queuePrefetch([row.getAttribute("data-scope-job")]);
  };
  document.addEventListener("touchstart", early, { capture: true, passive: true });
  document.addEventListener("pointerdown", early, { capture: true, passive: true });
}

async function persist() {
  await bookStore.save(state);
}

function statusWord(status) {
  if (status === "uploaded") return "Uploaded";
  if (status === "pending-upload") return "Pending upload";
  if (status === "failed") return "Failed — still on this phone";
  return "Saved on this phone";
}

function openClockEntry() {
  const entry = (state.entries || []).find((item) => {
    const row = item.revisions[item.revisions.length - 1];
    return row.status === "recorded" && !row.end;
  });
  if (!entry) return null;
  return { entry, row: entry.revisions[entry.revisions.length - 1] };
}

function shortChicagoDay(dutyDate) {
  const parsed = chicagoWallToUtc(dutyDate, "12:00");
  if (!parsed.ok) return dutyDate;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    weekday: "short",
    month: "short",
    day: "numeric"
  }).format(parsed.date);
}

function plainTime(iso) {
  if (!iso) return "—";
  const p = chicagoParts(iso);
  let hour = Number(p.hour);
  const suffix = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  return hour + ":" + p.minute + " " + suffix;
}

function formatHours(mins) {
  const total = Math.max(0, Math.round(mins));
  return Math.floor(total / 60) + "h " + String(total % 60).padStart(2, "0") + "m";
}

function statusSentence(open) {
  if (!open) return "You're off the clock";
  const since = plainTime(open.row.start);
  if (open.row.kind === "break") return "You're on a paid break since " + since;
  return "You're clocked in at " + (open.row.jobLabel || "the job") + " since " + since;
}

function rowPaidMinutes(item, now) {
  const row = item.row;
  if (row.status !== "recorded" || !row.start) return 0;
  const end = row.end || now.toISOString();
  const elapsed = elapsedMinutes(row.start, end);
  if (elapsed == null) return 0;
  const travel = row.kind === "work" && row.end && item.travel ? (item.travel.travelMinutes || 0) : 0;
  return billableMinutes({ kind: row.kind, elapsedMinutes: elapsed, travelMinutes: travel });
}

function punchRows(review, now) {
  const items = review.visits.concat(review.breaks).slice().sort((a, b) => new Date(a.row.start || 0) - new Date(b.row.start || 0));
  if (!items.length) return "<p>No punches yet today.</p>";
  return items.map((item, index) => {
    const row = item.row;
    const last = index === items.length - 1;
    const fresh = last && punchFlash ? " fresh" : "";
    const suggested = row.status === "suggested";
    const stamp = row.kind === "break" ? "BREAK" : (row.end ? "OUT" : "IN");
    const stampClass = row.end || row.kind === "break" ? "ink-stamp out" : "ink-stamp";
    const when = row.kind === "break"
      ? plainTime(row.start) + " to " + (row.end ? plainTime(row.end) : "now")
      : "IN " + plainTime(row.start) + " · OUT " + (row.end ? plainTime(row.end) : "—");
    const note = row.kind === "work" && !suggested
      ? '<label class="f">Work note, optional</label><input class="t" maxlength="200" data-note="' + esc(item.entry.entryId) + '" value="' + esc(row.workNote || "") + '">'
      : "";
    const choice = suggested
      ? '<div class="actions"><button type="button" class="btn secondary" data-accept="' + esc(item.entry.entryId) + '">Accept suggestion</button><input class="t" placeholder="Why remove it"><button type="button" class="btn secondary" data-reject="' + esc(item.entry.entryId) + '">Remove</button></div>'
      : "";
    const tag = suggested ? "Suggested — not hours yet" : (row.end ? "" : "Open");
    return `<div class="punch-row"><span><span class="${stampClass}${fresh}">${stamp}</span></span><span><b>${esc(row.jobLabel || "Job")}</b>${tag ? ' <span class="pill">' + esc(tag) + "</span>" : ""}<div class="when">${esc(when)}</div>${note}${choice}</span></div>`;
  }).join("");
}

function clockHousing() {
  const playing = punchFlash && motionOk() ? " punch-playing" : "";
  return `<section class="timeclock${playing}" aria-label="Time clock">
    <div class="clock-screws" aria-hidden="true"><span></span><span></span></div>
    <div class="clock-well">
      <div class="clock-face" id="punch_face" aria-hidden="true"><svg id="punch_svg" viewBox="0 0 200 200"></svg></div>
      <div class="date-window" id="punch_date"></div>
      <p class="clock-digits" id="punch_digits"></p>
    </div>
    <div class="clock-screws" aria-hidden="true"><span></span><i></i></div>
  </section>`;
}

function jobPickerHtml() {
  const buttons = (jobs.jobs || []).map((job) => '<button type="button" class="listpick" data-pick-job="' + esc(job.jobLabel) + '">' + esc(job.jobLabel) + "</button>").join("");
  return `<div class="job-picker" role="dialog" aria-labelledby="pick_title">
    <h2 id="pick_title">Which job?</h2>
    <p>${esc(pickerNote)}</p>
    ${buttons || "<p>No jobs saved on this phone yet. Type the address.</p>"}
    <label class="f" for="tc_pick_text">Job address</label>
    <input class="t" id="tc_pick_text" value="${esc(state.jobDraft || "")}" autocomplete="off">
    <button type="button" class="punch-lever in" id="tc_pick_go">CLOCK IN</button>
    <button type="button" class="btn secondary punch-side" id="tc_pick_cancel">Cancel</button>
  </div>`;
}

function confirmOutHtml(open) {
  return `<div class="punch-confirm" role="dialog" aria-labelledby="out_title">
    <h2 id="out_title">Clock out?</h2>
    <p>${esc(statusSentence(open))}</p>
    <button type="button" class="punch-lever out" id="tc_out_yes">CLOCK OUT</button>
    <button type="button" class="btn secondary punch-side" id="tc_out_no">Stay clocked in</button>
  </div>`;
}

function motionOk() {
  return typeof matchMedia !== "function" || !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function haptic() {
  if (!motionOk() || !navigator.vibrate) return;
  navigator.vibrate(35);
}

function paintClock() {
  const digits = $("punch_digits");
  if (!digits) return;
  const now = new Date();
  const parts = chicagoParts(now);
  let hour = Number(parts.hour);
  const suffix = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  digits.textContent = hour + ":" + parts.minute + ":" + parts.second + " " + suffix;
  const date = $("punch_date");
  if (date) date.textContent = formatChicagoDay(parts.dutyDate);
  const total = $("today_total");
  if (total) {
    const base = Number(total.getAttribute("data-base") || 0);
    const openStart = total.getAttribute("data-open");
    const extra = openStart ? (elapsedMinutes(openStart, now.toISOString()) || 0) : 0;
    total.textContent = "Total today " + formatHours(base + extra);
  }
  const svg = $("punch_svg");
  if (!svg) return;
  const h = Number(parts.hour) % 12;
  const m = Number(parts.minute);
  const s = Number(parts.second);
  const hourAngle = (h + m / 60) * 30;
  const minuteAngle = (m + s / 60) * 6;
  const secondAngle = s * 6;
  svg.innerHTML = clockSvg(hourAngle, minuteAngle, secondAngle);
}

function clockSvg(hourAngle, minuteAngle, secondAngle) {
  let ticks = "";
  for (let i = 0; i < 60; i += 1) {
    const major = i % 5 === 0;
    const rad = (i * 6 - 90) * Math.PI / 180;
    const inner = major ? 72 : 80;
    const outer = 90;
    ticks += '<line x1="' + (100 + Math.cos(rad) * inner).toFixed(1) + '" y1="' + (100 + Math.sin(rad) * inner).toFixed(1) + '" x2="' + (100 + Math.cos(rad) * outer).toFixed(1) + '" y2="' + (100 + Math.sin(rad) * outer).toFixed(1) + '" stroke="#111" stroke-width="' + (major ? 3 : 1) + '"/>';
  }
  const numerals = [[12, 100, 36], [3, 164, 106], [6, 100, 176], [9, 36, 106]].map(([n, x, y]) =>
    '<text x="' + x + '" y="' + y + '" text-anchor="middle" font-size="16" font-family="Georgia, serif" font-weight="700" fill="#111">' + n + "</text>"
  ).join("");
  const hand = (angle, length, width) => '<line x1="100" y1="100" x2="100" y2="' + (100 - length) + '" stroke="#111" stroke-width="' + width + '" stroke-linecap="round" transform="rotate(' + angle.toFixed(2) + ' 100 100)"/>';
  return '<circle cx="100" cy="100" r="96" fill="#f7f1e4" stroke="#111" stroke-width="4"/>' +
    ticks + numerals +
    hand(hourAngle, 46, 6) + hand(minuteAngle, 68, 4) +
    '<line x1="100" y1="100" x2="100" y2="38" stroke="#9d1c1c" stroke-width="2" stroke-linecap="round" transform="rotate(' + secondAngle.toFixed(2) + ' 100 100)"/>' +
    '<circle cx="100" cy="100" r="5" fill="#111"/>';
}

function clockScreen(review, week, syncLine) {
  const open = openClockEntry();
  const on = !!open;
  const now = new Date();
  let base = 0;
  let openStart = "";
  review.visits.concat(review.breaks).forEach((item) => {
    if (item.row.status !== "recorded" || !item.row.start) return;
    if (!item.row.end) {
      openStart = item.row.start;
      return;
    }
    base += rowPaidMinutes(item, now);
  });
  const blocks = review.blockers.map((item) => {
    if (item === "review-suggestions") return "Accept or remove each suggested visit before you confirm.";
    if (item === "missing-end") return "A visit is missing a start or end. Set it before you confirm. Nothing was guessed.";
    if (item === "overlap") return "Two intervals overlap. Change them before you confirm.";
    return item;
  });
  let action = '<button type="button" class="punch-lever ' + (on ? "out" : "in") + '" id="tc_punch">' + (on ? "CLOCK OUT" : "CLOCK IN") + "</button>";
  if (on && open.row.kind === "break") action += '<button type="button" class="btn secondary punch-side" id="tc_resume">Back to work</button>';
  else if (on) action += '<button type="button" class="btn secondary punch-side" id="tc_break">Paid break</button>';
  if (confirmOutOpen) action = confirmOutHtml(open);
  else if (jobPickerOpen) action = jobPickerHtml();
  return `<p class="punch-status" id="tc_status" role="status">${esc(statusSentence(open))}</p>
    ${action}
    ${clockHousing(open)}
    <p class="hint" id="tc_msg">${esc(timeMessage)}</p>
    <section class="paper-card" aria-label="Today's time card">
      <div class="card-head">
        <label class="card-name">Employee<input id="tc_name" value="${esc(state.employeeName)}" autocomplete="name"></label>
        <div class="card-week">Week ending<br>${esc(shortChicagoDay(week.weekEnd))}</div>
      </div>
      ${punchRows(review, now)}
      <p class="today-total" id="today_total" data-base="${base}" data-open="${esc(openStart)}">Total today ${esc(formatHours(base))}</p>
      <p class="hint">${esc(syncLine)}</p>
    </section>
    ${dayJobsHtml(review, base)}
    ${blocks.map((line) => '<p class="warn">' + esc(line) + "</p>").join("")}
    <button type="button" class="btn" id="tc_confirm" ${(review.canConfirm && !dayAlreadyConfirmed(review)) ? "" : "disabled"}>${dayAlreadyConfirmed(review) ? "Day confirmed" : "Confirm my day"}</button>`;
}

/** Punched hours at each job today, as a starting split. Nothing is saved until the person edits or saves it. */
function suggestedDayJobs(review) {
  const now = new Date();
  const byLabel = {};
  const order = [];
  (review.visits || []).forEach((item) => {
    const row = item.row;
    if (!row || row.kind !== "work" || row.status !== "recorded") return;
    const label = String(row.jobLabel || "").trim();
    if (!label) return;
    if (!(label in byLabel)) { byLabel[label] = 0; order.push(label); }
    byLabel[label] += rowPaidMinutes(item, now);
  });
  return order.map((label) => ({ address: label, hours: String(Math.round((byLabel[label] / 60) * 4) / 4 || "") }));
}

function dayJobRows(review) {
  const today = dutyDateOf(new Date());
  const day = dayJobDate || today;
  const saved = dayJobsFor(state, day);
  if (saved.length) return { rows: saved, suggested: false };
  const suggested = day === today ? suggestedDayJobs(review) : [];
  return { rows: suggested.length ? suggested : [{ address: "", hours: "" }], suggested: suggested.length > 0 };
}

function dayJobsHtml(review, baseMinutes) {
  const today = dutyDateOf(new Date());
  const day = dayJobDate || today;
  const picked = dayJobRows(review);
  const rows = picked.rows.map((row, index) => '<div class="dayjob-row"><input class="t" list="shared_jobs" autocomplete="off" placeholder="Job address" aria-label="Job address ' + (index + 1) + '" data-dj-addr="' + index + '" value="' + esc(row.address) + '"><input class="t" type="number" inputmode="decimal" step="0.25" min="0" max="24" placeholder="Hours" aria-label="Hours at job ' + (index + 1) + '" data-dj-hours="' + index + '" value="' + esc(row.hours) + '"><button type="button" class="textlink" data-dj-remove="' + index + '">Remove</button></div>').join("");
  const clocked = day === today ? " · Clocked today " + formatHours(baseMinutes || 0) : "";
  return `<section class="card" id="day_jobs_card" aria-label="Job addresses for the day">
    <h2>Job addresses</h2>
    <p class="hint">Which jobs were worked, and hours at each. Pick a job from the list or type any address. Add a row to split the day.</p>
    <label class="f" for="tc_dj_date">Day</label>
    <input class="t" type="date" id="tc_dj_date" value="${esc(day)}" max="${esc(today)}">
    ${picked.suggested ? '<p class="hint">Filled in from today\'s punches. Change anything, then save.</p>' : ""}
    <div id="dj_rows">${rows}</div>
    <p class="hint" id="dj_total">Split ${esc(String(dayJobsTotal(picked.rows)))} h${esc(clocked)}</p>
    <div class="actions">
      <button type="button" class="btn secondary" id="tc_dj_add">+ Add another address</button>
      <button type="button" class="btn" id="tc_dj_save">Save job addresses</button>
    </div>
    <p class="hint" id="dj_msg" role="status">${esc(dayJobMessage)}</p>
  </section>`;
}

function collectDayJobs() {
  const rows = [];
  document.querySelectorAll("[data-dj-addr]").forEach((input) => {
    const index = input.getAttribute("data-dj-addr");
    const hours = document.querySelector('[data-dj-hours="' + index + '"]');
    rows.push({ address: input.value, hours: hours ? hours.value : "" });
  });
  return rows;
}

function keepDayJobs(rows) {
  const day = dayJobDate || dutyDateOf(new Date());
  const result = setDayJobs(state, day, rows);
  if (result.ok) state = result.state;
  const total = $("dj_total");
  if (total) total.textContent = total.textContent.replace(/^Split [0-9.]+ h/, "Split " + dayJobsTotal(rows) + " h");
  persist();
}

function dayJobFailText(remote) {
  const error = remote && remote.data && remote.data.error;
  if (error === "address-required") return "Each row with hours needs an address.";
  if (error === "hours") return "Hours must be between 0 and 24.";
  if (error === "hours-over-24") return "The hours add up to more than 24.";
  if (error === "too-many-addresses") return "Twelve addresses at most for one day.";
  if (error === "network") return "No answer from the server. Saved on this phone; try again.";
  return error ? "Server said: " + error + ". Saved on this phone." : "The server did not confirm it. Saved on this phone.";
}

/** The day's job split rides along with Confirm my day. Only rows the person filled in are sent; none means none. */
function confirmDayJobsBody(today) {
  const onScreen = (dayJobDate || today) === today && document.querySelector("[data-dj-addr]") ? collectDayJobs() : dayJobsFor(state, today);
  const payload = dayJobsPayload(onScreen).filter((row) => row.address);
  if (!payload.length) return {};
  const kept = setDayJobs(state, today, onScreen);
  if (kept.ok) state = kept.state;
  return { dayJobs: payload };
}

async function saveDayJobsNow() {
  const day = dayJobDate || dutyDateOf(new Date());
  const rows = collectDayJobs();
  keepDayJobs(rows);
  const payload = dayJobsPayload(rows);
  if (payload.some((row) => !row.address)) { dayJobMessage = "Each row with hours needs an address."; draw(); restoreTab(); return; }
  dayJobMessage = "Saving…";
  const msg = $("dj_msg");
  if (msg) msg.textContent = dayJobMessage;
  let remote;
  try { remote = await callBackend("/api/timecards/day-jobs", { dutyDate: day, dayJobs: payload }); }
  catch (err) { remote = { ok: false, data: { error: "network" } }; }
  if (remote && remote.signedOut) return;
  dayJobMessage = remote && remote.acknowledged
    ? "Saved " + payload.length + (payload.length === 1 ? " address" : " addresses") + " for " + day + " (" + dayJobsTotal(payload) + " h)."
    : dayJobFailText(remote);
  draw(); restoreTab();
}

function ownerPtoHtml() {
  const log = ptoOwnLog;
  if (!log) return "";
  const cal = log.calendarYear || { hours: 0, days: 0, label: "Calendar year" };
  const year = log.ptoYear;
  const days = (log.days || []);
  const list = days.length
    ? days.slice(0, 40).map((day) => '<article class="visit"><b>' + esc(formatPtoDay(day.date) || day.date) + "</b> " + esc(String(day.hours)) + ' h <button type="button" class="textlink" data-own-unlog="' + esc(day.requestId) + '">Remove</button></article>').join("") + (days.length > 40 ? '<p class="hint">' + (days.length - 40) + " older days not shown.</p>" : "")
    : "<p>No days logged yet.</p>";
  return `<section class="card" id="own_pto_card"><h2>My PTO (Joe)</h2>
    <p class="hint">Tracking only: no cap, no approval, nothing on the calendar. Only the owner login can see these days. Jarred never sees them.</p>
    <div class="own-pto-stats">
      <div><span>${esc(cal.label)}</span><b>${esc(String(cal.days))} days</b><span>${esc(String(cal.hours))} hours</span></div>
      ${year ? `<div><span>${esc(year.label)}</span><b>${esc(String(year.days))} days</b><span>${esc(String(year.hours))} hours · renews Oct 27</span></div>` : ""}
    </div>
    <label class="f" for="own_start">First day</label>
    <input class="t" type="date" id="own_start">
    <label class="f" for="own_end">Last day (leave blank for one day)</label>
    <input class="t" type="date" id="own_end">
    <label class="f" for="own_hours">Hours each day</label>
    <select class="t" id="own_hours">
      <option value="8">Full day (8 hours)</option>
      <option value="6">6 hours</option>
      <option value="4">4 hours</option>
      <option value="2">2 hours</option>
    </select>
    <label class="check"><input type="checkbox" id="own_skip_weekend" checked> Skip Sat/Sun</label>
    <div class="actions"><button type="button" class="btn" id="own_log" ${ownPtoBusy ? "disabled" : ""}>${ownPtoBusy ? '<span class="re-spin" aria-hidden="true"></span> Saving…' : "Log as PTO"}</button></div>
    <p class="hint" role="status">${esc(ownPtoMessage)}</p>
    <h3>Days logged</h3>
    ${list}
  </section>`;
}

function ownPtoFailText(remote) {
  const error = remote && remote.data && remote.data.error;
  if (error === "owner-only") return "Only the owner login can log these days.";
  if (error === "date") return "Pick the first day.";
  if (error === "end-before-start") return "The last day is before the first day.";
  if (error === "no-days") return "Those dates are all weekend days.";
  if (error === "too-many-days") return "That is more than 62 days at once.";
  if (error === "busy-try-again") return "The server was busy. Try again.";
  if (error === "network") return "No answer from the server. Try again.";
  return error ? "Server said: " + error + "." : "The server did not save it.";
}

async function onOwnPtoLog() {
  if (ownPtoBusy) return;
  const start = ($("own_start") && $("own_start").value) || "";
  const end = ($("own_end") && $("own_end").value) || start;
  const hours = Number(($("own_hours") && $("own_hours").value) || 8);
  const skipWeekends = $("own_skip_weekend") ? !!$("own_skip_weekend").checked : true;
  if (!start) { ownPtoMessage = "Pick the first day."; draw(); restoreTab(); return; }
  ownPtoBusy = true;
  ownPtoMessage = "";
  draw(); restoreTab();
  let remote;
  try { remote = await callBackend("/api/pto/log", { startDate: start, endDate: end, hours: hours, skipWeekends: skipWeekends }); }
  catch (err) { remote = { ok: false, data: { error: "network" } }; }
  ownPtoBusy = false;
  if (remote && remote.signedOut) return;
  if (remote && remote.ok && remote.data && remote.data.ownLog) {
    ptoOwnLog = remote.data.ownLog;
    const added = remote.data.added || 0;
    const skipped = (remote.data.skipped || []).length;
    ownPtoMessage = "Logged " + added + (added === 1 ? " day" : " days") + "." + (skipped ? " " + skipped + " already logged." : "");
  } else ownPtoMessage = ownPtoFailText(remote);
  draw(); restoreTab();
}

async function onOwnPtoUnlog(requestId) {
  if (!requestId || ownPtoBusy) return;
  if (!window.confirm("Remove this PTO day from your log?")) return;
  ownPtoBusy = true;
  draw(); restoreTab();
  let remote;
  try { remote = await callBackend("/api/pto/unlog", { requestId: requestId }); }
  catch (err) { remote = { ok: false, data: { error: "network" } }; }
  ownPtoBusy = false;
  if (remote && remote.signedOut) return;
  if (remote && remote.ok && remote.data && remote.data.ownLog) { ptoOwnLog = remote.data.ownLog; ownPtoMessage = "Removed."; }
  else ownPtoMessage = ownPtoFailText(remote);
  draw(); restoreTab();
}

function ptoStatusWord(row) {
  if (!row) return "";
  if (row.syncStatus === "uploaded") return "Synced";
  if (row.syncStatus === "failed") return "Saved on this phone — the server did not take it yet";
  return "Pending on this phone";
}

/** True only when a tiny request with the same token is refused too. One odd answer never signs a phone out. */
async function serverRejectsToken() {
  try {
    const probe = await postBackend(readDeviceConfig(localStorage), "/api/jobs", {});
    return !!(probe && probe.data && probe.data.error === "unauthenticated");
  } catch { return false; }
}

async function callBackend(path, body) {
  const remote = await postBackend(readDeviceConfig(localStorage), path, body);
  // Only the server's own "unauthenticated" answer counts. A bare HTTP 401 (for example a Google error page) does not.
  const refused = !!(remote && remote.data && remote.data.error === "unauthenticated");
  if (!refused) return remote;
  if (!(await serverRejectsToken())) {
    reportError("auth", new Error(path + " answered unauthenticated, but a small check with the same token was accepted"));
    return Object.assign({}, remote, { ok: false, falseUnauthenticated: true });
  }
  await rejectToken(path);
  return Object.assign({ signedOut: true }, remote);
}

/** Job filing calls: a dropped connection or timeout becomes an error answer the screen can show, never a silent stop. */
async function callJobsBackend(path, body) {
  try { return await callBackend(path, body); }
  catch (err) {
    reportError("jobs", err);
    return { ok: false, status: 0, data: { error: "network", detail: errorText(err) } };
  }
}

function jobsFailText(remote) {
  const data = (remote && remote.data) || {};
  if (data.error === "network") return "No answer from the server (" + String(data.detail || "network") + "). Check signal and try again.";
  if (data.error === "owner-only") return "Only the owner can file jobs.";
  if (data.error === "busy-try-again") return "The server was busy saving another change. Try again.";
  return data.error ? "Server said: " + data.error + "." : "The server did not confirm it.";
}

async function rejectToken(path) {
  try { jobCache().dropUser(); } catch { /* nothing saved */ }
  try { localStorage.setItem("re_last_signout", JSON.stringify({ at: new Date().toISOString(), path: String(path || "") })); } catch { /* diagnostics only */ }
  clearDeviceToken(localStorage);
  syncUploaderAuth();
  state = forgetEmployeeSession(state);
  serverHealthy = false;
  signedOutMessage = "Signed out. The server no longer accepts this phone's token. Open Timecards, tap Server, and paste a new token.";
  timeMessage = signedOutMessage;
  ptoMessage = signedOutMessage;
  await persist();
  draw();
  restoreTab();
}

function paintPtoBadge() {
  const button = document.querySelector('.apptab[data-tab="pto"]');
  if (!button) return;
  const count = canApprovePto ? groupPtoBlocks(ptoPending || []).length : 0;
  button.textContent = count ? "PTO (" + count + ")" : "PTO";
  button.setAttribute("aria-label", count ? "PTO, " + count + " waiting" : "PTO");
}

function ptoScreen() {
  state.ptoRequests = state.ptoRequests || [];
  const today = dutyDateOf(new Date());
  if (!ptoMonth) ptoMonth = today.slice(0, 7);
  const policy = normalizePolicySafe();
  const summary = summarizePto(state.ptoRequests, policy, today);
  if (signedOutMessage) {
    return `<section class="card"><h2>PTO for this year</h2><p class="warn">${esc(signedOutMessage)}</p></section>`;
  }
  if (!summary.configured && ptoInitialLoading) {
    return `<section class="card"><h2>PTO for this year</h2>${loadingHtml({ label: "Loading…" })}</section>`;
  }
  const plan = ptoScreenPlan(summary.configured, canApprovePto);
  if (plan.showWarning) {
    return `<section class="card"><h2>PTO for this year</h2><p class="warn">PTO not set up yet, ask Joe</p></section>`;
  }
  const ownerCards = plan.showOwnerCards ? ptoApproveHtml() + ptoRosterHtml() + ownerPtoHtml() : "";
  if (plan.showNoAllowance) {
    return ownerCards + `<section class="card"><h2>PTO for this year</h2><p class="hint">You don't have a PTO allowance</p><p class="hint">${esc(ptoMessage)}</p></section>`;
  }
  const used = summary.usedHours == null ? "—" : summary.usedHours + " hours";
  const remainingHours = summary.remainingHours == null ? "—" : summary.remainingHours + " hours";
  const remainingDays = summary.remainingDays == null ? "—" : summary.remainingDays + " days";
  const startLabel = "Start date: " + formatPtoDay(summary.renewalDate);
  const renewsLabel = "Renews: " + formatPtoDay(summary.yearEnd);
  return ownerCards + `<section class="card"><h2>PTO for this year</h2>
    <div class="pto-stats">
      <div><span>Remaining</span><b>${esc(remainingHours)}</b><span>${esc(remainingDays)}</span></div>
      <div><span>Used</span><b>${esc(used)}</b><span>from approved and taken days</span></div>
      <div><span>Allowance</span><b>${esc(summary.allowanceHours + " hours")}</b><span>${esc(summary.allowanceDays + " days · 8-hour day")}</span></div>
      <div><span>Start date</span><b>${esc(formatPtoDay(summary.renewalDate))}</b><span>${esc(renewsLabel)}</span></div>
    </div>
    <p class="hint">${esc(startLabel)}. ${esc(renewsLabel)}.</p>
    <p class="hint">Paid holidays are separate: ${esc(summary.holidayUsedHours == null ? "—" : summary.holidayUsedHours + " used")} of ${esc(String(summary.holidayHours))} hours, ${esc(summary.holidayRemainingHours == null ? "—" : summary.holidayRemainingHours + " left")}. They are not part of this vacation balance. No pay rate is shown.</p>
    <p class="hint">${esc(ptoMessage)}</p>
  </section>
  <section class="card"><h2>Schedule a day</h2>
    <p class="hint">A request stays pending until Joe approves it. Pending and denied days stay in the balance.</p>
    <label class="f" for="pto_kind">This time is</label>
    <select class="t" id="pto_kind">
      <option value="vacation">Vacation</option>
      <option value="holiday">Paid holiday</option>
    </select>
    <label class="f" for="pto_start">Start date</label>
    <input class="t" type="date" id="pto_start">
    <label class="f" for="pto_end">End date</label>
    <input class="t" type="date" id="pto_end">
    <label class="check"><input type="checkbox" id="pto_skip_weekend" checked> Skip Sat/Sun</label>
    <div class="actions"><button type="button" class="btn" id="pto_send_range">Request these days</button></div>
    <p class="hint">One request covers every day in the range. Pending days count against the hours left.</p>
    <label class="f" for="pto_hours">Hours each day</label>
    <select class="t" id="pto_hours">
      <option value="8">Full day (8 hours)</option>
      <option value="6">6 hours</option>
      <option value="4">4 hours</option>
      <option value="2">2 hours</option>
      <option value="1">1 hour</option>
    </select>
    <div class="actions">
      <button type="button" class="btn secondary" id="pto_prev">Previous month</button>
      <button type="button" class="btn secondary" id="pto_next">Next month</button>
    </div>
    <p><b>${esc(ptoMonth)}</b></p>
    ${ptoCalendar(ptoMonth, today)}
    <h3>Scheduled and taken</h3>
    ${ptoList(today)}
  </section>`;
}

function normalizePolicySafe() {
  return normalizePolicy(state.ptoPolicy || {});
}

function ptoCalendar(month, today) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthNum = Number(monthText);
  const first = month + "-01";
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const firstWeekday = names.indexOf(weekdayOfDutyDate(first));
  const last = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  let cells = names.map((name) => '<div class="pto-dow">' + name + "</div>").join("");
  for (let i = 0; i < firstWeekday; i += 1) cells += '<div></div>';
  for (let day = 1; day <= last; day += 1) {
    const date = month + "-" + String(day).padStart(2, "0");
    const row = (state.ptoRequests || []).find((item) => item.date === date && item.status !== "cancelled" && item.status !== "denied");
    const past = date < today;
    const cls = "pto-day" + (row ? " on" : "") + (past ? " past" : "");
    const label = row ? day + " · " + (row.status === "pending" ? "pending" : row.hours + "h") : String(day);
    cells += '<button type="button" class="' + cls + '" data-pto-date="' + date + '"' + (past && !row ? " disabled" : "") + '>' + label + "</button>";
  }
  return '<div class="pto-grid">' + cells + "</div>";
}

function ptoDecisionWord(row) {
  if (!row || row.status === "pending") return "Pending";
  if (row.status === "denied") return "Denied";
  if (row.status === "cancelled") return "Cancelled";
  return "Approved";
}

function ptoApproveHtml() {
  const blocks = groupPtoBlocks(ptoPending || []);
  const body = blocks.length ? blocks.map((block) => {
    const first = block.rows[0];
    const last = block.rows[block.rows.length - 1];
    const hours = block.rows.reduce((sum, row) => sum + (Number(row.hours) || 0), 0);
    const kind = first.kind === "holiday" ? "holiday" : "vacation";
    const when = block.rows.length === 1
      ? (formatPtoDay(first.date) || first.date)
      : ((formatPtoDay(first.date) || first.date) + " – " + (formatPtoDay(last.date) || last.date));
    const days = block.rows.length === 1 ? "1 day" : block.rows.length + " days";
    return '<article class="visit"><b>' + esc(first.employeeName || "Employee") + " · " + esc(when) + " · " + esc(days) + " · " + esc(hours) + " " + kind + ' hours</b><div class="actions"><button type="button" class="btn" data-pto-approve="' + esc(block.groupId) + '">Approve</button><button type="button" class="btn secondary" data-pto-deny="' + esc(block.groupId) + '">Deny</button></div></article>';
  }).join("") : "<p>No requests are waiting.</p>";
  return '<section class="card"><h2>Approve time off</h2><p class="hint">Approving books the day on Joe\'s calendar and takes the hours from that person\'s balance. A paid holiday comes out of holiday hours. Denying leaves the balance as it is.</p>' + body + "</section>";
}

function ptoRosterHtml() {
  const rows = ptoRoster || [];
  if (!rows.length) return '<section class="card"><h2>Crew PTO</h2><p>No employees yet.</p></section>';
  const body = rows.map((person) => {
    if (!person.configured) return "<p><b>" + esc(person.name || "Employee") + "</b> PTO is not set up.</p>";
    const days = (person.days || []).filter((day) => day.status === "scheduled" || day.status === "pending").slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const list = days.length ? days.map((day) => esc(day.date) + " " + esc(day.hours) + "h " + (day.kind === "holiday" ? "holiday" : "vacation") + " " + esc(day.status)).join("; ") : "No open days.";
    return "<p><b>" + esc(person.name || "Employee") + "</b> Vacation " + esc(person.remainingHours) + " left (" + esc(person.usedHours) + " used of " + esc(person.allowanceHours) + "). Holiday " + esc(person.holidayRemainingHours) + " left (" + esc(person.holidayUsedHours) + " used of " + esc(person.holidayHours) + "). " + list + "</p>";
  }).join("");
  return '<section class="card"><h2>Crew PTO</h2>' + body + "</section>";
}

function ptoList(today) {
  const blocks = groupPtoBlocks((state.ptoRequests || []).map((row) => Object.assign({}, row, { date: normalizePtoDate(row.date) || row.date })));
  if (!blocks.length) return "<p>No PTO is scheduled on this phone yet.</p>";
  return blocks.map((block) => {
    const first = block.rows[0];
    const last = block.rows[block.rows.length - 1];
    const hours = block.rows.reduce((sum, row) => sum + (Number(row.hours) || 0), 0);
    const status = first.status;
    const when = status === "pending" || status === "denied" ? ptoDecisionWord(first) : (last.date < today ? "Taken" : "Approved");
    const future = block.rows.some((row) => row.status !== "denied" && row.date >= today);
    const cancel = future ? '<button type="button" class="textlink" data-pto-cancel="' + esc(block.groupId) + '">Cancel</button>' : "";
    const sync = status === "pending" && first.syncStatus === "uploaded" ? "Waiting for approval" : (status === "denied" ? "Not taken from the balance" : ptoStatusWord(first));
    const pool = first.kind === "holiday" ? "holiday" : "vacation";
    const label = block.rows.length === 1 ? first.date : (first.date + " – " + last.date + " · " + block.rows.length + " days");
    return '<article class="visit"><b>' + esc(label) + '</b> <span class="pill">' + when + '</span><p>' + esc(hours) + " " + pool + " hours · " + esc(sync) + "</p>" + cancel + "</article>";
  }).join("");
}

async function syncPto() {
  state.ptoRequests = state.ptoRequests || [];
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    state.ptoRequests.forEach((row) => {
      if (row.syncStatus === "pending-upload") row.syncStatus = "saved-on-phone";
    });
    return;
  }
  let notSet = false;
  const sentGroups = {};
  for (const row of state.ptoRequests) {
    if (row.syncStatus === "uploaded" || row.status === "denied") continue;
    const groupId = row.groupId || row.requestId;
    if (row.status !== "cancelled" && sentGroups[groupId]) continue;
    const groupRows = state.ptoRequests.filter((item) => (item.groupId || item.requestId) === groupId && item.syncStatus !== "uploaded" && item.status !== "denied");
    const path = row.status === "cancelled" ? "/api/pto/cancel" : "/api/pto/schedule";
    const payload = row.status === "cancelled"
      ? { requestId: row.requestId, groupId: groupId }
      : (groupRows.length > 1
        ? { groupId: groupId, kind: row.kind === "holiday" ? "holiday" : "vacation", days: groupRows.filter((item) => item.status !== "cancelled").map((item) => ({ requestId: item.requestId, date: item.date, hours: item.hours })) }
        : { requestId: row.requestId, groupId: groupId, date: row.date, hours: row.hours, kind: row.kind === "holiday" ? "holiday" : "vacation" });
    if (row.status !== "cancelled" && groupRows.length > 1) sentGroups[groupId] = true;
    if (row.status === "cancelled" && sentGroups["cancel:" + groupId]) continue;
    if (row.status === "cancelled") sentGroups["cancel:" + groupId] = true;
    try {
      const remote = await callBackend(path, payload);
      if (remote.signedOut) return { signedOut: true };
      if (remote.data && remote.data.error === "pto-not-set") {
        state.ptoPolicy = { configured: false };
        notSet = true;
        // Still read /api/pto so an owner with no allowance can approve.
        break;
      }
      if (remote.acknowledged) {
        const mark = row.status === "cancelled" || groupRows.length > 1 ? groupRows : [row];
        mark.forEach((item) => { item.syncStatus = "uploaded"; });
        if (remote.data && remote.data.request && mark.length === 1) Object.assign(row, remote.data.request, { syncStatus: "uploaded" });
        if (remote.data && remote.data.policy) state.ptoPolicy = remote.data.policy;
      } else {
        const mark = row.status === "cancelled" || groupRows.length > 1 ? groupRows : [row];
        mark.forEach((item) => { item.syncStatus = "failed"; });
      }
      if (remote.data && remote.data.error === "not-enough-balance") {
        ptoMessage = "That request is more than the hours left.";
      }
    } catch {
      row.syncStatus = "saved-on-phone";
    }
  }
  try {
    const listed = await callBackend("/api/pto", {});
    if (listed.signedOut) return { signedOut: true };
      if (listed.ok && listed.data) {
        if (listed.data.policy) state.ptoPolicy = listed.data.policy;
        canApprovePto = listed.data.canApprove === true;
        ptoPending = Array.isArray(listed.data.pending) ? listed.data.pending : [];
        ptoRoster = Array.isArray(listed.data.roster) ? listed.data.roster : [];
        ptoOwnLog = listed.data.ownLog && typeof listed.data.ownLog === "object" ? listed.data.ownLog : null;
        paintPtoBadge();
        if (Array.isArray(listed.data.requests)) state.ptoRequests = mergePtoRequests(state.ptoRequests, listed.data.requests);
      }
  } catch { /* keep the phone copy */ }
  if (notSet) ptoMessage = canApprovePto ? "" : "PTO not set up yet, ask Joe";
  paintPtoBadge();
  await persist();
  return { signedOut: false, notSet: notSet };
}

function shiftPtoMonth(delta) {
  const parts = ptoMonth.split("-").map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1 + delta, 1));
  ptoMonth = dt.toISOString().slice(0, 7);
  draw();
  restoreTab();
}

function ptoHoursLeft(kind) {
  const today = dutyDateOf(new Date());
  const summary = summarizePto(state.ptoRequests, normalizePolicySafe(), today);
  const pending = (state.ptoRequests || []).reduce((sum, row) => {
    if (!row || row.status !== "pending") return sum;
    const rowKind = row.kind === "holiday" ? "holiday" : "vacation";
    if (rowKind !== kind) return sum;
    return sum + (Number(row.hours) || 0);
  }, 0);
  const left = kind === "holiday" ? summary.holidayRemainingHours : summary.remainingHours;
  if (left == null) return null;
  return Math.round((left - pending) * 100) / 100;
}

async function onPtoRange() {
  const start = $("pto_start") && $("pto_start").value;
  const end = ($("pto_end") && $("pto_end").value) || start;
  const hours = Number(($("pto_hours") && $("pto_hours").value) || 8);
  const kind = $("pto_kind") && $("pto_kind").value === "holiday" ? "holiday" : "vacation";
  const skip = !$("pto_skip_weekend") || $("pto_skip_weekend").checked;
  const result = schedulePtoRange(state.ptoRequests, { start, end, hours, kind, skipWeekends: skip }, dutyDateOf(new Date()));
  if (!result.ok) {
    ptoMessage = result.reason === "past-date" ? "Pick today or a later day." : (result.reason === "already-scheduled" ? "One of those days is already scheduled." : "Pick a start date and an end date.");
    draw();
    restoreTab();
    return;
  }
  const need = result.requestsMade.reduce((sum, row) => sum + row.hours, 0);
  const left = ptoHoursLeft(kind);
  if (left != null && need > left) {
    ptoMessage = "That request is more than the hours left.";
    draw();
    restoreTab();
    return;
  }
  state.ptoRequests = result.requests;
  ptoMessage = "Saved on this phone.";
  await persist();
  const synced = await syncPto();
  if (synced && (synced.signedOut || synced.notSet)) {
    draw();
    restoreTab();
    return;
  }
  const saved = (state.ptoRequests || []).find((row) => row.groupId === result.groupId);
  ptoMessage = saved && saved.syncStatus === "uploaded"
    ? "Requested. It stays pending until Joe approves it."
    : (ptoMessage === "That request is more than the hours left." ? ptoMessage : "Saved on this phone. It will sync when the server is connected.");
  draw();
  restoreTab();
}

async function onPtoDate(date, hours) {
  const today = dutyDateOf(new Date());
  const existing = (state.ptoRequests || []).find((row) => row.date === date && row.status !== "cancelled" && row.status !== "denied");
  if (existing) {
    if (date >= today) return onPtoCancel(existing.requestId);
    ptoMessage = "That day is already recorded.";
    draw();
    restoreTab();
    return;
  }
  const kind = $("pto_kind") && $("pto_kind").value === "holiday" ? "holiday" : "vacation";
  const left = ptoHoursLeft(kind);
  if (left != null && Number(hours) > left) {
    ptoMessage = "That request is more than the hours left.";
    draw();
    restoreTab();
    return;
  }
  const result = schedulePtoRequest(state.ptoRequests, { date, hours: Number(hours), kind }, today);
  if (!result.ok) {
    ptoMessage = result.reason === "past-date" ? "Pick today or a later day." : "That day is already scheduled.";
    draw();
    restoreTab();
    return;
  }
  state.ptoRequests = result.requests;
  ptoMessage = "Saved on this phone.";
  await persist();
  const synced = await syncPto();
  if (synced && (synced.signedOut || synced.notSet)) {
    draw();
    restoreTab();
    return;
  }
  const saved = (state.ptoRequests || []).find((row) => row.requestId === result.request.requestId);
  ptoMessage = saved && saved.syncStatus === "uploaded"
    ? "Requested. It stays pending until Joe approves it."
    : "Saved on this phone. It will sync when the server is connected.";
  draw();
  restoreTab();
}

async function onPtoDecision(groupId, decision) {
  const remote = await callBackend(decision === "approve" ? "/api/pto/approve" : "/api/pto/deny", { groupId: groupId, requestId: groupId });
  if (remote.signedOut) return;
  const error = remote.data && remote.data.error;
  if (error === "owner-only") ptoMessage = "Only Joe can approve time off.";
  else if (remote.acknowledged) {
    const calendarNote = decision === "approve" ? calendarFailureText(remote.data && remote.data.calendarReason) : "";
    ptoMessage = calendarNote || (decision === "approve" ? "Approved. The hours come out of the balance, and the day is on Joe's calendar." : "Denied. Those hours stay in the balance.");
    if (Array.isArray(remote.data.pending)) ptoPending = remote.data.pending;
    await syncPto();
  } else ptoMessage = "The server did not save that decision.";
  draw();
  restoreTab();
}

async function onPtoCancel(groupId) {
  const before = (state.ptoRequests || []).find((row) => (row.groupId || row.requestId) === groupId);
  const wasPending = !before || before.status === "pending";
  const result = cancelPtoRequest(state.ptoRequests, before && before.requestId, dutyDateOf(new Date()), groupId);
  if (!result.ok) {
    ptoMessage = "A past day stays on the record.";
    draw();
    restoreTab();
    return;
  }
  state.ptoRequests = result.requests;
  ptoMessage = "Cancelled on this phone.";
  await persist();
  const synced = await syncPto();
  if (synced && (synced.signedOut || synced.notSet)) {
    draw();
    restoreTab();
    return;
  }
  const saved = (state.ptoRequests || []).find((row) => (row.groupId || row.requestId) === groupId && row.status === "cancelled");
  ptoMessage = saved && saved.syncStatus === "uploaded"
    ? (wasPending ? "Request withdrawn." : "Cancelled and removed from Joe's calendar.")
    : "Cancelled on this phone. It will sync when the server is connected.";
  draw();
  restoreTab();
}

function drawUnsafe() {
  const root = $("crew_panels");
  if (!root) return;
  const today = dutyDateOf(new Date());
  const week = reportWeek(new Date());
  const review = guardStep("today", () => reviewDay(state, today)) || { blockers: ["review-unavailable"], visits: [], breaks: [], travel: [], rows: [] };
  const track = trackingLabel(tracking);
  const auth = photoServiceStatus();
  const connected = readDeviceConfig(localStorage).configured && serverHealthy;
  const syncLine = connected
    ? "Confirmed hours go to Joe's private sheet. Sunday email is sent from there."
    : "Sunday email is not connected.";
  root.innerHTML = `
    <section id="timecards_panel" class="crew" hidden>${guardHtml("Timecards", () => `
      ${tcInitialLoading ? loadingHtml({ label: "Loading…", compact: true }) : ""}
      ${privacyOpen ? `<section class="card" id="privacy_card"><h2>Privacy</h2><div class="fields"><div class="full noticebody">${privacyParagraphs(connected).map((p) => "<p>" + esc(p) + "</p>").join("")}
        <button type="button" class="btn secondary" id="privacy_ok">Notice read</button></div></div></section>` : ""}
      ${clockScreen(review, week, syncLine)}
      <details class="more" id="tc_more" ${moreOpen ? "open" : ""}>
        <summary>More</summary>
        <div class="more-body">
          <label class="f" for="tc_job">Job address</label>
          <input class="t" id="tc_job" list="shared_jobs" value="${esc(state.jobDraft)}">
          <p class="hint"><b>${esc(track.title)}</b> ${esc(track.detail)} Suggestions watch saved jobs only while you leave them on for today. That is not a driving route.</p>
          <label class="checkline"><input type="checkbox" id="tc_optin" ${state.locationOptIn ? "checked" : ""}> Allow a location suggestion when I tap the button</label>
          <div class="actions">
            <button type="button" class="btn secondary" id="tc_use">Use this job</button>
            <button type="button" class="btn secondary" id="tc_suggest">Suggest job from where I am</button>
            <button type="button" class="btn secondary" id="tc_arm">Arm job-site suggestions</button>
            <button type="button" class="btn secondary" id="tc_spot">Save this spot for matching</button>
          </div>
          <h3>Saved spots</h3>
          ${spotsHtml()}
          <div class="actions">
            <button type="button" class="btn secondary" id="tc_json">Download my hours (JSON)</button>
            <button type="button" class="btn secondary" id="tc_csv">Download my hours (CSV)</button>
            <button type="button" class="btn secondary" id="tc_pdf">Download my hours (PDF)</button>
          </div>
          <button type="button" class="btn secondary" id="tc_off">I didn't work this day</button>
          <p class="hint"><button type="button" class="textlink" id="holiday_previews">Holiday previews</button> · <button type="button" class="textlink privacy-reopen">Privacy notice</button></p>
        </div>
      </details>
      ${serverCard()}`)}
    </section>
    <section id="photos_panel" class="crew" hidden></section>
    <section id="scope_panel" class="crew" hidden>
      <p class="pilot">Each contractor's jobs, with the proposal, photos, materials, and T&amp;M in one place. Task prices are not shown.</p>
      ${guardHtml("Jobs", () => openJobId ? jobScreenHtml() : jobListHtml())}
    </section>
    <section id="pto_panel" class="crew" hidden>
      ${guardHtml("PTO", () => ptoScreen())}
    </section>
    <section id="tracker_panel" class="crew" hidden></section>`;
  try {
  $on("tc_name").addEventListener("change", async () => {
    state = setEmployeeName(state, $("tc_name").value).state;
    await persist();
  });
  $on("tc_job").addEventListener("input", () => { state = setJobDraft(state, $("tc_job").value).state; });
  if ($("privacy_ok")) $("privacy_ok").addEventListener("click", async () => {
    markPrivacyNoticeRead(localStorage);
    state = acknowledgePrivacy(state).state;
    privacyOpen = false;
    await persist();
    draw();
    restoreTab();
  });
  $on("tc_optin").addEventListener("change", async () => {
    state = setLocationOptIn(state, $("tc_optin").checked, new Date()).state;
    await persist();
    timeMessage = state.locationOptIn ? "Location suggestions can run when you tap the button." : "Location suggestions are off.";
    draw(); restoreTab();
  });
  $on("tc_use").addEventListener("click", () => useJob($("tc_job").value));
  $on("ph_use").addEventListener("click", () => useJob($("ph_job").value));
  $on("tc_suggest").addEventListener("click", () => suggestJob("timecards"));
  $on("ph_suggest").addEventListener("click", () => suggestJob("photos"));
  if ($("tc_punch")) $("tc_punch").addEventListener("click", () => onPunch());
  if ($("tc_break")) $("tc_break").addEventListener("click", () => startKind("break"));
  if ($("tc_resume")) $("tc_resume").addEventListener("click", () => {
    const open = openClockEntry();
    startKind("work", open ? open.row.jobLabel : "");
  });
  if ($("tc_out_yes")) $("tc_out_yes").addEventListener("click", () => finishClockOut());
  if ($("tc_out_no")) $("tc_out_no").addEventListener("click", () => { confirmOutOpen = false; draw(); restoreTab(); });
  if ($("tc_pick_cancel")) $("tc_pick_cancel").addEventListener("click", () => { jobPickerOpen = false; draw(); restoreTab(); });
  if ($("tc_pick_go")) $("tc_pick_go").addEventListener("click", () => finishClockIn($("tc_pick_text").value));
  document.querySelectorAll("[data-pick-job]").forEach((button) => button.addEventListener("click", () => {
    const field = $("tc_pick_text");
    if (field) field.value = button.getAttribute("data-pick-job");
    finishClockIn(button.getAttribute("data-pick-job"));
  }));
  $on("tc_spot").addEventListener("click", () => saveCurrentSpot());
  $on("tc_arm").addEventListener("click", async () => {
    await refreshAddressPins();
    const result = await armTracking(matchPins(), dutyDateOf(new Date()));
    const armWhy = {
      "background-unavailable": "This browser cannot watch job sites. Use the Android app.",
      "location-denied": "Location permission is off. Settings > Apps > Robinson Electrical > Location > Allow.",
      "background-location-not-granted": "Set Location to \"Allow all the time\" in Settings > Apps > Robinson Electrical > Location, then tap again.",
      "no-job-locations": "No job locations yet. Connect the server or save a spot on site.",
      "too-many-sites": "Too many job sites to watch at once."
    }[result.reason] || ("Could not turn on job-site alerts (" + (result.reason || "unknown") + ").");
    timeMessage = result.ok ? "Armed for today. Job-site alerts are on." : armWhy;
    tracking = await geofenceCapabilities();
    draw(); restoreTab();
  });
  root.querySelectorAll("[data-dj-addr],[data-dj-hours]").forEach((input) => input.addEventListener("input", () => keepDayJobs(collectDayJobs())));
  root.querySelectorAll("[data-dj-remove]").forEach((button) => button.addEventListener("click", () => {
    const rows = collectDayJobs();
    rows.splice(Number(button.getAttribute("data-dj-remove")), 1);
    keepDayJobs(rows);
    draw(); restoreTab();
  }));
  if ($("tc_dj_add")) $("tc_dj_add").addEventListener("click", () => {
    const rows = collectDayJobs();
    rows.push({ address: "", hours: "" });
    keepDayJobs(rows);
    draw(); restoreTab();
  });
  if ($("tc_dj_save")) $("tc_dj_save").addEventListener("click", () => saveDayJobsNow());
  if ($("tc_dj_date")) $("tc_dj_date").addEventListener("change", () => {
    dayJobDate = $("tc_dj_date").value || "";
    dayJobMessage = "";
    draw(); restoreTab();
  });
  $on("tc_confirm").addEventListener("click", async () => {
    const result = confirmDay(state, today, new Date());
    timeMessage = result.ok ? "Your day is confirmed. It is still only saved on this phone." : "Review the list before confirming.";
    if (result.ok) {
      state = result.state;
      try {
        const remote = await callBackend("/api/timecards/confirm", {
          dutyDate: today,
          confirmedAt: new Date().toISOString(),
          entries: buildEmployeeExport(state).entries.concat(buildEmployeeExport(state).outsidePayWeek || []).filter((row) => row.dutyDate === today && row.confirmationState === "confirmed" && !row.superseded),
          ...confirmDayJobsBody(today)
        });
        if (remote.signedOut) timeMessage = signedOutMessage;
        else timeMessage = remote.acknowledged
          ? "Your day is confirmed and the server accepted it. Sunday email is sent by the server, not this phone."
          : "Your day is confirmed on this phone. The server is not connected, so nothing was emailed.";
      } catch (err) {
        timeMessage = "Your day is confirmed on this phone. The server did not answer.";
      }
    }
    await persist(); draw(); restoreTab();
  });
  const previews = $("holiday_previews");
  if (previews) previews.addEventListener("click", () => openHolidayPreview());
  const more = $("tc_more");
  if (more) more.addEventListener("toggle", () => { moreOpen = more.open; });
  if ($("server_change")) $("server_change").addEventListener("click", () => {
    serverOpen = true;
    draw();
    restoreTab();
  });
  if ($("cfg_save")) $("cfg_save").addEventListener("click", async () => {
    const saved = saveDeviceConfig(localStorage, { url: $("cfg_url").value.trim(), token: $("cfg_token").value.trim() });
    timeMessage = saved.ok ? "Server setup saved on this phone." : "Enter the https web app address and the token from Joe.";
    if (saved.ok) {
      syncUploaderAuth();
      try {
        const health = await postBackend(readDeviceConfig(localStorage), "/api/health", {});
        serverHealthy = !!(health.ok && health.data && health.data.ok === true);
        photosConnected = !!(serverHealthy && health.data.photos === true);
        if (health.data && typeof health.data.theme === "string") themeOverride = health.data.theme;
        serverOpen = !serverHealthy;
        timeMessage = serverHealthy ? "Connected to Robinson Electrical." : "Saved on this phone. The server did not answer.";
        if (serverHealthy) {
          scheduleLoaded = false;
          await refreshSharedJobs();
        }
        paintHoliday(themeOverride);
      } catch (err) {
        serverHealthy = false;
        serverOpen = true;
        timeMessage = "Saved on this phone. The server did not answer.";
      }
    }
    draw(); restoreTab();
  });
  $on("tc_off").addEventListener("click", async () => {
    const result = confirmDidNotWork(state, today, new Date());
    timeMessage = result.ok ? "Recorded that you did not work. No hours were added." : "Resolve open items, or confirm the hours you entered.";
    if (result.ok) state = result.state;
    await persist(); draw(); restoreTab();
  });
  $on("tc_json").addEventListener("click", () => download("timecard.json", JSON.stringify(buildEmployeeExport(state), null, 2), "application/json"));
  $on("tc_csv").addEventListener("click", () => download("timecard.csv", toCsv(buildEmployeeExport(state)), "text/csv"));
  $on("tc_pdf").addEventListener("click", () => downloadPdf());
  $on("ph_files").addEventListener("change", (event) => addFiles(event.target.files));
  } catch (err) { reportError("timecards buttons", err); }
  try {
  // The job screen does not draw the jobs list, so #scope_find is not there while a job is open.
  if ($("scope_find")) $("scope_find").addEventListener("click", () => findScopeFromHere());
  root.querySelectorAll("[data-scope-job]").forEach((button) => button.addEventListener("click", () => {
    pickScopeJob(button.getAttribute("data-scope-job") || "");
  }));
  if ($("job_back")) $("job_back").addEventListener("click", () => closeJobScreen(false));
  root.querySelectorAll("[data-open-file]").forEach((button) => button.addEventListener("click", () => openFileFromServer(button)));
  root.querySelectorAll("[data-open-proposal]").forEach((button) => button.addEventListener("click", () => openProposalTasks(button)));
  if ($("proposal_back")) $("proposal_back").addEventListener("click", () => closeProposalTasks(false));
  root.querySelectorAll("[data-proposal-retry]").forEach((button) => button.addEventListener("click", () => { fetchProposalTasks(); }));
  root.querySelectorAll("[data-file-job]").forEach((button) => button.addEventListener("click", () => fileJob(button.getAttribute("data-file-job"), true)));
  root.querySelectorAll("[data-unfile-job]").forEach((button) => button.addEventListener("click", () => fileJob(button.getAttribute("data-unfile-job"), false)));
  root.querySelectorAll("[data-accept-proposal]").forEach((button) => button.addEventListener("click", () => acceptProposal(button.getAttribute("data-accept-proposal"))));
  root.querySelectorAll("[data-archive-job]").forEach((button) => button.addEventListener("click", () => archiveJob(button.getAttribute("data-archive-job"))));
  root.querySelectorAll("[data-restore-job]").forEach((button) => button.addEventListener("click", () => {
    const jobId = button.getAttribute("data-restore-job");
    const job = (jobs.jobs || []).find((item) => item.jobId === jobId);
    if (job && job.status === "filed") fileJob(jobId, false);
    else restoreJob(jobId);
  }));
  // Bound on the elements themselves, so a pick that finishes after a redraw still lands (a replaced input keeps its own listener).
  if ($("job_photo_files")) $("job_photo_files").addEventListener("change", (event) => onJobPhotosPicked(event.target));
  if ($("job_photo_stage")) $("job_photo_stage").addEventListener("change", (event) => { jobPhotoStage = event.target.value; });
  if ($("job_photo_upload")) $("job_photo_upload").addEventListener("click", () => {
    const input = $("job_photo_files");
    if (input && input.files && input.files.length) onJobPhotosPicked(input);
    else retryJobPhotos();
  });
  root.querySelectorAll("[data-job-edit]").forEach((button) => button.addEventListener("click", () => fillJobEditor(button.getAttribute("data-job-edit"))));
  if ($("job_add")) $("job_add").addEventListener("click", () => submitJob(false));
  if ($("job_save")) $("job_save").addEventListener("click", () => submitJob(true));
  if ($("job_detail_save")) $("job_detail_save").addEventListener("click", () => saveJobContacts());
  if ($("job_archive")) $("job_archive").addEventListener("click", () => archiveOpenJob());
  } catch (err) { reportError("jobs buttons", err); }
  try {
  const ptoHours = $("pto_hours");
  if ($("pto_prev")) $("pto_prev").addEventListener("click", () => { shiftPtoMonth(-1); });
  if ($("pto_next")) $("pto_next").addEventListener("click", () => { shiftPtoMonth(1); });
  root.querySelectorAll("[data-pto-date]").forEach((button) => button.addEventListener("click", () => onPtoDate(button.getAttribute("data-pto-date"), ptoHours ? ptoHours.value : "8")));
  if ($("pto_send_range")) $("pto_send_range").addEventListener("click", () => onPtoRange());
  root.querySelectorAll("[data-pto-cancel]").forEach((button) => button.addEventListener("click", () => onPtoCancel(button.getAttribute("data-pto-cancel"))));
  root.querySelectorAll("[data-pto-approve]").forEach((button) => button.addEventListener("click", () => onPtoDecision(button.getAttribute("data-pto-approve"), "approve")));
  root.querySelectorAll("[data-pto-deny]").forEach((button) => button.addEventListener("click", () => onPtoDecision(button.getAttribute("data-pto-deny"), "deny")));
  if ($("own_log")) $("own_log").addEventListener("click", () => onOwnPtoLog());
  root.querySelectorAll("[data-own-unlog]").forEach((button) => button.addEventListener("click", () => onOwnPtoUnlog(button.getAttribute("data-own-unlog"))));
  $on("ph_upload").addEventListener("click", async () => {
    if (!photosConnected) await refreshServerHealth();
    const transport = photoTransport();
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < state.photos.length; i += 1) {
      if (state.photos[i].status === "uploaded") continue;
      const result = await uploadPhoto(state.photos[i], transport);
      state.photos[i] = result.photo;
      if (result.ok) { sent += 1; invalidateJob((result.photo && result.photo.jobId) || ""); } else if (transport.configured) failed += 1;
    }
    photoMessage = !transport.configured
      ? "Not connected. Photos stay on this phone. Nothing was uploaded."
      : sent + " uploaded." + (failed ? " " + failed + " did not upload and stay on this phone." : "");
    await persist(); draw(); show("scope");
  });
  } catch (err) { reportError("pto buttons", err); }
  try {
  root.querySelectorAll("[data-accept]").forEach((button) => button.addEventListener("click", async () => {
    const result = acceptSuggestion(state, button.getAttribute("data-accept"), new Date());
    if (result.ok) state = result.state;
    timeMessage = result.ok ? "Suggestion added to your day. Confirm the day when the review looks right." : "That suggestion needs a start and an end first.";
    await persist(); draw(); restoreTab();
  }));
  root.querySelectorAll("[data-reject]").forEach((button) => button.addEventListener("click", async () => {
    const reason = button.parentElement.querySelector("input").value;
    const result = rejectSuggestion(state, button.getAttribute("data-reject"), reason, new Date());
    timeMessage = result.ok ? "Suggestion removed from your hours." : "Say why you are removing it.";
    if (result.ok) state = result.state;
    await persist(); draw(); restoreTab();
  }));
  root.querySelectorAll("[data-note]").forEach((input) => input.addEventListener("change", async () => {
    const result = editEntry(state, input.getAttribute("data-note"), { workNote: input.value }, new Date());
    timeMessage = result.ok ? "Note saved on this phone." : "The note is limited to 200 characters.";
    if (result.ok) state = result.state;
    await persist();
  }));
  root.querySelectorAll("[data-drop-pin]").forEach((button) => button.addEventListener("click", async () => {
    state = deletePin(state, button.getAttribute("data-drop-pin"), new Date()).state;
    await persist(); draw(); restoreTab();
  }));
  } catch (err) { reportError("review buttons", err); }
  root.querySelectorAll("[data-app-reload]").forEach((button) => button.addEventListener("click", () => { try { location.reload(); } catch { /* ignore */ } }));
  guardStep("job tracker", () => bindTracker());
  guardStep("job list", () => fillJobList());
  guardStep("clock", () => paintClock());
  if (punchFlash) {
    const flash = punchFlash;
    setTimeout(() => { if (punchFlash === flash) punchFlash = ""; }, 900);
  }
  guardStep("tab", () => restoreTab());
  paintPtoBadge();
  Promise.resolve().then(() => ensureOpenStageThumbs()).catch((err) => reportError("photo previews", err));
}

/** Every redraw goes through here: if drawing fails, the tabs still get a panel each with the reason. */
function draw() {
  try { drawUnsafe(); return; }
  catch (err) { reportError("draw", err); }
  const root = $("crew_panels");
  if (!root) return;
  const note = (label) => '<section class="card"><h2>' + esc(label) + '</h2><p class="warn">This screen could not open: ' + esc(lastAppError) + '</p><div class="actions"><button type="button" class="btn secondary" data-app-reload="1">Try again</button></div></section>';
  try {
    root.innerHTML = '<section id="timecards_panel" class="crew" hidden>' + note("Timecards") + '</section><section id="photos_panel" class="crew" hidden>' + note("Job photos") + '</section><section id="scope_panel" class="crew" hidden>' + note("Jobs") + '</section><section id="pto_panel" class="crew" hidden>' + note("PTO") + "</section>";
    root.querySelectorAll("[data-app-reload]").forEach((button) => button.addEventListener("click", () => { try { location.reload(); } catch { /* ignore */ } }));
    restoreTab();
  } catch (err) { reportError("fallback", err); }
}

function reviewHtml(review) {
  const blocks = review.blockers.map((item) => {
    if (item === "review-suggestions") return "Accept or remove each suggested visit before you confirm.";
    if (item === "missing-end") return "A visit is missing a start or end. Set it before you confirm. Nothing was guessed.";
    if (item === "overlap") return "Two intervals overlap. Change them before you confirm.";
    return item;
  });
  return `<section class="card"><h2>Review today before you confirm</h2><div class="fields"><div class="full">
    ${blocks.map((line) => '<p class="warn">' + esc(line) + "</p>").join("")}
    <h3>Job visits</h3>
    ${review.visits.length ? review.visits.map(rowHtml).join("") : "<p>No job visits yet.</p>"}
    <h3>Breaks</h3>
    <p class="hint">Paid. Not subtracted.</p>
    ${review.breaks.length ? review.breaks.map(rowHtml).join("") : "<p>No breaks recorded.</p>"}
    <h3>Travel</h3>
    <p class="hint">Travel between jobs is added to the next job.</p>
  </div></div></section>`;
}

function revisionConfirmed(entryId, revision) {
  return (state.confirmations || []).some((confirmation) =>
    (confirmation.entries || []).some((ref) => ref.entryId === entryId && ref.revision === revision)
  );
}

function dayAlreadyConfirmed(review) {
  const recorded = review.visits.concat(review.breaks, review.travel)
    .filter((item) => item.row.status === "recorded" && item.row.start && item.row.end);
  return recorded.length > 0 && recorded.every((item) => revisionConfirmed(item.entry.entryId, item.row.revision));
}

function rowHtml(item) {
  const row = item.travel ? { ...item.row, ...item.travel } : item.row;
  let label = "Provisional";
  if (row.status === "suggested") label = "Suggested — not hours yet";
  else if (!row.start || !row.end) label = "Open — end missing";
  else if (revisionConfirmed(item.entry.entryId, row.revision)) label = "Confirmed";
  const note = row.kind === "work" ? '<label class="f">Work note, optional</label><input class="t" maxlength="200" data-note="' + esc(item.entry.entryId) + '" value="' + esc(row.workNote || "") + '">' : "";
  const choice = row.status === "suggested" ? '<div class="actions"><button type="button" class="btn secondary" data-accept="' + esc(item.entry.entryId) + '">Accept suggestion</button><input class="t" placeholder="Why remove it"><button type="button" class="btn secondary" data-reject="' + esc(item.entry.entryId) + '">Remove</button></div>' : "";
  const travelLine = row.travelMinutes ? "<p>" + esc(row.travelMinutes) + " min travel from " + esc(row.travelFromJobLabel || "the previous job") + " is included on this job.</p>" : "";
  const when = row.intervalStart && row.intervalStart !== row.start
    ? esc(safeLabel(row.intervalStart)) + " to " + esc(row.end ? safeLabel(row.end) : "end not set") + " (on site " + esc(safeLabel(row.onSiteStart || row.start)) + ")"
    : esc(row.start ? safeLabel(row.start) : "start not set") + " to " + esc(row.end ? safeLabel(row.end) : "end not set");
  return `<article class="visit"><b>${esc(row.jobLabel)}</b> <span class="pill">${esc(label)}</span><p>${esc(row.kind)} · ${when}</p>${travelLine}${row.kind === "break" ? "<p>Paid break.</p>" : ""}${row.lowAccuracy ? "<p>Location was coarse or unavailable.</p>" : ""}${note}${choice}<p class="hint">${esc(statusWord(row.syncStatus))}</p></article>`;
}

function spotsHtml() {
  return (state.pins || []).map((pin) => '<p>' + esc(pin.jobLabel) + ' <button type="button" class="btn secondary" data-drop-pin="' + esc(pin.jobId) + '">Remove spot</button></p>').join("") || "<p>No saved spots.</p>";
}

function serverCard() {
  const config = readDeviceConfig(localStorage);
  if (config.configured && serverHealthy && !serverOpen) {
    return '<section class="card"><p class="connectedline">Connected to Robinson Electrical ✓ <button type="button" class="textlink" id="server_change">Change</button></p></section>';
  }
  const hint = signedOutMessage
    ? signedOutMessage
    : (config.configured
    ? "The address is saved on this phone. The token stays hidden."
    : "No server is configured. Time and photos stay on this phone.");
  const tokenHint = config.hasToken ? "Token saved. Paste a new one to replace it." : "Paste the token Joe gives you";
  return '<section class="card"><h2>Server</h2><p class="hint">' + esc(hint) + '</p><div class="fields"><div class="full"><label class="f" for="cfg_url">Backend web app URL</label><input class="t" id="cfg_url" value="' + esc(config.url) + '" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off"></div><div class="full"><label class="f" for="cfg_token">Employee token</label><input class="t" id="cfg_token" type="password" value="" placeholder="' + esc(tokenHint) + '" autocomplete="off"></div></div><button type="button" class="btn secondary" id="cfg_save">Save server setup</button></section>';
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(binary);
}

function photoDateStamp(photo) {
  if (photo.dateStamp) return photo.dateStamp;
  const m = String(photo.fileName || "").match(/ - (\d{4}-\d{2}-\d{2}) - /);
  return m ? m[1] : "";
}

function photoTransport() {
  const config = readDeviceConfig(localStorage);
  // The phone no longer decides on its own that uploads are "not connected". It asks the server and shows the server's answer.
  if (!config.configured) return { configured: false };
  return {
    configured: true,
    async send({ photo }) {
      const bytes = await storedUploadBytes(photo);
      if (!bytes) return { acknowledged: false, error: "the photo is no longer stored on this phone" };
      const route = "/api/job-photos/contractors/" + encodeURIComponent(photo.contractor)
        + "/jobs/" + encodeURIComponent(photo.jobLabel)
        + "/stages/" + encodeURIComponent(photo.stage);
      let remote;
      try {
        remote = await callBackend(route, {
          contentBase64: bytesToBase64(bytes),
          dateStamp: photoDateStamp(photo),
          uniqueId: String(photo.photoId).slice(-8),
          jobId: photo.jobId
        });
      } catch (err) {
        return { acknowledged: false, error: "could not reach the server (" + String((err && err.message) || "no connection").slice(0, 60) + ")" };
      }
      if (remote && remote.signedOut) return { acknowledged: false, error: "this phone was signed out" };
      if (remote && remote.falseUnauthenticated) return { acknowledged: false, error: "the server refused this upload, but this phone's token still works. Tap Retry" };
      if (remote && remote.ok) return remote.data;
      return { acknowledged: false, error: describeRemote(remote, "photo uploads") };
    }
  };
}

/** The saved bytes for one photo, shrunk first if an older version kept it full size. Null when it is gone. */
async function storedUploadBytes(photo) {
  const stored = await blobStore.get(photo.photoId);
  if (!stored) return null;
  let bytes = stored instanceof Uint8Array ? stored : new Uint8Array(stored);
  // Photos saved by older versions (or before shrinking worked) are full size: shrink them before sending.
  if (bytes.length > 1500000) {
    try {
      const small = await shrinkPhoto(new Blob([bytes], { type: "image/jpeg" }), bytes);
      if (small.shrunk) { bytes = small.bytes; blobStore.put(photo.photoId, small.bytes).catch(() => {}); }
    } catch { /* send the original */ }
  }
  return bytes;
}

// ---- 1.10.11: background uploads on Android (keep going after the app is closed) ----
let nativeUploaderCache;
let nativePollTimer = 0;
let nativePolling = false;
let nativeSentSinceOpen = 0;
let nativeFailures = [];

function nativeUploader() {
  if (nativeUploaderCache === undefined) {
    try { nativeUploaderCache = uploaderFromCapacitor(globalThis.Capacitor); } catch { nativeUploaderCache = null; }
  }
  return nativeUploaderCache;
}

/** The background uploader keeps its own copy of the server address and token, so it can send while the app is closed. */
function syncUploaderAuth() {
  const up = nativeUploader();
  if (!up || typeof up.configure !== "function") return Promise.resolve();
  const config = readDeviceConfig(localStorage);
  return Promise.resolve().then(() => up.configure({ url: config.url || "", token: config.configured ? config.token : "" })).catch((err) => reportError("uploader-auth", err));
}

async function askNotificationsOnce() {
  const up = nativeUploader();
  if (!up || typeof up.requestNotifications !== "function") return;
  try {
    if (localStorage.getItem("re_notif_asked")) return;
    localStorage.setItem("re_notif_asked", "1");
    await up.requestNotifications();
  } catch { /* uploads work without the notification */ }
}

async function nativePayload(photo) {
  const bytes = await storedUploadBytes(photo);
  if (!bytes) return { fail: "the photo is no longer stored on this phone" };
  return { contentBase64: bytesToBase64(bytes), dateStamp: photoDateStamp(photo), uniqueId: String(photo.photoId).slice(-8) };
}

/** Hand photos already saved on this phone to the background uploader and start it. */
async function queueToNative(photos, earlierProblems) {
  const up = nativeUploader();
  nativeFailures = (earlierProblems || []).slice();
  await askNotificationsOnce();
  await syncUploaderAuth();
  const total = photos.length;
  setJobPhotoStatus("Handing " + total + " photo" + (total === 1 ? "" : "s") + " to the background uploader…", "busy");
  const handed = await handOff(up, photos, nativePayload);
  const failedIds = new Map(handed.failed.map((row) => [row.photo.photoId, row.reason]));
  const ids = new Set(photos.map((photo) => photo.photoId));
  state.photos = state.photos.map((photo) => {
    if (!ids.has(photo.photoId) || photo.status === "uploaded") return photo;
    if (failedIds.has(photo.photoId)) return { ...photo, status: "failed", lastError: failedIds.get(photo.photoId) };
    return { ...photo, status: "pending-upload", lastError: "" };
  });
  handed.failed.forEach((row) => nativeFailures.push({ name: row.photo.fileName || row.photo.photoId, reason: row.reason }));
  try { await persist(); } catch { /* kept in memory */ }
  try { await up.start(); } catch (err) { reportError("uploader-start", err); }
  await pollNative(true);
  return handed;
}

function stopNativePoll() {
  if (nativePollTimer) clearTimeout(nativePollTimer);
  nativePollTimer = 0;
}

function scheduleNativePoll() {
  if (nativePollTimer) return;
  nativePollTimer = setTimeout(() => {
    nativePollTimer = 0;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    pollNative().catch(() => {});
  }, 2000);
}

/** Read the background queue: mark finished photos, show progress, and keep watching while photos are waiting. */
async function pollNative(force) {
  const up = nativeUploader();
  if (!up || typeof up.status !== "function") return null;
  if (nativePolling && !force) return null;
  nativePolling = true;
  let status = null;
  try { status = await up.status(); } catch { status = null; } finally { nativePolling = false; }
  if (!status) return null;
  const results = Array.isArray(status.results) ? status.results : [];
  if (results.length) {
    const applied = applyResults(state.photos, results);
    state.photos = applied.photos;
    nativeSentSinceOpen += applied.sent;
    applied.failed.forEach((row) => nativeFailures.push(row));
    try { await persist(); } catch { /* kept in memory */ }
    try { await up.ackResults({ photoIds: applied.acked }); } catch { /* read again next time */ }
  }
  const queued = Number(status.queued) || 0;
  const line = queueStatusText(status);
  if (line && openJobId) {
    const extra = nativeFailures.length ? " Not uploaded: " + summarizeFailures(nativeFailures) + "." : "";
    setJobPhotoStatus(line.text + extra, nativeFailures.length && line.kind === "ok" ? "warn" : line.kind);
  }
  if (queued && status.state !== "running" && status.state !== "signed-out" && status.work !== "running" && status.work !== "enqueued") {
    try { await up.start(); } catch { /* the next look starts it */ }
  }
  if (queued) scheduleNativePoll();
  else {
    stopNativePoll();
    if (nativeSentSinceOpen && openJobId) {
      nativeSentSinceOpen = 0;
      invalidateJob(openJobId);
      try { await reloadJobDetail(openJobId); } catch { /* next open refreshes */ }
      draw(); show("scope");
    }
  }
  return status;
}

let updateCheckBusy = false;
let pendingUpdate = null;

function paintUpdateBanner(offer) {
  const banner = document.getElementById("update_banner");
  if (!banner) return;
  pendingUpdate = offer || null;
  banner.hidden = !offer;
}

async function checkAppUpdate() {
  if (updateCheckBusy) return;
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    paintUpdateBanner(null);
    return;
  }
  updateCheckBusy = true;
  try {
    // Use postBackend, not callBackend: an older live server answers this path with unauthenticated,
    // and that must not sign the phone out.
    const remote = await postBackend(config, "/api/app-version", {});
    const data = remote && remote.data ? remote.data : null;
    paintUpdateBanner(updateOffer(APP_VERSION_CODE, data));
  } catch {
    paintUpdateBanner(null);
  } finally {
    updateCheckBusy = false;
  }
}

async function refreshServerHealth() {
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    serverHealthy = false;
    return;
  }
  try {
    const health = await postBackend(config, "/api/health", {});
    serverHealthy = !!(health.ok && health.data && health.data.ok === true);
        photosConnected = !!(serverHealthy && health.data.photos === true);
    if (health.data && typeof health.data.theme === "string") themeOverride = health.data.theme;
  } catch {
    serverHealthy = false;
  }
}

function holidayAttr(theme) {
  if (!theme) return "";
  if (theme === "fall") return "thanksgiving";
  if (theme.startsWith("subtle-")) return theme.slice(7);
  return theme;
}

function applyHoliday(root, theme) {
  if (!root) return;
  const attr = holidayAttr(theme);
  const mode = !theme ? "" : (theme === "fall" ? "fall" : (theme.startsWith("subtle-") ? "subtle" : (theme === "winter" || theme === "happy-holidays" ? theme : "full")));
  root.setAttribute("data-holiday", attr);
  root.setAttribute("data-holiday-mode", mode);
  const layer = root.querySelector(".logo-theme");
  const banner = root.querySelector(".holiday-banner");
  const greet = root.querySelector(".holiday-greet");
  const ring = root.querySelector(".light-ring");
  const tint = root.querySelector(".logo-tint");
  const greeting = theme ? themeGreeting(theme) : "";
  if (layer) {
    layer.innerHTML = theme ? themeDecor(theme) : "";
    layer.hidden = !theme || !themeDecor(theme);
  }
  if (banner) {
    banner.innerHTML = theme ? themeBanner(theme) : "";
    banner.hidden = !theme || !themeBanner(theme);
  }
  if (greet) {
    greet.textContent = greeting;
    greet.hidden = !greeting;
  }
  if (ring) {
    ring.innerHTML = theme ? themeRing(theme) : "";
    ring.hidden = !theme || !themeRing(theme);
  }
  if (tint) tint.hidden = attr !== "valentines";
  root.querySelectorAll(".santa-fly, .ghost").forEach((node) => {
    const extra = Math.random() * 8;
    const current = parseFloat(node.style.animationDelay) || 0;
    node.style.animationDelay = (current + extra).toFixed(2) + "s";
  });
}

function paintHoliday(override) {
  applyHoliday(document.getElementById("app_header"), resolveTheme(new Date(), override) || "");
}

function openHolidayPreview() {
  const panel = document.getElementById("holiday_preview");
  const list = document.getElementById("holiday_preview_list");
  const play = document.getElementById("holiday_preview_play");
  if (!panel || !list || !play) return;
  list.hidden = false;
  play.hidden = true;
  list.innerHTML = PREVIEW_IDS.map((id) => '<button type="button" class="listpick" data-preview="' + id + '">' + previewLabel(id) + "</button>").join("");
  list.querySelectorAll("[data-preview]").forEach((button) => {
    button.addEventListener("click", () => playHolidayPreview(button.getAttribute("data-preview")));
  });
  panel.hidden = false;
}

function playHolidayPreview(theme) {
  const list = document.getElementById("holiday_preview_list");
  const play = document.getElementById("holiday_preview_play");
  const stage = document.getElementById("holiday_preview_stage");
  if (list) list.hidden = true;
  if (play) play.hidden = false;
  applyHoliday(stage, theme);
}

function closeHolidayPreview() {
  const panel = document.getElementById("holiday_preview");
  if (panel) panel.hidden = true;
}

function scopeHtml() {
  if (!scopeView || !scopeView.tasks || !scopeView.tasks.length) {
    return "<p><b>No bid scope for this job</b></p>";
  }
  return "<p><b>" + esc(scopeView.address) + "</b></p><ol>" + scopeView.tasks.map((task) => {
    return '<li class="scope-task"><input type="checkbox" disabled aria-label="Task"><span>' + esc(task) + "</span></li>";
  }).join("") + "</ol>";
}

function photoOpenKey(stageId) { return String(openJobId || "") + "|" + stageId; }

function rememberThumb(id, value) {
  photoThumbs.delete(id);
  photoThumbs.set(id, value);
  while (photoThumbs.size > 300) photoThumbs.delete(photoThumbs.keys().next().value);
}

function stageRows(stageId) {
  return (((jobDetail && jobDetail.photos) || {})[stageId]) || [];
}

function paintThumbs(ids) {
  if (typeof document === "undefined") return;
  const wanted = new Set(ids);
  document.querySelectorAll("[data-photo-view]").forEach((tile) => {
    const id = tile.getAttribute("data-photo-view");
    if (!wanted.has(id)) return;
    const row = stageRows(tile.getAttribute("data-photo-stage")).find((item) => item.id === id) || { name: "Photo" };
    tile.innerHTML = tileInnerHtml(row, photoThumbs.get(id), esc);
  });
  document.querySelectorAll("details[data-photo-section][open]").forEach((section) => {
    const stageId = section.getAttribute("data-photo-section");
    const failed = stageRows(stageId).map((row) => photoThumbs.get(row.id)).filter((thumb) => thumb && thumb.error);
    const old = section.querySelector("[data-photo-note]");
    if (!failed.length) { if (old) old.remove(); return; }
    const text = failed.length + " preview" + (failed.length === 1 ? "" : "s") + " could not load (" + failed[0].error + "). You can still tap a photo to try opening it. Close and reopen this section to retry.";
    if (old) { old.textContent = text; return; }
    const note = document.createElement("p");
    note.className = "warn";
    note.setAttribute("data-photo-note", "1");
    note.textContent = text;
    const grid = section.querySelector(".photo-grid");
    if (grid) section.insertBefore(note, grid);
  });
}

async function loadThumbBatch(jobId, ids) {
  let failure = "";
  try {
    const remote = await callBackend("/api/jobs/photo-thumbs", { ids });
    if (remote && remote.signedOut) failure = "signed out";
    else {
      const data = (remote && remote.data) || {};
      if (data.ok === true && Array.isArray(data.photos)) {
        data.photos.forEach((photo) => {
          if (!photo || !photo.id) return;
          rememberThumb(photo.id, photo.ok && photo.contentBase64 ? dataUrl(photo.mimeType, photo.contentBase64) : { error: String(photo.reason || "preview failed") });
        });
      } else failure = describeRemote(remote);
    }
  } catch (err) {
    failure = String((err && err.message) || "preview failed");
  }
  ids.forEach((id) => {
    if (failure || !photoThumbs.has(id)) rememberThumb(id, { error: failure || "no preview came back" });
    photoThumbBusy.delete(id);
  });
  if (openJobId === jobId) paintThumbs(ids);
}

// Fetch previews only for sections that are open, a dozen at a time, two requests at once.
async function ensureOpenStageThumbs() {
  if (!openJobId || !jobDetail || !jobDetail.photos) return;
  const jobId = openJobId;
  const need = [];
  STAGES.forEach((stage) => {
    if (!photoOpen.has(photoOpenKey(stage.id))) return;
    stageRows(stage.id).forEach((row) => {
      if (row.id && !photoThumbs.has(row.id) && !photoThumbBusy.has(row.id)) need.push(row.id);
    });
  });
  if (!need.length) return;
  need.forEach((id) => photoThumbBusy.add(id));
  const batches = chunkIds(need, THUMB_BATCH);
  let next = 0;
  const worker = async () => { while (next < batches.length) await loadThumbBatch(jobId, batches[next++]); };
  await Promise.all([worker(), worker()]);
}

async function fetchLargePhoto(row) {
  if (photoLarge.has(row.id)) return photoLarge.get(row.id);
  const remote = await callBackend("/api/jobs/photo-view", { id: row.id });
  if (remote && remote.signedOut) throw new Error("you are signed out");
  const data = (remote && remote.data) || {};
  if (!(data.ok === true && data.contentBase64)) throw new Error(describeRemote(remote));
  const url = dataUrl(data.mimeType, data.contentBase64);
  photoLarge.set(row.id, url);
  while (photoLarge.size > 6) photoLarge.delete(photoLarge.keys().next().value);
  return url;
}

function wirePhotoSections() {
  if (photoSectionsWired || typeof document === "undefined") return;
  photoSectionsWired = true;
  photoViewer = createPhotoViewer({
    document,
    window,
    fetchLarge: fetchLargePhoto,
    prefetch: (row) => { fetchLargePhoto(row).catch(() => {}); }
  });
  document.addEventListener("toggle", (event) => {
    const node = event.target;
    if (!node || !node.matches || !node.matches("details[data-photo-section]")) return;
    const key = photoOpenKey(node.getAttribute("data-photo-section"));
    if (node.open === photoOpen.has(key)) return;
    if (node.open) {
      photoOpen.add(key);
      stageRows(node.getAttribute("data-photo-section")).forEach((row) => {
        const thumb = photoThumbs.get(row.id);
        if (thumb && thumb.error) photoThumbs.delete(row.id);
      });
    } else photoOpen.delete(key);
    draw();
  }, true);
  document.addEventListener("click", (event) => {
    const tile = event.target && event.target.closest ? event.target.closest("[data-photo-view]") : null;
    if (!tile) return;
    const rows = stageRows(tile.getAttribute("data-photo-stage"));
    const at = rows.findIndex((row) => row.id === tile.getAttribute("data-photo-view"));
    if (at >= 0) photoViewer.open(rows, at);
  });
}

function photoStageHtml() {
  const photos = (jobDetail && jobDetail.photos) || {};
  const blocks = STAGES.map((stage) => photoSectionHtml({
    stage,
    rows: photos[stage.id] || [],
    open: photoOpen.has(photoOpenKey(stage.id)),
    thumbs: photoThumbs,
    esc
  })).join("");
  const chosenStage = jobPhotoStage || (STAGES[0] && STAGES[0].id) || "";
  const unsent = openJobId ? (state.photos || []).filter((photo) => photo.jobId === openJobId && photo.status !== "uploaded").length : 0;
  return blocks + '<div class="fields"><div class="full"><label class="f" for="job_photo_stage">Add photos to this job</label><select class="t" id="job_photo_stage">' + STAGES.map((stage) => '<option value="' + stage.id + '"' + (stage.id === chosenStage ? " selected" : "") + ">" + esc(stage.label) + "</option>").join("") + '</select></div></div><div class="actions"><label class="btn secondary attach" for="job_photo_files">Choose photos</label><input class="filepick" id="job_photo_files" type="file" accept="image/*" multiple><button type="button" class="btn" id="job_photo_upload">' + (unsent ? "Retry " + unsent + " not uploaded" : "Upload chosen photos") + '</button></div><p class="hint">Pick the stage, tap Choose photos (up to 200 at once), and the photos upload as soon as you tap Done.</p><div id="job_photo_status" role="status" aria-live="polite">' + jobPhotoStatusHtml() + "</div>";
}

/** The jobs list: contractors, the bid finder, the calendar, and Joe's editor. */
function jobListHtml() {
  return `<section class="card"><h2>Jobs</h2>
        ${jobsUpdating ? updatingHintHtml() : ""}
        <p class="hint">${esc(scopeMessage || "Open a contractor, then pick the job.")}</p>
        ${scopeHtml()}
        <div class="actions">
          <button type="button" class="btn secondary" id="scope_find">Find bid from where I am</button>
        </div>
        <label class="f" for="job_search">Find a job</label>
        <input class="t" type="search" id="job_search" value="${esc(jobSearch)}" placeholder="Address or contractor" autocomplete="off">
        <h3>Contractors</h3>
        <div id="scope_jobs">${jobButtons()}</div>
      </section>
      ${scheduleHtml()}
      ${otherAddressPhotosHtml()}
      ${canEditJobs ? jobEditorHtml() : ""}`;
}

/** A tapped job gets its own screen. Back (or the phone's back button) returns to the list as it was. */
function jobScreenHtml() {
  if (proposalView && proposalView.jobId === openJobId) return proposalTasksHtml(proposalView, esc);
  return '<div class="jobscreen-bar"><button type="button" class="btn secondary" id="job_back" data-job-back="1">← Back to jobs</button></div>' + jobDetailHtml();
}

/** Loading ring while the shared job list is being read, unless this phone already has jobs saved. */
function jobsStillLoading() {
  return jobsLoading && !((jobs && jobs.jobs) || []).some((job) => job && job.status !== "archived");
}

function archivedJobsHtml() {
  const rows = (jobs.jobs || []).filter((job) => job && job.status === "archived");
  if (!rows.length) return "";
  const body = rows.map((job) => {
    const restore = canEditJobs ? '<button type="button" class="btn secondary" data-restore-job="' + esc(job.jobId) + '">Restore</button>' : "";
    return '<div class="proposal-row"><button type="button" class="listpick" data-scope-job="' + esc(job.jobId) + '">' + esc(job.jobLabel) + (job.client ? " — " + esc(job.client) : "") + "</button>" + restore + "</div>";
  }).join("");
  return '<details class="card" data-group="archived"><summary>Archived (' + rows.length + ")</summary>" + body + "</details>";
}

let jobSearch = "";

function savedOpenGroups() {
  try { return JSON.parse(localStorage.getItem("re_jobs_open_groups") || "[]"); } catch { return []; }
}

function rememberOpenGroups() {
  const groups = [];
  document.querySelectorAll("#scope_jobs details[data-group]").forEach((node) => {
    if (node.open) groups.push(node.getAttribute("data-group"));
  });
  try { localStorage.setItem("re_jobs_open_groups", JSON.stringify(groups)); } catch { /* the list still works */ }
}

function jobMatchesSearch(job, query) {
  if (!query) return true;
  const hay = (String(job.jobLabel || "") + " " + String(job.client || "") + " " + String(job.status || "")).toLowerCase();
  return hay.indexOf(query) !== -1;
}

function jobStatusWord(job) {
  if (!job) return "";
  if (job.status === "proposal") return "Proposal";
  if (job.status === "filed" || job.status === "archived") return "Filed";
  return "Active";
}

function fileAwayButtonHtml(jobId, label) {
  if (filingJobs.has(jobId)) return '<button type="button" class="btn secondary" disabled aria-busy="true"><span class="re-spin" aria-hidden="true"></span> Filing…</button>';
  return '<button type="button" class="btn secondary" data-file-job="' + esc(jobId) + '">' + esc(label || "File away") + "</button>";
}

function jobRowErrorHtml(jobId) {
  return fileErrors[jobId] ? '<p class="re-row-error" role="alert">' + esc(fileErrors[jobId]) + "</p>" : "";
}

function jobRowHtml(job, filed) {
  const current = job.jobId === jobReturn.jobId ? " current" : "";
  const tag = job.status === "proposal" ? '<span class="tag">Proposal</span> ' : "";
  const pick = '<button type="button" class="listpick' + current + '" data-scope-job="' + esc(job.jobId) + '">' + tag + "<b>" + esc(job.jobLabel) + "</b><span class=\"hint\">" + esc(jobStatusWord(job)) + "</span></button>";
  let action = "";
  if (canEditJobs && filed) action = '<button type="button" class="btn secondary" data-restore-job="' + esc(job.jobId) + '">Restore</button>';
  else if (canEditJobs) action = fileAwayButtonHtml(job.jobId);
  return '<div class="job-row" data-job-row="' + esc(job.jobId) + '">' + pick + action + jobRowErrorHtml(job.jobId) + "</div>";
}

function otherAddressPhotosHtml() {
  return `<details class="card" id="other_address_photos"><summary>+ Photo for another address</summary>
    <p class="hint">Use this when the address is not on the job list. Pick the photos, then upload.</p>
    <div class="fields">
      <div class="full"><label class="f" for="ph_job">Job address</label><input class="t" id="ph_job" list="shared_jobs" value="${esc(state.jobDraft)}"></div>
      <div class="full"><label class="f" for="ph_stage">Stage</label><select class="t" id="ph_stage">${STAGES.map((stage) => '<option value="' + stage.id + '">' + esc(stage.label) + "</option>").join("")}</select></div>
    </div>
    <div class="actions">
      <button type="button" class="btn secondary" id="ph_use">Use this job</button>
      <label class="btn secondary attach" for="ph_files">Add photos</label>
      <input class="filepick" id="ph_files" type="file" accept="image/*" multiple>
      <button type="button" class="btn" id="ph_upload">Upload</button>
    </div>
    <p class="hint">${esc(photoMessage)}</p>
    <div id="ph_list">${photoHtml()}</div>
  </details>`;
}

function jobButtons() {
  // serverJobIds is null until the server (or the saved copy) has answered: a phone that starts offline must still draw.
  const known = Array.isArray(serverJobIds) ? serverJobIds : [];
  const shared = (jobs.jobs || []).filter((job) => job && (job.source === "server" || known.indexOf(job.jobId) !== -1));
  const query = jobSearch.trim().toLowerCase();
  const source = (shared.length ? shared : (jobs.jobs || [])).filter((job) => jobMatchesSearch(job, query));
  const groups = groupJobsByContractor(source);
  if (!groups.length && jobsStillLoading()) return loadingHtml({ label: "Loading jobs…" });
  if (!groups.length) return "<p>No jobs match.</p>";
  const remembered = savedOpenGroups().concat(jobReturn.groups || []);
  return groups.map((group) => {
    const holdsLast = !!jobReturn.jobId && group.active.concat(group.proposals || [], group.filed).some((job) => job.jobId === jobReturn.jobId);
    const open = !!query || remembered.indexOf(group.folder) !== -1 || holdsLast;
    const count = group.active.length + (group.proposals || []).length;
    const active = group.active.map((job) => jobRowHtml(job, false)).join("");
    const proposals = (group.proposals || []).map((job) => jobRowHtml(job, false)).join("");
    const filedOpen = !!query || remembered.indexOf(group.folder + "/filed") !== -1 || (!!jobReturn.jobId && group.filed.some((job) => job.jobId === jobReturn.jobId));
    const filed = group.filed.length
      ? '<details data-group="' + esc(group.folder + "/filed") + '"' + (filedOpen ? " open" : "") + '><summary>Filed (' + group.filed.length + ')</summary>' + group.filed.map((job) => jobRowHtml(job, true)).join("") + "</details>"
      : "";
    if (!count && !group.filed.length) return "";
    return '<details data-group="' + esc(group.folder) + '"' + (open ? " open" : "") + '><summary>' + esc(group.folder) + " (" + count + ")</summary>" + (active || "<p>No active jobs.</p>") + proposals + filed + "</details>";
  }).join("");
}

function listBlock(kind) {
  const lists = ((jobDetail && jobDetail.lists) || []).filter((row) => (row.listKind === "trim" || row.listKind === "tm" ? row.listKind : "materials") === kind);
  const title = kind === "trim" ? "Trim list" : (kind === "tm" ? "T&M" : "Materials list");
  if (!lists.length && jobDetail && jobDetail.listsFailed) return "<h3>" + title + "</h3><p>Could not load.</p>";
  if (!lists.length) return "<h3>" + title + "</h3><p>No " + (kind === "trim" ? "trim" : (kind === "tm" ? "T&M" : "materials")) + " list saved for this job yet.</p>";
  return "<h3>" + title + "</h3>" + lists.map((row) => {
    const lines = (row.items || []).map((item) => "<li>" + esc(item.name) + " — " + esc(item.qty) + " " + esc(item.unit || "ea") + "</li>").join("");
    const who = [row.date, row.employeeName].filter(Boolean).join(" · ");
    return "<p><b>" + esc(who || "List") + "</b></p>" + (row.description ? "<p>" + esc(row.description) + "</p>" : "") + "<ul>" + (lines || "<li>No items</li>") + "</ul>";
  }).join("");
}

/** A proposal or T&M file opens through the server, never through a OneDrive page. */
function fileButtonHtml(file) {
  if (!file || !file.id) return "<p>" + esc((file && file.name) || "") + "</p>";
  const busy = fileOpenBusy === file.id;
  const note = fileOpenNote.id === file.id && fileOpenNote.text ? '<p class="warn" data-file-note="' + esc(file.id) + '">' + esc(fileOpenNote.text) + "</p>" : "";
  return '<div class="actions"><button type="button" class="btn secondary" data-open-file="' + esc(file.id) + '" data-open-name="' + esc(file.name) + '"' + (busy ? " disabled" : "") + ">" + (busy ? loadingHtml({ inline: true, size: 24, label: "" }) + "Opening… " : "Open ") + esc(file.name) + "</button></div>" + note;
}

/** A proposal opens as its task list. There is no button that opens the priced document. */
function proposalButtonHtml(file) {
  if (!file || !file.id) return "<p>" + esc((file && file.name) || "") + "</p>";
  return '<div class="actions"><button type="button" class="btn secondary" data-open-proposal="' + esc(file.id) + '" data-open-name="' + esc(file.name) + '">View tasks: ' + esc(file.name) + "</button></div>";
}

function openProposalTasks(button) {
  const id = button.getAttribute("data-open-proposal") || "";
  if (!id || !openJobId) return;
  const name = button.getAttribute("data-open-name") || "Proposal";
  proposalView = { file: { id, name }, jobId: openJobId, result: null };
  if (!proposalHistoryPushed) {
    try { history.pushState({ proposalView: id }, ""); proposalHistoryPushed = true; } catch { proposalHistoryPushed = false; }
  }
  draw();
  try { window.scrollTo(0, 0); } catch { /* ignore */ }
  fetchProposalTasks();
}

async function fetchProposalTasks() {
  const view = proposalView;
  if (!view) return;
  const mine = ++proposalSeq;
  if (view.result) { view.result = null; draw(); }
  const job = (jobs.jobs || []).find((item) => item.jobId === view.jobId);
  let result;
  try {
    result = await loadProposalTasks({ callBackend }, view.file, view.jobId, (job && job.address) || (scopeView && scopeView.address) || "");
  } catch {
    result = { ok: false, retry: true, message: "Could not load the task list. Try again." };
  }
  if (mine !== proposalSeq || proposalView !== view) return;
  if (result.signedOut) return;
  view.result = result;
  draw();
}

function closeProposalTasks(fromHistory) {
  if (!proposalView) return;
  if (!fromHistory && proposalHistoryPushed && history.state && history.state.proposalView) {
    history.back();
    return;
  }
  proposalHistoryPushed = false;
  proposalSeq += 1;
  proposalView = null;
  draw();
  try { window.scrollTo(0, 0); } catch { /* ignore */ }
}

async function openFileFromServer(button) {
  const id = button.getAttribute("data-open-file") || "";
  if (!id || fileOpenBusy) return;
  const name = button.getAttribute("data-open-name") || "file";
  fileOpenBusy = id;
  fileOpenNote = { id, text: "" };
  button.disabled = true;
  button.innerHTML = loadingHtml({ inline: true, size: 24, label: "" }) + "Opening… " + esc(name);
  const oldNote = document.querySelector('[data-file-note="' + id.replace(/"/g, "") + '"]');
  if (oldNote) oldNote.remove();
  let result;
  try {
    result = await openJobFile({
      callBackend,
      cap: globalThis.Capacitor,
      openBlob: (blob) => {
        const url = URL.createObjectURL(blob);
        const win = window.open(url, "_blank");
        if (!win) throw new Error("popup-blocked");
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    }, { id, name });
  } catch {
    result = { ok: false, message: "Could not open that file. Try again, or tell Joe." };
  }
  fileOpenBusy = "";
  if (result.signedOut) return;
  fileOpenNote = { id, text: result.ok ? "" : result.message };
  button.disabled = false;
  button.textContent = "Open " + name;
  if (!result.ok && result.message) {
    const note = document.createElement("p");
    note.className = "warn";
    note.setAttribute("data-file-note", id);
    note.textContent = result.message;
    const holder = button.closest(".actions");
    if (holder && holder.parentNode) holder.parentNode.insertBefore(note, holder.nextSibling);
  }
}

function jobDetailHtml() {
  if (!openJobId) return "";
  const job = (jobs.jobs || []).find((item) => item.jobId === openJobId);
  const label = (job && job.jobLabel) || (scopeView && scopeView.address) || "This job";
  const files = (jobDetail && jobDetail.files) || [];
  const proposalFailed = jobDetail && jobDetail.proposalReason && jobDetail.proposalReason !== "none" && jobDetail.proposalReason !== "not-connected";
  const proposalNote = jobDetail && jobDetail.proposalReason === "not-connected"
    ? "<p>Proposal lookup is not connected. The server has not signed in to OneDrive.</p>"
    : (proposalFailed
      ? "<p>Proposal lookup failed (" + esc(jobDetail.proposalReason) + "). Tap the job again to retry.</p>"
      : (files.length
        ? files.map((file) => proposalButtonHtml(file)).join("")
        : "<p>No proposal was found for this job.</p>"));
  const tmFiles = (jobDetail && jobDetail.tmFiles) || [];
  const tmFileNote = tmFiles.length
    ? tmFiles.map((file) => fileButtonHtml(file)).join("")
    : "<p>No T&amp;M file is in this job's folder yet.</p>";
  const fileButton = canEditJobs && job
    ? (job.status === "archived"
      ? '<div class="actions"><button type="button" class="btn" data-restore-job="' + esc(job.jobId) + '">Restore</button></div>'
      : ((job.status === "proposal" ? '<div class="actions"><button type="button" class="btn" data-accept-proposal="' + esc(job.jobId) + '">Accept</button>' : '<div class="actions">')
        + (job.status === "filed"
          ? '<button type="button" class="btn secondary" data-unfile-job="' + esc(job.jobId) + '">Restore</button>'
          : (job.status === "active" || job.status === "proposal" ? fileAwayButtonHtml(job.jobId) : ""))
        + "</div>" + jobRowErrorHtml(job.jobId)))
    : "";
  const visits = (scheduleView.matched || []).filter((row) => row.jobId === openJobId);
  const visitHtml = scheduleView.reason
    ? ""
    : (visits.length
      ? visits.map((row) => "<p><b>" + esc(row.title || row.address) + "</b> " + esc(row.listKind === "trim" ? "Trim" : "Materials") + "<br>" + esc(row.start ? safeLabel(row.start) : "") + "</p>").join("")
      : "<p>Nothing on the calendar matches this job.</p>");
  if (jobDetail && jobDetail.loading) {
    const skel = () => "";
    return `<section class="card" id="job_detail_card"><h2>${esc(label)}</h2>
    <p class="hint">${esc((job && job.client) || "")}${job && job.projectManager ? " · PM " + esc(job.projectManager) : ""}</p>
    ${safeSection("job contacts", () => jobContactsHtml(job))}
    ${fileButton}
    ${loadingHtml({ label: "Loading…" })}
    ${skel()}
  </section>`;
  }
  return `<section class="card" id="job_detail_card"><h2>${esc(label)}</h2>
    <p class="hint">${esc((job && job.client) || "")}${job && job.projectManager ? " · PM " + esc(job.projectManager) : ""}</p>
    ${safeSection("job contacts", () => jobContactsHtml(job))}
    ${jobDetail && jobDetail.updating ? updatingHintHtml() : ""}
    ${jobDetail && jobDetail.note ? '<p class="warn">' + esc(jobDetail.note) + "</p>" : ""}
    ${jobDetail && jobDetail.screenError ? '<p class="warn">' + esc(jobDetail.screenError) + "</p>" : ""}
    ${fileButton}
    ${safeSection("the bid scope", () => scopeView && scopeView.jobId === openJobId ? scopeHtml() : "")}
    <h3>To-do</h3>
    ${safeSection("to-do", () => jobTodoHtml(openJobId))}
    <h3>Proposals</h3>
    ${safeSection("the proposals", () => proposalNote)}
    ${safeSection("the photos", () => photoStageHtml())}
    ${safeSection("the materials list", () => listBlock("materials"))}
    ${safeSection("the trim list", () => listBlock("trim"))}
    ${safeSection("the T&M list", () => listBlock("tm"))}
    <h3>T&amp;M files</h3>
    ${safeSection("the T&M files", () => tmFileNote)}
    <h3>On the calendar</h3>
    ${safeSection("the calendar", () => visitHtml)}
  </section>`;
}

function phoneLine(label, phone) {
  const href = telHref(phone);
  const shown = phone ? esc(phone) : "—";
  const value = href ? '<a href="' + esc(href) + '">' + shown + "</a>" : shown;
  return "<p><b>" + esc(label) + "</b> " + value + "</p>";
}

function jobContactsHtml(job) {
  if (!job) return "";
  if (canEditJobs) {
    return `<h3>Job contacts</h3>
      <div class="fields">
        <div class="full"><label class="f" for="job_detail_pm">Project manager</label><input class="t" id="job_detail_pm" autocomplete="off" value="${esc(job.projectManager || "")}"></div>
        <div class="full"><label class="f" for="job_detail_pm_phone">PM phone</label><input class="t" id="job_detail_pm_phone" type="tel" autocomplete="off" value="${esc(job.pmPhone || "")}"></div>
        <div class="full"><label class="f" for="job_detail_customer">Customer / homeowner</label><input class="t" id="job_detail_customer" autocomplete="off" value="${esc(job.customerName || "")}"></div>
        <div class="full"><label class="f" for="job_detail_customer_phone">Customer phone</label><input class="t" id="job_detail_customer_phone" type="tel" autocomplete="off" value="${esc(job.customerPhone || "")}"></div>
        <div class="full"><label class="f" for="job_detail_lockbox">Lock box code</label><input class="t" id="job_detail_lockbox" autocomplete="off" value="${esc(job.lockboxCode || "")}"></div>
      </div>
      <div class="actions"><button type="button" class="btn" id="job_detail_save">Save job details</button></div>
      ${job.pmPhone && telHref(job.pmPhone) ? phoneLine("Call PM", job.pmPhone) : ""}
      ${job.customerPhone && telHref(job.customerPhone) ? phoneLine("Call customer", job.customerPhone) : ""}
      <p class="hint" id="job_detail_save_note">${esc(jobMessage || "")}</p>`;
  }
  return `<h3>Job contacts</h3>
    <p><b>Project manager</b> ${esc(job.projectManager || "—")}</p>
    ${phoneLine("PM phone", job.pmPhone)}
    <p><b>Customer / homeowner</b> ${esc(job.customerName || "—")}</p>
    ${phoneLine("Customer phone", job.customerPhone)}
    <p><b>Lock box code</b> ${esc(job.lockboxCode || "—")}</p>`;
}

async function saveJobContacts() {
  const job = (jobs.jobs || []).find((item) => item.jobId === openJobId);
  if (!job) return;
  const remote = await callBackend("/api/jobs/upsert", {
    jobId: job.jobId,
    address: job.jobLabel || "",
    client: job.client || "",
    projectManager: ($("job_detail_pm") && $("job_detail_pm").value || "").trim(),
    pmPhone: ($("job_detail_pm_phone") && $("job_detail_pm_phone").value || "").trim(),
    customerName: ($("job_detail_customer") && $("job_detail_customer").value || "").trim(),
    customerPhone: ($("job_detail_customer_phone") && $("job_detail_customer_phone").value || "").trim(),
    lockboxCode: ($("job_detail_lockbox") && $("job_detail_lockbox").value || "").trim()
  });
  if (remote.signedOut) return;
  const error = remote.data && remote.data.error;
  if (error === "owner-only") jobMessage = "Only Joe can change the job list.";
  else if (error) jobMessage = "Those job details were not saved.";
  else if (remote.data && remote.data.ok) {
    jobMessage = "Job details saved.";
    invalidateAllJobs();
    await refreshSharedJobs();
  } else jobMessage = "The server did not save those job details. Deploy the new backend first.";
  draw();
  show("scope");
}

function scheduleHtml() {
  if (scheduleView.reason === "calendar-id-missing" || scheduleView.reason === "calendar-not-shared") {
    return `<section class="card"><h2>Calendar</h2><p>Joe's calendar is not connected yet. Share josephrobinson2003@gmail.com with the company account, permission "Make changes to events", and set the JOB_CALENDAR_ID script property.</p></section>`;
  }
  const flags = scheduleView.flagged || [];
  if (!flags.length) return "";
  const flagHtml = flags.map((row) => "<p><b>" + esc(row.title || "Event") + "</b> " + esc(row.reason === "ambiguous" ? "More than one job matches. Nothing was guessed." : "No saved job address matches. Nothing was guessed.") + (row.start ? "<br>" + esc(safeLabel(row.start)) : "") + "</p>").join("");
  return `<section class="card"><h2>Calendar needs a match</h2>${flagHtml}</section>`;
}

function jobEditorHtml() {
  const rows = (jobs.jobs || []).filter((job) => job.source === "server" && job.status !== "archived");
  return `<section class="card"><h2>Shared jobs</h2>
    <p class="hint">${esc(jobMessage || "Add or rename a job. Crew members pick from this list. Archiving hides it and keeps old lists attached.")}</p>
    <div class="fields">
      <div class="full"><label class="f" for="job_address">Address</label><input class="t" id="job_address" autocomplete="off"></div>
      <div class="full"><label class="f" for="job_client">Client</label><input class="t" id="job_client" autocomplete="off"></div>
      <div class="full"><label class="f" for="job_pm">Project manager</label><input class="t" id="job_pm" autocomplete="off"></div>
    </div>
    <input type="hidden" id="job_edit_id">
    <div class="actions">
      <button type="button" class="btn" id="job_add">Add job</button>
      <button type="button" class="btn secondary" id="job_save">Save changes</button>
      <button type="button" class="btn secondary" id="job_archive">Archive</button>
    </div>
    ${rows.map((job) => '<button type="button" class="listpick" data-job-edit="' + esc(job.jobId) + '">' + esc(job.jobLabel) + (job.client ? " — " + esc(job.client) : "") + "</button>").join("") || "<p>No server jobs yet.</p>"}
  </section>`;
}

function fillJobEditor(jobId) {
  const job = (jobs.jobs || []).find((item) => item.jobId === jobId);
  if (!job || !$("job_address")) return;
  $("job_edit_id").value = job.jobId;
  $("job_address").value = job.jobLabel || "";
  $("job_client").value = job.client || "";
  $("job_pm").value = job.projectManager || "";
}

async function submitJob(renaming) {
  const address = ($("job_address") && $("job_address").value || "").trim();
  const client = ($("job_client") && $("job_client").value || "").trim();
  const projectManager = ($("job_pm") && $("job_pm").value || "").trim();
  const jobId = renaming ? (($("job_edit_id") && $("job_edit_id").value) || "") : "";
  if (!address) { jobMessage = "Enter the address."; draw(); show("scope"); return; }
  if (renaming && !jobId) { jobMessage = "Tap the job you want to rename first."; draw(); show("scope"); return; }
  const remote = await callBackend("/api/jobs/upsert", { address, client, projectManager, jobId });
  const error = remote.data && remote.data.error;
  if (remote.signedOut) return;
  if (error === "owner-only") jobMessage = "Only Joe can change the job list.";
  else if (error === "duplicate-address") jobMessage = "That address is already a job.";
  else if (error) jobMessage = "That job was not saved.";
  else if (remote.data && remote.data.ok) {
    jobMessage = renaming ? "Job renamed. Lists stay on the same job." : "Job added.";
    invalidateAllJobs();
    await refreshSharedJobs();
  } else jobMessage = "The server did not save that job. Deploy the new backend first.";
  draw();
  show("scope");
}

async function acceptProposal(jobId) {
  const job = (jobs.jobs || []).find((item) => item.jobId === jobId);
  if (!job) return;
  const remote = await callBackend("/api/jobs/upsert", { jobId, address: job.jobLabel, client: job.client || "", status: "active" });
  if (remote.signedOut) return;
  jobMessage = remote.data && remote.data.ok ? "Proposal accepted. It is now an active job." : "That proposal was not accepted.";
  if (remote.data && remote.data.ok) { invalidateAllJobs(); await refreshSharedJobs(); }
  draw();
  show("scope");
}

async function archiveJob(jobId) {
  if (!jobId) return;
  if (!window.confirm("File this job away? It leaves the active list and stays under Filed.")) return;
  const remote = await callJobsBackend("/api/jobs/archive", { jobId });
  if (remote.signedOut) return;
  jobMessage = remote.data && remote.data.ok ? "Filed." : "That job was not filed.";
  if (remote.data && remote.data.ok) { invalidateAllJobs(); await refreshSharedJobs(); }
  if (openJobId === jobId) openJobId = "";
  draw();
  show("scope");
}

async function restoreJob(jobId) {
  if (!jobId) return;
  const remote = await callJobsBackend("/api/jobs/restore", { jobId });
  if (remote.signedOut) return;
  jobMessage = remote.data && remote.data.ok
    ? (remote.data.folderMoved === false ? "Restored. The OneDrive folder was not in Completed to move back." : "Restored.")
    : "That job was not restored. " + jobsFailText(remote);
  scopeMessage = jobMessage;
  showAppToast(jobMessage, remote.data && remote.data.ok ? "ok" : "error");
  if (remote.data && remote.data.ok) { invalidateAllJobs(); await refreshSharedJobs(); }
  draw();
  show("scope");
}

async function archiveOpenJob() {
  const jobId = ($("job_edit_id") && $("job_edit_id").value) || "";
  if (!jobId) { jobMessage = "Tap the job you want to archive first."; draw(); show("scope"); return; }
  const remote = await callJobsBackend("/api/jobs/archive", { jobId });
  const error = remote.data && remote.data.error;
  if (remote.signedOut) return;
  if (error === "owner-only") jobMessage = "Only Joe can change the job list.";
  else if (remote.data && remote.data.ok) {
    jobMessage = "Job archived.";
    if (openJobId === jobId) openJobId = "";
    invalidateAllJobs();
    await refreshSharedJobs();
  } else jobMessage = "That job was not archived.";
  draw();
  show("scope");
}

async function refreshSchedule() {
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    scheduleView = { matched: [], flagged: [], reason: "calendar-not-configured" };
    return;
  }
  try {
    const remote = await callBackend("/api/jobs/schedule", {});
    if (remote.signedOut || !remote.data) return;
    scheduleView = {
      matched: remote.data.matched || [],
      flagged: remote.data.flagged || [],
      reason: remote.data.ok === false ? (remote.data.reason || "") : ""
    };
  } catch { /* keep the last calendar view */ }
}

/** Turn the one-call /api/jobs/detail answer into the job screen's state. */
function applyJobDetail(jobId, data) {
  const lists = data.lists || {};
  const proposals = data.proposals || {};
  const listsFailure = lists.error ? String(lists.error) : "";
  const filesFailure = proposals.error ? String(proposals.error) : "";
  jobDetail = { jobId, lists: lists.lists || [], files: proposals.files || [], tmFiles: proposals.tmFiles || [], note: "", proposalReason: filesFailure || proposals.reason || "", listsFailed: !!listsFailure, photos: data.photos || {}, timing: data.timing || null };
  jobDetail.note = jobDetailNote({ lists: listsFailure, files: filesFailure });
  const scope = data.scope && data.scope.scope;
  if (scope && scope.tasks && scope.tasks.length) {
    scopeView = { jobId: scope.jobId || jobId, address: scope.address, tasks: scope.tasks };
    scopeMessage = "Matched " + scope.address + ".";
  } else {
    scopeView = null;
    scopeMessage = data.scope && data.scope.error ? "Could not check this job's scope (" + data.scope.error + "). Tap the job again to retry." : "No bid scope for this job.";
  }
  if (data.schedule) {
    scheduleView = {
      matched: data.schedule.matched || [],
      flagged: data.schedule.flagged || [],
      reason: data.schedule.ok === false ? (data.schedule.reason || "") : ""
    };
  }
}

/** One server call for the whole job screen. Returns "detail", "legacy" (server before 1.10.3), or "failed". */
async function loadJobScreen(jobId, options) {
  const opts = options || {};
  const stamp = detailStamp(jobId);
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    jobDetail = { jobId, lists: [], files: [], note: "Connect the server to see this job's lists on every phone.", proposalReason: "", listsFailed: false };
    return "failed";
  }
  let remote;
  try { remote = await fetchJobDetail(jobId); }
  catch {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try { remote = await fetchJobDetail(jobId); } catch { remote = null; }
  }
  if (!remote) {
    jobDetail = { jobId, lists: [], files: [], note: "The server did not answer. Tap the job again to retry.", proposalReason: "", listsFailed: true };
    return "failed";
  }
  if (remote.signedOut) return "failed";
  const data = remote.data || {};
  if (data.ok === true) {
    if (detailStamp(jobId) === stamp) { try { jobCache().putDetail(jobId, data); } catch { /* the phone copy is only a speed-up */ } }
    if (opts.cachedSig && signatureOf(data) === opts.cachedSig) return "unchanged";
    applyJobDetail(jobId, data);
    return "detail";
  }
  if (data.error === "not-found") return "legacy";
  jobDetail = { jobId, lists: [], files: [], note: "Could not open this job (" + (data.error || serverFailure(remote) || "no answer") + "). Tap the job again to retry.", proposalReason: "", listsFailed: true };
  return "failed";
}

async function loadJobDetail(jobId) {
  jobDetail = { jobId, lists: [], files: [], note: "", proposalReason: "", listsFailed: false };
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    jobDetail.note = "Connect the server to see this job's lists on every phone.";
    return;
  }
  try {
    const [lists, files, schedule] = await Promise.all([
      callBackend("/api/materials", { jobId }),
      callBackend("/api/jobs/proposals", { jobId }),
      callBackend("/api/jobs/schedule", {})
    ]);
    if (lists.signedOut || files.signedOut || schedule.signedOut) return;
    const failures = { lists: serverFailure(lists), files: serverFailure(files) };
    jobDetail.listsFailed = !!failures.lists;
    jobDetail.note = jobDetailNote(failures);
    jobDetail.lists = (lists.data && lists.data.lists) || [];
    jobDetail.files = (files.data && files.data.files) || [];
    jobDetail.tmFiles = (files.data && files.data.tmFiles) || [];
    jobDetail.proposalReason = failures.files || (files.data && files.data.reason) || "";
    jobDetail.photos = {};
    const photoJob = (jobs.jobs || []).find((item) => item.jobId === jobId);
    if (photoJob && photosConnected) {
      await Promise.all(STAGES.map(async (stage) => {
        try {
          const remote = await callBackend("/api/job-photos/contractors/" + encodeURIComponent(photoJob.client || "Homeowners") + "/jobs/" + encodeURIComponent(photoJob.jobLabel) + "/stages/" + encodeURIComponent(stage.id) + "/photos", { jobId: photoJob.jobId });
          jobDetail.photos[stage.id] = (remote.data && remote.data.photos) || [];
        } catch {
          jobDetail.photos[stage.id] = [];
        }
      }));
    }
    if (schedule.data) {
      scheduleView = {
        matched: schedule.data.matched || [],
        flagged: schedule.data.flagged || [],
        reason: schedule.data.ok === false ? (schedule.data.reason || "") : ""
      };
    }
  } catch {
    jobDetail.listsFailed = true;
    jobDetail.note = "The server did not answer. Tap the job again to retry.";
  }
}

async function findScopeFromHere() {
  if (!state.locationOptIn) {
    scopeMessage = "Turn on location suggestions on Timecards, or pick the job below.";
    scopeView = null;
    draw(); show("scope");
    return;
  }
  if (!navigator.geolocation) {
    scopeMessage = "This phone did not provide location. Pick the job below.";
    scopeView = null;
    draw(); show("scope");
    return;
  }
  navigator.geolocation.getCurrentPosition(async (pos) => {
    await loadScope({
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracyMeters: pos.coords.accuracy
    });
  }, () => {
    scopeMessage = "Location was denied. Pick the job below.";
    scopeView = null;
    draw(); show("scope");
  }, FIX_OPTIONS);
}

async function findScopeByJob(jobId) {
  await loadScope({ jobId: jobId });
}

function scrollToJobDetail() {
  if (openJobId) {
    try { window.scrollTo(0, 0); } catch { /* ignore */ }
    return;
  }
  const card = $("job_detail_card");
  if (card && typeof card.scrollIntoView === "function") {
    try { card.scrollIntoView({ block: "start", behavior: "smooth" }); } catch { card.scrollIntoView(); }
  }
}

/** Tapping a job answers at once: the job's card opens in view with a loading line, then fills in. */
function fileAwayPrompt(jobId) {
  const job = (jobs.jobs || []).find((item) => item.jobId === jobId);
  const mapped = contractorFolderForClient(job && job.client);
  const folder = mapped.ok ? mapped.folder : String((job && job.client) || "Homeowners");
  return "File this job away? Its folder moves to " + folder + "/Completed.";
}

async function fileJob(jobId, filing) {
  if (!jobId || filingJobs.has(jobId)) return;
  if (filing && !window.confirm(fileAwayPrompt(jobId))) return;
  const fromDetail = openJobId === jobId;
  filingJobs.add(jobId);
  delete fileErrors[jobId];
  const local = ((jobs && jobs.jobs) || []).find((item) => item && item.jobId === jobId);
  const before = local ? local.status : "";
  if (filing) {
    // Optimistic: the row leaves the active list on tap. It comes back only if the server refuses.
    if (local) local.status = "filed";
    optimisticFiled.add(jobId);
    if (fromDetail) openJobId = "";
    listSignature = "";
    showAppToast("Filing…", "busy");
    draw(); show("scope");
  } else {
    showAppToast("Restoring this job…", "busy");
    draw(); show("scope");
  }
  let remote;
  try { remote = await callJobsBackend(filing ? "/api/jobs/file" : "/api/jobs/unfile", { jobId }); }
  catch (err) { remote = { ok: false, data: { error: "network" } }; }
  finally { filingJobs.delete(jobId); optimisticFiled.delete(jobId); }
  if (remote.signedOut) {
    if (filing && local) local.status = before || "active";
    hideAppToast(); draw(); show("scope"); return;
  }
  if (!remote.ok || (remote.data && remote.data.error)) {
    const failed = "Could not " + (filing ? "file" : "restore") + " this job. " + jobsFailText(remote);
    if (filing && local) local.status = before || "active";
    fileErrors[jobId] = failed;
    scopeMessage = failed;
    showAppToast(failed, "error");
    draw(); show("scope");
    return;
  }
  if (local) local.status = filing ? "filed" : "active";
  invalidateJob(jobId);
  try { jobCache().dropList(); } catch { /* nothing saved */ }
  listSignature = "";
  const done = filing
    ? (remote.data && remote.data.folderMoved ? "Filed. The job folder moved to Completed." : "Filed on the job list. The OneDrive folder was not there to move.")
    : "This job is active again.";
  scopeMessage = done;
  showAppToast(done, "ok");
  if (filing && fromDetail) openJobId = "";
  draw(); show("scope");
  refreshSharedJobs().then(() => { if (currentTab === "scope") { draw(); show("scope"); } }).catch(() => { /* the local change already shows */ });
  if (!filing) {
    await reloadJobDetail(jobId);
    draw(); show("scope");
  }
}

function jobPhotoStatusHtml() {
  if (!jobPhotoStatus.text) return "";
  if (jobPhotoStatus.kind === "busy") return '<p class="hint" data-photo-status="busy">' + loadingHtml({ inline: true, size: 24, label: "" }) + esc(jobPhotoStatus.text) + "</p>";
  return '<p class="' + (jobPhotoStatus.kind === "warn" ? "warn" : "hint") + '" data-photo-status="' + esc(jobPhotoStatus.kind || "info") + '">' + esc(jobPhotoStatus.text) + "</p>";
}

/** Show a line under the photo picker right away, without redrawing the whole screen. */
function setJobPhotoStatus(text, kind) {
  // A note about photos left out of the last pick rides along with the final result line.
  if (lastPickNote && kind !== "busy") { text = (text || "") + lastPickNote; lastPickNote = ""; }
  jobPhotoStatus = { text: text || "", kind: kind || "" };
  const node = $("job_photo_status");
  if (node) node.innerHTML = jobPhotoStatusHtml();
}

function photoReasonText(reason) {
  const known = {
    "unmatched-contractor": "this job's contractor does not match a Jobs folder",
    "job-not-confirmed": "the job was not confirmed",
    "stage-required": "pick a stage first",
    "empty-file": "the file was empty",
    "not-connected": "this phone has no saved token (it was signed out). Open Timecards, tap Server and paste the token",
    "bytes-missing": "the photo is no longer stored on this phone",
    "outside-job-photos": "the folder is not allowed",
    "send-failed": "the server did not answer",
    "not-acknowledged": "the server did not confirm the upload"
  };
  return known[reason] || String(reason || "unknown reason");
}

/** Upload one photo that is already saved on this phone, and keep its new status. Returns "" on success or the reason. */
async function sendJobPhoto(photo) {
  const result = await uploadPhoto(photo, photoTransport());
  const index = state.photos.findIndex((item) => item.photoId === photo.photoId);
  if (index !== -1 && result.photo) state.photos[index] = result.photo;
  if (result.ok) return "";
  const why = photoReasonText(result.reason);
  return result.detail && (result.reason === "send-failed" || result.reason === "not-acknowledged") ? result.detail : why;
}

// ---- 1.10.12: up to 200 photos per pick on the phone ----
let nativePickerCache;
let nativePickOpen = false;
let lastPickNote = "";

function nativePicker() {
  if (nativePickerCache === undefined) {
    try { nativePickerCache = pickerFromCapacitor(globalThis.Capacitor); } catch { nativePickerCache = null; }
  }
  return nativePickerCache;
}

async function chooseJobPhotosNative() {
  const picker = nativePicker();
  if (!picker || nativePickOpen) return;
  nativePickOpen = true;
  try {
    setJobPhotoStatus("Choose up to 200 photos, then tap Done (or Open).", "busy");
    const result = await picker.pick();
    if (!result || result.cancelled) { setJobPhotoStatus("No photos were chosen.", "warn"); return; }
    const pick = await filesFromPick(result, globalThis.Capacitor);
    lastPickNote = pickProblemText(pick);
    try { if (typeof picker.clear === "function") picker.clear(); } catch { /* the copies are cleaned up later */ }
    if (!pick.files.length) { setJobPhotoStatus("No photos could be read from that choice." + lastPickNote, "warn"); return; }
    const stage = jobPhotoStage || ($("job_photo_stage") && $("job_photo_stage").value) || "";
    await uploadJobStagePhotos(pick.files, stage);
  } catch (err) {
    setJobPhotoStatus("Could not open the photo picker: " + String((err && err.message) || err).slice(0, 60), "warn");
  } finally {
    nativePickOpen = false;
  }
}

if (typeof document !== "undefined") {
  // Runs before the label opens the web view's own picker, which stops at 100 pictures.
  document.addEventListener("click", (event) => {
    const label = event.target && event.target.closest && event.target.closest('label[for="job_photo_files"]');
    if (!label || !nativePicker()) return;
    event.preventDefault();
    event.stopPropagation();
    chooseJobPhotosNative();
  }, true);
}

function onJobPhotosPicked(input) {
  const files = Array.from((input && input.files) || []);
  const stage = jobPhotoStage || ($("job_photo_stage") && $("job_photo_stage").value) || "";
  try { if (input) input.value = ""; } catch { /* the files are already copied */ }
  return uploadJobStagePhotos(files, stage);
}

/** Photos picked on the job screen: save each on the phone (shrunk), send a few at a time, and always say what happened. */
async function uploadJobStagePhotos(fileList, stageId) {
  const files = Array.from(fileList || []);
  const saved = (jobs.jobs || []).find((item) => item.jobId === openJobId);
  const stage = stageId || jobPhotoStage || "";
  if (jobPhotoBusy) { setJobPhotoStatus("Still uploading the last photos. Wait for them to finish, then pick again.", "warn"); return; }
  if (!saved) { setJobPhotoStatus("Open a job first, then add photos.", "warn"); return; }
  if (!stage) { setJobPhotoStatus("Pick a stage first (Pre, Rough-In, Trim, or Finished).", "warn"); return; }
  if (!files.length) { setJobPhotoStatus("No photos were chosen. Tap Choose photos; they upload as soon as you tap Done.", "warn"); return; }
  jobPhotoBusy = true;
  const stageLabel = (STAGES.find((item) => item.id === stage) || { label: stage }).label;
  const job = { jobId: saved.jobId, jobLabel: saved.jobLabel, client: saved.client || "", status: saved.status, confirmed: true };
  let sentNow = 0;
  let skipped = 0;
  let waiting = 0;
  let sendResult = { results: [], halted: "" };
  const problems = [];
  const items = files.map((file, i) => ({ file, name: (file && file.name) || "photo " + (i + 1), prep: null }));
  let prepChain = Promise.resolve();
  // One photo at a time is read, shrunk and saved on the phone; sending runs a few at a time behind it.
  const doPrepare = async (item) => {
    try {
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      const planned = await planPhoto({ employeeId: state.employeeId, job, stageId: stage, bytes, addedAt: new Date(), photos: state.photos });
      let photo = planned.ok ? planned.photo : null;
      if (!planned.ok) {
        if (planned.reason === "duplicate" && planned.photo && planned.photo.status === "uploaded") return { alreadyUploaded: true };
        if (planned.reason === "duplicate" && planned.photo) photo = planned.photo;
        else return { fail: photoReasonText(planned.reason) };
      }
      const small = await shrinkPhoto(item.file, bytes);
      try { await blobStore.put(photo.photoId, small.bytes); }
      catch { return { fail: "could not keep it on this phone" }; }
      if (planned.ok) state.photos.push(photo);
      return { photo };
    } catch (err) {
      return { fail: (err && err.message) || "unexpected error" };
    }
  };
  const prepare = (item) => {
    if (!item.prep) { prepChain = prepChain.then(() => doPrepare(item)); item.prep = prepChain; }
    return item.prep;
  };
  if (nativeUploader()) {
    try {
      const ready = [];
      for (let i = 0; i < items.length; i += 1) {
        setJobPhotoStatus("Saving photos on this phone: " + (i + 1) + " of " + items.length + "…", "busy");
        const prep = await prepare(items[i]);
        if (prep.fail) problems.push({ name: items[i].name, reason: prep.fail });
        else if (prep.alreadyUploaded) skipped += 1;
        else ready.push(prep.photo);
      }
      try { await persist(); } catch { /* kept in memory */ }
      if (ready.length) await queueToNative(ready, problems);
      else setJobPhotoStatus((skipped ? skipped + " already uploaded earlier. " : "") + (problems.length ? "Not uploaded: " + summarizeFailures(problems) + "." : "Nothing new to upload."), problems.length ? "warn" : "ok");
      if (ready.length && !readDeviceConfig(localStorage).configured) setJobPhotoStatus("Saved on this phone, but this phone is signed out of the server. Open Timecards, tap Server, paste the token and Save; the photos then upload by themselves.", "warn");
    } catch (err) {
      setJobPhotoStatus("Could not start the upload: " + ((err && err.message) || "unexpected error") + ". The photos are saved on this phone; tap Retry.", "warn");
    } finally {
      jobPhotoBusy = false;
    }
    return;
  }
  try {
    sendResult = await sendMany(items, async (item) => {
      const prep = await prepare(item);
      if (prep.fail) { problems.push({ name: item.name, reason: prep.fail }); return ""; }
      if (prep.alreadyUploaded) { skipped += 1; return ""; }
      const why = await sendJobPhoto(prep.photo);
      if (!why) sentNow += 1;
      return why;
    }, {
      onProgress: ({ done, total, failed }) => {
        setJobPhotoStatus("Uploading to " + stageLabel + ": " + done + " of " + total + " done" + (failed ? ", " + failed + " not sent" : "") + "…", "busy");
        if (done % 10 === 0) persist().catch(() => {});
      }
    });
    // Anything the sender stopped on is still saved on the phone, so Retry has it.
    for (const row of sendResult.results) {
      if (!row.skipped) continue;
      const prep = await prepare(row.item);
      if (prep.fail) problems.push({ name: row.item.name, reason: prep.fail });
      else if (prep.alreadyUploaded) skipped += 1;
      else waiting += 1;
    }
  } catch (err) {
    problems.push({ name: "upload", reason: (err && err.message) || "unexpected error" });
  } finally {
    jobPhotoBusy = false;
  }
  try { await persist(); } catch { /* the photos are in memory; the next save keeps them */ }
  const failed = sendResult.results.filter((row) => row.reason && !row.skipped).map((row) => ({ name: row.item.name, reason: row.reason })).concat(problems);
  let text = sentNow + " of " + files.length + " photo" + (files.length === 1 ? "" : "s") + " uploaded to " + stageLabel + ".";
  if (skipped) text += " " + skipped + " already uploaded earlier.";
  if (waiting) text += " Stopped sending after repeated failures. " + waiting + " more " + (waiting === 1 ? "is" : "are") + " saved on this phone and not sent.";
  if (failed.length) text += " Not uploaded: " + summarizeFailures(failed) + ".";
  if (failed.length || waiting) text += " They stay on this phone. Tap Retry when ready.";
  setJobPhotoStatus(text, failed.length || waiting ? "warn" : "ok");
  if (sentNow) {
    invalidateJob(saved.jobId);
    try { await reloadJobDetail(saved.jobId); } catch { /* the saved screen is refreshed on the next open */ }
  }
  draw(); show("scope");
}

/** The Retry button: send photos already saved on this phone for the open job that never went up. */
async function retryJobPhotos() {
  const waitingPhotos = (state.photos || []).filter((photo) => photo.jobId === openJobId && photo.status !== "uploaded");
  if (!waitingPhotos.length) { setJobPhotoStatus("No photos are waiting. Tap Choose photos to add some; they upload as soon as you tap Done.", "warn"); return; }
  if (jobPhotoBusy) { setJobPhotoStatus("Still uploading the last photos.", "warn"); return; }
  if (nativeUploader()) {
    jobPhotoBusy = true;
    try {
      await queueToNative(waitingPhotos, []);
      if (!readDeviceConfig(localStorage).configured) setJobPhotoStatus("The " + waitingPhotos.length + " photo" + (waitingPhotos.length === 1 ? " is" : "s are") + " queued, but this phone is signed out of the server. Open Timecards, tap Server, paste the token and Save; they then upload by themselves.", "warn");
    } catch (err) {
      setJobPhotoStatus("Could not start the upload: " + ((err && err.message) || "unexpected error") + ". Tap Retry again.", "warn");
    } finally { jobPhotoBusy = false; }
    return;
  }
  if (!readDeviceConfig(localStorage).configured) {
    setJobPhotoStatus("Nothing was sent: this phone is signed out of the server. The " + waitingPhotos.length + " photo" + (waitingPhotos.length === 1 ? " is" : "s are") + " safe on this phone. Open Timecards, tap Server, paste the token and Save, then come back and tap Retry.", "warn");
    return;
  }
  jobPhotoBusy = true;
  let outcome = { results: [], sent: 0, halted: "" };
  try {
    outcome = await sendMany(waitingPhotos, (photo) => sendJobPhoto(photo), {
      onProgress: ({ done, total, failed }) => {
        setJobPhotoStatus("Uploading: " + done + " of " + total + " done" + (failed ? ", " + failed + " not sent" : "") + "…", "busy");
        if (done % 10 === 0) persist().catch(() => {});
      }
    });
  } catch (err) {
    outcome = { results: [], sent: 0, halted: (err && err.message) || "unexpected error" };
  } finally { jobPhotoBusy = false; }
  try { await persist(); } catch { /* kept in memory */ }
  const failed = outcome.results.filter((row) => row.reason).map((row) => ({ name: row.item.fileName, reason: row.reason }));
  const notSent = failed.filter((row) => row.reason);
  setJobPhotoStatus(outcome.sent + " of " + waitingPhotos.length + " uploaded." + (outcome.halted && notSent.length > 1 ? " Stopped sending after repeated failures." : "") + (notSent.length ? " Not uploaded: " + summarizeFailures(notSent) + "." : ""), notSent.length ? "warn" : "ok");
  if (outcome.sent) { invalidateJob(openJobId); try { await reloadJobDetail(openJobId); } catch { /* next open refreshes */ } }
  draw(); show("scope");
}

/** After a change on this phone: skip the saved copy and read the job again in one call (old servers: the three-call way). */
async function reloadJobDetail(jobId) {
  const how = await loadJobScreen(jobId);
  if (how === "legacy") await loadJobDetail(jobId);
}

function rememberJobList(jobId) {
  const groups = [];
  document.querySelectorAll("#scope_jobs details[open]").forEach((node) => {
    const name = node.getAttribute("data-group");
    if (name) groups.push(name);
  });
  jobReturn = { groups, scrollY: window.scrollY || 0, jobId };
}

/** Close the job screen and put the list back the way it was. fromHistory: the phone's back button already moved history. */
function closeJobScreen(fromHistory) {
  if (!openJobId) return;
  if (!fromHistory && jobHistoryPushed && history.state && history.state.jobView) {
    history.back();
    return;
  }
  jobHistoryPushed = false;
  proposalView = null;
  proposalHistoryPushed = false;
  scopeSeq += 1;
  openJobId = "";
  jobDetail = null;
  scopeView = null;
  scopeMessage = "";
  draw();
  show("scope");
  const y = jobReturn.scrollY || 0;
  setTimeout(() => { try { window.scrollTo(0, y); } catch { /* ignore */ } }, 0);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("popstate", () => {
    if (photoViewer && photoViewer.isOpen()) { photoViewer.close(true); return; }
    if (proposalView) { closeProposalTasks(true); return; }
    if (openJobId) closeJobScreen(true);
  });
}

async function pickScopeJob(jobId) {
  proposalView = null;
  if (!openJobId) rememberJobList(jobId);
  else jobReturn.jobId = jobId;
  openJobId = jobId;
  trackerJobId = jobId;
  refreshTracker().catch(() => {});
  scopeView = null;
  scopeMessage = "Opening this job…";
  jobDetail = { jobId, lists: [], files: [], note: "", proposalReason: "", listsFailed: false, loading: true };
  const saved = jobCache();
  const cachedEntry = saved.enabled ? saved.getDetail(jobId) : null;
  let before = null;
  if (cachedEntry) {
    try {
      applyJobDetail(jobId, cachedEntry.data);
      jobDetail.updating = true;
      before = { jobDetail, scopeView, scopeMessage, scheduleView };
    } catch { jobDetail = { jobId, lists: [], files: [], note: "", proposalReason: "", listsFailed: false, loading: true }; }
  }
  const showingSaved = !!before;
  const mine = ++scopeSeq;
  if (!jobHistoryPushed) {
    try { history.pushState({ jobView: jobId }, ""); jobHistoryPushed = true; } catch { jobHistoryPushed = false; }
  }
  try {
    draw(); show("scope"); scrollToJobDetail();
    if (showingSaved && saved.ageOf(jobId) < REVALIDATE_AFTER_MS) {
      jobDetail = Object.assign({}, jobDetail, { updating: false });
      clearUpdatingHints();
      return;
    }
    const how = await loadJobScreen(jobId, { cachedSig: showingSaved ? signatureOf(cachedEntry.data) : "" });
    if (mine !== scopeSeq) return;
    if (how === "unchanged") {
      jobDetail = Object.assign({}, jobDetail, { updating: false });
      clearUpdatingHints();
    } else if (how === "legacy") await loadScope({ jobId }, mine);
    else if (how === "failed" && showingSaved) {
      jobDetail = Object.assign({}, before.jobDetail, { updating: false, screenError: "Could not refresh. Showing the copy saved on this phone." });
      scopeView = before.scopeView; scopeMessage = before.scopeMessage; scheduleView = before.scheduleView;
      draw(); show("scope");
    } else { draw(); show("scope"); }
  } catch (err) {
    if (mine !== scopeSeq) return;
    scopeMessage = "Could not open this job: " + ((err && err.message) || "unexpected error") + ".";
    if (!(jobDetail && jobDetail.jobId === jobId && !jobDetail.loading && !jobDetail.note)) {
      jobDetail = { jobId, lists: [], files: [], note: scopeMessage, proposalReason: "", listsFailed: true };
    } else {
      jobDetail = Object.assign({}, jobDetail, { screenError: scopeMessage });
    }
    try { draw(); show("scope"); } catch { /* the message above is already in state */ }
  }
  if (mine === scopeSeq) scrollToJobDetail();
}

async function loadScope(query, seq) {
  const mine = seq || ++scopeSeq;
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    scopeView = null;
    scopeMessage = "No bid scope for this job. The server is not connected.";
    if (openJobId) jobDetail = { jobId: openJobId, lists: [], files: [], note: "Connect the server to see this job's lists on every phone.", proposalReason: "" };
    draw(); show("scope");
    return;
  }
  try {
    const remote = await callBackend("/api/scope", query);
    if (mine !== scopeSeq) return;
    if (remote.signedOut) {
      scopeView = null;
      scopeMessage = signedOutMessage;
      draw();
      show("scope");
      return;
    }
    const failure = serverFailure(remote);
    const scope = remote.data && remote.data.scope;
    if (scope && scope.tasks && scope.tasks.length) {
      scopeView = { jobId: scope.jobId, address: scope.address, tasks: scope.tasks };
      scopeMessage = "Matched " + scope.address + ".";
      if (scope.jobId) openJobId = scope.jobId;
    } else if (failure) {
      scopeView = null;
      scopeMessage = "Could not check this job's scope (" + failure + "). Tap the job again to retry.";
    } else {
      scopeView = null;
      scopeMessage = "No bid scope for this job.";
    }
  } catch (err) {
    if (mine !== scopeSeq) return;
    scopeView = null;
    scopeMessage = "Could not check this job's scope. The server did not answer.";
  }
  if (openJobId) await loadJobDetail(openJobId);
  if (mine !== scopeSeq) return;
  draw(); show("scope");
}

function photoHtml() {
  if (!state.photos.length) return "<p>No photos saved on this phone.</p>";
  return state.photos.map((photo) => `<article class="visit"><b>${esc(photo.fileName)}</b> <span class="pill">${esc(statusWord(photo.status))}</span>
    <p>${esc(photo.jobLabel)} · ${esc(photo.stageLabel)}</p>
    <p>${photo.captureTimeKnown ? "Camera clock: " + esc(photo.capturedAtRaw) + " (time zone unknown)" : "Camera time was not in the file. It was not guessed."}</p>
    <p>Added ${esc(safeLabel(photo.addedAt))}. Upload time: ${photo.uploadedAt ? esc(photo.uploadedAt) : "not uploaded"}.</p>
    <p>This photo's place was not taken from where the phone is now.</p></article>`).join("");
}

async function useJob(label) {
  const result = confirmJob(state, label);
  if (!result.ok) {
    timeMessage = "Type the job address first.";
    photoMessage = timeMessage;
  } else {
    state = result.state;
    const remembered = rememberJob(jobs, result.job.jobLabel);
    jobs = remembered.book;
    saveJobBook(jobs);
    timeMessage = "Using " + result.job.jobLabel + ".";
    photoMessage = "Job confirmed for photos: " + result.job.jobLabel + ".";
    await persist();
  }
  draw();
  restoreTab();
}

function onPunch() {
  if (punchBusy) return;
  if (openClockEntry()) {
    confirmOutOpen = true;
    jobPickerOpen = false;
    draw();
    restoreTab();
    return;
  }
  beginClockIn();
}

function beginClockIn() {
  confirmOutOpen = false;
  if (!(state.locationOptIn && navigator.geolocation)) {
    jobPickerOpen = true;
    pickerNote = "Pick the job, then punch in.";
    draw();
    restoreTab();
    return;
  }
  punchBusy = true;
  timeMessage = "Checking saved job spots…";
  draw();
  restoreTab();
  requestNativeLocation().then(() => refreshAddressPins()).then(() => currentFix()).then((pos) => {
    punchBusy = false;
    const found = suggestJobFromFix(matchPins(), {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracyMeters: pos.coords.accuracy
    });
    suggestion = found;
    if (found.match) finishClockIn(found.match.jobLabel);
    else {
      jobPickerOpen = true;
      pickerNote = "No saved spot matched. Pick the job, then punch in.";
      timeMessage = pickerNote;
      draw();
      restoreTab();
    }
  }).catch((err) => {
    punchBusy = false;
    jobPickerOpen = true;
    pickerNote = fixError(err) + " Pick the job, then punch in.";
    timeMessage = pickerNote;
    draw();
    restoreTab();
  });
}

function finishClockIn(label) {
  punchBusy = false;
  jobPickerOpen = false;
  const field = $("tc_job");
  if (field && label) field.value = label;
  startKind("work", label);
}

async function finishClockOut() {
  confirmOutOpen = false;
  const result = stopInterval(state, new Date());
  timeMessage = result.ok ? "Clocked out. Review the card, then confirm the day. This is not payroll." : "Nothing is open to stop.";
  if (result.ok) {
    state = result.state;
    punchFlash = "OUT";
    haptic();
  }
  await persist();
  draw();
  restoreTab();
}

function startKind(kind, labelOverride) {
  let label = labelOverride != null ? String(labelOverride).trim() : (($("tc_job") && $("tc_job").value) || "").trim();
  const openEntry = state.entries.find((entry) => {
    const row = entry.revisions[entry.revisions.length - 1];
    return row.status === "recorded" && !row.end;
  });
  if (!label && openEntry) label = openEntry.revisions[openEntry.revisions.length - 1].jobLabel;
  const result = openEntry ? switchOrInsert(state, { jobLabel: label, kind, at: new Date() }) : manualStart(state, { jobLabel: label, kind, at: new Date() });
  if (result.ok) {
    state = result.state;
    const remembered = rememberJob(jobs, label);
    jobs = remembered.book;
    saveJobBook(jobs);
    if (kind === "work" && !openEntry) {
      punchFlash = "IN";
      haptic();
      timeMessage = "Clocked in. Review the card, then confirm the day. This is not payroll.";
    } else if (kind === "break") {
      timeMessage = "Paid break started. It stays in today's hours.";
    } else {
      timeMessage = "Back to work. Still provisional until you confirm the day.";
    }
  } else {
    timeMessage = "Enter the job first.";
    if (kind === "work" && !openEntry) jobPickerOpen = true;
  }
  persist().then(() => { draw(); restoreTab(); });
}

async function drainNativeEvents() {
  const native = getNativeGeofence();
  if (!native || typeof native.getPendingEvents !== "function") return;
  let pending;
  try {
    pending = await native.getPendingEvents();
  } catch {
    return;
  }
  const events = (pending && pending.events) || [];
  for (const event of events) {
    const result = applyGeofenceEvent(state, event);
    state = result.state;
  }
  if (events.length && typeof native.ackEvents === "function") {
    await native.ackEvents({ ids: events.map((event) => event.nativeEventId).filter(Boolean) });
    await persist();
  }
}

function saveCurrentSpot() {
  if (!state.locationOptIn) {
    timeMessage = "Turn on location suggestions first.";
    draw(); restoreTab(); return;
  }
  if (!state.jobConfirmed) {
    timeMessage = "Confirm the job, then save the spot while you are there.";
    draw(); restoreTab(); return;
  }
  navigator.geolocation.getCurrentPosition(async (pos) => {
    const result = savePin(state, {
      jobLabel: state.jobDraft,
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracyMeters: pos.coords.accuracy,
      at: new Date()
    });
    timeMessage = result.ok ? "Saved this spot on this phone for later suggestions. The map point stays on this phone." : "That location was too coarse to save, or location was unavailable.";
    if (result.ok) state = result.state;
    await persist();
    draw(); restoreTab();
  }, () => {
    timeMessage = "Location was denied. The spot was not saved.";
    draw(); restoreTab();
  }, FIX_OPTIONS);
}

const FIX_OPTIONS = { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 };

/** One position read. A slow precise fix falls back once to the network fix. */
function currentFix() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject({ code: 2, message: "no-geolocation" }); return; }
    navigator.geolocation.getCurrentPosition(resolve, (err) => {
      if (err && err.code === 1) { reject(err); return; }
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 15000, maximumAge: 120000 });
    }, FIX_OPTIONS);
  });
}

function fixError(err) {
  if (err && err.code === 1) return "Location permission is off for Robinson Electrical. In phone Settings > Apps > Robinson Electrical > Location, choose Allow and turn on Use precise location.";
  if (err && err.code === 3) return "The phone could not get a location in time. Step outside or turn on Wi-Fi, then try again.";
  return "Location was unavailable on this phone.";
}

function knownJobLabels() {
  const labels = new Set((jobs.jobs || []).map((job) => job.jobLabel));
  if (state.jobDraft) labels.add(state.jobDraft);
  return Array.from(labels).filter(Boolean).slice(-60);
}

/** Ask the server to geocode job addresses the phone knows. Only new addresses are asked for. */
async function refreshAddressPins() {
  const config = readDeviceConfig(localStorage);
  if (!config.configured) return;
  const have = new Set((state.addressPins || []).map((pin) => pin.jobLabel));
  const missing = knownJobLabels().filter((label) => !have.has(label));
  const stale = !state.addressPinsAt || (Date.now() - new Date(state.addressPinsAt).getTime()) > 7 * 86400000;
  if (!missing.length && !stale) return;
  try {
    const remote = await callBackend("/api/jobs/locate", { addresses: stale ? knownJobLabels() : missing });
    if (!remote.ok || !remote.data || !Array.isArray(remote.data.jobs)) return;
    const fresh = addressPinsFromServer(remote.data.jobs, jobIdForLabel);
    const byId = new Map((stale ? [] : state.addressPins || []).map((pin) => [pin.jobId, pin]));
    fresh.forEach((pin) => byId.set(pin.jobId, pin));
    state.addressPins = Array.from(byId.values()).slice(-200);
    state.addressPinsAt = new Date().toISOString();
    await persist();
  } catch { /* keep what the phone already has */ }
}

function matchPins() {
  return combinePins(state.pins || [], state.addressPins || []);
}

async function suggestJob(tab) {
  if (!state.locationOptIn) {
    timeMessage = "Turn on location suggestions first. Nothing was read.";
    photoMessage = timeMessage;
    draw(); show(tab); return;
  }
  if (!navigator.geolocation) {
    timeMessage = "This phone did not provide location.";
    draw(); show(tab); return;
  }
  timeMessage = "Finding your location…";
  photoMessage = timeMessage;
  draw(); show(tab);
  await requestNativeLocation();
  await refreshAddressPins();
  let pos;
  try { pos = await currentFix(); }
  catch (err) {
    timeMessage = fixError(err) + " Type the job yourself.";
    photoMessage = timeMessage;
    draw(); show(tab); return;
  }
  const found = suggestJobFromFix(matchPins(), {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    accuracyMeters: pos.coords.accuracy
  });
  suggestion = found;
  const why = {
    "none-nearby": "no job address is within about 250 m",
    "ambiguous": "more than one job is close" + (found.candidates ? ": " + found.candidates.join(", ") : ""),
    "accuracy-worse-than-150m": "the location is too rough (" + Math.round(pos.coords.accuracy) + " m). Turn on precise location",
    "accuracy-unavailable": "the phone did not say how accurate the location is"
  }[found.reason] || found.reason;
  const text = found.match
    ? "Suggested job: " + found.match.jobLabel + ". Tap Use this job. This does not clock you in, and it does not place an older photo."
    : (matchPins().length ? "No clear job match (" + why + "). Type the job yourself." : "No job locations yet. Connect the server, or type the job and tap Save this spot while you are there.");
  timeMessage = text;
  photoMessage = text;
  if (found.match) state = setJobDraft(state, found.match.jobLabel).state;
  draw(); show(tab);
}

function photoJob() {
  if (!state.jobConfirmed || !state.jobDraft) return null;
  const label = state.jobDraft;
  const id = jobIdForLabel(label);
  const saved = (jobs.jobs || []).find((item) => item.jobId === id || item.jobLabel === label);
  return {
    jobId: (saved && saved.jobId) || id,
    jobLabel: (saved && saved.jobLabel) || label,
    client: saved && saved.client ? saved.client : "",
    confirmed: true
  };
}

function photoPlaceLine() {
  const job = photoJob();
  if (!job) return "Confirm a job. Photos are filed from that job's client.";
  const mapped = contractorFolderForClient(job.client);
  if (!mapped.ok) return "Client \"" + job.client + "\" is not a contractor folder. The photo stays on this phone. It is not filed under a guessed name.";
  const folder = jobFolderName(job.jobLabel);
  if (!folder.ok) return "This address cannot be used as a folder name.";
  if (mapped.source === "no-contractor") {
    return "Photos go in Jobs / Homeowners / " + folder.value + " / Photos. This job has no contractor.";
  }
  return "Photos go in Jobs / " + mapped.folder + " / " + folder.value + " / Photos.";
}

async function addFiles(fileList) {
  const job = photoJob();
  const stage = $("ph_stage").value;
  if (!job) {
    photoMessage = "Confirm the job before adding photos.";
    draw(); show("scope"); return;
  }
  let added = 0;
  let duplicates = 0;
  for (const file of Array.from(fileList || [])) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const planned = await planPhoto({
    employeeId: state.employeeId,
    job,
    stageId: stage,
    bytes,
    addedAt: new Date(),
    photos: state.photos
  });
    if (!planned.ok && planned.reason === "duplicate") { duplicates += 1; continue; }
    if (!planned.ok) { photoMessage = "Could not keep that photo (" + planned.reason + ")."; continue; }
    try {
      await blobStore.put(planned.photo.photoId, bytes);
    } catch {
      photoMessage = "Could not store the photo on this phone. It was not marked as saved.";
      continue;
    }
    state.photos.push(planned.photo);
    added += 1;
  }
  photoMessage = added + " photo" + (added === 1 ? "" : "s") + " saved on this phone." + (duplicates ? " " + duplicates + " duplicate skipped." : "") + (photosConnected ? " Tap Upload to send." : " Not uploaded.");
  await persist();
  draw(); show("scope");
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadPdf() {
  const doc = buildEmployeeExport(state);
  if (!window.jspdf || !window.jspdf.jsPDF) {
    timeMessage = "PDF library did not load.";
    draw(); restoreTab(); return;
  }
  const pdf = new window.jspdf.jsPDF({ unit: "pt", format: "letter" });
  pdf.setFontSize(12);
  let y = 48;
  readableLines(doc).forEach((line) => {
    if (y > 740) { pdf.addPage(); y = 48; }
    pdf.text(String(line).slice(0, 90), 40, y);
    y += 16;
  });
  pdf.save("timecard.pdf");
}

function downloadUnused() { photoManifest(state.photos, state.employeeId); }

let trackerItems = [];
let trackerJobId = "";
let trackerClient = "";
let trackerMessage = "";
let trackerBusy = false;
let trackerQuiet = false;

function leftToDoHtml(jobId) {
  if (trackerMessage && !trackerItems.length) return "<p>" + esc(trackerMessage) + "</p>";
  const open = itemsForJob(trackerItems, jobId, "open");
  if (!open.length) return "<p>Nothing left on this job.</p>";
  return open.map((item) => "<p><b>" + esc(item.text) + "</b>" + (item.category ? " · " + esc(item.category) : "") + (item.note ? "<br>" + esc(item.note) : "") + "</p>").join("")
    + '<div class="actions"><button type="button" class="btn secondary" data-open-tracker="' + esc(jobId) + '">Open Job Tracker</button></div>';
}

function jobTodoHtml(jobId) {
  if (trackerMessage && !trackerItems.length) return "<p>" + esc(trackerMessage) + "</p>";
  const open = itemsForJob(trackerItems, jobId, "open");
  const done = itemsForJob(trackerItems, jobId, "done");
  return (open.length ? open.map(trackerItemHtml).join("") : "<p>Nothing open.</p>")
    + '<details><summary>Done (' + done.length + ")</summary>" + (done.length ? done.map(trackerItemHtml).join("") : "<p>No finished items.</p>") + "</details>"
    + '<h3>Add an item</h3><div class="fields">'
    + '<div class="full"><label class="f" for="tracker_text">What is left</label><input class="t" id="tracker_text" placeholder="Fire up the AC"></div>'
    + '<div class="full"><label class="f" for="tracker_category">Category</label><select class="t" id="tracker_category"><option value="">No category</option>' + TRACKER_CATEGORIES.map((name) => '<option value="' + esc(name) + '">' + esc(name) + "</option>").join("") + "</select></div>"
    + '<div class="full"><label class="f" for="tracker_note">Note</label><input class="t" id="tracker_note" placeholder="Optional"></div>'
    + '</div><div class="actions"><button type="button" class="btn" id="tracker_add">Add item</button></div>'
    + "<p>" + esc(trackerMessage) + "</p>";
}

function trackerItemHtml(item) {
  const done = item.status === "done";
  return '<div class="tracker-item"><div style="flex:1"><b>' + esc(item.text) + "</b>"
    + (item.category ? '<div class="hint">' + esc(item.category) + "</div>" : "")
    + (item.note ? "<div>" + esc(item.note) + "</div>" : "")
    + '<div class="hint">' + esc(item.addedByName || "Crew") + (item.addedAt ? " · " + esc(String(item.addedAt).slice(0, 10)) : "") + "</div></div>"
    + '<button type="button" class="btn secondary" data-tracker-status="' + esc(item.itemId) + '" data-next="' + (done ? "open" : "done") + '">' + (done ? "Reopen" : "Done") + "</button></div>";
}

function trackerScreenHtml() {
  if (trackerJobId) {
    const job = (jobs.jobs || []).find((item) => item.jobId === trackerJobId);
    const open = itemsForJob(trackerItems, trackerJobId, "open");
    const done = itemsForJob(trackerItems, trackerJobId, "done");
    return `<div class="jobscreen-bar"><button type="button" class="btn secondary" id="tracker_back">← All jobs</button></div>
      <section class="card"><h2>${esc((job && job.jobLabel) || "Job")}</h2>
      <p class="hint">${esc((job && job.client) || "")}</p>
      <p>${esc(trackerMessage)}</p>
      <h3>Open</h3>
      ${open.length ? open.map(trackerItemHtml).join("") : "<p>Nothing open.</p>"}
      <details><summary>Done (${done.length})</summary>${done.length ? done.map(trackerItemHtml).join("") : "<p>No finished items.</p>"}</details>
      <h3>Add an item</h3>
      <div class="fields">
        <div class="full"><label class="f" for="tracker_text">What is left</label><input class="t" id="tracker_text" placeholder="Fire up the AC"></div>
        <div class="full"><label class="f" for="tracker_category">Category</label><select class="t" id="tracker_category"><option value="">No category</option>${TRACKER_CATEGORIES.map((name) => '<option value="' + esc(name) + '">' + esc(name) + "</option>").join("")}</select></div>
        <div class="full"><label class="f" for="tracker_note">Note</label><input class="t" id="tracker_note" placeholder="Optional"></div>
      </div>
      <div class="actions"><button type="button" class="btn" id="tracker_add">Add item</button></div>
      </section>`;
  }
  const rows = trackerJobs(jobs.jobs || [], trackerItems, trackerClient);
  const choices = clientChoices(jobs.jobs || []);
  return `<section class="card"><h2>Job Tracker</h2>
    <p class="hint">What is still left on each active job. Everyone sees the same list.</p>
    <p>${esc(trackerMessage)}</p>
    <label class="f" for="tracker_client">Contractor or client</label>
    <select class="t" id="tracker_client"><option value="">All</option>${choices.map((name) => '<option value="' + esc(name) + '"' + (trackerClient === name ? " selected" : "") + ">" + esc(name) + "</option>").join("")}</select>
    <div style="margin-top:10px">${rows.length ? rows.map((job) => '<button type="button" class="tracker-job" data-tracker-job="' + esc(job.jobId) + '"><b>' + esc(job.jobLabel) + "</b>" + esc(job.client || "Homeowners") + " · " + job.open + (job.open === 1 ? " open item" : " open items") + "</button>").join("") : "<p>No active jobs.</p>"}</div>
  </section>`;
}

async function refreshTracker() {
  if (trackerBusy) return;
  const config = readDeviceConfig(localStorage);
  if (!config.configured) {
    trackerMessage = "Connect the server to share what is left on each job.";
    if (currentTab === "tracker" || (currentTab === "scope" && openJobId)) {
      trackerQuiet = true;
      draw();
      show(currentTab);
      trackerQuiet = false;
    }
    return;
  }
  trackerBusy = true;
  try {
    const remote = await callBackend("/api/tracker", {});
    if (remote.signedOut) return;
    if (!remote.ok || !remote.data || !Array.isArray(remote.data.items)) {
      trackerMessage = "Job Tracker is not on the server yet.";
      trackerItems = [];
    } else {
      trackerItems = remote.data.items;
      trackerMessage = "";
    }
  } catch {
    trackerMessage = "Could not load the Job Tracker. Try again when the phone is online.";
  } finally {
    trackerBusy = false;
  }
  if (currentTab === "tracker" || (currentTab === "scope" && openJobId)) {
    trackerQuiet = true;
    draw();
    show(currentTab);
    trackerQuiet = false;
  }
}

function bindTracker() {
  const search = $("job_search");
  if (search) search.addEventListener("input", () => {
    jobSearch = search.value;
    const at = search.selectionStart;
    draw();
    show("scope");
    const again = $("job_search");
    if (again) { again.focus(); try { again.setSelectionRange(at, at); } catch { /* search inputs vary */ } }
  });
  document.querySelectorAll("#scope_jobs details[data-group]").forEach((node) => node.addEventListener("toggle", rememberOpenGroups));
  const client = $("tracker_client");
  if (client) client.addEventListener("change", () => {
    trackerClient = client.value;
    draw();
    show("scope");
  });
  document.querySelectorAll("[data-tracker-job]").forEach((button) => button.addEventListener("click", () => {
    trackerJobId = button.getAttribute("data-tracker-job") || "";
    draw();
    show("tracker");
  }));
  if ($("tracker_back")) $("tracker_back").addEventListener("click", () => {
    trackerJobId = "";
    draw();
    show("tracker");
  });
  if ($("tracker_add")) $("tracker_add").addEventListener("click", async () => {
    const text = ($("tracker_text") && $("tracker_text").value) || "";
    const category = ($("tracker_category") && $("tracker_category").value) || "";
    const note = ($("tracker_note") && $("tracker_note").value) || "";
    const remote = await callBackend("/api/tracker/add", { jobId: trackerJobId, text, category, note });
    if (!remote.ok || (remote.data && remote.data.error)) {
      trackerMessage = "Could not add that item.";
      draw();
      show("tracker");
      return;
    }
    await refreshTracker();
  });
  document.querySelectorAll("[data-tracker-status]").forEach((button) => button.addEventListener("click", async () => {
    const remote = await callBackend("/api/tracker/status", { itemId: button.getAttribute("data-tracker-status"), status: button.getAttribute("data-next") });
    if (!remote.ok) trackerMessage = "Could not update that item.";
    await refreshTracker();
  }));
  document.querySelectorAll("[data-open-tracker]").forEach((button) => button.addEventListener("click", () => {
    trackerJobId = button.getAttribute("data-open-tracker") || "";
    show("tracker");
    draw();
    show("tracker");
  }));
}

let currentTab = "materials";
function show(tab) {
  if (tab === "photos" || tab === "tracker") tab = "scope";
  currentTab = tab;
  const materials = $("materials_panel");
  const bar = $("material_bar");
  if (window.RobinsonMaterials && window.RobinsonMaterials.showQuick) window.RobinsonMaterials.showQuick(tab === "quicktm");
  const label = $("section_label");
  const time = $("timecards_panel");
  const photos = $("photos_panel");
  const scope = $("scope_panel");
  const pto = $("pto_panel");
  const tracker = $("tracker_panel");
  if (materials) materials.hidden = tab !== "materials";
  if (bar) bar.hidden = tab !== "materials" && tab !== "quicktm";
  if (time) time.hidden = tab !== "timecards";
  if (photos) photos.hidden = tab !== "photos";
  if (scope) scope.hidden = tab !== "scope";
  if (pto) pto.hidden = tab !== "pto";
  if (tracker) tracker.hidden = tab !== "tracker";
  if (label) {
    const names = { photos: "Jobs", timecards: "Time clock", scope: "Jobs", pto: "PTO Tracker", tracker: "Jobs", quicktm: "Quick T&M List" };
    label.textContent = names[tab] || "Job Material List";
  }
  if (tab === "scope" && !scheduleLoaded) {
    scheduleLoaded = true;
    refreshSchedule().then(() => {
      if (currentTab !== "scope") return;
      draw();
      show("scope");
    }).catch(() => {});
  }
  if (tab === "scope" && !trackerQuiet) refreshTracker().catch(() => {});
  if (tab === "pto" && !ptoQuiet) {
    ptoInitialLoading = true;
    syncPto().then(() => {
      if (currentTab !== "pto") return;
      ptoQuiet = true;
      ptoInitialLoading = false;
      draw();
      show("pto");
      ptoQuiet = false;
    }).catch(() => { ptoInitialLoading = false; });
  }
  document.querySelectorAll(".apptab").forEach((button) => {
    const on = button.getAttribute("data-tab") === tab;
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  });
}
function restoreTab() { show(currentTab); }

function bindTabs() {
  document.querySelectorAll(".apptab").forEach((button) => {
    button.addEventListener("click", () => show(button.getAttribute("data-tab")));
  });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  try { ensureAppChrome(); } catch { /* chrome is cosmetic */ }
  window.addEventListener("error", (event) => reportError("script", (event && event.error) || (event && event.message) || "error"));
  window.addEventListener("unhandledrejection", (event) => reportError("async", event && event.reason));
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    document.documentElement.classList.toggle("holiday-paused", document.visibilityState !== "visible");
    // A launch-time health check that failed (no signal, server waking) must not stick for the whole session.
    if (document.visibilityState === "visible" && (!serverHealthy || !photosConnected)) refreshServerHealth().catch(() => {});
    if (document.visibilityState === "visible") checkAppUpdate().catch(() => {});
    // Photos may have finished in the background while the app was away.
    if (document.visibilityState === "visible") pollNative().catch(() => {});
  });
  window.addEventListener("online", () => {
    if (!serverHealthy || !photosConnected) refreshServerHealth().catch(() => {});
    checkAppUpdate().catch(() => {});
  });
  document.addEventListener("click", (event) => {
    const button = event.target && event.target.closest && event.target.closest("#update_banner");
    if (!button || !pendingUpdate) return;
    openUpdateUrl(pendingUpdate.url);
  });
  document.addEventListener("click", (event) => {
    if (event.target && event.target.id === "holiday_preview_close") closeHolidayPreview();
    if (event.target && event.target.id === "holiday_preview_back") openHolidayPreview();
  });
  document.addEventListener("click", (event) => {
    const button = event.target.closest && event.target.closest(".privacy-reopen");
    if (!button) return;
    privacyOpen = true;
    draw();
    show("timecards");
  });
  window.addEventListener("DOMContentLoaded", () => {
    bindTabs();
    /* Paint the holiday theme first so it shows even if startup fails later. */
    try { paintHoliday(themeOverride); } catch { /* theme is decoration only */ }
    startCrewApp().catch((err) => {
      reportError("startup", err);
      try { paintHoliday(themeOverride); } catch { /* theme is decoration only */ }
      /* draw() never throws: it shows each tab, or each tab's reason. */
      draw();
    });
  });
}

void secure;
void applyGeofenceEvent;
void downloadUnused;
void suggestion;
