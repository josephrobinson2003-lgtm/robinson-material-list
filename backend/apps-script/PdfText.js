/** Reads the text of a PDF with no outside service, so the phone can be shown a task list without the priced file.
 * Pure functions, no Apps Script services. Handles Flate/ASCII85/ASCIIHex streams, object streams, standard
 * Helvetica text, embedded fonts with a ToUnicode map, form XObjects and filled-in form fields.
 * pdfTextExtract(bytes) -> { ok: true, pages: [{ items: [{ x, y, x2, size, text, bold }] }] } or { ok: false, reason }.
 * Never throws. Nothing here writes or sends anything. */

var PDF_HELV_ = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 350, 556, 350, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350, 350, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 350, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500];
var PDF_HELVB_ = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 350, 556, 350, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 350, 611, 350, 350, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 350, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556];
var PDF_CP1252_HI_ = [0x20AC, 0x81, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8D, 0x017D, 0x8F, 0x90, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x9D, 0x017E, 0x0178];
var PDF_GLYPHS_ = { space: " ", bullet: "\u2022", endash: "\u2013", emdash: "\u2014", quoteleft: "\u2018", quoteright: "\u2019", quotedblleft: "\u201C", quotedblright: "\u201D", hyphen: "-", minus: "-", period: ".", comma: ",", colon: ":", semicolon: ";", slash: "/", ampersand: "&", dollar: "$", percent: "%", parenleft: "(", parenright: ")", plus: "+", equal: "=", numbersign: "#", at: "@", asterisk: "*", underscore: "_", quotesingle: "'", quotedbl: "\"", question: "?", exclam: "!", fi: "fi", fl: "fl", ellipsis: "\u2026", degree: "\u00B0", multiply: "\u00D7", copyright: "\u00A9", registered: "\u00AE", trademark: "\u2122", zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", bracketleft: "[", bracketright: "]", braceleft: "{", braceright: "}", less: "<", greater: ">", bar: "|", backslash: "\\", asciitilde: "~", asciicircum: "^", grave: "\u0060", periodcentered: "\u00B7", nbspace: " ", nonbreakingspace: " " };

/* ---------- inflate (RFC 1951), small and self-contained ---------- */
function pdfInflate_(src, start) {
  var d = { src: src, i: start || 0, tag: 0, bits: 0, out: new Uint8Array(Math.max(1024, src.length * 4)), n: 0 };
  function need(k) {
    if (d.n + k <= d.out.length) return;
    var size = d.out.length * 2;
    while (size < d.n + k) size *= 2;
    if (size > 64 * 1024 * 1024) throw new Error("inflate-too-big");
    var bigger = new Uint8Array(size);
    bigger.set(d.out.subarray(0, d.n));
    d.out = bigger;
  }
  function bit() {
    if (!d.bits--) { if (d.i > d.src.length) throw new Error("inflate-eof"); d.tag = d.src[d.i++]; d.bits = 7; }
    var b = d.tag & 1;
    d.tag >>>= 1;
    return b;
  }
  function read(num, base) {
    if (!num) return base;
    while (d.bits < 24) { d.tag |= (d.src[d.i++] | 0) << d.bits; d.bits += 8; }
    var v = d.tag & (0xffff >>> (16 - num));
    d.tag >>>= num;
    d.bits -= num;
    return v + base;
  }
  function Tree() { this.t = new Uint16Array(16); this.x = new Uint16Array(288); }
  var offs = new Uint16Array(16);
  function build(tr, lens, off, num) {
    var i, sum;
    for (i = 0; i < 16; ++i) tr.t[i] = 0;
    for (i = 0; i < num; ++i) tr.t[lens[off + i]]++;
    tr.t[0] = 0;
    for (sum = 0, i = 0; i < 16; ++i) { offs[i] = sum; sum += tr.t[i]; }
    for (i = 0; i < num; ++i) if (lens[off + i]) tr.x[offs[lens[off + i]]++] = i;
  }
  function sym(tr) {
    while (d.bits < 24) { d.tag |= (d.src[d.i++] | 0) << d.bits; d.bits += 8; }
    var sum = 0, cur = 0, len = 0, tag = d.tag;
    do {
      cur = 2 * cur + (tag & 1);
      tag >>>= 1;
      ++len;
      if (len > 15) throw new Error("inflate-bad-code");
      sum += tr.t[len];
      cur -= tr.t[len];
    } while (cur >= 0);
    d.tag = tag;
    d.bits -= len;
    return tr.x[sum + cur];
  }
  var lbits = new Uint8Array(30), lbase = new Uint16Array(30), dbits = new Uint8Array(30), dbase = new Uint16Array(30);
  function bb(bits, base, delta, first) {
    var i, sum;
    for (i = 0; i < delta; ++i) bits[i] = 0;
    for (i = 0; i < 30 - delta; ++i) bits[i + delta] = (i / delta) | 0;
    for (sum = first, i = 0; i < 30; ++i) { base[i] = sum; sum += 1 << bits[i]; }
  }
  bb(lbits, lbase, 4, 3);
  bb(dbits, dbase, 2, 1);
  lbits[28] = 0;
  lbase[28] = 258;
  var clc = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  var lt = new Tree(), dt = new Tree(), ct = new Tree(), lens = new Uint8Array(320), i, fin, type;
  var flt = new Tree(), fdt = new Tree();
  for (i = 0; i < 7; ++i) flt.t[i] = 0;
  flt.t[7] = 24; flt.t[8] = 152; flt.t[9] = 112;
  for (i = 0; i < 24; ++i) flt.x[i] = 256 + i;
  for (i = 0; i < 144; ++i) flt.x[24 + i] = i;
  for (i = 0; i < 8; ++i) flt.x[24 + 144 + i] = 280 + i;
  for (i = 0; i < 112; ++i) flt.x[24 + 144 + 8 + i] = 144 + i;
  for (i = 0; i < 5; ++i) fdt.t[i] = 0;
  fdt.t[5] = 32;
  for (i = 0; i < 32; ++i) fdt.x[i] = i;
  do {
    fin = bit();
    type = read(2, 0);
    if (type === 0) {
      while (d.bits > 8) { d.i--; d.bits -= 8; }
      var len = d.src[d.i + 1] * 256 + d.src[d.i];
      d.i += 4;
      need(len);
      for (i = 0; i < len; ++i) d.out[d.n++] = d.src[d.i++];
      d.bits = 0;
    } else if (type === 1 || type === 2) {
      var L = flt, D = fdt;
      if (type === 2) {
        var hlit = read(5, 257), hdist = read(5, 1), hclen = read(4, 4), num, length;
        for (i = 0; i < 19; ++i) lens[i] = 0;
        for (i = 0; i < hclen; ++i) lens[clc[i]] = read(3, 0);
        build(ct, lens, 0, 19);
        for (num = 0; num < hlit + hdist;) {
          var s = sym(ct);
          if (s === 16) { var prev = lens[num - 1]; for (length = read(2, 3); length; --length) lens[num++] = prev; }
          else if (s === 17) { for (length = read(3, 3); length; --length) lens[num++] = 0; }
          else if (s === 18) { for (length = read(7, 11); length; --length) lens[num++] = 0; }
          else lens[num++] = s;
        }
        build(lt, lens, 0, hlit);
        build(dt, lens, hlit, hdist);
        L = lt; D = dt;
      }
      for (;;) {
        var c = sym(L);
        if (c === 256) break;
        if (c < 256) { need(1); d.out[d.n++] = c; }
        else {
          c -= 257;
          var ln = read(lbits[c], lbase[c]);
          var dist = sym(D);
          var from = d.n - read(dbits[dist], dbase[dist]);
          if (from < 0) throw new Error("inflate-bad-distance");
          need(ln);
          for (i = from; i < from + ln; ++i) d.out[d.n++] = d.out[i];
        }
      }
    } else throw new Error("inflate-bad-block");
  } while (!fin);
  return d.out.subarray(0, d.n);
}

function pdfAscii85_(str) {
  var s = str.replace(/\s+/g, "");
  if (s.indexOf("<~") === 0) s = s.slice(2);
  var end = s.indexOf("~>");
  if (end !== -1) s = s.slice(0, end);
  var out = [], group = [], i, c;
  for (i = 0; i < s.length; i++) {
    c = s.charCodeAt(i);
    if (c === 122 && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    if (c < 33 || c > 117) continue;
    group.push(c - 33);
    if (group.length === 5) {
      var v = ((((group[0] * 85 + group[1]) * 85 + group[2]) * 85 + group[3]) * 85 + group[4]);
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      group = [];
    }
  }
  if (group.length > 1) {
    var n = group.length;
    while (group.length < 5) group.push(84);
    var w = ((((group[0] * 85 + group[1]) * 85 + group[2]) * 85 + group[3]) * 85 + group[4]);
    var bytes = [(w >>> 24) & 255, (w >>> 16) & 255, (w >>> 8) & 255, w & 255];
    for (i = 0; i < n - 1; i++) out.push(bytes[i]);
  }
  return new Uint8Array(out);
}

function pdfAsciiHex_(str) {
  var s = str.replace(/[^0-9A-Fa-f>]/g, "");
  var end = s.indexOf(">");
  if (end !== -1) s = s.slice(0, end);
  if (s.length % 2) s += "0";
  var out = new Uint8Array(s.length / 2);
  for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

function pdfBytesToString_(bytes) {
  var out = [];
  for (var i = 0; i < bytes.length; i += 8192) out.push(String.fromCharCode.apply(null, Array.prototype.slice.call(bytes.subarray(i, Math.min(bytes.length, i + 8192)))));
  return out.join("");
}

function pdfPngPredictor_(data, columns, colors, bpc) {
  var bpp = Math.max(1, Math.ceil(colors * bpc / 8));
  var rowLen = Math.ceil(columns * colors * bpc / 8);
  var rows = Math.floor(data.length / (rowLen + 1));
  var out = new Uint8Array(rows * rowLen);
  for (var r = 0; r < rows; r++) {
    var f = data[r * (rowLen + 1)];
    for (var i = 0; i < rowLen; i++) {
      var x = data[r * (rowLen + 1) + 1 + i];
      var a = i >= bpp ? out[r * rowLen + i - bpp] : 0;
      var b = r > 0 ? out[(r - 1) * rowLen + i] : 0;
      var c = (r > 0 && i >= bpp) ? out[(r - 1) * rowLen + i - bpp] : 0;
      var v;
      if (f === 0) v = x;
      else if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else {
        var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c));
      }
      out[r * rowLen + i] = v & 255;
    }
  }
  return out;
}

/* ---------- PDF syntax ---------- */
function pdfIsWs_(c) { return c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0; }
function pdfIsDelim_(c) { return c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37; }

function pdfSkipWs_(s, p) {
  for (;;) {
    var c = s.charCodeAt(p);
    if (pdfIsWs_(c)) { p++; continue; }
    if (c === 37) { while (p < s.length && s.charCodeAt(p) !== 10 && s.charCodeAt(p) !== 13) p++; continue; }
    return p;
  }
}

function pdfReadString_(s, p) {
  var depth = 1, out = [];
  p++;
  while (p < s.length && depth > 0) {
    var ch = s.charAt(p);
    if (ch === "\\") {
      var n = s.charAt(p + 1);
      p += 2;
      if (n === "n") out.push("\n");
      else if (n === "r") out.push("\r");
      else if (n === "t") out.push("\t");
      else if (n === "b") out.push("\b");
      else if (n === "f") out.push("\f");
      else if (n === "\r") { if (s.charAt(p) === "\n") p++; }
      else if (n === "\n") { /* line continuation */ }
      else if (n >= "0" && n <= "7") {
        var oct = n;
        while (oct.length < 3 && s.charAt(p) >= "0" && s.charAt(p) <= "7") { oct += s.charAt(p); p++; }
        out.push(String.fromCharCode(parseInt(oct, 8) & 255));
      } else out.push(n);
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") { depth--; if (depth === 0) { p++; break; } }
    out.push(ch);
    p++;
  }
  return { v: { s: out.join("") }, pos: p };
}

function pdfParseValue_(s, p, noRefs) {
  p = pdfSkipWs_(s, p);
  var c = s.charCodeAt(p);
  if (isNaN(c)) throw new Error("pdf-eof");
  if (c === 47) {
    var q = p + 1;
    while (q < s.length && !pdfIsWs_(s.charCodeAt(q)) && !pdfIsDelim_(s.charCodeAt(q))) q++;
    var raw = s.slice(p + 1, q).replace(/#([0-9A-Fa-f]{2})/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); });
    return { v: "/" + raw, pos: q };
  }
  if (c === 40) return pdfReadString_(s, p);
  if (c === 60) {
    if (s.charCodeAt(p + 1) === 60) {
      var dict = {};
      p += 2;
      for (;;) {
        p = pdfSkipWs_(s, p);
        if (s.charCodeAt(p) === 62 && s.charCodeAt(p + 1) === 62) { p += 2; break; }
        var k = pdfParseValue_(s, p, noRefs);
        if (typeof k.v !== "string" || k.v.charAt(0) !== "/") throw new Error("pdf-bad-key");
        var val = pdfParseValue_(s, k.pos, noRefs);
        dict[k.v.slice(1)] = val.v;
        p = val.pos;
      }
      return { v: dict, pos: p };
    }
    var end = s.indexOf(">", p);
    var hex = s.slice(p + 1, end).replace(/[^0-9A-Fa-f]/g, "");
    if (hex.length % 2) hex += "0";
    var chars = [];
    for (var h = 0; h < hex.length; h += 2) chars.push(String.fromCharCode(parseInt(hex.substr(h, 2), 16)));
    return { v: { s: chars.join("") }, pos: end + 1 };
  }
  if (c === 91) {
    var arr = [];
    p++;
    for (;;) {
      p = pdfSkipWs_(s, p);
      if (s.charCodeAt(p) === 93) { p++; break; }
      var item = pdfParseValue_(s, p, noRefs);
      arr.push(item.v);
      p = item.pos;
    }
    return { v: arr, pos: p };
  }
  if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
    var m = /^[+-]?(?:\d+\.?\d*|\.\d+)/.exec(s.substr(p, 40));
    if (!m) throw new Error("pdf-bad-number");
    var num = parseFloat(m[0]);
    var after = p + m[0].length;
    if (!noRefs && /^\d+$/.test(m[0])) {
      var rm = /^\s+(\d+)\s+R(?![A-Za-z0-9])/.exec(s.substr(after, 24));
      if (rm) return { v: { r: num, g: parseInt(rm[1], 10) }, pos: after + rm[0].length };
    }
    return { v: num, pos: after };
  }
  var w = /^[A-Za-z]+/.exec(s.substr(p, 12));
  if (w) {
    if (w[0] === "true") return { v: true, pos: p + 4 };
    if (w[0] === "false") return { v: false, pos: p + 5 };
    if (w[0] === "null") return { v: null, pos: p + 4 };
  }
  throw new Error("pdf-syntax");
}

/* ---------- document ---------- */
function pdfOpen_(bytes) {
  var u8 = bytes instanceof Uint8Array ? bytes : (function () {
    var a = new Uint8Array(bytes.length);
    for (var i = 0; i < bytes.length; i++) a[i] = bytes[i] & 255;
    return a;
  })();
  var s = pdfBytesToString_(u8);
  if (s.indexOf("%PDF-") === -1) throw new Error("not-a-pdf");
  var doc = { s: s, u8: u8, objs: {}, cache: {} };
  var re = /(\d+)\s+(\d+)\s+obj\b/g, m;
  while ((m = re.exec(s))) {
    var num = parseInt(m[1], 10);
    var pos = re.lastIndex;
    var val;
    try { val = pdfParseValue_(s, pos); } catch (err) { continue; }
    var entry = { v: val.v, stream: null };
    var after = pdfSkipWs_(s, val.pos);
    if (s.substr(after, 6) === "stream") {
      var st = after + 6;
      if (s.charAt(st) === "\r" && s.charAt(st + 1) === "\n") st += 2; else if (s.charAt(st) === "\n" || s.charAt(st) === "\r") st += 1;
      var len = entry.v && typeof entry.v === "object" ? entry.v.Length : null;
      var end = -1;
      if (typeof len === "number" && /^\s*endstream/.test(s.substr(st + len, 16))) end = st + len;
      if (end === -1) {
        end = s.indexOf("endstream", st);
        if (end === -1) end = s.length;
        if (s.charAt(end - 1) === "\n") end--;
        if (s.charAt(end - 1) === "\r") end--;
      }
      entry.stream = { start: st, end: end };
      re.lastIndex = end;
    } else re.lastIndex = Math.max(re.lastIndex, val.pos);
    doc.objs[num] = entry;
  }
  doc.get = function (v) {
    var hops = 0;
    while (v && typeof v === "object" && typeof v.r === "number" && hops++ < 20) {
      var e = doc.objs[v.r];
      v = e ? e.v : null;
    }
    return v;
  };
  doc.entry = function (v) {
    var hops = 0;
    while (v && typeof v === "object" && typeof v.r === "number" && hops++ < 20) {
      var e = doc.objs[v.r];
      if (!e) return null;
      if (!(e.v && typeof e.v === "object" && typeof e.v.r === "number")) return e;
      v = e.v;
    }
    return null;
  };
  doc.decode = function (entry) { return pdfDecodeStream_(doc, entry); };
  if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(s)) throw new Error("encrypted");
  var objstms = [];
  for (var k in doc.objs) if (doc.objs.hasOwnProperty(k)) {
    var o = doc.objs[k];
    if (o.stream && o.v && o.v.Type === "/ObjStm") objstms.push(o);
  }
  objstms.forEach(function (o) {
    var data = pdfBytesToString_(doc.decode(o));
    var n = doc.get(o.v.N), first = doc.get(o.v.First), p = 0, pairs = [];
    for (var i = 0; i < n; i++) {
      var mm = /^\s*(\d+)\s+(\d+)/.exec(data.substr(p, 40));
      if (!mm) break;
      pairs.push([parseInt(mm[1], 10), parseInt(mm[2], 10)]);
      p += mm[0].length;
    }
    pairs.forEach(function (pair) {
      if (doc.objs[pair[0]] && !doc.objs[pair[0]].inStm && doc.objs[pair[0]].stream) return;
      try { doc.objs[pair[0]] = { v: pdfParseValue_(data, first + pair[1]).v, stream: null, inStm: true }; } catch (err) { /* skip a bad object */ }
    });
  });
  return doc;
}

function pdfDecodeStream_(doc, entry) {
  var dict = entry.v || {};
  var data = doc.u8.subarray(entry.stream.start, entry.stream.end);
  var filters = doc.get(dict.Filter);
  var parms = doc.get(dict.DecodeParms) || doc.get(dict.DP);
  if (filters == null) return data;
  if (!(Array.isArray(filters))) { filters = [filters]; parms = [parms]; }
  else if (!(Array.isArray(parms))) parms = filters.map(function () { return null; });
  for (var i = 0; i < filters.length; i++) {
    var f = doc.get(filters[i]);
    var pm = doc.get(parms[i]) || {};
    if (f === "/FlateDecode" || f === "/Fl") {
      data = pdfInflate_(data, 2);
      var pred = doc.get(pm.Predictor);
      if (pred >= 10) data = pdfPngPredictor_(data, doc.get(pm.Columns) || 1, doc.get(pm.Colors) || 1, doc.get(pm.BitsPerComponent) || 8);
      else if (pred > 1) throw new Error("unsupported-predictor");
    } else if (f === "/ASCII85Decode" || f === "/A85") data = pdfAscii85_(pdfBytesToString_(data));
    else if (f === "/ASCIIHexDecode" || f === "/AHx") data = pdfAsciiHex_(pdfBytesToString_(data));
    else throw new Error("unsupported-filter" + f);
  }
  return data;
}

/* ---------- fonts ---------- */
function pdfHexUni_(hex) {
  var out = "";
  for (var i = 0; i + 3 < hex.length + 1; i += 4) out += String.fromCharCode(parseInt(hex.substr(i, 4), 16));
  return out;
}

function pdfParseCMap_(text) {
  var map = {}, m;
  var chars = /beginbfchar([\s\S]*?)endbfchar/g;
  while ((m = chars.exec(text))) {
    var pr = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g, q;
    while ((q = pr.exec(m[1]))) map[parseInt(q[1], 16)] = pdfHexUni_(q[2]);
  }
  var ranges = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = ranges.exec(text))) {
    var rr = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f]*>)/g, t;
    while ((t = rr.exec(m[1]))) {
      var lo = parseInt(t[1], 16), hi = parseInt(t[2], 16);
      if (hi - lo > 65535) continue;
      if (t[3].charAt(0) === "[") {
        var parts = t[3].match(/<([0-9A-Fa-f]*)>/g) || [];
        for (var i = 0; i < parts.length && lo + i <= hi; i++) map[lo + i] = pdfHexUni_(parts[i].slice(1, -1));
      } else {
        var base = pdfHexUni_(t[3].slice(1, -1));
        for (var c = lo; c <= hi; c++) {
          var last = base.charCodeAt(base.length - 1) + (c - lo);
          map[c] = base.slice(0, -1) + String.fromCharCode(last);
        }
      }
    }
  }
  return map;
}

function pdfGlyphChar_(name) {
  if (PDF_GLYPHS_.hasOwnProperty(name)) return PDF_GLYPHS_[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  var u = /^uni([0-9A-Fa-f]{4})$/.exec(name);
  if (u) return String.fromCharCode(parseInt(u[1], 16));
  return "";
}

function pdfCodeToWinAnsi_(code) {
  if (code >= 128 && code < 160) return String.fromCharCode(PDF_CP1252_HI_[code - 128]);
  return String.fromCharCode(code);
}

function pdfLoadFont_(doc, ref) {
  var key = ref && typeof ref === "object" && typeof ref.r === "number" ? "f" + ref.r : null;
  if (key && doc.cache[key]) return doc.cache[key];
  var dict = doc.get(ref) || {};
  var base = String(doc.get(dict.BaseFont) || "").replace(/^\/[A-Z]{6}\+/, "/");
  var font = { bold: /Bold|Black|Heavy|Semibold/i.test(base), twoByte: false, toUni: null, diff: null, widths: null, first: 0, dw: 1000, cidw: null, std: null, bad: false, name: base };
  var sub = doc.get(dict.Subtype);
  if (/Helvetica|Arial/i.test(base)) font.std = font.bold ? PDF_HELVB_ : PDF_HELV_;
  var tu = doc.entry(dict.ToUnicode);
  if (tu && tu.stream) { try { font.toUni = pdfParseCMap_(pdfBytesToString_(doc.decode(tu))); } catch (err) { font.toUni = null; } }
  if (sub === "/Type0") {
    font.twoByte = true;
    var desc = doc.get((doc.get(dict.DescendantFonts) || [])[0]) || {};
    var dw = doc.get(desc.DW);
    font.dw = typeof dw === "number" ? dw : 1000;
    var w = doc.get(desc.W);
    if (Array.isArray(w)) {
      font.cidw = {};
      for (var i = 0; i < w.length;) {
        var c1 = doc.get(w[i]), nx = doc.get(w[i + 1]);
        if (Array.isArray(nx)) { for (var j = 0; j < nx.length; j++) font.cidw[c1 + j] = doc.get(nx[j]); i += 2; }
        else { var wv = doc.get(w[i + 2]); for (var c = c1; c <= nx && c - c1 < 20000; c++) font.cidw[c] = wv; i += 3; }
      }
    }
    if (!font.toUni) font.bad = true;
  } else {
    var wl = doc.get(dict.Widths);
    if (Array.isArray(wl)) { font.widths = wl.map(function (x) { return doc.get(x); }); font.first = doc.get(dict.FirstChar) || 0; }
    var enc = doc.get(dict.Encoding);
    if (enc && typeof enc === "object" && enc.Differences) {
      var diffs = doc.get(enc.Differences) || [], code = 0;
      font.diff = {};
      diffs.forEach(function (d) {
        d = doc.get(d);
        if (typeof d === "number") code = d;
        else if (typeof d === "string") { font.diff[code] = pdfGlyphChar_(d.slice(1)); code++; }
      });
    }
  }
  if (key) doc.cache[key] = font;
  return font;
}

function pdfFontWidth_(font, code) {
  if (font.twoByte) {
    var cw = font.cidw && font.cidw[code];
    return typeof cw === "number" ? cw : font.dw;
  }
  if (font.widths) {
    var w = font.widths[code - font.first];
    if (typeof w === "number") return w;
  }
  if (font.std && code < 256) return font.std[code];
  return 500;
}

function pdfDecodeText_(font, str) {
  var out = [];
  var i;
  if (font.twoByte) {
    for (i = 0; i + 1 < str.length; i += 2) {
      var cc = str.charCodeAt(i) * 256 + str.charCodeAt(i + 1);
      var u = font.toUni && font.toUni[cc];
      out.push({ code: cc, text: u == null ? "\uFFFD" : u, space: false });
    }
    return out;
  }
  for (i = 0; i < str.length; i++) {
    var code = str.charCodeAt(i) & 255;
    var t;
    if (font.toUni && font.toUni[code] != null) t = font.toUni[code];
    else if (font.diff && font.diff[code] != null && font.diff[code] !== "") t = font.diff[code];
    else t = pdfCodeToWinAnsi_(code);
    out.push({ code: code, text: t, space: code === 32 });
  }
  return out;
}

/* ---------- content streams ---------- */
function pdfMul_(m, n) {
  return [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
}

function pdfRunContent_(doc, text, res, ctm, out, depth) {
  var gs = { ctm: ctm, tm: [1, 0, 0, 1, 0, 0], tlm: [1, 0, 0, 1, 0, 0], font: null, fs: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0, render: 0 };
  var stack = [], ops = [], fonts = {}, p = 0, n = text.length, steps = 0;
  var fontRes = doc.get(res && res.Font) || {};
  function getFont(name) {
    if (!fonts[name]) fonts[name] = pdfLoadFont_(doc, fontRes[name]);
    return fonts[name];
  }
  function show(str, kern) {
    var font = gs.font;
    if (!font) return;
    var glyphs = pdfDecodeText_(font, str);
    var tmd = pdfMul_(gs.tm, gs.ctm);
    var sx = Math.sqrt(tmd[0] * tmd[0] + tmd[1] * tmd[1]);
    var adv = 0, txt = "";
    glyphs.forEach(function (g) {
      txt += g.text;
      adv += ((pdfFontWidth_(font, g.code) / 1000) * gs.fs + gs.tc + (g.space ? gs.tw : 0)) * gs.th;
    });
    if (gs.render !== 3 && txt) {
      var y = tmd[5] + gs.rise * Math.sqrt(tmd[2] * tmd[2] + tmd[3] * tmd[3]);
      out.push({ x: tmd[4], y: y, x2: tmd[4] + adv * sx, size: Math.abs(gs.fs) * Math.sqrt(tmd[2] * tmd[2] + tmd[3] * tmd[3]), text: txt, bold: font.bad ? false : font.bold, badFont: font.bad });
    }
    gs.tm = [gs.tm[0], gs.tm[1], gs.tm[2], gs.tm[3], gs.tm[4] + adv * gs.tm[0], gs.tm[5] + adv * gs.tm[1]];
  }
  function strOf(v) { return v && typeof v === "object" && typeof v.s === "string" ? v.s : ""; }
  while (p < n) {
    if (++steps > 400000) throw new Error("content-too-long");
    p = pdfSkipWs_(text, p);
    if (p >= n) break;
    var c = text.charCodeAt(p);
    var v;
    if (c === 47 || c === 40 || c === 91 || (c === 60) || (c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      try { v = pdfParseValue_(text, p, true); } catch (err) { p++; continue; }
      ops.push(v.v);
      p = v.pos;
      continue;
    }
    if (c === 62 || c === 93 || c === 41) { p++; continue; }
    var q = p;
    while (q < n && !pdfIsWs_(text.charCodeAt(q)) && !pdfIsDelim_(text.charCodeAt(q))) q++;
    if (q === p) { p++; continue; }
    var op = text.slice(p, q);
    p = q;
    switch (op) {
      case "q": stack.push({ ctm: gs.ctm.slice() }); break;
      case "Q": if (stack.length) gs.ctm = stack.pop().ctm; break;
      case "cm": if (ops.length >= 6) gs.ctm = pdfMul_(ops.slice(-6), gs.ctm); break;
      case "BT": gs.tm = [1, 0, 0, 1, 0, 0]; gs.tlm = [1, 0, 0, 1, 0, 0]; break;
      case "Tf": gs.font = getFont(String(ops[ops.length - 2]).slice(1)); gs.fs = Number(ops[ops.length - 1]) || 0; break;
      case "Tc": gs.tc = Number(ops[ops.length - 1]) || 0; break;
      case "Tw": gs.tw = Number(ops[ops.length - 1]) || 0; break;
      case "Tz": gs.th = (Number(ops[ops.length - 1]) || 100) / 100; break;
      case "TL": gs.tl = Number(ops[ops.length - 1]) || 0; break;
      case "Ts": gs.rise = Number(ops[ops.length - 1]) || 0; break;
      case "Tr": gs.render = Number(ops[ops.length - 1]) || 0; break;
      case "Td": case "TD": {
        var tx = Number(ops[ops.length - 2]) || 0, ty = Number(ops[ops.length - 1]) || 0;
        if (op === "TD") gs.tl = -ty;
        gs.tlm = pdfMul_([1, 0, 0, 1, tx, ty], gs.tlm);
        gs.tm = gs.tlm.slice();
        break;
      }
      case "Tm": if (ops.length >= 6) { gs.tm = ops.slice(-6).map(Number); gs.tlm = gs.tm.slice(); } break;
      case "T*": gs.tlm = pdfMul_([1, 0, 0, 1, 0, -gs.tl], gs.tlm); gs.tm = gs.tlm.slice(); break;
      case "Tj": show(strOf(ops[ops.length - 1])); break;
      case "'": gs.tlm = pdfMul_([1, 0, 0, 1, 0, -gs.tl], gs.tlm); gs.tm = gs.tlm.slice(); show(strOf(ops[ops.length - 1])); break;
      case "\"": gs.tw = Number(ops[ops.length - 3]) || 0; gs.tc = Number(ops[ops.length - 2]) || 0; gs.tlm = pdfMul_([1, 0, 0, 1, 0, -gs.tl], gs.tlm); gs.tm = gs.tlm.slice(); show(strOf(ops[ops.length - 1])); break;
      case "TJ": {
        var arr = ops[ops.length - 1];
        if (Array.isArray(arr)) {
          var before = out.length;
          arr.forEach(function (el) {
            if (typeof el === "number") {
              var shift = -el / 1000 * gs.fs * gs.th;
              if (el <= -250 && gs.font && !gs.font.bad) show(" ");
              else gs.tm = [gs.tm[0], gs.tm[1], gs.tm[2], gs.tm[3], gs.tm[4] + shift * gs.tm[0], gs.tm[5] + shift * gs.tm[1]];
            } else show(strOf(el));
          });
          // One item per TJ: merge the pieces that were just added.
          if (out.length - before > 1) {
            var pieces = out.splice(before, out.length - before);
            var first = pieces[0];
            first.text = pieces.map(function (x) { return x.text; }).join("");
            first.x2 = pieces[pieces.length - 1].x2;
            out.push(first);
          }
        }
        break;
      }
      case "Do": {
        if (depth >= 4) break;
        var xo = doc.get((doc.get(res && res.XObject) || {})[String(ops[ops.length - 1]).slice(1)]);
        var xe = doc.entry((doc.get(res && res.XObject) || {})[String(ops[ops.length - 1]).slice(1)]);
        if (xe && xe.stream && xo && xo.Subtype === "/Form") {
          var fm = (doc.get(xo.Matrix) || [1, 0, 0, 1, 0, 0]).map(function (x) { return Number(doc.get(x)); });
          pdfRunContent_(doc, pdfBytesToString_(doc.decode(xe)), doc.get(xo.Resources) || res, pdfMul_(fm, gs.ctm), out, depth + 1);
        }
        break;
      }
      case "BI": {
        var idp = text.indexOf("ID", p);
        var eip = idp === -1 ? -1 : text.indexOf("EI", idp + 2);
        while (eip !== -1 && !(pdfIsWs_(text.charCodeAt(eip - 1)) && (eip + 2 >= n || pdfIsWs_(text.charCodeAt(eip + 2))))) eip = text.indexOf("EI", eip + 2);
        p = eip === -1 ? n : eip + 2;
        break;
      }
      default: break;
    }
    ops = [];
  }
}

function pdfPageList_(doc) {
  var rootMatch = null, m, re = /\/Root\s+(\d+)\s+\d+\s+R/g;
  while ((m = re.exec(doc.s))) rootMatch = parseInt(m[1], 10);
  var pages = [];
  function walk(ref, inherited, depth) {
    if (depth > 30) return;
    var node = doc.get(ref);
    if (!node || typeof node !== "object") return;
    var inh = { Resources: node.Resources != null ? node.Resources : inherited.Resources, MediaBox: node.MediaBox != null ? node.MediaBox : inherited.MediaBox };
    var kids = doc.get(node.Kids);
    if (node.Type === "/Pages" || Array.isArray(kids)) (kids || []).forEach(function (k) { walk(k, inh, depth + 1); });
    else pages.push({ node: node, inh: inh });
  }
  var root = rootMatch != null && doc.objs[rootMatch] ? doc.get({ r: rootMatch }) : null;
  if (root && root.Pages) walk(root.Pages, {}, 0);
  if (!pages.length) {
    var nums = Object.keys(doc.objs).map(Number).sort(function (a, b) { return a - b; });
    nums.forEach(function (k) { var o = doc.objs[k].v; if (o && typeof o === "object" && o.Type === "/Page") pages.push({ node: o, inh: { Resources: o.Resources, MediaBox: o.MediaBox } }); });
  }
  return pages;
}

function pdfWidgetItems_(doc, page, out, res) {
  var annots = doc.get(page.node.Annots);
  if (!(Array.isArray(annots))) return;
  annots.forEach(function (ref) {
    var a = doc.get(ref);
    if (!a || a.Subtype !== "/Widget") return;
    var rect = (doc.get(a.Rect) || []).map(function (x) { return Number(doc.get(x)); });
    if (rect.length < 4) return;
    var rx0 = Math.min(rect[0], rect[2]), ry0 = Math.min(rect[1], rect[3]), rx1 = Math.max(rect[0], rect[2]), ry1 = Math.max(rect[1], rect[3]);
    var ap = doc.get(a.AP), nref = ap && ap.N, ne = doc.entry(nref), done = false;
    if (ne && !ne.stream) { var states = doc.get(nref) || {}; var st = doc.get(a.AS); nref = states[String(st || "").slice(1)]; ne = doc.entry(nref); }
    if (ne && ne.stream) {
      var form = ne.v;
      var bbox = (doc.get(form.BBox) || [0, 0, rx1 - rx0, ry1 - ry0]).map(function (x) { return Number(doc.get(x)); });
      var mx = (doc.get(form.Matrix) || [1, 0, 0, 1, 0, 0]).map(function (x) { return Number(doc.get(x)); });
      var xs = [], ys = [];
      [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]]].forEach(function (pt) {
        xs.push(pt[0] * mx[0] + pt[1] * mx[2] + mx[4]);
        ys.push(pt[0] * mx[1] + pt[1] * mx[3] + mx[5]);
      });
      var bx0 = Math.min.apply(null, xs), bx1 = Math.max.apply(null, xs), by0 = Math.min.apply(null, ys), by1 = Math.max.apply(null, ys);
      var sx = bx1 - bx0 ? (rx1 - rx0) / (bx1 - bx0) : 1, sy = by1 - by0 ? (ry1 - ry0) / (by1 - by0) : 1;
      var A = [sx, 0, 0, sy, rx0 - bx0 * sx, ry0 - by0 * sy];
      var before = out.length;
      try { pdfRunContent_(doc, pdfBytesToString_(doc.decode(ne)), doc.get(form.Resources) || res, pdfMul_(mx, A), out, 1); } catch (err) { out.length = before; }
      done = out.length > before;
    }
    if (!done) {
      var v = doc.get(a.V);
      var txt = v && typeof v === "object" && typeof v.s === "string" ? v.s : "";
      if (txt) {
        if (txt.indexOf("\u00FE\u00FF") === 0) { var u = ""; for (var i = 2; i + 1 < txt.length; i += 2) u += String.fromCharCode(txt.charCodeAt(i) * 256 + txt.charCodeAt(i + 1)); txt = u; }
        var lines = txt.split(/\r\n|\r|\n/);
        lines.forEach(function (line, k) { if (line) out.push({ x: rx0 + 2, y: ry1 - 12 - k * 12, x2: rx0 + 2 + line.length * 5, size: 10, text: line, bold: false }); });
      }
    }
  });
}

function pdfTextExtract(bytes) {
  try {
    var doc = pdfOpen_(bytes);
    var pages = pdfPageList_(doc);
    if (!pages.length) return { ok: false, reason: "no-pages" };
    var result = [];
    pages.forEach(function (page) {
      var res = doc.get(page.inh.Resources) || {};
      var contents = doc.get(page.node.Contents);
      var list = Array.isArray(contents) ? contents : (contents == null ? [] : [page.node.Contents]);
      var texts = [];
      list.forEach(function (ref) {
        var e = doc.entry(ref);
        if (e && e.stream) texts.push(pdfBytesToString_(doc.decode(e)));
      });
      var items = [];
      pdfRunContent_(doc, texts.join("\n"), res, [1, 0, 0, 1, 0, 0], items, 0);
      pdfWidgetItems_(doc, page, items, res);
      result.push({ items: items });
    });
    return { ok: true, pages: result };
  } catch (err) {
    return { ok: false, reason: String((err && err.message) || err).slice(0, 80) };
  }
}

/** Group items into lines top to bottom, each line left to right. Items within 'tol' points of height share a line. */
function pdfLines_(items, tol) {
  var t = tol || 2.5;
  var sorted = items.slice().sort(function (a, b) { return b.y - a.y || a.x - b.x; });
  var lines = [];
  sorted.forEach(function (it) {
    var line = lines.length ? lines[lines.length - 1] : null;
    if (line && Math.abs(line.y - it.y) <= t) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  });
  lines.forEach(function (l) { l.items.sort(function (a, b) { return a.x - b.x; }); });
  return lines;
}
