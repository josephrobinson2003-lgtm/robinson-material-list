import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkServerFile, failureReason, fileOpenMessage, fileOpenerFromCapacitor, openJobFile } from "../js/file-viewer.js";

const GOOD = { ok: true, status: 200, data: { ok: true, name: "Proposal.pdf", mimeType: "application/pdf", contentBase64: "JVBERi0xLjQK" } };

function native(openFile) {
  return { isNativePlatform: () => true, Plugins: { RobinsonFileOpener: { openFile } } };
}

test("a proposal button fetches through the server and hands the bytes to the phone's viewer", async () => {
  const calls = [];
  const opened = [];
  const result = await openJobFile({
    callBackend: async (path, body) => { calls.push({ path, body }); return GOOD; },
    cap: native(async (args) => { opened.push(args); return { opened: true }; })
  }, { id: "ITEM123456", name: "Proposal.pdf" });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ path: "/api/jobs/proposal-file", body: { id: "ITEM123456" } }]);
  assert.deepEqual(opened, [{ name: "Proposal.pdf", mimeType: "application/pdf", contentBase64: "JVBERi0xLjQK" }]);
});

test("every failure gets a clear sentence and nothing opens", async () => {
  let opens = 0;
  const cap = native(async () => { opens += 1; });
  const run = (remote) => openJobFile({ callBackend: async () => remote, cap }, { id: "ITEM123456" });
  assert.equal((await run({ ok: false, status: 404, data: { error: "file-not-found", status: 404 } })).reason, "file-not-found");
  assert.match((await run({ ok: false, status: 413, data: { error: "file-too-large" } })).message, /too big/);
  assert.match((await run({ ok: false, status: 503, data: { error: "not-connected" } })).message, /not connected to OneDrive/);
  assert.match((await run({ ok: false, status: 404, data: { error: "not-found" } })).message, /1\.10\.2 update/);
  assert.equal((await run({ ok: false, status: 403, data: { error: "outside-job-files" } })).reason, "outside-job-files");
  assert.equal((await run({ ok: false, reason: "not-configured" })).reason, "not-configured");
  assert.equal((await run({ ok: true, status: 200, data: { ok: true, name: "x.exe", mimeType: "application/x-msdownload", contentBase64: "AAAA" } })).reason, "bad-file");
  assert.equal((await run({ ok: true, status: 200, data: { ok: true, name: "x.pdf", mimeType: "application/pdf", contentBase64: "not base64 !!" } })).reason, "bad-file");
  const offline = await openJobFile({ callBackend: async () => { throw new Error("offline"); }, cap }, { id: "ITEM123456" });
  assert.equal(offline.reason, "network");
  assert.equal(offline.message, fileOpenMessage("network"));
  const signedOut = await openJobFile({ callBackend: async () => ({ signedOut: true, status: 401, data: { error: "unauthenticated" } }), cap }, { id: "ITEM123456" });
  assert.equal(signedOut.signedOut, true);
  assert.equal((await openJobFile({ callBackend: async () => GOOD, cap }, { id: "" })).reason, "file-not-found");
  assert.equal(opens, 0);
});

test("a phone with no viewer says so, and a browser opens the file as a blob", async () => {
  const noViewer = await openJobFile({
    callBackend: async () => GOOD,
    cap: native(async () => { const err = new Error("no-viewer"); err.code = "no-viewer"; throw err; })
  }, { id: "ITEM123456" });
  assert.equal(noViewer.reason, "no-viewer");
  assert.match(noViewer.message, /Acrobat|Google Drive/);
  const cannotSave = await openJobFile({ callBackend: async () => GOOD, cap: native(async () => { throw new Error("disk full"); }) }, { id: "ITEM123456" });
  assert.equal(cannotSave.reason, "cannot-save");
  let blob = null;
  const web = await openJobFile({ callBackend: async () => GOOD, cap: { isNativePlatform: () => false }, openBlob: (b, name) => { blob = { b, name }; } }, { id: "ITEM123456" });
  assert.equal(web.ok, true);
  assert.equal(blob.b.type, "application/pdf");
  assert.equal(blob.b.size, 9);
  assert.equal((await openJobFile({ callBackend: async () => GOOD, cap: null }, { id: "ITEM123456" })).reason, "no-viewer");
});

test("helpers refuse odd server answers and only use the native plugin on a phone", () => {
  assert.equal(checkServerFile(null).ok, false);
  assert.equal(checkServerFile({ ok: true, name: "", mimeType: "application/pdf", contentBase64: "AAAA" }).ok, false);
  assert.equal(checkServerFile({ ok: true, name: "a.txt", mimeType: "text/plain", contentBase64: "aGk=" }).ok, true);
  assert.equal(failureReason(null), "network");
  assert.equal(failureReason({ status: 401, data: {} }), "unauthenticated");
  assert.equal(failureReason({ status: 500, data: {} }), "file-unavailable");
  assert.equal(fileOpenerFromCapacitor(null), null);
  assert.equal(fileOpenerFromCapacitor({ isNativePlatform: () => false }), null);
  assert.ok(fileOpenerFromCapacitor({ isNativePlatform: () => true, registerPlugin: () => ({ openFile() {} }) }));
  assert.match(fileOpenMessage("anything-else"), /Could not open/);
});

test("job pages show buttons, not OneDrive links, and 1.10.2 ships the viewer", () => {
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  assert.match(ui, /data-open-file/);
  assert.match(ui, /Opening… /);
  assert.equal(/target="_blank" rel="noopener">' \+ esc\(file\.name\)/.test(ui), false);
  assert.equal(/file\.webUrl/.test(ui), false);
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(sw, /\.\/js\/file-viewer\.js/);
  const gradle = readFileSync(new URL("../native/android/app/build.gradle", import.meta.url), "utf8");
  assert.match(gradle, /versionCode 19/);
  assert.match(gradle, /versionName "1\.10\.2"/);
  const plugin = readFileSync(new URL("../native/android/app/src/main/java/com/robinsonelectrical/crew/FileOpenerPlugin.java", import.meta.url), "utf8");
  assert.match(plugin, /name = "RobinsonFileOpener"/);
  assert.match(plugin, /FileProvider\.getUriForFile/);
  const activity = readFileSync(new URL("../native/android/app/src/main/java/com/robinsonelectrical/crew/MainActivity.java", import.meta.url), "utf8");
  assert.match(activity, /registerPlugin\(FileOpenerPlugin\.class\)/);
  const paths = readFileSync(new URL("../native/android/app/src/main/res/xml/file_paths.xml", import.meta.url), "utf8");
  assert.match(paths, /job-files\//);
});
