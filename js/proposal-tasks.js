/** A proposal on the phone is its task list: the numbered tasks and what each one covers, nothing else.
 * The server reads the proposal and sends only the cleaned list (/api/jobs/proposal-tasks). The priced document is never
 * sent to the phone for anyone, owner included, so this module has no path that opens a PDF, a OneDrive page, or a link. */

export const TASKS_ROUTE = "/api/jobs/proposal-tasks";
export const NOT_AVAILABLE = "Task list not available for this proposal";

// Belt and braces: even a clean-looking server answer is refused if a dollar sign, the word dollars or "00/100" is in it.
const PRICE_LOOK = /\$|dollar|\d\s*\/\s*100\b|\b\d{1,3},\d{3}\.\d{2}\b|\b\d+\.00\b/i;

function text(value, max) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
}

function numberOf(file) {
  return (/\b(JR\d{4,6}|PN\d{3,5})\b/i.exec(String((file && file.name) || "")) || [""])[0].toUpperCase();
}

/** The screen's content from a server answer, or null when the answer is not a clean task list. */
export function shapeTasks(data, file, jobAddress) {
  if (!data || data.ok !== true || !Array.isArray(data.tasks) || !data.tasks.length) return null;
  const tasks = [];
  for (const item of data.tasks.slice(0, 80)) {
    if (!item || typeof item !== "object") continue;
    const title = text(item.title, 200);
    const body = text(item.text, 3000);
    if (!title && !body) continue;
    tasks.push({ n: tasks.length + 1, title, text: body });
  }
  if (!tasks.length) return null;
  const view = {
    number: text(data.number, 20) || numberOf(file),
    title: text(data.title, 200),
    address: text(jobAddress, 200) || text(data.jobAddress, 200) || text(data.address, 200),
    tasks
  };
  if (PRICE_LOOK.test(JSON.stringify(view))) return null;
  return view;
}

const OFFLINE = "No signal, or the server did not answer. Try again.";

/** Ask the server for one proposal's task list. Never returns document bytes.
 * deps: callBackend(path, body). Returns { ok: true, view } or { ok: false, message, retry?, signedOut? }. */
export async function loadProposalTasks(deps, file, jobId, jobAddress) {
  const id = String((file && file.id) || "");
  const base = { number: numberOf(file), address: text(jobAddress, 200) };
  if (!id) return Object.assign({ ok: false, message: NOT_AVAILABLE }, base);
  let remote;
  try { remote = await deps.callBackend(TASKS_ROUTE, { id, jobId: String(jobId || "") }); }
  catch { return Object.assign({ ok: false, retry: true, message: OFFLINE }, base); }
  if (remote && remote.signedOut) return { ok: false, signedOut: true, message: "" };
  if (!remote) return Object.assign({ ok: false, retry: true, message: OFFLINE }, base);
  if (remote.ok === false && remote.reason === "not-configured") return Object.assign({ ok: false, message: "Set up the server first (Server card), then try again." }, base);
  const data = remote.data || {};
  if (data.error === "not-found") {
    // A server that has not had the task-list update yet. The priced file is not an option, so there is nothing to show.
    return Object.assign({ ok: false, message: NOT_AVAILABLE + ". The server update is not installed yet. Tell Joe." }, base);
  }
  if (data.error) {
    const code = /^[a-z0-9,-]{1,80}$/i.test(String(data.code || "")) ? " (code " + data.code + ")" : "";
    if (data.error === "file-unavailable" || data.error === "not-connected" || Number(remote.status) >= 500) {
      return Object.assign({ ok: false, retry: true, message: NOT_AVAILABLE + ". The server could not read it just now. Try again in a minute." + code }, base);
    }
    return Object.assign({ ok: false, message: NOT_AVAILABLE + "." + code }, base);
  }
  if (data.ok === false) {
    return { ok: false, message: NOT_AVAILABLE, number: text(data.number, 20) || base.number, address: base.address || text(data.jobAddress, 200) };
  }
  const view = shapeTasks(data, file, jobAddress);
  if (!view) return Object.assign({ ok: false, message: NOT_AVAILABLE }, base);
  return { ok: true, view };
}

/** The whole tasks-only screen. state: { file, result }. esc escapes text for HTML. */
export function proposalTasksHtml(state, esc) {
  const result = state && state.result;
  const file = (state && state.file) || {};
  const number = (result && ((result.view && result.view.number) || result.number)) || numberOf(file);
  const address = (result && ((result.view && result.view.address) || result.address)) || "";
  const bar = '<div class="jobscreen-bar"><button type="button" class="btn secondary" id="proposal_back" data-proposal-back="1">← Back to job</button></div>';
  const head = "<h2>" + esc(number ? "Proposal " + number : "Proposal") + "</h2>" +
    (address ? '<p class="hint">' + esc(address) + "</p>" : "");
  if (!result) {
    return bar + '<section class="card" id="proposal_tasks_card">' + head + '<p class="hint">Loading the task list…</p></section>';
  }
  if (!result.ok) {
    const retry = result.retry ? '<div class="actions"><button type="button" class="btn secondary" data-proposal-retry="1">Try again</button></div>' : "";
    return bar + '<section class="card" id="proposal_tasks_card">' + head + '<p class="warn" data-proposal-message="1">' + esc(result.message || NOT_AVAILABLE) + "</p>" + retry + "</section>";
  }
  const view = result.view;
  const items = view.tasks.map((task) => task.title
    ? '<li class="proposal-task"><p class="proposal-task-title"><b>' + esc(task.n + ". " + task.title) + "</b></p>" +
      (task.text ? '<p class="proposal-task-text">' + esc(task.text) + "</p>" : "") + "</li>"
    : '<li class="proposal-task"><p class="proposal-task-text"><b>' + esc(task.n + ".") + "</b> " + esc(task.text) + "</p></li>").join("");
  return bar + '<section class="card" id="proposal_tasks_card">' + head +
    (view.title ? "<p><b>" + esc(view.title) + "</b></p>" : "") +
    '<p class="hint">Tasks only. No prices.</p>' +
    '<ol class="proposal-tasks" style="list-style:none;padding:0;margin:0">' + items + "</ol></section>";
}
