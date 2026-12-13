import test from "node:test";
import assert from "node:assert/strict";
import { filesFromPick, MAX_PHOTOS_PER_PICK, pickerFromCapacitor, pickProblemText } from "../js/photo-picker.js";

test("the phone picker is only used inside the Android app that has it", () => {
  const plugin = { pick() {} };
  assert.equal(MAX_PHOTOS_PER_PICK, 200);
  assert.equal(pickerFromCapacitor(null), null);
  assert.equal(pickerFromCapacitor({ isNativePlatform: () => false, Plugins: { RobinsonPhotoPicker: plugin } }), null);
  assert.equal(pickerFromCapacitor({ isNativePlatform: () => true, Plugins: { RobinsonPhotoPicker: plugin } }), plugin);
  assert.equal(pickerFromCapacitor({ isNativePlatform: () => true, isPluginAvailable: () => false, Plugins: { RobinsonPhotoPicker: plugin } }), null);
});

test("200 picked photos become 200 files, read one at a time", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ name: "IMG_" + i + ".jpg", path: "/cache/p" + i, type: "image/jpeg" }));
  let inFlight = 0, max = 0;
  const fetchImpl = async (url) => { inFlight += 1; max = Math.max(max, inFlight); await new Promise((r) => setTimeout(r, 1)); inFlight -= 1; return { ok: true, blob: async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }) }; };
  const pick = await filesFromPick({ files: rows, chosen: 200 }, { convertFileSrc: (p) => "https://localhost/_capacitor_file_" + p }, fetchImpl);
  assert.equal(pick.files.length, 200);
  assert.equal(pick.files[199].name, "IMG_199.jpg");
  assert.equal(max, 1);
});

test("photos over 200 or unreadable ones are reported", async () => {
  let n = 0;
  const fetchImpl = async () => { n += 1; if (n === 2) throw new Error("nope"); return { ok: true, blob: async () => new Blob([new Uint8Array([1])]) }; };
  const pick = await filesFromPick({ files: [{ path: "a" }, { path: "b" }, { path: "c" }], skipped: 5, failed: 1 }, null, fetchImpl);
  assert.equal(pick.files.length, 2);
  assert.equal(pick.unreadable, 1);
  assert.match(pickProblemText(pick), /5 over the 200-photo limit were left out; 1 could not be copied.*; 1 could not be read/);
});
