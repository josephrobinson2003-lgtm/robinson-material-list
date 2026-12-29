/** Device-only server address and employee token. Empty until someone types them. */

import { validateEndpoint } from "./backend.js";

const URL_KEY = "re_backend_url";
const TOKEN_KEY = "re_employee_token";

export function readDeviceConfig(storage) {
  if (!storage) return { configured: false, hasToken: false, url: "" };
  const url = storage.getItem(URL_KEY) || "";
  const token = storage.getItem(TOKEN_KEY) || "";
  const check = url ? validateEndpoint(url) : { ok: false };
  if (!check.ok || !token) return { configured: false, hasToken: !!token, url: check.ok ? check.url : "" };
  return { configured: true, hasToken: true, url: check.url, token };
}

export function saveDeviceConfig(storage, input) {
  const check = validateEndpoint((input && input.url) || "");
  if (!check.ok) return { ok: false, reason: check.reason };
  const token = (input && input.token) || storage.getItem(TOKEN_KEY) || "";
  if (!token) return { ok: false, reason: "token-required" };
  storage.setItem(URL_KEY, check.url);
  if (input && input.token) storage.setItem(TOKEN_KEY, input.token);
  return { ok: true, configured: true };
}

export function clearDeviceConfig(storage) {
  storage.removeItem(URL_KEY);
  storage.removeItem(TOKEN_KEY);
}

/** Forget only the token. The server address stays, so a new token is the only thing to paste. */
export function clearDeviceToken(storage) {
  storage.removeItem(TOKEN_KEY);
}

export async function postBackend(config, path, body, fetchImpl) {
  if (!config || !config.configured) return { ok: false, reason: "not-configured" };
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") return { ok: false, reason: "not-configured" };
  // A request that hangs (weak signal, the phone parked the app) ends with a clear "timed out" instead of waiting forever.
  const timeoutMs = String(path).indexOf("/api/job-photos/") === 0 ? 150000 : 60000;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let response;
  let data = {};
  try {
    response = await fetchFn(config.url + "?path=" + encodeURIComponent(path), Object.assign({
      method: "POST",
      headers: { "content-type": "text/plain;charset=utf-8" },
      body: JSON.stringify(Object.assign({ path, token: config.token }, body || {}))
    }, controller ? { signal: controller.signal } : {}));
    try { data = await response.json(); } catch { data = {}; }
  } catch (err) {
    if (err && err.name === "AbortError") throw new Error("timed out after " + Math.round(timeoutMs / 1000) + " s");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const acknowledged = !!(data && (data.acknowledged === true || data.ok === true));
  return { ok: response.ok && !data.error, acknowledged, status: data.status || response.status, data };
}

export function materialPayload(list) {
  const items = [];
  ((list && list.groups) || []).forEach((group) => {
    (group.items || []).forEach((item) => {
      const row = { name: item.name, qty: item.qty, unit: item.unit };
      if (item.pn) row.pn = item.pn;
      if (item.id) row.id = item.id;
      items.push(row);
    });
  });
  (list && list.others || []).forEach((item) => items.push({ name: item.name, qty: item.qty, unit: "ea" }));
  return {
    listId: list.listId || list.id || "",
    date: list.date || "",
    jobId: list.jobId || "",
    address: list.address || "",
    customer: list.customer || "",
    description: list.description || "",
    notes: list.notes || "",
    listKind: list.listKind === "trim" ? "trim" : (list.listKind === "tm" ? "tm" : "materials"),
    items
  };
}
