/** Crew material catalog helpers. Names, units, models, and part numbers only. */

export const CATALOG_CACHE_KEY = "re_material_catalog_v1";
export const MENU_ORDER = ["Rough In", "Trims", "Breakers", "Conduit", "Metal Boxes", "Wire", "Misc", "Repair", "Service"];

const PRICE_KEY = /(?:^|[^a-z])(cost|price|markup|margin|sell|bid)(?:$|[^a-z])/i;

export function normalizeQuery(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/["”]/g, " in ")
    .replace(/(\d)\s*-\s*inch(?:es)?/g, "$1 in")
    .replace(/(\d)\s*inch(?:es)?/g, "$1 in")
    .replace(/inches/g, "in")
    .replace(/[^a-z0-9/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function itemHaystack(item) {
  const parts = [item && item.name, item && item.model, item && item.pn, item && item.note, item && item.category, item && item.group];
  if (item && Array.isArray(item.pns)) parts.push(item.pns.join(" "));
  if (item && Array.isArray(item.aliases)) parts.push(item.aliases.join(" "));
  return normalizeQuery(parts.filter(Boolean).join(" "));
}

function tokensOf(value) {
  return normalizeQuery(value).split(" ").filter(Boolean);
}

function tokenHits(hayTokens, token) {
  return hayTokens.some((hay) => hay === token || hay.startsWith(token) || hay.replace(/\//g, "") === token);
}

export function itemMatches(item, query) {
  const qTokens = tokensOf(query);
  if (!qTokens.length) return true;
  const hayTokens = tokensOf(itemHaystack(item));
  return qTokens.every((token) => tokenHits(hayTokens, token));
}

export function searchScore(item, query) {
  const q = normalizeQuery(query);
  const name = normalizeQuery(item && item.name);
  let score = 0;
  if (name === q) score += 100;
  if (name.startsWith(q)) score += 40;
  if (name.includes(q)) score += 25;
  if (String(item && item.pn || "") === String(query || "").trim()) score += 80;
  if ((item && item.pns || []).includes(String(query || "").trim())) score += 80;
  if (/\bconduit\b/.test(name) && !/\b(box|cover|fitting|elbow|coupling)\b/.test(name)) score += 8;
  return score;
}

export function filterMenu(menu, query) {
  const items = (menu && menu.items) || [];
  return items.filter((item) => itemMatches(item, query));
}

export function searchCatalog(catalog, query) {
  const menus = (catalog && catalog.menus) || [];
  const q = String(query || "").trim();
  const hits = [];
  for (const menu of menus) {
    for (const item of menu.items || []) {
      if (!itemMatches(item, q)) continue;
      hits.push({ ...item, category: menu.name, score: searchScore(item, q) });
    }
  }
  hits.sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  return hits;
}

export function catalogHasPrices(value, path = "$", found = []) {
  if (Array.isArray(value)) {
    value.forEach((item, i) => catalogHasPrices(item, path + "[" + i + "]", found));
    return found;
  }
  if (!value || typeof value !== "object") {
    if (typeof value === "string" && /\$\s*\d/.test(value)) found.push(path);
    return found;
  }
  for (const [key, item] of Object.entries(value)) {
    if (PRICE_KEY.test(key) || key === "unitCost" || key === "unit_cost") found.push(path + "." + key);
    catalogHasPrices(item, path + "." + key, found);
  }
  return found;
}

export function flattenCatalog(catalog) {
  const items = [];
  for (const menu of (catalog && catalog.menus) || []) {
    for (const item of menu.items || []) items.push({ ...item, category: menu.name });
  }
  return items;
}

export function catalogVersion(catalog) {
  return String((catalog && catalog.version) || "");
}

export function pickFresherCatalog(bundled, remote) {
  if (!remote || !Array.isArray(remote.menus) || !remote.menus.length) return bundled;
  if (catalogHasPrices(remote).length) return bundled;
  const remoteVer = catalogVersion(remote);
  const localVer = catalogVersion(bundled);
  if (remoteVer && localVer && remoteVer < localVer) return bundled;
  return remote;
}
