/**
 * Owner menu decisions applied after every catalog build (Joe, Jan 1 2027).
 * Removed items keep their old ids in catalog.retired so saved lists still resolve to the item that replaced them.
 */
export const CATALOG_RENAMES = {
  // The "5in Nora" write-in is really the Nora 6-inch wafer. No part number or price exists for it in the Price Book.
  // Price Book rows added Jan 1 2027 from Cans & Fans order confirmations (Joe approved).
  qty_writein_5in_nora_wafer: {
    // Same id, so lists saved with the old name open on older app versions too.
    id: "qty_writein_5in_nora_wafer",
    name: "6in Nora Wafer",
    model: "Nora NCSC-R6W2TWMPW",
    pn: "NCSC-R6W2TWMPW",
    pns: ["NCSC-R6W2TWMPW"],
    source: "mapped",
    aliases: ["6in Nora Wafer", "6 in Nora wafer", "Nora 6 inch wafer", "Nora 6\" canless LED wafer downlight w/ regressed baffle"]
  },
  qty_writein_4in_nora_wafer: {
    id: "qty_writein_4in_nora_wafer",
    name: "4in Nora Wafer",
    model: "Nora NCSC-R4W2TWMPW",
    pn: "NCSC-R4W2TWMPW",
    pns: ["NCSC-R4W2TWMPW"],
    source: "mapped",
    aliases: ["4in Nora Wafer", "4in Nora wafer", "4 in Nora wafer", "Nora 4\" canless LED wafer downlight w/ regressed baffle"]
  }
};

export const CATALOG_RETIRED = {
  // Wafers: only Nora wafers stay for 4in and 6in.
  qty_4in_wafer_can_light: "qty_writein_4in_nora_wafer",
  qty_writein_6in_nicor_wafer: "qty_writein_5in_nora_wafer",
  // Halo HLB6LSFS5 6in wafer (PN 11744) leaves the menu (Joe, 5:02 PM Jan 1). Price Book row unchanged.
  qty_6in_wafer_can_light: "qty_writein_5in_nora_wafer",
  // 1-gang cut-in boxes: keep P&S S118W (plastic) and P&S M118W (metal); the Carlon boxes go to S118W.
  qty_pb_carlon_1_gang_old_work_box_14_cu_in_carlon_1g_ow_14cu: "qty_single_gang_cut_in_box",
  qty_pb_carlon_1_gang_old_work_box_20_cu_in_carlon_1g_ow_20cu: "qty_single_gang_cut_in_box",
  // 5in remodel cans: keep Halo H5RICAT (PN 11345); E5RICAT (PN 11695) leaves the menu. Price Book unchanged.
  qty_pb_halo_5_ic_airtight_remodel_housing_halo_e5ricat: "qty_5in_halo_cut_in_remodel_can"
};

export function applyCatalogChanges(catalog) {
  const out = JSON.parse(JSON.stringify(catalog));
  for (const menu of out.menus || []) {
    menu.items = (menu.items || []).map((item) => {
      const rename = CATALOG_RENAMES[item.id];
      if (!rename) return item;
      const patch = Object.assign({}, rename, { aliases: rename.aliases.slice() });
      if (rename.pns) patch.pns = rename.pns.slice();
      return Object.assign({}, item, patch);
    }).filter((item) => !Object.prototype.hasOwnProperty.call(CATALOG_RETIRED, item.id));
  }
  // A later Price Book build must not add a second menu row for a part a kept item already carries.
  const keeperPn = {};
  for (const rename of Object.values(CATALOG_RENAMES)) for (const pn of rename.pns || []) keeperPn[pn] = rename.id;
  for (const menu of out.menus || []) {
    menu.items = menu.items.filter((item) => !(item.pns || []).some((pn) => keeperPn[pn] && keeperPn[pn] !== item.id));
  }
  const live = new Set((out.menus || []).flatMap((menu) => menu.items.map((item) => item.id)));
  const retired = Object.assign({}, out.retired || {});
  for (const [oldId, newId] of Object.entries(CATALOG_RETIRED)) if (!live.has(oldId)) retired[oldId] = newId;
  if (Object.keys(retired).length) out.retired = retired;
  // Quick T&M tab list: keep it, and point any retired id at the item that replaced it.
  if (Array.isArray(out.quickTm)) {
    const seen = new Set();
    out.quickTm = out.quickTm.map((id) => (live.has(id) ? id : retired[id])).filter((id) => id && live.has(id) && !seen.has(id) && seen.add(id));
  }
  if (Array.isArray(out.quickTmSections)) {
    const seenS = new Set();
    out.quickTmSections = out.quickTmSections.map((sec) => ({
      part: String((sec && sec.part) || ""),
      title: String((sec && sec.title) || ""),
      items: ((sec && sec.items) || []).map((id) => (live.has(id) ? id : retired[id])).filter((id) => id && live.has(id) && !seenS.has(id) && seenS.add(id)),
    })).filter((sec) => sec.items.length);
  }
  return out;
}
