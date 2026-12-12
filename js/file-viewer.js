/** Open a proposal or T&M file on the phone.
 * The server reads the file from OneDrive with Joe's token and sends it to the phone under the employee sign-in.
 * Nothing here opens a OneDrive page, so no OneDrive or Microsoft sign-in is needed on a crew phone. */

export const FILE_ROUTE = "/api/jobs/proposal-file";
export const NATIVE_OPENER = "RobinsonFileOpener";

const ALLOWED_MIME = {
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx"
};

/** A plain sentence for each way opening a file can fail. */
export function fileOpenMessage(reason) {
  switch (reason) {
    case "not-configured": return "Set up the server first (Server card), then try again.";
    case "not-connected": return "The server is not connected to OneDrive yet. Tell Joe.";
    case "file-not-found": return "That file is no longer in OneDrive. It may have been moved. Tap the job again to refresh.";
    case "file-too-large": return "That file is too big to open on the phone (over 10 MB).";
    case "unsupported-file": return "The app can only open PDF, Word, and text files.";
    case "outside-job-files":
    case "not-a-file": return "The app is not allowed to open that file.";
    case "no-viewer": return "No app on this phone can open that file. Install Google Drive or Adobe Acrobat Reader, then try again.";
    case "not-found": return "The server needs the 1.10.2 update before files open. Tell Joe.";
    case "network": return "No signal, or the server did not answer. Try again.";
    case "file-unavailable": return "OneDrive did not return the file. Try again in a minute, or send Joe the code below.";
    case "bad-file": return "The server sent a file the phone could not read.";
    case "cannot-save": return "The phone could not save the file to open it.";
    default: return "Could not open that file. Try again, or tell Joe.";
  }
}

export function fileOpenerFromCapacitor(cap) {
  if (!cap) return null;
  const native = typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : !!cap.isNative;
  if (!native) return null;
  if (cap.Plugins && cap.Plugins[NATIVE_OPENER] && typeof cap.Plugins[NATIVE_OPENER].openFile === "function") return cap.Plugins[NATIVE_OPENER];
  if (typeof cap.registerPlugin === "function") return cap.registerPlugin(NATIVE_OPENER);
  return null;
}

/** Only these shapes may be handed to the phone's viewer. */
export function checkServerFile(data) {
  if (!data || data.ok !== true) return { ok: false, reason: "bad-file" };
  const name = String(data.name || "");
  const mimeType = String(data.mimeType || "");
  const base64 = String(data.contentBase64 || "");
  if (!name || !ALLOWED_MIME[mimeType] || !base64 || /[^A-Za-z0-9+/=\r\n]/.test(base64)) return { ok: false, reason: "bad-file" };
  return { ok: true, name, mimeType, contentBase64: base64 };
}

/** The reason code the server or the phone gave for a failed call. */
export function failureReason(remote) {
  if (!remote) return "network";
  if (remote.ok === false && remote.reason === "not-configured") return "not-configured";
  const data = remote.data || {};
  if (data.error) return String(data.error);
  if (remote.status === 401) return "unauthenticated";
  return "file-unavailable";
}

/** The server's short step code (for example "download-403,content-401"), or the HTTP status, so a failure can be traced. */
export function failureCode(remote, reason) {
  const data = (remote && remote.data) || {};
  const code = String(data.code || "");
  if (/^[a-z0-9,-]{1,80}$/i.test(code)) return code;
  if (reason === "bad-file" || reason === "network" || reason === "not-configured") return reason;
  const status = Number((remote && remote.status) || data.status || 0);
  return status ? "http-" + status : "";
}

export function withCode(message, code) {
  return code ? message + " (code " + code + ")" : message;
}

function base64ToBlob(base64, mimeType, atobFn) {
  const binary = atobFn(base64.replace(/[\r\n]/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/** Fetch one file through the server and open it.
 * deps: callBackend(path, body), cap (Capacitor), openBlob(blob, name) for a browser, atob.
 * Returns { ok: true } or { ok: false, reason, message, signedOut? }. */
export async function openJobFile(deps, file) {
  const id = String((file && file.id) || "");
  if (!id) return { ok: false, reason: "file-not-found", message: fileOpenMessage("file-not-found") };
  let remote;
  try { remote = await deps.callBackend(FILE_ROUTE, { id }); }
  catch { return { ok: false, reason: "network", code: "network", message: withCode(fileOpenMessage("network"), "network") }; }
  if (remote && remote.signedOut) return { ok: false, reason: "signed-out", message: "", signedOut: true };
  const checked = remote && remote.data && !remote.data.error ? checkServerFile(remote.data) : { ok: false, reason: failureReason(remote) };
  if (!checked.ok) {
    const code = failureCode(remote, checked.reason);
    return { ok: false, reason: checked.reason, code, message: withCode(fileOpenMessage(checked.reason), code) };
  }
  const opener = fileOpenerFromCapacitor(deps.cap);
  if (opener) {
    try {
      await opener.openFile({ name: checked.name, mimeType: checked.mimeType, contentBase64: checked.contentBase64 });
      return { ok: true, name: checked.name };
    } catch (err) {
      const text = String((err && (err.code || err.message)) || "");
      const reason = /no-viewer|ActivityNotFound/i.test(text) ? "no-viewer" : (/cannot-save|bad-file/i.test(text) ? text.match(/cannot-save|bad-file/i)[0].toLowerCase() : "cannot-save");
      return { ok: false, reason, message: fileOpenMessage(reason) };
    }
  }
  if (typeof deps.openBlob === "function") {
    try {
      deps.openBlob(base64ToBlob(checked.contentBase64, checked.mimeType, deps.atob || globalThis.atob), checked.name);
      return { ok: true, name: checked.name };
    } catch { return { ok: false, reason: "cannot-save", message: fileOpenMessage("cannot-save") }; }
  }
  return { ok: false, reason: "no-viewer", message: fileOpenMessage("no-viewer") };
}
