import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_VERSION_CODE, APP_VERSION_NAME, openUpdateUrl, updateOffer } from "../js/app-update.js";

test("an update is offered only when the server versionCode is newer and the URL is https", () => {
  assert.equal(APP_VERSION_CODE, 38);
  assert.equal(APP_VERSION_NAME, "1.10.21");
  assert.equal(updateOffer(38, null), null);
  assert.equal(updateOffer(38, { ok: true }), null);
  assert.equal(updateOffer(38, { update: null }), null);
  assert.equal(updateOffer(38, { update: { versionCode: 38, versionName: "1.10.21", url: "https://example.com/app.apk" } }), null);
  assert.equal(updateOffer(38, { update: { versionCode: 39, url: "http://example.com/app.apk" } }), null);
  const offer = updateOffer(38, { update: { versionCode: 39, versionName: "1.10.22", url: "https://example.com/app.apk" } });
  assert.equal(offer.versionCode, 39);
  assert.equal(offer.url, "https://example.com/app.apk");
});

test("opening an update uses the browser and refuses a non-https address", () => {
  const opened = [];
  assert.equal(openUpdateUrl("javascript:alert(1)", (url) => opened.push(url)), false);
  assert.equal(openUpdateUrl("https://example.com/crew.apk", (url, target) => opened.push([url, target])), true);
  assert.deepEqual(opened, [["https://example.com/crew.apk", "_blank"]]);
});

test("the materials page and service worker ship the update banner assets", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../js/crew-ui.js", import.meta.url), "utf8");
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  const gradle = readFileSync(new URL("../native/android/app/build.gradle", import.meta.url), "utf8");
  assert.match(html, /id="update_banner"/);
  assert.match(html, /Update available/);
  assert.match(ui, /\/api\/app-version/);
  assert.match(ui, /postBackend/);
  assert.equal(ui.includes('callBackend("/api/app-version"'), false);
  assert.match(sw, /\.\/js\/app-update\.js/);
  assert.match(gradle, /versionCode 38/);
  assert.match(gradle, /versionName "1\.10\.21"/);
});
