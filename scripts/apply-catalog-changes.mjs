
import { readFileSync, writeFileSync } from "node:fs";
import { applyCatalogChanges } from "./catalog-changes.mjs";
const root = new URL("../", import.meta.url).pathname;
const before = JSON.parse(readFileSync(root + "catalog.json", "utf8"));
const after = applyCatalogChanges(before);
after.version = "20270101d";
writeFileSync(root + "catalog.json", JSON.stringify(after, null, 2) + "\n");
writeFileSync(root + "backend/apps-script/Catalog.js", "/** Crew catalog for /api/catalog. No costs or prices. */\nvar CREW_CATALOG = " + JSON.stringify(after) + ";\n");
const count = (c) => c.menus.reduce((n, m) => n + m.items.length, 0);
console.log("items", count(before), "->", count(after), "retired", JSON.stringify(after.retired));
