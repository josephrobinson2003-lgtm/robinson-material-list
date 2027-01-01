#!/usr/bin/env node
/** Rebuild the crew catalog from the Price Book workbook.
 *  Costs, prices, and markup are dropped. Existing qty_* ids stay.
 *
 *  node scripts/generate-catalog.mjs "/path/to/Robinson_Electrical_TM_Billing (1).xlsx"
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { applyCatalogChanges } from "./catalog-changes.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readWorkbook, rowsAsObjects } from "./xlsx-read.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MENU_ORDER = ["Rough In", "Wire", "Metal Boxes", "Conduit", "Trims", "Breakers", "Service", "Misc"];

const CATEGORY_MENU = {
  "Plastic Boxes": "Rough In",
  "Fans & Ventilation": "Rough In",
  "Can & Recessed Lighting": "Rough In",
  "Wiring Devices": "Trims",
  "Covers & Wall Plates": "Trims",
  "Smoke & CO Alarms": "Trims",
  "Dimmers & Controls": "Trims",
  "Lampholders": "Trims",
  "Emergency / Exit Lighting": "Trims",
  "Breakers & Disconnects": "Breakers",
  "Conduit": "Conduit",
  "Conduit Fittings": "Conduit",
  "Metal Boxes": "Metal Boxes",
  "Weatherproof Boxes & Covers": "Metal Boxes",
  "Wire & Cable": "Wire",
  "Wire Connectors": "Misc",
  "Fasteners": "Misc",
  "Tape & Sealants": "Misc",
  "Grounding": "Misc",
  "Tools": "Misc",
  "Straps, Hangers & Supports": "Misc",
  "Panels & Loadcenters": "Service",
  "Meter Sockets & Hubs": "Service"
};

function headerKey(headers, wanted) {
  const lower = wanted.toLowerCase();
  return headers.find((h) => h.toLowerCase() === lower)
    || headers.find((h) => h.toLowerCase().includes(lower));
}

const NAME_FIXES = {
  "1-1/4 FLEX ALUM REDUC-WALL": "1-1/4in flexible aluminum conduit",
  "PVC 1-1/4 90D CONDUIT ELL UA9AGCB-UPC": "1-1/4in PVC 90-degree elbow",
  "PVC 1-1/4 CONDUIT CPLG E940G": "1-1/4in PVC coupling",
  "PVC 1-1/4 SCHEDULE-40 CONDUIT 3300": "1-1/4in PVC Schedule 40 conduit",
  "PVC 1/2 SCHEDULE-40 CONDUIT 6000": "1/2in PVC Schedule 40 conduit",
  "PVC 2-IN CONDUIT CPLG": "2in PVC coupling",
  "PVC 3-IN CONDUIT CPLG E940L; ii ee ns wil": "3in PVC coupling",
  "PVC 3-IN SCHEDULE-40 CONDUIT 880": "3in PVC Schedule 40 conduit",
  "HALO HL6RSMF NEW CONSTRUCTION FRAME": "Halo 6in new construction frame",
  "Pass & Seymour RC2 4-IN RAISED PLSTC COVER tic": "4in raised plastic cover",
  "Pass & Seymour TP126W 2G SWTCH/GFI PLATE WHITE": "2-gang switch/GFCI plate, white",
  "Pass & Seymour TP13BK 1G BLANK PLATE BLACK": "1-gang blank plate, black",
  "Pass & Seymour TP3W 3G SWITCH PLATE WHITE $j Jn) IMS.2fela nye a": "3-gang switch plate, white",
  "Pass & Seymour 6GOWG 15A120V GRD SP SWITCH WHT": "Single Pole Toggle Switch",
  "SURELITE APEL LED EMERG.LITE Ld Boig0dea Stone iad oe ae fo": "Sure-Lites LED emergency light",
  "SURELITE APWR1 WP REMOTE HEAD on ine": "Sure-Lites weatherproof remote head",
  "Steel City 4\" octagon box": "Steel City 4in octagon box",
  "Steel City 5217 1V-1/2&3/4 2-1/8D BOX": "Steel City 4in square deep box",
  "Steel City 52C-0 1G FLAT DEVICE FRAME TAT": "Steel City 1-gang flat device frame",
  "Steel City 53151-1/2&3/4 EXT RI 4SES": "Steel City 4-11/16in square box",
  "Steel City 54171-1/2-25 4\"DEEP OCTAGI a ae, Hic ea": "Steel City 4in deep octagon box",
  "Steel City 58371-1/2 HANDYBOX 2-1/8": "Deep Handy Box",
  "Steel City 58C7 HANDYBOX DPLX RECP COVER": "Handy box duplex receptacle cover",
  "Steel City 62013 16 DEV FRAME 1/2 DEI a7) oe Ie a ae": "Steel City 16in device frame",
  "Steel City 72C1 FLAT BLANK SQ 8487": "4-11/16in flat blank cover",
  "CAT PVC. 23/4 PRRISER 6092 BLUE PES ihn fe 1g aul au": "CAT5e riser cable, blue",
  "Sea Sea BRDGPORT 936 #3-4/0SEU 1H ST MW284x": "SEU one-hole strap",
  "Bridgeport 104-8 1-1/4 STEEL LOCKNUT CE oa, Hc rob de lee": "1-1/4in steel locknut",
  "PVC 1-1/4 TERMINAL ADAPTER E9436 FYE yozeelea it Be db": "1-1/4in PVC terminal adapter",
  "DOTTIE SLS38 3/8\" LAG SHIELD": "3/8in lag shield",
  "DOTTIE WDK8 ANCHOR KIT WALL DRILLER": "Wall-driller anchor kit",
  "Bridgeport 1309-DC WATERPIPE CLAMP.": "Water pipe clamp",
  "Bridgeport 904-S 1-1/4 HW 71HOLE STRAP": "1-1/4in one-hole strap",
  "Bridgeport MWH-1 STRAP ON INSUL(4200)": "Insulated strap-on hanger",
  "CADDY MP1 LOW VOLTAGE TRIM PLATE": "Low-voltage trim plate",
  "Pass & Seymour WP1014-WH CABLE ACCESS STRAP WH": "White cable access strap",
  "Pass & Seymour S118R 1G PLASTIC NAIL-ON BOX": "Single Gang Plastic Box",
  "Pass & Seymour S235RAC 2G PLASTIC NAIL-ON BOX on": "Two Gang Plastic Box",
  "Pass & Seymour S354RAC 3G PLASTIC NAIL-ON BOX a": "Three Gang Plastic Box",
  "PW PS1300-1-1/4EG EMT/HW/AMC STRAP": "1-1/4in EMT strap",
  "Bridgeport 923-S 1-1/4 STL EMT 1HOLE": "1-1/4in EMT one-hole strap",
  "Milbank A7515 1/4\" RL HUB STD (1)": "Milbank 1-1/4in meter hub",
  "Siemens SN2040L1125 SP 1PH LC ML 125A AL.": "Siemens 125A main-lug loadcenter"
};

function cleanName(raw) {
  let name = String(raw || "").replace(/\s+/g, " ").trim();
  if (NAME_FIXES[name]) name = NAME_FIXES[name];
  name = name.replace(/\s*\(owner override[^)]*\)/ig, "");
  name = name.replace(/\s*\(per ft;[^)]*\)/ig, "");
  name = name.replace(/\s*\(per ft\)/ig, "");
  name = name.replace(/\s*\(10 ft stick\)/ig, "");
  name = name.replace(/\$\s*\d+(?:\.\d+)?/g, "");
  name = name.replace(/\s{2,}/g, " ").replace(/[,\s]+$/g, "").trim();
  return name;
}

function slug(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/["”]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "item";
}

function pnList(value) {
  const text = String(value || "").trim();
  if (!text || text.toLowerCase() === "none") return [];
  return [text];
}

function isFittingName(name) {
  return /\b(elbow|ell|coupling|cplg|connector|strap|hanger|bushing|adapter|locknut|lock ring|lb|nipple|cap|body|sweep|weatherhead|plug|clip)\b/i.test(name);
}

function unitAndStep(menu, unit, name) {
  const u = String(unit || "ea").trim().toLowerCase() || "ea";
  const n = String(name || "");
  const fitting = isFittingName(n);
  if (fitting) return { unit: "ea", step: 1 };
  if (menu === "Wire" && (u === "ft" || u === "stick")) return { unit: "ft", step: 25 };
  if (menu === "Conduit" && (u === "ft" || u === "stick") && !fitting) return { unit: "ft", step: 10 };
  if (u === "ft") return { unit: "ft", step: menu === "Wire" ? 25 : 10 };
  if (u === "roll" || u === "box") return { unit: u, step: 1 };
  return { unit: "ea", step: 1 };
}

function subgroup(menu, category, name) {
  const n = String(name || "").toLowerCase();
  if (menu === "Rough In") {
    if (/fan|brace/.test(n)) return "Fans";
    if (/can|wafer|halo|housing|bracket|frame|remodel/.test(n)) return "Cans and housings";
    if (/staple|stack/.test(n)) return "Staples and stackers";
    if (/cut-in|old-work|old work/.test(n)) return "Cut-in boxes";
    return "Plastic boxes";
  }
  if (menu === "Trims") {
    if (/smoke|co |combo|kidde|brk/.test(n)) return "Smoke and CO";
    if (/plate|cover|blank/.test(n) && !/device cover/.test(n)) return "Plates and covers";
    if (/dimmer|driver/.test(n)) return "Dimmers";
    if (/gfci|receptacle|outlet|dryer|range|duplex/.test(n)) return "Receptacles";
    if (/switch|toggle|decora|3-way|4-way/.test(n)) return "Switches";
    if (/can|trim|downlight|disk|wafer|halo|light|lamp|exit|chime|fixture|lampholder/.test(n)) return "Lights and fixtures";
    return "Devices";
  }
  if (menu === "Breakers") {
    if (/disconnect/.test(n)) return "Disconnects";
    if (/surge/.test(n)) return "Surge";
    if (/eaton|square d|homeline/.test(n)) return "Other brands";
    if (/gfci|afci|arc-fault|dual-function|cafci/.test(n)) return "AFCI and GFCI";
    if (/2-pole|2 pole|2p/.test(n)) return "Two-pole";
    if (/tandem/.test(n)) return "Tandem";
    return "Single-pole";
  }
  if (menu === "Conduit") {
    if (/pvc/.test(n) && /conduit|stick|schedule/.test(n) && !/elbow|coupling|adapter|lb|cap|fitting|sweep/.test(n)) return "PVC conduit";
    if (/emt/.test(n) && /conduit|stick/.test(n) && !/connector|coupling|strap|hanger/.test(n)) return "EMT conduit";
    if (/rigid|grc/.test(n) && /conduit|stick/.test(n)) return "Rigid conduit";
    if (/flex|seal|liquidtight|corflo/.test(n) && !/connector/.test(n)) return "Flex and liquidtight";
    if (/pvc/.test(n)) return "PVC fittings";
    if (/emt|locknut|bushing|strap|hanger/.test(n)) return "EMT fittings";
    return "Fittings";
  }
  if (menu === "Metal Boxes") {
    if (/weather|bell|siding|in-use/.test(n)) return "Weatherproof";
    if (/cover|mud ring|raised|blank/.test(n)) return "Covers and rings";
    if (/handy|device box|switch box/.test(n)) return "Handy and device boxes";
    if (/fan/.test(n)) return "Fan boxes";
    return "Square and octagon boxes";
  }
  if (menu === "Wire") {
    if (/romex|nm-b|nm /.test(n)) return "Romex";
    if (/\bmc\b/.test(n)) return "MC cable";
    if (/seu|ser|urd|triplex|service/.test(n)) return "Service cable";
    if (/thhn|xhhw|building wire|aluminum wire/.test(n)) return "Building wire";
    if (/thermo|omni|18\/|18-|low-voltage|landscape|cat/.test(n)) return "Low voltage";
    return "Other cable";
  }
  if (menu === "Repair") return "Repair parts";
  if (menu === "Service") {
    if (/ser cable connector|service-entrance connector|service entrance connector/.test(n)) return "Service connectors";
    if (/meter|hub/.test(n)) return "Meter sockets and hubs";
    return "Panels and loadcenters";
  }
  if (/connector|wirenut|wire nut|splice/.test(n)) return "Connectors";
  if (/tape|cement|caulk|seal|primer|duct/.test(n)) return "Tape and sealants";
  if (/ground|bond|lug/.test(n)) return "Grounding";
  if (/staple|screw|anchor|nail|washer|bolt/.test(n)) return "Fasteners";
  if (/strap|hanger|clip|tie|bracket/.test(n)) return "Supports";
  if (/tool|bit|plier|saw|screwdriver|ferret/.test(n)) return "Tools";
  return category || "Misc";
}

function menuFor(category, name) {
  const n = String(name || "").toLowerCase();
  if (category === "Can & Recessed Lighting") {
    if (/trim|downlight|disk|shop light|tape light|lamp/.test(n) && !/housing|can |remodel can|new construction can|frame|bracket/.test(n)) return "Trims";
    return "Rough In";
  }
  if (category === "Covers & Wall Plates" && /mud ring/.test(n)) return "Rough In";
  if (category === "Wire & Cable") {
    if (/stacker|spacer/.test(n)) return "Rough In";
    if (/siding mounting|nm box/.test(n)) return "Metal Boxes";
    if (/connector|strap/.test(n)) return "Conduit";
    return "Wire";
  }
  if (category === "Straps, Hangers & Supports" && /emt|conduit|rigid|strap|hanger/.test(n)) return "Conduit";
  if (category === "Conduit Fittings" && /knockout plug/.test(n)) return "Repair";
  if (/ser cable connector|service-entrance connector|service entrance connector/.test(n)) return "Service";
  if (category === "Fasteners" && /staple/.test(n)) return "Rough In";
  return CATEGORY_MENU[category] || "Misc";
}

function rowKey(row) {
  return [row.category, row.tradeName, row.model, row.pn].join("|");
}

function mergeKey(row) {
  return [row.menu, cleanName(row.tradeName).toLowerCase(), String(row.model || "").toLowerCase()].join("|");
}

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, "utf8"));
}

function previousIds(prev) {
  const byPn = new Map();
  const byName = new Map();
  for (const menu of (prev && prev.menus) || []) {
    for (const item of menu.items || []) {
      if (!item || !item.id) continue;
      for (const pn of item.pns || (item.pn ? [item.pn] : [])) byPn.set(String(pn), item.id);
      byName.set((menu.name + "|" + item.name + "|" + (item.model || "")).toLowerCase(), item.id);
    }
  }
  return { byPn, byName };
}

export function generateCatalog(workbookPath, options = {}) {
  const wb = readWorkbook(workbookPath);
  if (!wb.sheetNames.includes("Price Book")) throw new Error("Price Book sheet is missing");
  const { headers, records } = rowsAsObjects(wb.sheet("Price Book"));
  const catH = headerKey(headers, "Category");
  const nameH = headerKey(headers, "Trade name");
  const modelH = headerKey(headers, "Model / catalog #") || headerKey(headers, "Model");
  const pnH = headerKey(headers, "Metro PN") || headerKey(headers, "PN");
  const unitH = headerKey(headers, "Unit");
  if (!catH || !nameH || !unitH) throw new Error("Price Book headers must include Category, Trade name, and Unit");

  const existing = loadJson(join(root, "data/existing-catalog.json"), []);
  const mapping = loadJson(join(root, "data/catalog-map.json"), { map: {} }).map || {};
  const previous = Object.prototype.hasOwnProperty.call(options, "previous") ? options.previous : loadJson(join(root, "catalog.json"), null);
  const prevIds = previousIds(previous);

  const skipped = [];
  const merged = [];
  const rows = [];
  for (const rec of records) {
    const tradeName = String(rec[nameH] || "").trim();
    const category = String(rec[catH] || "").trim();
    if (!tradeName) {
      skipped.push({ reason: "missing trade name", category, pn: rec[pnH] || "" });
      continue;
    }
    const menu = menuFor(category, tradeName);
    rows.push({
      category,
      tradeName,
      model: String(rec[modelH] || "").trim().replace(/^none$/i, ""),
      pn: String(rec[pnH] || "").trim().replace(/^none$/i, ""),
      unit: String(rec[unitH] || "ea").trim() || "ea",
      menu
    });
  }

  const consumed = new Set();
  const menus = MENU_ORDER.map((name) => ({ name, items: [] }));
  const menuByName = Object.fromEntries(menus.map((m) => [m.name, m]));

  function findRows(rule) {
    if (!rule) return [];
    return rows.filter((row) => {
      if (rule.tradeNames && !rule.tradeNames.includes(row.tradeName)) return false;
      if (rule.models && !rule.models.includes(row.model)) return false;
      return true;
    });
  }

  for (const cat of existing) {
    const menu = menuByName[cat.name] || menuByName.Misc;
    for (const item of cat.items) {
      const rule = mapping[item.id];
      const matched = findRows(rule);
      const pns = [];
      let model = "";
      for (const row of matched) {
        if (!rule || !rule.share) consumed.add(rowKey(row));
        for (const pn of pnList(row.pn)) if (!pns.includes(pn)) pns.push(pn);
        if (!model && row.model) model = row.model;
      }
      const aliases = matched.map((row) => cleanName(row.tradeName)).filter(Boolean);
      menu.items.push({
        id: item.id,
        name: item.name,
        unit: item.unit,
        step: item.step,
        note: item.note || "",
        group: subgroup(cat.name, "", item.name),
        model,
        pn: pns[0] || "",
        pns,
        aliases,
        source: matched.length ? "mapped" : "existing"
      });
    }
  }

  const buckets = new Map();
  for (const row of rows) {
    if (consumed.has(rowKey(row))) continue;
    const key = mergeKey(row);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }

  const usedIds = new Set(menus.flatMap((m) => m.items.map((it) => it.id)));
  const addedByMenu = Object.fromEntries(MENU_ORDER.map((name) => [name, 0]));

  for (const group of buckets.values()) {
    const first = group[0];
    if (group.length > 1) {
      merged.push({
        name: cleanName(first.tradeName),
        model: first.model,
        pns: group.map((row) => row.pn).filter(Boolean),
        count: group.length
      });
    }
    const displayBase = cleanName(first.tradeName);
    const sameName = [...buckets.values()].filter((g) => g[0].menu === first.menu && cleanName(g[0].tradeName).toLowerCase() === displayBase.toLowerCase());
    const display = sameName.length > 1 && first.model ? (displayBase + " · " + first.model) : displayBase;
    const pns = [];
    for (const row of group) for (const pn of pnList(row.pn)) if (!pns.includes(pn)) pns.push(pn);
    let id = "";
    for (const pn of pns) if (prevIds.byPn.has(pn)) id = prevIds.byPn.get(pn);
    if (!id) id = prevIds.byName.get((first.menu + "|" + display + "|" + (first.model || "")).toLowerCase()) || "";
    if (!id || usedIds.has(id)) {
      id = "qty_pb_" + slug(displayBase + "_" + (first.model || pns[0] || first.category));
      let n = 2;
      while (usedIds.has(id)) id = "qty_pb_" + slug(displayBase + "_" + (first.model || pns[0] || first.category)) + "_" + n++;
    }
    usedIds.add(id);
    const measure = unitAndStep(first.menu, first.unit, displayBase);
    const menu = menuByName[first.menu] || menuByName.Misc;
    menu.items.push({
      id,
      name: display,
      unit: measure.unit,
      step: measure.step,
      note: "",
      group: subgroup(first.menu, first.category, display),
      model: first.model || "",
      pn: pns[0] || "",
      pns,
      aliases: [cleanName(first.tradeName), first.category].filter(Boolean),
      source: "price-book"
    });
    addedByMenu[menu.name] += 1;
  }

  const groupOrder = {
    "Rough In": ["Plastic boxes", "Cut-in boxes", "Cans and housings", "Fans", "Staples and stackers"],
    Trims: ["Switches", "Dimmers", "Receptacles", "Plates and covers", "Smoke and CO", "Lights and fixtures", "Devices"],
    Breakers: ["Single-pole", "Tandem", "Two-pole", "AFCI and GFCI", "Surge", "Disconnects", "Other brands"],
    Conduit: ["EMT conduit", "PVC conduit", "Rigid conduit", "Flex and liquidtight", "EMT fittings", "PVC fittings", "Fittings"],
    "Metal Boxes": ["Square and octagon boxes", "Handy and device boxes", "Fan boxes", "Covers and rings", "Weatherproof"],
    Wire: ["Romex", "MC cable", "Building wire", "Service cable", "Low voltage", "Other cable"],
    Misc: ["Connectors", "Fasteners", "Supports", "Tape and sealants", "Grounding", "Tools", "Misc"],
    Repair: ["Repair parts"],
    Service: ["Service connectors", "Panels and loadcenters", "Meter sockets and hubs"]
  };

  for (const menu of menus) {
    const order = groupOrder[menu.name] || [];
    menu.items.sort((a, b) => {
      const ga = order.indexOf(a.group); const gb = order.indexOf(b.group);
      const ia = ga < 0 ? 99 : ga; const ib = gb < 0 ? 99 : gb;
      if (ia !== ib) return ia - ib;
      return String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: "base" });
    });
    const pinned = {
      "Plastic boxes": ["qty_single_gang_plastic_box", "qty_two_gang_plastic_box", "qty_three_gang_plastic_box", "qty_four_gang_plastic_box"],
      "Cut-in boxes": ["qty_single_gang_cut_in_box", "qty_two_gang_cut_in_box", "qty_pb_3_gang_plastic_old_work_box_p_s_s352w"]
    };
    for (const [group, ids] of Object.entries(pinned)) {
      const start = menu.items.findIndex((item) => item.group === group);
      if (start < 0) continue;
      let end = start;
      while (end < menu.items.length && menu.items[end].group === group) end += 1;
      const block = menu.items.slice(start, end);
      const byId = Object.fromEntries(block.map((item) => [item.id, item]));
      const ordered = ids.map((id) => byId[id]).filter(Boolean).concat(block.filter((item) => ids.indexOf(item.id) === -1));
      menu.items.splice(start, block.length, ...ordered);
    }
  }

  const catalog = applyCatalogChanges({
    version: options.version || "20261229",
    generatedAt: new Date().toISOString(),
    source: "Price Book",
    menus: menus.filter((menu) => menu.items.length)
  });

  const report = {
    priceBookRows: records.length,
    existingKept: existing.reduce((n, cat) => n + cat.items.length, 0),
    addedByMenu,
    addedTotal: Object.values(addedByMenu).reduce((a, b) => a + b, 0),
    catalogItems: catalog.menus.reduce((n, menu) => n + menu.items.length, 0),
    merged,
    skipped,
    newMenus: catalog.menus.map((m) => m.name).filter((name) => !existing.some((cat) => cat.name === name))
  };
  return { catalog, report };
}

function assertNoPrices(catalog) {
  const text = JSON.stringify(catalog);
  if (/unit cost|markup|unitCost|"price"/i.test(text)) throw new Error("catalog still contains a price field");
  if (/\$\s*\d/.test(text)) throw new Error("catalog still contains a dollar amount");
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invoked) {
  const workbook = process.argv[2];
  if (!workbook) {
    console.error("Usage: node scripts/generate-catalog.mjs <workbook.xlsx>");
    process.exit(1);
  }
  const { catalog, report } = generateCatalog(workbook);
  assertNoPrices(catalog);
  writeFileSync(join(root, "catalog.json"), JSON.stringify(catalog, null, 2) + "\n");
  writeFileSync(join(root, "backend/apps-script/Catalog.js"), "/** Crew catalog for /api/catalog. No costs or prices. */\nvar CREW_CATALOG = " + JSON.stringify(catalog) + ";\n");
  writeFileSync(join(root, "data/catalog-report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log("Wrote catalog.json with", report.catalogItems, "items");
  console.log(JSON.stringify(report.addedByMenu));
}
