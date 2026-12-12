/** Job photo folder rules. The phone and the backend both use this.
 * Employees never receive a Microsoft token.
 *
 * New photos:
 *   Desktop/Robinson Electrical/Jobs/<Contractor>/<Street, City>/Photos/<Stage>/<file>
 * Photos already stored under Job Photos stay readable until they are moved.
 * Contractor folder names are the folders on OneDrive, not the Jobs-sheet client text.
 * Keep this list identical to CONTRACTOR_FOLDERS in backend/apps-script/Logic.js. */

export const LEGACY_JOB_PHOTOS_ROOT = "Job Photos";
export const JOB_TREE_ROOT = "Desktop/Robinson Electrical/Jobs";
export const PHOTOS_DIR = "Photos";
export const HOMEOWNERS_FOLDER = "Homeowners";

/** Exact OneDrive folder names under Desktop/Robinson Electrical/Jobs. */
export const CONTRACTOR_FOLDERS = [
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

/** Jobs-sheet client text that is not the folder name. Do not add guesses here. */
export const CLIENT_FOLDER_ALIASES = {
  "blusky restoration": "BluSky"
};

/** @deprecated Use CONTRACTOR_FOLDERS. Kept so older imports still load. */
export const KNOWN_CONTRACTORS = CONTRACTOR_FOLDERS;

export const STAGES = [
  { id: "pre", label: "Pre" },
  { id: "rough-in", label: "Rough-In" },
  { id: "trim", label: "Trim" },
  { id: "finished", label: "Finished" }
];

const BLOCKED_SEGMENT = /^(accounting|payroll|financial|bids?|invoices?)$/i;
const TREE_PARTS = JOB_TREE_ROOT.split("/");

export function cleanSegment(value) {
  const text = String(value || "").replace(/\\/g, "/").trim();
  if (!text || text === "." || text === ".." || text.includes("..")) return { ok: false, reason: "path-traversal" };
  if (text.includes("/") || text.includes("\0")) return { ok: false, reason: "path-traversal" };
  if (BLOCKED_SEGMENT.test(text)) return { ok: false, reason: "accounting-blocked" };
  return { ok: true, value: text };
}

export function stageById(stageId) {
  return STAGES.find((stage) => stage.id === stageId || stage.label === stageId) || null;
}

export function folderMatchKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\bsaint\b/g, "st")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Blank client goes to Homeowners. BluSky Restoration goes to BluSky.
 *  Any other clean client name is sent to the server, which accepts it only
 *  when that folder already exists under Jobs. */
export function contractorFolderForClient(client) {
  const text = String(client || "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: true, folder: HOMEOWNERS_FOLDER, source: "no-contractor" };
  if (text.includes("..") || text.includes("/") || text.includes("\\") || text.includes("\0")) {
    return { ok: false, reason: "path-traversal" };
  }
  if (BLOCKED_SEGMENT.test(text)) return { ok: false, reason: "accounting-blocked" };
  const key = text.toLowerCase();
  if (key === "homeowner" || key === "home owner") return { ok: true, folder: HOMEOWNERS_FOLDER, source: "homeowner" };
  if (CLIENT_FOLDER_ALIASES[key]) return { ok: true, folder: CLIENT_FOLDER_ALIASES[key], source: "alias" };
  const exact = CONTRACTOR_FOLDERS.find((name) => name.toLowerCase() === key);
  if (exact) return { ok: true, folder: exact, source: "exact" };
  return { ok: true, folder: text, source: "client" };
}

/** OneDrive job folders are "Street, City". Illinois keeps a trailing " IL". State and ZIP are dropped. */
export function jobFolderName(address) {
  const text = String(address || "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, reason: "address-required" };
  let parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 4 && /^\d{5}(?:-\d{4})?$/.test(parts[parts.length - 1]) && /^[A-Za-z]{2}$/.test(parts[parts.length - 2])) {
    parts = parts.slice(0, -2).concat(parts[parts.length - 2] + " " + parts[parts.length - 1]);
  }
  let name = parts.join(", ");
  if (parts.length >= 3 && /^[A-Za-z]{2}(?:\s+\d{5}(?:-\d{4})?)?$/.test(parts[parts.length - 1])) {
    const state = parts[parts.length - 1].slice(0, 2).toUpperCase();
    const city = parts[parts.length - 2];
    const street = parts.slice(0, -2).join(", ");
    name = state === "IL" ? street + ", " + city + " IL" : street + ", " + city;
  } else if (parts.length >= 2) {
    const cityState = parts[parts.length - 1].match(/^(.*?)[\s,]+([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
    if (cityState && cityState[1].trim()) {
      const state = cityState[2].toUpperCase();
      const city = cityState[1].trim();
      const street = parts.slice(0, -1).join(", ");
      name = state === "IL" ? street + ", " + city + " IL" : street + ", " + city;
    }
  }
  const cleaned = cleanSegment(name);
  if (!cleaned.ok) return cleaned;
  return { ok: true, value: cleaned.value };
}

/** Use an existing folder's spelling when it is the same street and city. */
export function resolveJobFolder(address, existingNames) {
  const named = jobFolderName(address);
  if (!named.ok) return named;
  const key = folderMatchKey(named.value);
  const hits = (existingNames || []).filter((name) => folderMatchKey(name) === key);
  if (hits.length > 1) return { ok: false, reason: "ambiguous-job-folder", matches: hits.slice() };
  if (hits.length === 1) return { ok: true, value: hits[0], created: false };
  return { ok: true, value: named.value, created: true };
}

export function photoFileName({ jobLabel, stageLabel, dateStamp, uniqueId }) {
  const address = String(jobLabel || "Job").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  const stage = stageLabel || "Stage";
  const date = dateStamp || "date-unknown";
  const id = String(uniqueId || "").replace(/[^a-z0-9]/gi, "").slice(-8) || "photo";
  return address + " - " + stage + " - " + date + " - " + id + ".jpg";
}

export function jobPhotoPath({ contractor, client, jobAddress, stageLabel, fileName, existingFolders, filed }) {
  const mapped = contractorFolderForClient(client != null ? client : contractor);
  if (!mapped.ok) return mapped;
  const place = resolveJobFolder(jobAddress, existingFolders);
  if (!place.ok) return place;
  const stage = stageById(stageLabel);
  if (!stage) return { ok: false, reason: "bad-stage" };
  const segments = TREE_PARTS.concat([mapped.folder]);
  if (filed) segments.push("Completed");
  segments.push(place.value, PHOTOS_DIR, stage.label);
  if (fileName != null && fileName !== "") {
    const file = cleanSegment(fileName);
    if (!file.ok) return file;
    if (!file.value.toLowerCase().endsWith(".jpg")) return { ok: false, reason: "bad-filename" };
    segments.push(file.value);
  }
  return { ok: true, segments, path: segments.join("/"), folder: mapped.folder, jobFolder: place.value, stage: stage.label };
}

function decodePath(path) {
  let text = String(path || "").trim();
  if (!text) return { ok: false, reason: "outside-job-photos" };
  try { text = decodeURIComponent(text); }
  catch { return { ok: false, reason: "bad-path" }; }
  text = text.replace(/\\/g, "/");
  if (text.startsWith("/") || /^[a-z]:/i.test(text) || text.includes("..") || text.includes("//")) {
    return { ok: false, reason: "path-traversal" };
  }
  const parts = text.split("/");
  for (const part of parts) {
    if (BLOCKED_SEGMENT.test(part)) return { ok: false, reason: "accounting-blocked" };
  }
  return { ok: true, path: parts.join("/"), parts };
}

function knownContractor(name) {
  const cleaned = cleanSegment(name);
  return !!(cleaned.ok && cleaned.value === name && name !== "Completed" && name !== "Photos" && name !== "T&M");
}

function legacyFilePath(parts) {
  if (parts[0] !== LEGACY_JOB_PHOTOS_ROOT) return false;
  if (parts.length < 4 || parts.length > 5) return false;
  for (const part of parts.slice(1)) {
    if (!cleanSegment(part).ok) return false;
  }
  return !!stageById(parts[3]);
}

function cabinetOf(parts) {
  if (parts.length < TREE_PARTS.length) return null;
  for (let i = 0; i < TREE_PARTS.length; i++) if (parts[i] !== TREE_PARTS[i]) return null;
  let n = TREE_PARTS.length;
  if (n >= parts.length) return { root: true };
  if (!knownContractor(parts[n])) return null;
  const contractor = parts[n];
  n += 1;
  let completed = false;
  if (parts[n] === "Completed") { completed = true; n += 1; }
  if (n >= parts.length) return { contractor, completed, job: "" };
  const job = parts[n];
  if (!cleanSegment(job).ok || job === "Photos" || job === "T&M" || job === "Completed") return null;
  return { contractor, completed, job, tail: parts.slice(n + 1) };
}

function newFilePath(parts, withFile) {
  const cab = cabinetOf(parts);
  if (!cab || !cab.job) return false;
  const tail = cab.tail || [];
  if (tail[0] !== PHOTOS_DIR || !stageById(tail[1])) return false;
  if (tail.length === 2) return !withFile;
  if (tail.length !== 3) return false;
  const file = cleanSegment(tail[2]);
  return file.ok && file.value.toLowerCase().endsWith(".jpg");
}

/** Read path: the new Photos folder, or a file still under Job Photos. */
export function assertInsideJobPhotos(path) {
  const decoded = decodePath(path);
  if (!decoded.ok) return decoded;
  if (legacyFilePath(decoded.parts) || newFilePath(decoded.parts, false)) return { ok: true, path: decoded.path };
  return { ok: false, reason: "outside-job-photos" };
}

/** Write path: new Photos location only. Job Photos is not a save target anymore. */
export function assertNewJobPhotoPath(path) {
  const decoded = decodePath(path);
  if (!decoded.ok) return decoded;
  if (!newFilePath(decoded.parts, true)) return { ok: false, reason: "outside-job-photos" };
  return { ok: true, path: decoded.path };
}

/** Folders the server may list. Ancestors of a photo path only. */
export function assertPhotoListPath(path) {
  const decoded = decodePath(path);
  if (!decoded.ok) return decoded;
  const parts = decoded.parts;
  if (parts[0] === LEGACY_JOB_PHOTOS_ROOT) {
    if (parts.length > 4) return { ok: false, reason: "outside-job-photos" };
    for (const part of parts.slice(1)) {
      if (!cleanSegment(part).ok) return { ok: false, reason: "outside-job-photos" };
    }
    if (parts.length === 4 && !stageById(parts[3])) return { ok: false, reason: "bad-stage" };
    return { ok: true, path: decoded.path };
  }
  for (let i = 0; i < parts.length && i < TREE_PARTS.length; i++) {
    if (parts[i] !== TREE_PARTS[i]) return { ok: false, reason: "outside-job-photos" };
  }
  if (parts.length === TREE_PARTS.length) return { ok: true, path: decoded.path };
  const cab = cabinetOf(parts);
  if (!cab || cab.root) return { ok: false, reason: "outside-job-photos" };
  const tail = cab.tail || [];
  if (!cab.job) return tail.length ? { ok: false, reason: "outside-job-photos" } : { ok: true, path: decoded.path };
  if (!tail.length) return { ok: true, path: decoded.path };
  if (tail[0] === "T&M" && tail.length === 1) return { ok: true, path: decoded.path };
  if (tail[0] === PHOTOS_DIR && tail.length === 1) return { ok: true, path: decoded.path };
  if (tail[0] === PHOTOS_DIR && tail.length === 2 && stageById(tail[1])) return { ok: true, path: decoded.path };
  return { ok: false, reason: "outside-job-photos" };
}

export function legacyStagePaths({ contractor, jobAddress, stageLabel }) {
  const stage = stageById(stageLabel);
  if (!stage) return [];
  const mapped = contractorFolderForClient(contractor);
  const folder = mapped.ok ? mapped.folder : "";
  const raw = cleanSegment(jobAddress);
  const place = jobFolderName(jobAddress);
  const names = [];
  function add(contractorName, jobName) {
    const people = cleanSegment(contractorName);
    const where = cleanSegment(jobName);
    if (!people.ok || !where.ok) return;
    names.push([LEGACY_JOB_PHOTOS_ROOT, people.value, where.value, stage.label].join("/"));
  }
  if (raw.ok) {
    if (folder) add(folder, raw.value);
    if (contractor && contractor !== folder) add(contractor, raw.value);
  }
  if (place.ok && place.value !== (raw.ok ? raw.value : "")) {
    if (folder) add(folder, place.value);
    else if (contractor) add(contractor, place.value);
  }
  return names.filter((name, index) => names.indexOf(name) === index);
}
