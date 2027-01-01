/** Job Tracker helpers. Open counts and filters only. */

export const TRACKER_CATEGORIES = ["Trim", "Startup/Fire-up", "Inspection", "Waiting on others", "Other"];

export function openCount(items, jobId) {
  return (items || []).filter((item) => item && item.jobId === jobId && item.status !== "done").length;
}

export function trackerJobs(jobs, items, clientFilter) {
  const wanted = String(clientFilter || "").trim().toLowerCase();
  return (jobs || [])
    .filter((job) => job && job.status !== "archived" && job.status !== "filed")
    .filter((job) => !wanted || String(job.client || "Homeowners").toLowerCase() === wanted || String(job.client || "").toLowerCase() === wanted || String(job.client || "").toLowerCase().indexOf(wanted) !== -1)
    .map((job) => ({
      jobId: job.jobId,
      jobLabel: job.jobLabel || job.address || "",
      client: job.client || "",
      open: openCount(items, job.jobId)
    }))
    .sort((a, b) => b.open - a.open || String(a.jobLabel).localeCompare(String(b.jobLabel)));
}

export function clientChoices(jobs) {
  const seen = new Set();
  const out = [];
  (jobs || []).forEach((job) => {
    if (!job || job.status === "archived" || job.status === "filed") return;
    const name = String(job.client || "").trim() || "Homeowners";
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(name);
  });
  return out.sort((a, b) => a.localeCompare(b));
}

export function itemsForJob(items, jobId, status) {
  return (items || []).filter((item) => item && item.jobId === jobId && (!status || item.status === status));
}
