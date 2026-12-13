/** Choosing job photos on the phone through the app's own picker (RobinsonPhotoPicker).
 * The web view's photo picker stops at 100 pictures on Android, so on the phone "Choose photos" opens
 * the file picker instead, which allows up to 200 at once. In a plain browser the normal input is used. */

export const NATIVE_PICKER = "RobinsonPhotoPicker";
export const MAX_PHOTOS_PER_PICK = 200;

export function pickerFromCapacitor(cap) {
  if (!cap) return null;
  const native = typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : !!cap.isNative;
  if (!native) return null;
  const has = (name) => typeof cap.isPluginAvailable !== "function" || cap.isPluginAvailable(name);
  if (!has(NATIVE_PICKER)) return null;
  if (cap.Plugins && cap.Plugins[NATIVE_PICKER] && typeof cap.Plugins[NATIVE_PICKER].pick === "function") return cap.Plugins[NATIVE_PICKER];
  if (typeof cap.registerPlugin === "function") return cap.registerPlugin(NATIVE_PICKER);
  return null;
}

/** Turn the picker's copied files into File objects the upload code already understands. */
export async function filesFromPick(result, cap, fetchImpl, FileCtor) {
  const list = (result && Array.isArray(result.files) ? result.files : []).slice(0, MAX_PHOTOS_PER_PICK);
  const toUrl = cap && typeof cap.convertFileSrc === "function" ? (p) => cap.convertFileSrc(p) : (p) => p;
  const fetchFn = fetchImpl || globalThis.fetch;
  const FileType = FileCtor || globalThis.File;
  const files = [];
  let unreadable = 0;
  for (const row of list) {
    try {
      const response = await fetchFn(toUrl(row.path));
      if (!response || response.ok === false) throw new Error("unreadable");
      const blob = await response.blob();
      files.push(new FileType([blob], row.name || "photo.jpg", { type: row.type || blob.type || "image/jpeg", lastModified: Date.now() }));
    } catch {
      unreadable += 1;
    }
  }
  return { files, unreadable, skipped: Number(result && result.skipped) || 0, failed: Number(result && result.failed) || 0, chosen: Number(result && result.chosen) || list.length };
}

/** A short note when some chosen photos could not be used. */
export function pickProblemText(pick) {
  const parts = [];
  if (pick.skipped) parts.push(pick.skipped + " over the " + MAX_PHOTOS_PER_PICK + "-photo limit were left out");
  if (pick.failed) parts.push(pick.failed + " could not be copied (phone storage may be low)");
  if (pick.unreadable) parts.push(pick.unreadable + " could not be read");
  return parts.length ? " " + parts.join("; ") + "." : "";
}
