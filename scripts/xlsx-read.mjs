/** Minimal .xlsx reader. Locates sheets by name and never depends on row numbers. */

import { inflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";

function u16(buf, off) { return buf.readUInt16LE(off); }
function u32(buf, off) { return buf.readUInt32LE(off); }

function unzip(buf) {
  const files = new Map();
  let eocd = buf.length - 22;
  while (eocd >= 0 && u32(buf, eocd) !== 0x06054b50) eocd -= 1;
  if (eocd < 0) throw new Error("xlsx is not a zip file");
  const count = u16(buf, eocd + 10);
  let off = u32(buf, eocd + 16);
  for (let i = 0; i < count; i++) {
    if (u32(buf, off) !== 0x02014b50) throw new Error("bad zip central directory");
    const method = u16(buf, off + 10);
    const compact = u32(buf, off + 20);
    const nameLen = u16(buf, off + 28);
    const extraLen = u16(buf, off + 30);
    const commentLen = u16(buf, off + 32);
    const localOff = u32(buf, off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString("utf8");
    const localNameLen = u16(buf, localOff + 26);
    const localExtra = u16(buf, localOff + 28);
    const dataStart = localOff + 30 + localNameLen + localExtra;
    const data = buf.slice(dataStart, dataStart + compact);
    const raw = method === 0 ? data : inflateRawSync(data);
    files.set(name, raw);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function xmlText(files, name) {
  const raw = files.get(name);
  if (!raw) throw new Error("missing " + name);
  return raw.toString("utf8");
}

function decodeXml(text) {
  return String(text || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function sharedStrings(files) {
  if (!files.has("xl/sharedStrings.xml")) return [];
  const xml = xmlText(files, "xl/sharedStrings.xml");
  const out = [];
  const si = xml.match(/<si[\s\S]*?<\/si>/g) || [];
  for (const block of si) {
    const texts = [...block.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]));
    out.push(texts.join(""));
  }
  return out;
}

function colIndex(cellRef) {
  const letters = String(cellRef || "").replace(/[0-9]/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function sheetRows(xml, strings) {
  const rows = [];
  const rowBlocks = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];
  for (const block of rowBlocks) {
    const cells = [];
    const cellBlocks = block.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) || [];
    for (const cell of cellBlocks) {
      const ref = /r="([^"]+)"/.exec(cell);
      const type = /t="([^"]+)"/.exec(cell);
      const idx = ref ? colIndex(ref[1]) : cells.length;
      let value = "";
      if (type && type[1] === "inlineStr") {
        const t = /<t[^>]*>([\s\S]*?)<\/t>/.exec(cell);
        value = t ? decodeXml(t[1]) : "";
      } else {
        const v = /<v[^>]*>([\s\S]*?)<\/v>/.exec(cell);
        const raw = v ? decodeXml(v[1]) : "";
        value = type && type[1] === "s" ? (strings[Number(raw)] || "") : raw;
      }
      cells[idx] = value;
    }
    rows.push(cells.map((c) => (c == null ? "" : String(c))));
  }
  return rows;
}

export function readWorkbook(path) {
  const files = unzip(readFileSync(path));
  const workbook = xmlText(files, "xl/workbook.xml");
  const rels = xmlText(files, "xl/_rels/workbook.xml.rels");
  const strings = sharedStrings(files);
  const sheets = [];
  for (const match of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = match[1];
    const name = /name="([^"]+)"/.exec(attrs);
    const rid = /r:id="([^"]+)"/.exec(attrs);
    if (!name || !rid) continue;
    const rel = new RegExp('Id="' + rid[1] + '"[^>]*Target="([^"]+)"').exec(rels)
      || new RegExp('Target="([^"]+)"[^>]*Id="' + rid[1] + '"').exec(rels);
    if (!rel) continue;
    const target = rel[1].replace(/^\//, "");
    const sheetPath = target.startsWith("xl/") ? target : "xl/" + target.replace(/^\.\//, "");
    sheets.push({ name: decodeXml(name[1]), path: sheetPath });
  }
  return {
    sheetNames: sheets.map((s) => s.name),
    sheet(name) {
      const found = sheets.find((s) => s.name === name);
      if (!found) throw new Error("sheet not found: " + name);
      return sheetRows(xmlText(files, found.path), strings);
    }
  };
}

export function rowsAsObjects(rows) {
  if (!rows.length) return { headers: [], records: [] };
  let headerIndex = 0;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const vals = rows[i].map((v) => String(v || "").trim());
    if (vals.includes("Category") && vals.some((v) => /trade name/i.test(v))) {
      headerIndex = i;
      break;
    }
  }
  const headers = rows[headerIndex].map((v) => String(v || "").trim());
  const records = [];
  for (let r = headerIndex + 1; r < rows.length; r++) {
    const rec = {};
    let any = false;
    headers.forEach((header, i) => {
      if (!header) return;
      const value = rows[r][i] == null ? "" : String(rows[r][i]).trim();
      rec[header] = value;
      if (value) any = true;
    });
    if (any) records.push(rec);
  }
  return { headers, records, headerIndex };
}
