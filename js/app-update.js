/** Compare this build with the latest version the server publishes. */

export const APP_VERSION_CODE = 34;
export const APP_VERSION_NAME = "1.10.17";

export function updateOffer(localCode, remote) {
  const update = remote && remote.update;
  if (!update || typeof update !== "object") return null;
  const latest = Number(update.versionCode);
  const here = Number(localCode);
  const url = String(update.url || "").trim();
  if (!isFinite(latest) || !isFinite(here) || latest <= here) return null;
  if (!/^https:\/\//i.test(url)) return null;
  return {
    versionCode: latest,
    versionName: String(update.versionName || "").trim(),
    url
  };
}

export function openUpdateUrl(url, opener) {
  const href = String(url || "").trim();
  if (!/^https:\/\//i.test(href)) return false;
  const open = opener || (typeof window !== "undefined" ? window.open.bind(window) : null);
  if (!open) return false;
  const native = typeof window !== "undefined" && window.Capacitor;
  open(href, native ? "_system" : "_blank");
  return true;
}
