/** Joe's one-time Microsoft connection. The refresh token stays in Script Properties. */

function microsoftService_() {
  var props = scriptProperties_();
  return OAuth2.createService("microsoft-job-photos")
    .setAuthorizationBaseUrl("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize")
    .setTokenUrl("https://login.microsoftonline.com/consumers/oauth2/v2.0/token")
    .setClientId(props.getProperty("MS_CLIENT_ID"))
    .setClientSecret(props.getProperty("MS_CLIENT_SECRET"))
    .setCallbackFunction("authCallback")
    .setPropertyStore(props)
    .setScope("Files.ReadWrite offline_access")
    .setParam("prompt", "consent");
}

function microsoftConfigured_() {
  var props = scriptProperties_();
  if (!props.getProperty("MS_CLIENT_ID") || !props.getProperty("MS_CLIENT_SECRET")) return false;
  return microsoftService_().hasAccess();
}

function graphFetch_(url, options) {
  var response = UrlFetchApp.fetch(url, options || {});
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  var text = response.getContentText() || "";
  if (!text) return {};
  return JSON.parse(text);
}

function graphChildren_(path) {
  var check = assertJobPhotosPrefix(path);
  if (!check.ok) throw new Error(check.reason);
  var encoded = check.path.split("/").map(encodeURIComponent).join("/");
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/children", {
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code === 404) return []; /* folder not created yet: the first upload creates it */
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  return namesFromGraph_(JSON.parse(response.getContentText() || "{}"));
}

function namesFromGraph_(listed) {
  return ((listed && listed.value) || []).map(function (item) {
    return { id: item.id, name: item.name, folder: !!item.folder, webUrl: item.webUrl || "" };
  });
}

function graphPhoto_(photoId, size) {
  if (!cleanSegment(photoId).ok) throw new Error("bad-path");
  var token = microsoftService_().getAccessToken();
  var meta = graphFetch_("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(photoId), {
    headers: { Authorization: "Bearer " + token },
    muteHttpExceptions: true
  });
  var parent = (meta.parentReference && meta.parentReference.path) || "";
  if (!photoItemParentAllowed_(parent)) throw new Error("outside-job-photos");
  if (size === "thumb") {
    return graphFetch_("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(photoId) + "/thumbnails/0/medium", {
      headers: { Authorization: "Bearer " + token },
      muteHttpExceptions: true
    });
  }
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(photoId) + "/content", {
    headers: { Authorization: "Bearer " + token },
    muteHttpExceptions: true,
    followRedirects: true
  });
  return { contentBase64: Utilities.base64Encode(response.getContent()) };
}

/** Read the two proposal folders and nothing else. This never writes, renames, or deletes. */
function assertProposalChild_(path) {
  var text = String(path || "").trim().replace(/\\/g, "/");
  var root = PROPOSAL_FOLDERS[0] + "/";
  if (text.indexOf(root) !== 0) return { ok: false, reason: "outside-proposals" };
  var name = text.slice(root.length);
  if (!name || name.indexOf("/") !== -1) return { ok: false, reason: "outside-proposals" };
  var cleaned = cleanSegment(name);
  if (!cleaned.ok) return cleaned;
  return { ok: true, path: root + cleaned.value };
}

function graphListProposalLevel_(path, descend) {
  var check = descend ? assertProposalRead(path) : assertProposalChild_(path);
  if (!check.ok) throw new Error(check.reason);
  var files = [];
  var folders = [];
  var encoded = check.path.split("/").map(encodeURIComponent).join("/");
  var url = "https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/children";
  var pages = 0;
  while (url && pages < 4) {
    pages += 1;
    if (url.indexOf("https://graph.microsoft.com/") !== 0) break;
    var response = UrlFetchApp.fetch(url, {
      headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
      muteHttpExceptions: true
    });
    var code = response.getResponseCode();
    if (code === 404) break;
    if (code < 200 || code >= 300) throw new Error("graph-" + code);
    var listed = JSON.parse(response.getContentText() || "{}");
    ((listed && listed.value) || []).forEach(function (item) {
      if (!item) return;
      if (item.folder) { if (descend && item.name) folders.push(item.name); return; }
      files.push({ id: item.id || "", name: item.name || "", webUrl: item.webUrl || "" });
    });
    var next = (listed && listed["@odata.nextLink"]) || "";
    url = next.indexOf("https://graph.microsoft.com/") === 0 && next.indexOf(encoded) !== -1 ? next : "";
  }
  return { files: files, folders: folders, path: check.path };
}

/** Read proposal folders in parallel. Each entry is checked like graphListProposalLevel_. Never writes. */
function graphListProposalLevels_(levels) {
  var token = microsoftService_().getAccessToken();
  var requests = [];
  var checks = [];
  levels.forEach(function (level) {
    var check = level.descend ? assertProposalRead(level.path) : assertProposalChild_(level.path);
    if (!check.ok) return;
    var encoded = check.path.split("/").map(encodeURIComponent).join("/");
    checks.push({ path: check.path, descend: level.descend, encoded: encoded });
    requests.push({ url: "https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/children", headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true });
  });
  var responses = requests.length ? UrlFetchApp.fetchAll(requests) : [];
  return responses.map(function (response, index) {
    var info = checks[index];
    var code = response.getResponseCode();
    if (code === 404) return { files: [], folders: [], path: info.path };
    if (code < 200 || code >= 300) {
      if (info.descend) throw new Error("graph-" + code);
      return { files: [], folders: [], path: info.path };
    }
    var listed = JSON.parse(response.getContentText() || "{}");
    if (listed["@odata.nextLink"]) return graphListProposalLevel_(info.path, info.descend);
    var files = [];
    var folders = [];
    ((listed && listed.value) || []).forEach(function (item) {
      if (!item) return;
      if (item.folder) { if (info.descend && item.name) folders.push(item.name); return; }
      files.push({ id: item.id || "", name: item.name || "", webUrl: item.webUrl || "" });
    });
    return { files: files, folders: folders, path: info.path };
  });
}

/** Read the two proposal folders, plus one level of subfolders under .Proposals, in two parallel rounds. Never writes. */
function graphListProposals_() {
  var first = graphListProposalLevels_([{ path: PROPOSAL_FOLDERS[0], descend: true }, { path: PROPOSAL_FOLDERS[1], descend: true }]);
  var files = [];
  first.forEach(function (level) { files = files.concat(level.files); });
  var subfolders = ((first[0] && first[0].folders) || []).filter(function (name) { return name !== "Job Proposals"; });
  if (subfolders.length) {
    try {
      graphListProposalLevels_(subfolders.map(function (name) { return { path: PROPOSAL_FOLDERS[0] + "/" + name, descend: false }; })).forEach(function (level) {
        files = files.concat(level.files);
      });
    } catch (err) { /* skip subfolders that cannot be read */ }
  }
  return { ok: true, files: files };
}

/** The one-at-a-time version, kept for reference and as a fallback. */
function graphListProposalsSerial_() {
  var files = [];
  var top = graphListProposalLevel_(PROPOSAL_FOLDERS[0], true);
  files = files.concat(top.files);
  (top.folders || []).forEach(function (name) {
    if (name === "Job Proposals") return;
    try {
      var child = graphListProposalLevel_(PROPOSAL_FOLDERS[0] + "/" + name, false);
      files = files.concat(child.files);
    } catch (err) { /* skip a subfolder that cannot be read */ }
  });
  var second = graphListProposalLevel_(PROPOSAL_FOLDERS[1], true);
  files = files.concat(second.files);
  return { ok: true, files: files };
}

/** Read-only: name, size, kind, parent folder, and the short-lived download link of one item.
 * Logic.js decides whether the phone may open it. Errors carry a short code such as info-401, never a URL. */
function graphItemInfo_(itemId) {
  if (!/^[A-Za-z0-9!_-]{6,100}$/.test(String(itemId || ""))) throw new Error("info-bad-id");
  var response;
  try {
    response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(itemId), {
      headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
      muteHttpExceptions: true
    });
  } catch (err) { throw new Error("info-exception"); }
  var code = response.getResponseCode();
  if (code === 404) return { ok: false, reason: "file-not-found" };
  if (code < 200 || code >= 300) throw new Error("info-" + code);
  var item = JSON.parse(response.getContentText() || "{}");
  return {
    ok: true,
    id: item.id || "",
    name: item.name || "",
    size: item.size,
    isFile: !!item.file && !item.folder,
    parentPath: (item.parentReference && item.parentReference.path) || "",
    lastModified: item.lastModifiedDateTime || "",
    downloadUrl: item["@microsoft.graph.downloadUrl"] || ""
  };
}

/** Item details plus the preview links for several photos, in one parallel round. thumbUrl is for the server only. */
function graphPhotoInfos_(ids, size) {
  var wanted = size === "large" ? "large" : "medium";
  var token = microsoftService_().getAccessToken();
  var requests = (ids || []).map(function (id) {
    if (!/^[A-Za-z0-9!_-]{6,100}$/.test(String(id || ""))) throw new Error("info-bad-id");
    return { url: "https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(id) + "?$expand=thumbnails", headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true };
  });
  if (!requests.length) return [];
  var responses = UrlFetchApp.fetchAll(requests);
  return responses.map(function (response, index) {
    var code = response.getResponseCode();
    if (code === 404) return { ok: false, reason: "photo-not-found" };
    if (code < 200 || code >= 300) return { ok: false, reason: "info-" + code };
    var item = {};
    try { item = JSON.parse(response.getContentText() || "{}"); } catch (err) { return { ok: false, reason: "info-unreadable" }; }
    var set = item.thumbnails && item.thumbnails[0];
    var link = set && set[wanted] && set[wanted].url ? set[wanted].url : "";
    return {
      ok: true,
      id: item.id || ids[index],
      name: item.name || "",
      size: item.size,
      isFile: !!item.file && !item.folder,
      parentPath: (item.parentReference && item.parentReference.path) || "",
      downloadUrl: item["@microsoft.graph.downloadUrl"] || "",
      thumbUrl: link
    };
  });
}

/** Download pre-signed preview links on the server, in parallel, with no Authorization header. Returns base64, never the link. */
function graphFetchBytes_(urls) {
  var requests = (urls || []).map(function (url) {
    if (!/^https:\/\//i.test(String(url || ""))) throw new Error("fetch-bad-url");
    return { url: url, muteHttpExceptions: true, followRedirects: true };
  });
  if (!requests.length) return [];
  return UrlFetchApp.fetchAll(requests).map(function (response) {
    var code = response.getResponseCode();
    var bytes = code >= 200 && code < 300 ? response.getContent() : null;
    if (!bytes || !bytes.length) return { ok: false, reason: "fetch-" + code };
    var type = headerValue_(response.getAllHeaders(), "Content-Type") || "image/jpeg";
    return { ok: true, contentBase64: Utilities.base64Encode(bytes), mimeType: /^image\//i.test(type) ? type.split(";")[0] : "image/jpeg" };
  });
}

function headerValue_(headers, name) {
  var wanted = String(name).toLowerCase();
  var keys = Object.keys(headers || {});
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === wanted) {
      var value = headers[keys[i]];
      return Array.isArray(value) ? String(value[0] || "") : String(value || "");
    }
  }
  return "";
}

function bytesOrNull_(response) {
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) return null;
  var bytes = response.getContent();
  return bytes && bytes.length ? bytes : null;
}

/** Read-only: the bytes of one item, as base64. Call graphItemInfo_ and the path check first.
 * 1. The item's pre-authenticated download link, fetched with NO Authorization header.
 * 2. Graph /content WITHOUT following the redirect, then the redirect target with no Authorization header,
 *    so Joe's Microsoft token is never sent to the file host.
 * On failure the error message lists each step's code, for example "download-403,content-302-nolocation". */
function graphItemContent_(itemId, info) {
  if (!/^[A-Za-z0-9!_-]{6,100}$/.test(String(itemId || ""))) throw new Error("content-bad-id");
  var tried = [];
  var link = String((info && info.downloadUrl) || "");
  if (/^https:\/\//i.test(link)) {
    try {
      var direct = UrlFetchApp.fetch(link, { muteHttpExceptions: true, followRedirects: true });
      var directBytes = bytesOrNull_(direct);
      if (directBytes) return { contentBase64: Utilities.base64Encode(directBytes), via: "download" };
      tried.push("download-" + direct.getResponseCode());
    } catch (err) { tried.push("download-exception"); }
  } else {
    tried.push("download-missing");
  }
  try {
    var first = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(itemId) + "/content", {
      headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
      muteHttpExceptions: true,
      followRedirects: false
    });
    var code = first.getResponseCode();
    if (code >= 300 && code < 400) {
      var location = headerValue_(first.getAllHeaders(), "Location");
      if (!/^https:\/\//i.test(location)) {
        tried.push("content-" + code + "-nolocation");
      } else {
        var second = UrlFetchApp.fetch(location, { muteHttpExceptions: true, followRedirects: true });
        var secondBytes = bytesOrNull_(second);
        if (secondBytes) return { contentBase64: Utilities.base64Encode(secondBytes), via: "redirect" };
        tried.push("redirect-" + second.getResponseCode());
      }
    } else {
      var firstBytes = bytesOrNull_(first);
      if (firstBytes) return { contentBase64: Utilities.base64Encode(firstBytes), via: "content" };
      tried.push("content-" + code);
    }
  } catch (err) { tried.push("content-exception"); }
  throw new Error(tried.join(","));
}

/** Read-only: list many job folders in one parallel round (UrlFetchApp.fetchAll). A missing folder lists as empty.
 * A folder that fails is left out, so the caller falls back to reading it on its own. */
function graphChildrenMany_(paths) {
  var checked = [];
  (paths || []).forEach(function (path) {
    var check = assertJobPhotosPrefix(path);
    if (check.ok && checked.indexOf(check.path) === -1) checked.push(check.path);
  });
  var out = {};
  if (!checked.length) return out;
  var token = microsoftService_().getAccessToken();
  for (var start = 0; start < checked.length; start += 25) {
    var chunk = checked.slice(start, start + 25);
    var responses;
    try {
      responses = UrlFetchApp.fetchAll(chunk.map(function (path) {
        var encoded = path.split("/").map(encodeURIComponent).join("/");
        return {
          url: "https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/children",
          headers: { Authorization: "Bearer " + token },
          muteHttpExceptions: true
        };
      }));
    } catch (err) { continue; }
    responses.forEach(function (response, index) {
      var code = response.getResponseCode();
      if (code === 404) { out[chunk[index]] = []; return; }
      if (code < 200 || code >= 300) return;
      try { out[chunk[index]] = namesFromGraph_(JSON.parse(response.getContentText() || "{}")); } catch (err) { /* leave it out */ }
    });
  }
  return out;
}

function photoItemParentAllowed_(parent) {
  var text = String(parent || "");
  if (/accounting|payroll|financial/i.test(text)) return false;
  var marker = text.indexOf(":/");
  var rest = marker === -1 ? text : text.slice(marker + 2);
  if (rest.charAt(0) === "/") rest = rest.slice(1);
  try { rest = decodeURIComponent(rest); } catch (err) { return false; }
  if (rest === "Job Photos" || rest.indexOf("Job Photos/") === 0) return true;
  var root = "Desktop/Robinson Electrical/Jobs/";
  if (rest.indexOf(root) !== 0) return false;
  return rest.indexOf("/Photos/") !== -1 || /\/Photos$/.test(rest);
}

function graphEnsureFolder_(path) {
  var check = assertPhotoListPath(path);
  if (!check.ok) throw new Error(check.reason);
  var parts = check.path.split("/");
  var built = "";
  for (var i = 0; i < parts.length; i++) {
    built = built ? built + "/" + parts[i] : parts[i];
    if (i < 3) continue;
    var encoded = built.split("/").map(encodeURIComponent).join("/");
    var probe = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded, {
      headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
      muteHttpExceptions: true
    });
    if (probe.getResponseCode() === 200) continue;
    var parent = parts.slice(0, i).join("/");
    var parentEncoded = parent.split("/").map(encodeURIComponent).join("/");
    var created = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/root:/" + parentEncoded + ":/children", {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ name: parts[i], folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
      headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
      muteHttpExceptions: true
    });
    var code = created.getResponseCode();
    if (code === 409 || code === 201 || code === 200) continue;
    throw new Error("graph-" + code);
  }
  return { ok: true, path: check.path };
}

function graphMoveItem_(move) {
  if (!move || !move.itemId || !move.to) throw new Error("move-incomplete");
  var parent = move.to.split("/").slice(0, -1).join("/");
  var name = move.to.split("/").pop();
  var parentCheck = assertPhotoListPath(parent);
  if (!parentCheck.ok) throw new Error(parentCheck.reason);
  if (parent.indexOf("Desktop/Robinson Electrical/Jobs/") !== 0 || parent.indexOf("/Photos") === -1) throw new Error("outside-job-photos");
  graphEnsureFolder_(parentCheck.path);
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(move.itemId), {
    method: "patch",
    contentType: "application/json",
    payload: JSON.stringify({
      name: name,
      parentReference: { path: "/drive/root:/" + parentCheck.path }
    }),
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  var item = JSON.parse(response.getContentText() || "{}");
  return { ok: true, id: item.id || move.itemId, path: move.to };
}

function graphPutText_(path, text) {
  var check = assertJobTextPath(path);
  if (!check.ok) throw new Error(check.reason);
  graphEnsureFolder_(check.path.split("/").slice(0, -1).join("/"));
  var encoded = check.path.split("/").map(encodeURIComponent).join("/");
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/content", {
    method: "put",
    contentType: "text/plain",
    payload: String(text || ""),
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  return { ok: true, path: check.path };
}

function graphMoveJobFolder_(fromPath, toPath) {
  var from = assertJobCabinetFolder(fromPath);
  var to = assertJobCabinetFolder(toPath);
  if (!from.ok || !to.ok) throw new Error("outside-job-photos");
  if (from.contractor !== to.contractor || from.job !== to.job || from.completed === to.completed) throw new Error("outside-job-photos");
  var parent = to.path.split("/").slice(0, -1).join("/");
  graphEnsureFolder_(parent);
  var encoded = from.path.split("/").map(encodeURIComponent).join("/");
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded, {
    method: "patch",
    contentType: "application/json",
    payload: JSON.stringify({
      name: to.job,
      parentReference: { path: "/drive/root:/" + parent }
    }),
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code === 404) return { ok: false, reason: "folder-missing" };
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  return { ok: true, from: from.path, to: to.path };
}

function graphPut_(path, contentBase64) {
  var check = assertNewJobPhotoPath(path);
  if (!check.ok) throw new Error(check.reason);
  graphEnsureFolder_(check.path.split("/").slice(0, -1).join("/"));
  var encoded = check.path.split("/").map(encodeURIComponent).join("/");
  var url = "https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/content";
  if (!contentBase64) throw new Error("empty-file");
  var response = UrlFetchApp.fetch(url + "?@microsoft.graph.conflictBehavior=rename", {
    method: "put",
    contentType: "image/jpeg",
    payload: Utilities.base64Decode(contentBase64),
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  var item = JSON.parse(response.getContentText() || "{}");
  return { ok: true, path: check.path, id: item.id || "", uploadedAt: item.createdDateTime || new Date().toISOString() };
}

/** Read the owner's price-free scope files (Accounting/Scopes/JR#####.txt). Read only; cached for five minutes. */
function graphReadScopes_() {
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var hit = cache.get("scope-files-v1");
    if (hit) return { ok: true, files: JSON.parse(hit) };
  } catch (err) { cache = null; }
  var check = assertScopesRead(SCOPES_FOLDER);
  if (!check.ok) throw new Error(check.reason);
  var encoded = check.path.split("/").map(encodeURIComponent).join("/");
  var token = microsoftService_().getAccessToken();
  var items = [];
  var url = "https://graph.microsoft.com/v1.0/me/drive/root:/" + encoded + ":/children?$select=id,name,folder&$top=100";
  var pages = 0;
  while (url && pages < 4) {
    pages += 1;
    if (url.indexOf("https://graph.microsoft.com/") !== 0) break;
    var response = UrlFetchApp.fetch(url, { headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true });
    var code = response.getResponseCode();
    if (code === 404) return { ok: true, files: [] };
    if (code < 200 || code >= 300) throw new Error("graph-" + code);
    var listed = JSON.parse(response.getContentText() || "{}");
    ((listed && listed.value) || []).forEach(function (item) {
      if (item && !item.folder && /^JR\d{3,7}\.txt$/i.test(item.name || "")) items.push({ id: item.id, name: item.name });
    });
    url = (listed && listed["@odata.nextLink"]) || "";
  }
  var requests = items.map(function (item) {
    return {
      url: "https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(item.id) + "/content",
      headers: { Authorization: "Bearer " + token },
      muteHttpExceptions: true,
      followRedirects: true
    };
  });
  var responses = requests.length ? UrlFetchApp.fetchAll(requests) : [];
  var files = [];
  responses.forEach(function (res, index) {
    var status = res.getResponseCode();
    if (status >= 200 && status < 300) files.push({ name: items[index].name, text: res.getContentText() });
  });
  if (cache) {
    try { cache.put("scope-files-v1", JSON.stringify(files), 300); } catch (err2) { /* too big to cache: read again next time */ }
  }
  return { ok: true, files: files };
}
