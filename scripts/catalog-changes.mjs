/**
 * Owner menu decisions applied after every catalog build (Joe, Jan 1 2027).
 * Removed items keep their old ids in catalog.retired so saved lists still resolve to the item that replaced them.
 */
export const CATALOG_RENAMES = {
  // The "5in Nora" write-in is really the Nora 6-inch wafer. No part number or price exists for it in the Price Book.
  qty_writein_5in_nora_wafer: {
    // Same id, so lists saved with the old name open on older app versions too.
    id: "qty_writein_5in_nora_wafer",
    name: "6in Nora Wafer",
    aliases: ["6in Nora Wafer", "6 in Nora wafer", "Nora 6 inch wafer"]
  }
};

export const CATALOG_RETIRED = {
  // Wafers: only Nora wafers stay for 4in and 6in.
  qty_4in_wafer_can_light: "qty_writein_4in_nora_wafer",
  qty_writein_6in_nicor_wafer: "qty_writein_5in_nora_wafer",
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
      return Object.assign({}, item, { id: rename.id, name: rename.name, aliases: rename.aliases.slice() });
    }).filter((item) => !Object.prototype.hasOwnProperty.call(CATALOG_RETIRED, item.id));
  }
  const live = new Set((out.menus || []).flatMap((menu) => menu.items.map((item) => item.id)));
  const retired = Object.assign({}, out.retired || {});
  for (const [oldId, newId] of Object.entries(CATALOG_RETIRED)) if (!live.has(oldId)) retired[oldId] = newId;
  if (Object.keys(retired).length) out.retired = retired;
  return out;
}
