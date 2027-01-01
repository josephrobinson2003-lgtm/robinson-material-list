/** Shared job names for materials, time, and photos on this phone.
 * The id is a hash of the address, so two phones that type the same address
 * get the same id. A job renamed on the server keeps the id it was created with.
 * It is not a spreadsheet key and it has no price. */

import { jobIdForLabel, normalizeJobLabel } from "./ids.js";
import { contractorFolderForClient } from "./photo-paths.js";

export const JOBS_KEY = "re_shared_jobs_v1";

export function emptyJobBook() {
  return { jobs: [] };
}

export function rememberJob(book, label, at = new Date().toISOString()) {
  const jobLabel = normalizeJobLabel(label);
  const jobId = jobIdForLabel(jobLabel);
  if (!jobId) return { book: book || emptyJobBook(), job: null };
  const jobs = (book && book.jobs ? book.jobs : []).map(publicJob);
  const existing = jobs.find((job) => job.jobId === jobId);
  if (existing) return { book: { jobs }, job: existing };
  const job = publicJob({ jobId, jobLabel, firstSeenAt: at });
  jobs.push(job);
  return { book: { jobs }, job };
}

export function normalizeJobText(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Jobs whose saved address matches what the crew typed. "414 Doral" matches "414 Doral Dr". */
export function matchingJobs(jobs, typed) {
  const query = normalizeJobText(typed);
  if (query.length < 3) return [];
  return (jobs || []).filter((job) => {
    const label = normalizeJobText(job && (job.jobLabel || job.address));
    if (!label) return false;
    return label === query || label.startsWith(query + " ") || label.includes(" " + query + " ") || label.endsWith(" " + query) || label.includes(query);
  });
}

/** Digits and a leading plus, for a tap-to-call link. Empty when nothing dialable is left. */
export function telHref(phone) {
  const raw = String(phone || "").trim();
  const plus = raw.charAt(0) === "+";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return "";
  return "tel:" + (plus ? "+" : "") + digits;
}

export function publicJob(job) {
  const raw = job && job.status;
  const status = raw === "archived" ? "archived" : (raw === "filed" ? "filed" : (raw === "proposal" ? "proposal" : "active"));
  return {
    jobId: job.jobId,
    jobLabel: job.jobLabel || job.address || "",
    firstSeenAt: job.firstSeenAt || "",
    client: job.client || "",
    projectManager: job.projectManager || "",
    pmPhone: job.pmPhone || "",
    customerName: job.customerName || "",
    customerPhone: job.customerPhone || "",
    lockboxCode: job.lockboxCode || "",
    proposalNumber: job.proposalNumber || job.proposal_number || "",
    proposalAmount: job.proposalAmount || job.amount || "",
    status,
    source: job.source === "server" ? "server" : ""
  };
}

/** Server jobs replace the same id. Jobs typed only on this phone stay for the punch clock. */
export function mergeServerJobs(book, serverJobs) {
  const local = (book && book.jobs ? book.jobs : []).map(publicJob).filter((job) => job.status !== "archived");
  const incoming = (serverJobs || []).filter((job) => job && job.jobId && (job.address || job.jobLabel)).map((job) => publicJob({
    jobId: job.jobId,
    jobLabel: job.jobLabel || job.address,
    firstSeenAt: job.firstSeenAt || job.updatedAt || "",
    client: job.client || "",
    projectManager: job.projectManager || "",
    pmPhone: job.pmPhone || "",
    customerName: job.customerName || "",
    customerPhone: job.customerPhone || "",
    lockboxCode: job.lockboxCode || "",
    proposalNumber: job.proposalNumber || "",
    proposalAmount: job.proposalAmount || "",
    status: job.status,
    source: "server"
  }));
  const serverIds = new Set(incoming.map((job) => job.jobId));
  const kept = local.filter((job) => job.source !== "server" && !serverIds.has(job.jobId));
  return { jobs: incoming.concat(kept) };
}

/** Materials pick from the shared server list once it has been loaded.
 * serverIds is that list (an empty array means the server has no jobs).
 * Omit it before the first successful read and the phone list is used. */
export function jobsForMaterials(book, serverIds) {
  const jobs = ((book && book.jobs) || []).filter((job) => job && job.jobId && job.jobLabel && job.status !== "archived" && job.status !== "filed" && job.status !== "proposal");
  if (Array.isArray(serverIds)) return jobs.filter((job) => serverIds.indexOf(job.jobId) !== -1);
  const server = jobs.filter((job) => job.source === "server");
  return server.length ? server : jobs;
}

const CONTRACTOR_SECTIONS = [
  { name: "BluSky Restoration", keys: ["blusky", "blue sky", "blusky restoration", "blue sky restoration"] },
  { name: "Chris Neff", keys: ["chris neff", "chris neff contracting"] },
  { name: "Collison Contracting", keys: ["collison", "collison contracting"] },
  { name: "Horn Restoration", keys: ["horn", "horn restoration"] },
  { name: "MCK Designs", keys: ["mck", "mck designs"] },
  { name: "PuroClean", keys: ["puroclean", "puro clean"] },
  { name: "Scout-Roe Construction", keys: ["scout roe", "scout roe construction", "scoutroe", "scoutroe construction"] },
  { name: "Storyboard Living", keys: ["storyboard", "storyboard living"] },
  { name: "Terra Nova", keys: ["terra nova"] },
  { name: "Togadere Properties", keys: ["togadere", "togadere properties"] },
  { name: "Winters Real Estate LLC", keys: ["winters", "winters real estate", "winters real estate llc"] }
];

export function contractorKey(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Display group for a Jobs-sheet client. Photo folders stay on contractorFolderForClient. */
export function contractorSectionName(client) {
  const raw = String(client || "").replace(/\s+/g, " ").trim();
  const key = contractorKey(raw);
  if (!key || key === "homeowner" || key === "home owner" || key === "home owners" || key === "homeowners") return "Homeowners";
  if (/^\d/.test(raw)) return "Other";
  for (const section of CONTRACTOR_SECTIONS) {
    if (section.keys.indexOf(key) !== -1) return section.name;
  }
  return raw;
}

function sectionRank(name) {
  if (name === "Homeowners") return 2;
  if (name === "Other") return 3;
  return 1;
}

/** Active jobs stay under their contractor. Filed and archived jobs stay in that contractor's Filed list. */
export function groupJobsByContractor(jobs) {
  const groups = [];
  const index = {};
  (jobs || []).forEach((job) => {
    if (!job || !job.jobId || !job.jobLabel) return;
    const folder = contractorSectionName(job.client);
    if (!index[folder]) {
      index[folder] = { folder, unmatched: folder === "Other", active: [], proposals: [], filed: [] };
      groups.push(index[folder]);
    }
    if (job.status === "filed" || job.status === "archived") index[folder].filed.push(job);
    else if (job.status === "proposal") index[folder].proposals.push(job);
    else index[folder].active.push(job);
  });
  groups.sort((a, b) => sectionRank(a.folder) - sectionRank(b.folder) || a.folder.localeCompare(b.folder));
  groups.forEach((group) => {
    group.active.sort((a, b) => a.jobLabel.localeCompare(b.jobLabel));
    group.proposals.sort((a, b) => a.jobLabel.localeCompare(b.jobLabel));
    group.filed.sort((a, b) => a.jobLabel.localeCompare(b.jobLabel));
  });
  return groups;
}

export function loadJobBook(storage = globalThis.localStorage) {
  if (!storage) return emptyJobBook();
  try {
    const raw = storage.getItem(JOBS_KEY);
    if (!raw) return emptyJobBook();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.jobs)) return emptyJobBook();
    return { jobs: parsed.jobs.filter((job) => job && job.jobId && job.jobLabel).map(publicJob) };
  } catch {
    return emptyJobBook();
  }
}

export function saveJobBook(book, storage = globalThis.localStorage) {
  if (!storage) return false;
  storage.setItem(JOBS_KEY, JSON.stringify({ jobs: (book.jobs || []).map(publicJob) }));
  return true;
}

/** Why a server answer cannot be used, in a few plain words. "" means the answer is fine.
 * An empty or unreadable body counts as a failure (for example a Google sign-in page instead of JSON). */
export function serverFailure(remote) {
  if (!remote) return "no answer";
  const data = remote.data;
  if (data && data.error) return String(data.error);
  if (remote.ok === false) return remote.status ? "status " + remote.status : "no answer";
  if (!data || typeof data !== "object" || !Object.keys(data).length) return "unreadable answer";
  return "";
}

/** One line for the job card when the server could not load part of a job. "" when nothing failed. */
export function jobDetailNote(failures) {
  const parts = [];
  if (failures && failures.lists) parts.push("the saved lists (" + failures.lists + ")");
  if (failures && failures.files) parts.push("the proposals (" + failures.files + ")");
  if (!parts.length) return "";
  return "Could not load " + parts.join(" or ") + ". Tap the job again to retry.";
}
