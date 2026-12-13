import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";

const dir = new URL("../apps-script/", import.meta.url);
const fixtures = new URL("./fixtures/proposals/", import.meta.url);

function loadScripts() {
  const context = {
    Utilities: {
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest(_alg, text) {
        return Array.from(crypto.createHash("sha256").update(String(text), "utf8").digest()).map((byte) => (byte > 127 ? byte - 256 : byte));
      }
    }
  };
  vm.createContext(context);
  for (const file of ["PdfText.js", "ProposalTasks.js", "Logic.js"]) vm.runInContext(readFileSync(new URL(file, dir), "utf8"), context, { filename: file });
  return context;
}

const scripts = loadScripts();
const parseBytes = vm.runInContext("(function (b, n) { return proposalTasksFromPdf_(new Uint8Array(b), n); })", scripts);
const sanitize = vm.runInContext("ptSanitize_", scripts);
const split = vm.runInContext("ptSplitSentences_", scripts);
const read = (name) => readFileSync(new URL(name, fixtures));
const plain = (value) => JSON.parse(JSON.stringify(value));
const parse = (name) => plain(parseBytes(Array.from(read(name)), name));
const MONEY = /\$|dollar|\d\s*\/\s*100\b|\b\d{1,3}(?:,\d{3})*\.\d{2}\b/i;

test("a lump-sum bid gives its scope bullets as numbered tasks, with no price anywhere", () => {
  const out = parse("JR90001 - Lump Sum - 12 Test Lane.pdf");
  assert.equal(out.ok, true);
  assert.equal(out.number, "JR90001");
  assert.equal(out.address, "12 Test Lane, Testville, MO 63000");
  assert.deepEqual(out.tasks.map((t) => t.title), ["Panel replacement", "Grounding at the meter base", "Permit and inspection", ""]);
  assert.match(out.tasks[0].text, /^Remove the existing 100 amp panel and install a new 100 amp main-breaker panel in the same location\./);
  assert.equal(out.tasks[1].text, "Install two ground rods and a #6 copper grounding electrode conductor.");
  assert.equal(out.tasks[2].text, "Electrical permit application and required inspections.");
  assert.equal(out.tasks[3].text, "Coordinate the utility disconnect and reconnect.");
  assert.equal(MONEY.test(JSON.stringify(out)), false);
  assert.equal(/Smoke alarm|ASSUMPTIONS|Existing service|Total Lump/.test(JSON.stringify(out)), false, "options, assumptions and price rows are not tasks");
});

test("an itemized table keeps item names and descriptions and drops the price and spelled-out columns", () => {
  const out = parse("JR90002 - Itemized - 7 Sample Court.pdf");
  assert.equal(out.ok, true);
  assert.equal(out.strategy, "table");
  assert.equal(out.tasks.length, 2);
  assert.equal(out.tasks[0].title, "Primary bedroom ceiling fan");
  assert.equal(out.tasks[0].text, "Install a customer-supplied ceiling fan using attic access above; new fan-rated box and a toggle wall switch.");
  assert.equal(out.tasks[1].title, "Dining room chandelier replacement");
  const blob = JSON.stringify(out);
  assert.equal(MONEY.test(blob), false);
  assert.equal(/hundred|Labor:|Materials:|TOTAL/i.test(blob), false);
});

test("an old PN form lists its dash lines and stops at the total written in words", () => {
  const out = parse("PN9003.pdf");
  assert.equal(out.ok, true);
  assert.equal(out.number, "PN9003");
  assert.equal(out.tasks.length, 4);
  assert.equal(out.tasks[0].text, "Wire, supply, and install 200 amp overhead service 40/60 panel with an outside disconnect per 2020NEC");
  assert.equal(out.tasks[1].text, "Wire, and hang - 9 interior lighting outlets.", "the sentence about the hourly rate is removed");
  assert.equal(/Fourteen|hourly|Joe Robinson/.test(JSON.stringify(out)), false);
});

test("numbered rows lose their price column, the TBD marker and the contract-sum sentence", () => {
  const out = parse("PN9004 - Extension.pdf");
  assert.equal(out.ok, true);
  assert.equal(out.number, "PN9004");
  assert.equal(out.address, "9 Extension Dr., Testville, MO");
  assert.deepEqual(out.tasks.map((t) => t.text), [
    "Wire, supply, and install 4 wafer style can lights in each bedroom, switched from one location. Four bedrooms in total.",
    "Add two (2) ceiling fans.",
    "Run a new 15 amp circuit in 1/2 in. EMT conduit, approx. 30 ft, to the attic."
  ]);
  assert.equal(MONEY.test(JSON.stringify(out)), false);
});

test("anything that is not clearly a task list comes back as not available, with no document text", () => {
  for (const [name, bytes] of [
    ["Load Calc - not a proposal.pdf", Array.from(read("Load Calc - not a proposal.pdf"))],
    ["junk.pdf", Array.from(Buffer.from("not a pdf at all"))],
    ["empty.pdf", []],
    ["cut.pdf", Array.from(read("PN9003.pdf").subarray(0, 300))]
  ]) {
    const out = plain(parseBytes(bytes, name));
    assert.equal(out.ok, false, name);
    assert.equal(out.tasks, undefined, name);
  }
  const encrypted = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 5 0 R >>\n%%EOF");
  assert.equal(plain(parseBytes(Array.from(encrypted), "enc.pdf")).reason, "encrypted");
});

test("the sanitizer cuts dollar figures and removes sentences about price, rate, tax or payment", () => {
  assert.equal(sanitize("Hang three fandeliers on the existing boxes, at $100.00 each ($300.00 total). Existing switches stay."), "Hang three fandeliers on the existing boxes. Existing switches stay.");
  assert.equal(sanitize("Install the panel for $2,575.00."), "Install the panel.");
  assert.equal(sanitize("Install the fan. Labor is billed at the hourly rate. Test the fan."), "Install the fan. Test the fan.");
  assert.equal(sanitize("Install the fan. A 50% deposit is due on signing. Sales tax is added."), "Install the fan.");
  assert.equal(sanitize("Replace the panel. Three hundred fifty and 00/100 dollars. Label every circuit."), "Replace the panel. Label every circuit.");
  assert.equal(sanitize("This price assumes up to six outlets."), "");
  assert.equal(sanitize("Wire 3 outlets for 1,950.00 total."), "");
  assert.equal(sanitize("Run 50 ft of 12/2 in 3/4 in. EMT, approx. 30 ft. Do not cut St. Louis cable."), "Run 50 ft of 12/2 in 3/4 in. EMT, approx. 30 ft. Do not cut St. Louis cable.");
  assert.deepEqual(plain(split("Total is 100.00 and more. Next one. St. Louis County permit. e.g. a thing")), ["Total is 100.00 and more.", "Next one.", "St. Louis County permit. e.g. a thing"]);
  for (const nasty of ["$5", "USD $ 12", "five dollars", "$1,234.56 each", "(plus $20)", "cost: $9.99"]) assert.equal(MONEY.test(sanitize("Do the work " + nasty + " now.")), false, nasty);
});

test("every fixture is clean after parsing, whatever the layout", () => {
  for (const name of readdirSync(fixtures).filter((n) => n.endsWith(".pdf"))) {
    const out = parse(name);
    if (out.ok) assert.equal(MONEY.test(JSON.stringify(out)), false, name);
  }
});

/* ---- the route ---- */

const logic = scripts;
function route(overrides) {
  const ada = logic.addEmployeeRecord([], "Ada", "ada-token-12345678");
  const P = "Desktop/Robinson Electrical/Accounting/.Proposals";
  const J = "Desktop/Robinson Electrical/Jobs/BluSky/125 Brookfield Blvd, Wentzville";
  const item = (parent, name, extra) => Object.assign({ ok: true, id: "X", name, size: 2000, isFile: true, lastModified: "2026-12-01T10:00:00Z", parentPath: "/drive/root:/" + parent.split("/").map(encodeURIComponent).join("/") }, extra || {});
  const items = {
    LUMP12345: item(P, "JR90001 - Lump Sum - 12 Test Lane.pdf"),
    PN1234567: item(J, "PN9003.pdf"),
    LOAD12345: item(P, "Load Calc - not a proposal.pdf"),
    TM1234567: item(J + "/T&M", "2026-12-12-TM1.txt"),
    DOCX12345: item(P, "PN3326.pdf.docx"),
    BILL12345: item("Desktop/Robinson Electrical/Accounting/Invoices/Active Invoices", "JR1.pdf")
  };
  const files = { LUMP12345: "JR90001 - Lump Sum - 12 Test Lane.pdf", PN1234567: "PN9003.pdf", LOAD12345: "Load Calc - not a proposal.pdf" };
  const store = new Map();
  const deps = {
    employees: () => ada.directory,
    listJobs: () => [{ jobId: "job_brook", address: "125 Brookfield Blvd, Wentzville, MO 63385", client: "BluSky Restoration", status: "active" }],
    graphConfigured: () => true,
    graphItemInfo: (id) => items[id] || { ok: false, reason: "file-not-found" },
    downloads: [],
    graphItemContent(id) { deps.downloads.push(id); return { contentBase64: files[id] ? read(files[id]).toString("base64") : Buffer.from("hello").toString("base64") }; },
    parseProposalTasks: (base64, name) => parseBytes(Array.from(Buffer.from(base64, "base64")), name),
    cache: { get: (k) => (store.has(k) ? store.get(k) : null), put: (k, v) => store.set(k, v), remove: (k) => store.delete(k) },
    store,
    saveJobs() {},
    logFileFailure() {}
  };
  return Object.assign(deps, overrides || {});
}
const ask = (deps, body, token) => plain(logic.handleRequest({ method: "POST", path: "/api/jobs/proposal-tasks", token: token === undefined ? "ada-token-12345678" : token, body }, deps));

test("the tasks route needs the token and returns only whitelisted, price-free fields", () => {
  const deps = route();
  assert.equal(ask(deps, { id: "LUMP12345" }, "").status, 401);
  assert.equal(ask(deps, { id: "LUMP12345" }, "wrong-token-123456").status, 401);
  assert.deepEqual(deps.downloads, []);
  const res = ask(deps, { id: "LUMP12345", jobId: "job_brook" });
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.equal(res.number, "JR90001");
  assert.equal(res.jobAddress, "125 Brookfield Blvd, Wentzville, MO 63385");
  assert.equal(res.tasks.length, 4);
  assert.deepEqual(Object.keys(res).sort(), ["address", "cache", "jobAddress", "name", "number", "ok", "status", "tasks", "title"]);
  assert.equal(JSON.stringify(res).includes("contentBase64"), false);
  assert.equal(MONEY.test(JSON.stringify(res)), false);
});

test("the tasks route caches only the cleaned result, keyed by file and edit time", () => {
  const deps = route();
  assert.equal(ask(deps, { id: "PN1234567" }).cache, "miss");
  assert.deepEqual(deps.downloads, ["PN1234567"]);
  assert.equal(ask(deps, { id: "PN1234567" }).cache, "hit");
  assert.deepEqual(deps.downloads, ["PN1234567"], "a hit downloads nothing");
  const stored = [...deps.store.values()].join("");
  assert.equal(stored.includes("PN9003") || stored.includes("Wire, supply"), true);
  assert.equal(MONEY.test(stored), false);
  assert.equal(stored.includes("JVBER"), false, "no PDF bytes in the cache");
  const key = [...deps.store.keys()].find((k) => k.startsWith("pt1:"));
  assert.match(key, /^pt1:PN1234567:2026-12-01T10:00:00Z:2000/);
});

test("a proposal that cannot be parsed cleanly says not available, never sends the PDF, and the answer is remembered", () => {
  const deps = route();
  const res = ask(deps, { id: "LOAD12345", jobId: "job_brook" });
  assert.equal(res.status, 200);
  assert.equal(res.ok, false);
  assert.equal(res.reason, "not-available");
  assert.equal(res.tasks, undefined);
  assert.equal(res.contentBase64, undefined);
  assert.equal(ask(deps, { id: "LOAD12345" }).ok, false);
  assert.deepEqual(deps.downloads, ["LOAD12345"]);
  const broken = route({ parseProposalTasks() { throw new Error("boom"); } });
  assert.equal(ask(broken, { id: "PN1234567" }).reason, "not-available");
});

test("if a price ever slipped through the parser, the route throws the whole answer away", () => {
  const leaky = route({ parseProposalTasks: () => ({ ok: true, number: "JR1", title: "", address: "", tasks: [{ n: 1, title: "Panel", text: "Replace the panel for $2,575.00." }] }) });
  const res = ask(leaky, { id: "LUMP12345" });
  assert.equal(res.ok, false);
  assert.equal(JSON.stringify(res).includes("2,575"), false);
  const words = route({ parseProposalTasks: () => ({ ok: true, tasks: [{ title: "Panel", text: "Two thousand dollars." }] }) });
  assert.equal(ask(words, { id: "LUMP12345" }).ok, false);
  const fraction = route({ parseProposalTasks: () => ({ ok: true, tasks: [{ title: "", text: "Five hundred and 00/100" }] }) });
  assert.equal(ask(fraction, { id: "LUMP12345" }).ok, false);
});

test("the tasks route refuses T&M files, other folders, bad ids, and missing files", () => {
  const deps = route();
  assert.equal(ask(deps, { id: "TM1234567" }).ok, false);
  assert.equal(ask(deps, { id: "DOCX12345" }).ok, false);
  assert.equal(ask(deps, { id: "BILL12345" }).status, 403);
  assert.equal(ask(deps, { id: "NOPE12345" }).status, 404);
  assert.equal(ask(deps, { id: "../../x" }).status, 400);
  assert.equal(ask(deps, {}).error, "bad-id");
  assert.deepEqual(deps.downloads, []);
  const off = route({ graphConfigured: () => false });
  assert.equal(ask(off, { id: "LUMP12345" }).status, 503);
  const downloadFails = route({ graphItemContent() { throw new Error("download-500"); } });
  assert.equal(ask(downloadFails, { id: "LUMP12345" }).status, 502);
});

test("the live script wires the parser, and the three script files ship together", () => {
  const code = readFileSync(new URL("Code.js", dir), "utf8");
  assert.match(code, /parseProposalTasks: function \(base64, name\) \{ return proposalTasksFromPdf_\(new Uint8Array\(Utilities\.base64Decode\(base64\)\), name\); \}/);
  const graph = readFileSync(new URL("Graph.js", dir), "utf8");
  assert.match(graph, /lastModified: item\.lastModifiedDateTime/);
  const pdf = readFileSync(new URL("PdfText.js", dir), "utf8") + readFileSync(new URL("ProposalTasks.js", dir), "utf8");
  assert.equal(/\b(require|import|Buffer|process|TextDecoder)\b\s*[(\w]/.test(pdf.replace(/\/\/.*$/gm, "")), false, "Apps Script has none of these");
  assert.equal(/UrlFetchApp|CacheService|DriveApp|SpreadsheetApp/.test(pdf), false, "the parsers stay pure");
});
