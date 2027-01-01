import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateCatalog } from "../scripts/generate-catalog.mjs";
import { readWorkbook, rowsAsObjects } from "../scripts/xlsx-read.mjs";
import { catalogHasPrices, filterMenu, itemMatches, normalizeQuery, searchCatalog } from "../js/catalog.js";
import { materialPayload } from "../js/device-config.js";

const catalog = JSON.parse(readFileSync(new URL("../catalog.json", import.meta.url), "utf8"));
const existing = JSON.parse(readFileSync(new URL("../data/existing-catalog.json", import.meta.url), "utf8"));
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bundle = readFileSync(new URL("../catalog.json", import.meta.url), "utf8")
  + readFileSync(new URL("../backend/apps-script/Catalog.js", import.meta.url), "utf8")
  + html;

test("xlsx reader finds Price Book columns by header, not row number", () => {
  const wb = readWorkbook(new URL("./fixtures/price-book-mini.xlsx", import.meta.url).pathname);
  assert.equal(wb.sheetNames.includes("Price Book"), true);
  const { headers, records } = rowsAsObjects(wb.sheet("Price Book"));
  assert.equal(headers.includes("Trade name"), true);
  assert.equal(headers.includes("Unit cost (latest)"), true);
  assert.equal(records.length, 6);
  assert.equal(records[0]["Trade name"].includes("PVC"), true);
});

test("catalog generation keeps existing ids, drops prices, and merges duplicate part numbers", () => {
  const { catalog: built, report } = generateCatalog(new URL("./fixtures/price-book-mini.xlsx", import.meta.url).pathname, { previous: null, version: "test" });
  const ids = built.menus.flatMap((menu) => menu.items.map((item) => item.id));
  for (const cat of existing) {
    for (const item of cat.items) assert.equal(ids.includes(item.id) || Boolean((built.retired || {})[item.id]), true, item.id);
  }
  assert.equal(ids.filter((id) => id === "qty_14_2_romex").length, 1);
  assert.equal(ids.filter((id) => id === "qty_15amp_single").length, 1);
  assert.equal(ids.filter((id) => id === "qty_15amp_afci").length, 1);
  const afci = built.menus.flatMap((menu) => menu.items).find((item) => item.id === "qty_15amp_afci");
  assert.deepEqual(afci.pns, ["50741", "50744"]);
  const pvc = built.menus.find((menu) => menu.name === "Conduit").items.find((item) => /2.? PVC Schedule 40/i.test(item.name) || item.pn === "10855");
  assert.equal(pvc.unit, "ft");
  assert.equal(pvc.step, 10);
  const romex = built.menus.flatMap((menu) => menu.items).find((item) => item.id === "qty_14_2_romex");
  assert.equal(romex.step, 25);
  assert.equal(romex.pn, "13776");
  assert.equal(catalogHasPrices(built).length, 0);
  assert.equal(JSON.stringify(built).includes("12.34"), false);
  assert.equal(JSON.stringify(built).includes("$"), false);
  assert.equal(report.skipped.length, 0);
});

test("service connectors and gang boxes stay in the requested menu order", () => {
  const service = catalog.menus.find((menu) => menu.name === "Service").items;
  const connectors = service.filter((item) => item.group === "Service connectors");
  for (const id of [
    "qty_pb_bridgeport_664_dc2_1_1_4_2_screw_ser_cable_connector_664_dc2",
    "qty_pb_bridgeport_666_dc2_2_2_screw_ser_cable_connector_666_dc2",
    "qty_pb_seu_service_entrance_connector_brdgport_674_dc2",
    "qty_pb_seu_service_entrance_connector_brdgport_676_dc2"
  ]) {
    assert.equal(connectors.some((item) => item.id === id), true, id);
  }
  const conduit = catalog.menus.find((menu) => menu.name === "Conduit").items;
  assert.equal(conduit.some((item) => connectors.some((row) => row.id === item.id)), false);
  const rough = catalog.menus.find((menu) => menu.name === "Rough In").items;
  const plastic = rough.filter((item) => /plastic box/i.test(item.group));
  assert.deepEqual(plastic.slice(0, 8).map((item) => item.id), [
    "qty_single_gang_plastic_box",
    "qty_two_gang_plastic_box",
    "qty_three_gang_plastic_box",
    "qty_four_gang_plastic_box",
    "qty_1900_plastic_box_1_2in_single_mud_ring",
    "qty_fiberglass_bar_hanger_light_box",
    "qty_fiberglass_round_nail_on_box",
    "qty_pancake_box"
  ]);
  assert.deepEqual(rough.filter((item) => /cut-in/i.test(item.group)).slice(0, 3).map((item) => item.id), [
    "qty_single_gang_cut_in_box",
    "qty_two_gang_cut_in_box",
    "qty_pb_3_gang_plastic_old_work_box_p_s_s352w"
  ]);
});

test("the crew menu follows the usage proposal and keeps every old id", () => {
  assert.deepEqual(catalog.menus.map((menu) => menu.name), [
    "Rough In", "Wire", "Metal Boxes", "Conduit", "Trims", "Breakers", "Service", "Misc"
  ]);
  const items = catalog.menus.flatMap((menu) => menu.items.map((item) => ({ ...item, category: menu.name })));
  const ids = new Set(items.map((item) => item.id));
  assert.equal(ids.size, items.length);
  assert.equal(items.filter((item) => item.source !== "write-in").length, 438);
  const plastic = items.find((item) => item.id === "qty_single_gang_plastic_box");
  assert.equal(plastic.name, "1-Gang Plastic Box (nail-on)");
  assert.equal(plastic.aliases.includes("Single Gang Plastic Box"), true);
  assert.equal(itemMatches(plastic, "Single Gang Plastic Box"), true);
  assert.equal(searchCatalog(catalog, "Single Gang Plastic Box").some((item) => item.id === plastic.id), true);
  for (const menu of catalog.menus) {
    const more = menu.items.filter((item) => /^More\b/.test(item.group) || item.group === "Tools & Supplies");
    if (!more.length) continue;
    const lastGroup = menu.items[menu.items.length - 1].group;
    assert.equal(/^More\b/.test(lastGroup) || lastGroup === "Tools & Supplies", true, menu.name);
  }
  const writeIns = items.filter((item) => item.source === "write-in");
  assert.equal(writeIns.length >= 8, true);
  for (const name of ["Octagon Blank Cover", "Drop-Ceiling Bar Spanner Clips", "Shallow Strut", "2-1/2in Strut Straps"]) {
    const item = writeIns.find((row) => row.name === name);
    assert.equal(Boolean(item), true, name);
    assert.equal(item.pn, "");
    assert.deepEqual(item.pns, []);
  }
  assert.equal(writeIns.some((item) => /Homeline 15A Tandem/.test(item.name)), true);
  assert.equal(writeIns.some((item) => /Homeline 20A/.test(item.name)), true);
  assert.equal(writeIns.some((item) => /Homeline 15A AFCI/.test(item.name)), true);
  assert.equal(catalogHasPrices(catalog).length, 0);
  assert.match(html, /details", \{"class":"more menu-more"\}/);
  assert.match(html, /isMoreGroup/);
});

test("shipped catalog has every old id, about 400 items, and no prices", () => {
  const ids = new Set(catalog.menus.flatMap((menu) => menu.items.map((item) => item.id)));
  for (const cat of existing) {
    for (const item of cat.items) assert.equal(ids.has(item.id) || ids.has((catalog.retired || {})[item.id]), true, item.id);
  }
  assert.equal(ids.size >= 400, true);
  assert.equal(catalogHasPrices(catalog).length, 0);
  const shipped = readFileSync(new URL("../catalog.json", import.meta.url), "utf8")
    + readFileSync(new URL("../backend/apps-script/Catalog.js", import.meta.url), "utf8");
  assert.equal(/\$\s*\d/.test(shipped), false);
  assert.equal(/unit cost/i.test(shipped), false);
  const wire = catalog.menus.find((menu) => menu.name === "Wire").items.find((item) => item.id === "qty_12_2_romex");
  const emt = catalog.menus.find((menu) => menu.name === "Conduit").items.find((item) => item.id === "qty_1_2in_emt");
  assert.equal(wire.step, 25);
  assert.equal(emt.step, 10);
});

test("search matches name, model, and part number and ignores case and inch spelling", () => {
  assert.equal(normalizeQuery('2-inch PVC'), "2 in pvc");
  const hits = searchCatalog(catalog, "2-inch PVC");
  assert.equal(hits.some((item) => /2/.test(item.name) && /PVC/i.test(item.name) && item.category === "Conduit"), true);
  assert.equal(hits[0].name.includes('2" PVC') || hits[0].name.includes("2-inch PVC") || hits[0].pn === "10855", true);
  assert.equal(hits.some((item) => /^1\/2/.test(item.name) && /PVC Schedule 40 conduit/i.test(item.name)), false);
  const byPn = searchCatalog(catalog, "10855");
  assert.equal(byPn.some((item) => (item.pns || []).includes("10855") || item.pn === "10855"), true);
  const omni = catalog.menus.flatMap((menu) => menu.items).find((item) => item.id === "qty_omni_wire");
  assert.equal(itemMatches(omni, "OMNI"), true);
  assert.equal(searchCatalog(catalog, "no-such-material-xyz").length, 0);
  assert.match(html, /id="mat_search"/);
  assert.match(html, /cat-tag/);
});

test("a menu filter narrows only that menu by name, model, or part number", () => {
  const conduit = catalog.menus.find((menu) => menu.name === "Conduit");
  const trims = catalog.menus.find((menu) => menu.name === "Trims");
  const pvc = filterMenu(conduit, "2-inch PVC");
  assert.equal(pvc.length > 0, true);
  assert.equal(pvc.every((item) => item.category === "Conduit" || !item.category), true);
  assert.equal(pvc.some((item) => item.name.includes('2" PVC') || item.pn === "10855"), true);
  assert.equal(filterMenu(trims, "2-inch PVC").some((item) => item.pn === "10855"), false);
  assert.equal(filterMenu(conduit, "10855").some((item) => item.pn === "10855" || (item.pns || []).includes("10855")), true);
  assert.equal(filterMenu(conduit, "PVC 2-IN").some((item) => item.id === "qty_pb_2_pvc_schedule_40_conduit_pvc_2_in"), true);
  assert.equal(filterMenu(conduit, "").length, conduit.items.length);
  assert.equal(filterMenu(conduit, "OMNI").length, 0);
  assert.match(html, /class="t menu-q"/);
  assert.match(html, /Filter '\+esc\(cat\.name\)/);
  assert.match(html, /clearMenuFilter/);
  assert.match(html, /id="mat_search"/);
});

test("saved material payload keeps the item name and part number", () => {
  const payload = materialPayload({
    listId: "L1",
    address: "1 Oak",
    groups: [{ items: [{ id: "qty_12_2_romex", name: "12-2 Romex", qty: 50, unit: "ft", pn: "13790" }] }]
  });
  assert.equal(payload.items[0].name, "12-2 Romex");
  assert.equal(payload.items[0].pn, "13790");
});

test("retired menu items keep their old ids and point at the item that replaced them", () => {
  const ids = new Set(catalog.menus.flatMap((menu) => menu.items.map((item) => item.id)));
  const retired = catalog.retired || {};
  const expect = {
    qty_4in_wafer_can_light: "qty_writein_4in_nora_wafer",
    qty_writein_6in_nicor_wafer: "qty_writein_5in_nora_wafer",
    qty_6in_wafer_can_light: "qty_writein_5in_nora_wafer",
    qty_pb_carlon_1_gang_old_work_box_14_cu_in_carlon_1g_ow_14cu: "qty_single_gang_cut_in_box",
    qty_pb_carlon_1_gang_old_work_box_20_cu_in_carlon_1g_ow_20cu: "qty_single_gang_cut_in_box",
    qty_pb_halo_5_ic_airtight_remodel_housing_halo_e5ricat: "qty_5in_halo_cut_in_remodel_can"
  };
  for (const [oldId, newId] of Object.entries(expect)) {
    assert.equal(retired[oldId], newId, oldId);
    assert.equal(ids.has(oldId), false, oldId + " is off the menu");
    assert.equal(ids.has(newId), true, newId + " is on the menu");
  }
  const items = catalog.menus.flatMap((menu) => menu.items);
  assert.equal(items.find((item) => item.id === "qty_single_gang_cut_in_box").model, "P&S S118W");
  assert.equal(items.find((item) => item.id === "qty_pb_1_gang_metal_old_work_box_p_s_m118w").pn, "20357");
  assert.equal(items.find((item) => item.id === "qty_5in_halo_cut_in_remodel_can").pn, "11345");
  assert.equal(items.some((item) => /nicor|E5RICAT|carlon 1g ow/i.test(item.name + " " + item.model)), false);
  assert.equal(items.find((item) => item.id === "qty_writein_5in_nora_wafer").name, "6in Nora Wafer");
  assert.equal(items.find((item) => item.id === "qty_writein_5in_nora_wafer").pn, "NCSC-R6W2TWMPW");
  assert.equal(items.find((item) => item.id === "qty_writein_4in_nora_wafer").pn, "NCSC-R4W2TWMPW");
  assert.equal(items.some((item) => /HLB6LSFS5|HLB4LSFS5/.test(item.model)), false);
  assert.match(html, /remapRetiredQty\(L\.qty/);
});
