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

/** Read the two proposal folders, plus one level of subfolders under .Proposals. Never writes. */
function graphListProposals_() {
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

/** Read-only: name, size, kind, and parent folder of one item. Logic.js decides whether the phone may open it. */
function graphItemInfo_(itemId) {
  if (!/^[A-Za-z0-9!_-]{6,100}$/.test(String(itemId || ""))) throw new Error("bad-path");
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(itemId) + "?$select=id,name,size,file,folder,parentReference", {
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true
  });
  var code = response.getResponseCode();
  if (code === 404) return { ok: false, reason: "file-not-found" };
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  var item = JSON.parse(response.getContentText() || "{}");
  return {
    ok: true,
    id: item.id || "",
    name: item.name || "",
    size: item.size,
    isFile: !!item.file && !item.folder,
    parentPath: (item.parentReference && item.parentReference.path) || ""
  };
}

/** Read-only: the bytes of one item, as base64. Call graphItemInfo_ and the path check first. */
function graphItemContent_(itemId) {
  if (!/^[A-Za-z0-9!_-]{6,100}$/.test(String(itemId || ""))) throw new Error("bad-path");
  var response = UrlFetchApp.fetch("https://graph.microsoft.com/v1.0/me/drive/items/" + encodeURIComponent(itemId) + "/content", {
    headers: { Authorization: "Bearer " + microsoftService_().getAccessToken() },
    muteHttpExceptions: true,
    followRedirects: true
  });
  var code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error("graph-" + code);
  return { contentBase64: Utilities.base64Encode(response.getContent()) };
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
