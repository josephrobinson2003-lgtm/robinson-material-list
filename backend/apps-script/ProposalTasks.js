// ProposalTasks.js - tasks-only view of a proposal PDF (no prices, ever).
// Pure functions. Depends on PdfText.js (pdfTextExtract, pdfLines_).
// Contract: proposalTasksFromPdf_(bytes, fileName) returns
//   { ok: true, number, title, address, tasks: [{ n, title, text }] }  or  { ok: false, reason }
// FAIL CLOSED: any doubt returns ok:false. The caller must never fall back to the priced PDF.

var PT_BULLET_ = /^[\u007f\u2022\u00b7\u25cf\u25aa\u25a0\u2043\u2219]+\s*/;
var PT_ABBR_ = /(?:^|\s)(?:St|Ave|Dr|Rd|Ct|Ln|Blvd|Pl|Pkwy|Hwy|Mr|Mrs|Ms|Jr|Sr|No|Nos|vs|approx|apx|ft|in|min|max|etc|e\.g|i\.e|Inc|LLC|Co|Corp|Mt|Ft|Apt|Ste|Bldg|Fl|incl|qty|ea|dia|amp|amps|Misc|Dept|Div)\.$/i;
// A sentence that carries money, pricing terms or payment terms is removed whole.
var PT_MONEY_RE_ = /\$|\bdollars?\b|\d\s*\/\s*100\b|\bcents?\b|\b\d{1,3}(?:,\d{3})*\.\d{2}\b/i;
var PT_TERMS_RE_ = /\b(?:hourly\s+rate|labor\s+rate|per\s+hour|\/\s*hr|mark-?up|sales\s+tax|subtotal|sub-total|grand\s+total|deposit|down\s+payment|progress\s+payment|payments?|net\s*30|included\s+in\s+the\s+total|total\s+(?:price|cost|amount|bid)|billed|billing|invoic\w*|pays|price[ds]?|pricing|costs?|charges?|pay\s+for|retainage|lump\s+sum|unit\s+price|price\s+list|TBD)\b|^\s*(?:labor|materials?)\s*:|\b\d+(?:\.\d+)?\s*%|\bpercent\b/i;
var PT_NUMWORD_ = "(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)";
// "Fifteen thousand five hundred", "Three hundred fifty": an amount written out in words
var PT_WORDAMOUNT_RE_ = new RegExp("\\b" + PT_NUMWORD_ + "(?:[\\s-]+" + PT_NUMWORD_ + ")*[\\s-]+thousand\\b|\\b" + PT_NUMWORD_ + "[\\s-]+hundred[\\s-]+(?:and[\\s-]+)?" + PT_NUMWORD_ + "\\b|\\bhundred[\\s-]*(?:[-_]{4,}|$)", "i");
var PT_LEAK_RE_ = /\$|dollar|\d\s*\/\s*100\b|\b\d{1,3}(?:,\d{3})+(?:\.\d{2})?\b(?!\s*(?:sq|square|ft|feet|foot|watts?|w\b|btu|va\b|cfm|lumens?|amps?|volts?))|\b\d+\.00\b/i;

function ptLeaks_(text) { return PT_LEAK_RE_.test(text) || PT_WORDAMOUNT_RE_.test(text); }

function ptClean_(s) {
  return String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").replace(/\u007f/g, " ").replace(/[\u00a0\u2007\u202f]/g, " ").replace(/\s+/g, " ").trim();
}

function ptSplitSentences_(text) {
  var out = [], start = 0, n = text.length;
  for (var i = 0; i < n; i++) {
    var c = text.charAt(i);
    if (c !== "." && c !== "!" && c !== "?") continue;
    var j = i + 1;
    while (j < n && /[.!?]/.test(text.charAt(j))) j++;
    while (j < n && /["')\u201d\u2019\]]/.test(text.charAt(j))) j++;
    if (j < n && !/\s/.test(text.charAt(j))) { i = j - 1; continue; }   // "100.00", "3.5", "a.m."
    var k = j;
    while (k < n && /\s/.test(text.charAt(k))) k++;
    var head = text.slice(start, j).replace(/\s+$/, "");
    var nextCh = text.charAt(k);
    var abbr = PT_ABBR_.test(head) || /(?:^|\s)[A-Z]\.$/.test(head);
    if (k < n && (abbr || /[a-z]/.test(nextCh))) { i = j - 1; continue; }
    out.push(head);
    start = k;
    i = k - 1;
  }
  if (start < n) {
    var tail = text.slice(start).replace(/\s+$/, "");
    if (tail) out.push(tail);
  }
  return out;
}

// Dollar figures are cut out of a sentence; a sentence that still smells of money
// (words, cents, bare amounts) or that talks pricing / payment terms is removed whole.
function ptStripDollars_(s) {
  var t = s;
  t = t.replace(/\s*\([^()]*\$[^()]*\)/g, "");
  t = t.replace(/\s*(?:,|;|\u2014|\u2013)?\s*(?:(?:at|for|@|plus|=|\+|add|adds|adding|is|are)\s+)?\+?\$\s?[\d,]+(?:\.\d+)?(?:\s*(?:each|ea\.?|per\s+[a-z]+|total|\/\s*[a-z]+))?/gi, "");
  return t;
}

// "Article 110.26" or "NEC 230.24(B)" is a code reference, not an amount: hide its dot while the money checks run.
function ptHideRefs_(s) {
  return s.replace(/\b(Articles?|Sections?|Rules?|Table|NEC|NFPA\s*70|CFR)\s*#?\s*(\d{2,4})\.(\d{1,3})/gi, function (m, a, b, c) { return a + " " + b + "\u2024" + c; });
}
function ptShowRefs_(s) { return s.replace(/\u2024/g, "."); }

function ptSanitize_(text) {
  var t = ptHideRefs_(ptClean_(text));
  if (!t) return "";
  var keep = [];
  ptSplitSentences_(t).forEach(function (s) {
    if (PT_TERMS_RE_.test(s) || PT_WORDAMOUNT_RE_.test(s)) return;
    if (PT_MONEY_RE_.test(s)) {
      s = ptStripDollars_(s);
      if (PT_MONEY_RE_.test(s) || PT_TERMS_RE_.test(s)) return;
      s = s.replace(/\s+([,.;:)])/g, "$1").replace(/[\s,;:]+([.!?])/g, "$1").replace(/\s+/g, " ").trim();
      if (!/[A-Za-z]{3}/.test(s)) return;
    }
    keep.push(s);
  });
  var out = ptShowRefs_(keep.join(" ")).replace(/\(\s*\)/g, "").replace(/\s+([,.;:)])/g, "$1").replace(/\s+/g, " ").trim();
  if (/^[\s,.;:\-\u2013\u2014()]*$/.test(out)) return "";
  return out;
}

function ptTitleClean_(s) {
  var t = ptClean_(s).replace(PT_BULLET_, "").replace(/^\(?\d{1,2}[.)]\s+/, "").replace(/^[-–—]\s*/, "").replace(/[\s:;,.\-–—]+$/, "");
  if (PT_MONEY_RE_.test(t) || PT_TERMS_RE_.test(t)) return "";
  return t;
}

function ptItemText_(items) {
  var s = "", prev = null;
  items.forEach(function (it) {
    var t = String(it.text == null ? "" : it.text);
    if (prev && !/\s$/.test(s) && !/^\s/.test(t)) {
      var newLine = (it.y !== undefined && prev.y !== undefined) ? Math.abs(it.y - prev.y) > 2 : it.x <= prev.x;
      if (newLine) {
        // a new line: join a hyphenated word break, otherwise add a space
        if (!(/[A-Za-z]-$/.test(s) && /^[a-z]/.test(t))) s += " ";
      } else if (it.x - prev.x2 > 2.2) s += " ";
    }
    s += t;
    prev = it;
  });
  return s;
}

function ptLineText_(line) { return ptClean_(ptItemText_(line.items)); }

function ptIsMoneyItem_(it) { return /\$|\b\d\s*\/\s*100\b|\bdollars?\b/i.test(it.text); }

// A price row: some item on the line is nothing but an amount (or the amount spelled out), as in "Panel ... $2,575.00".
function ptIsPriceRow_(ln) {
  return ln.items.some(function (it) {
    var t = ptClean_(it.text);
    return /^\+?\$\s?[\d,]+(?:\.\d+)?$/.test(t) || /^\$?\s?\[?TBD\]?$/i.test(t) && /\$/.test(t) || /\b\d\s*\/\s*100\s+dollars?\b/i.test(t) || /^dollars\.?$/i.test(t);
  });
}

function ptNumberFrom_(fileName, lines) {
  var m = /\b(JR\d{4,6}|PN\d{3,5})\b/i.exec(String(fileName || ""));
  if (m) return m[1].toUpperCase();
  for (var i = 0; i < lines.length && i < 40; i++) {
    m = /\b(JR\d{4,6}|PN\d{3,5})\b/i.exec(ptLineText_(lines[i]));
    if (m) return m[1].toUpperCase();
  }
  return "";
}

function ptAddress_(lines) {
  for (var i = 0; i < lines.length && i < 40; i++) {
    var its = lines[i].items;
    for (var j = 0; j < its.length - 1; j++) {
      if (/^Address\s*$/i.test(its[j].text) && its[j].bold) {
        var v = ptClean_(its[j + 1].text);
        if (v && !PT_MONEY_RE_.test(v)) return v;
      }
    }
  }
  for (var k = 0; k < lines.length && k < 40; k++) {
    var jl = lines[k].items.filter(function (it) { return /^Job Location$/i.test(ptClean_(it.text)); })[0];
    if (jl && lines[k + 1]) {
      var c = lines[k + 1].items.filter(function (it) { return it.x >= jl.x - 6; });
      var v2 = ptClean_(ptItemText_(c));
      if (v2 && !PT_MONEY_RE_.test(v2)) return v2;
    }
  }
  return "";
}

function ptDocTitle_(lines) {
  for (var i = 0; i < lines.length && i < 6; i++) {
    if (/BID PROPOSAL/i.test(ptLineText_(lines[i])) && lines[i + 1]) {
      var t = ptClean_(ptItemText_(lines[i + 1].items));
      t = ptTitleClean_(t.replace(/\s*[·|]\s*Revised.*$/i, ""));
      if (t && t.length <= 160) return t;
    }
  }
  return "";
}

function ptIsHeading_(line) {
  var its = line.items.filter(function (it) { return ptClean_(it.text) !== ""; });
  if (!its.length || !its[0].bold) return false;
  var t = ptLineText_(line).replace(/\([^)]*\)/g, "").replace(/\u007f/g, "").trim();
  if (!/[A-Z]{3}/.test(t)) return false;
  return /^[A-Z0-9 &'\/,.\-\u2013\u2014:\u00b7]{4,70}$/.test(t);
}

function ptDropNoise_(lines) {
  var out = [];
  lines.forEach(function (l) {
    var t = ptLineText_(l);
    if (!t) return;
    if (/·\s*Page\s+\d+\s*$/i.test(t)) return;
    if (/Licensed electrical contractor/i.test(t)) return;
    if (/Proposal only until accepted/i.test(t)) return;
    // the contract sum written out and padded with dashes: it ends the task list and is never shown
    if (/[-_]{8,}/.test(t)) { out.push({ y: l.y, items: [], end: true }); return; }
    out.push(l);
  });
  return out;
}

function ptIsTerminal_(ln) {
  if (ln.end) return true;
  return /^(Joe Robinson|We propose|Payments? |Respectfully|Acceptance of Proposal|Signature)/i.test(ptLineText_(ln));
}

// ---- strategy A: bold "SCOPE OF WORK" heading followed by bullets / numbered bold lead-ins
function ptIsBulletLine_(ln) {
  var first = ln.items[0];
  if (/^\s*\u007f/.test(first.text)) return true;
  if (first.x < 60 && /^\s*[\u2022\u00b7]\s*$/.test(first.text)) return true;
  return first.x < 60 && /^\s*\d{1,2}[.)]\s*$/.test(first.text);
}

function ptScopeTasks_(lines, allowBulletless) {
  var start = -1;
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].items[0].bold && /^\s*SCOPE OF WORK\b/i.test(ptLineText_(lines[i]))) { start = i; break; }
  }
  if (start < 0) return null;
  var region = [];
  for (var j = start + 1; j < lines.length; j++) {
    var ln = lines[j];
    if (ln.end || ptIsTerminal_(ln)) break;
    if (ptIsHeading_(ln)) break;
    if (ptIsPriceRow_(ln)) break;
    region.push(ln);
  }
  if (!region.length) return null;
  var bulleted = region.some(ptIsBulletLine_);
  if (!bulleted && !allowBulletless) return null;
  var groups = [], cur = null;
  if (bulleted) {
    var textX = 1e9;
    region.forEach(function (bl) {
      if (!ptIsBulletLine_(bl)) return;
      var rem = bl.items.filter(function (it) { return ptClean_(String(it.text).replace(PT_BULLET_, "").replace(/^\s*\d{1,2}[.)]\s*/, "")) !== ""; });
      if (rem.length && rem[0].x < textX) textX = rem[0].x;
    });
    for (var k = 0; k < region.length; k++) {
      var l = region[k], its = l.items, first = its[0];
      if (ptIsBulletLine_(l)) {
        var rest = its.slice();
        var f0 = String(rest[0].text).replace(PT_BULLET_, "").replace(/^\s*\d{1,2}[.)]\s*/, "");
        if (ptClean_(f0) === "") rest = rest.slice(1); else rest[0] = Object.assign({}, rest[0], { text: f0 });
        cur = []; groups.push(cur);
        rest.forEach(function (it) { cur.push(it); });
        continue;
      }
      if (!cur) continue;
      if (first.x < textX - 6) break;
      its.forEach(function (it) { cur.push(it); });
    }
  } else {
    // no bullet glyphs: a new task starts after a sentence end, and where the line gap grows
    var gaps = [];
    for (var g = 1; g < region.length; g++) gaps.push(region[g - 1].y - region[g].y);
    var minGap = gaps.length ? Math.min.apply(null, gaps) : 0;
    var maxGap = gaps.length ? Math.max.apply(null, gaps) : 0;
    var uniform = (maxGap - minGap) <= 0.6;
    cur = [];
    groups.push(cur);
    for (var m = 0; m < region.length; m++) {
      if (m > 0) {
        var prevText = ptLineText_(region[m - 1]);
        var ends = /[.!?]["')\u201d]?$/.test(prevText);
        var gap = region[m - 1].y - region[m].y;
        var isNew = uniform ? ends : (gap > minGap + 0.6 && ends);
        if (isNew) { cur = []; groups.push(cur); }
      }
      region[m].items.forEach(function (it) { cur.push(it); });
    }
  }
  return groups.map(function (all) {
    var title = "", k2 = 0;
    while (k2 < all.length && ptClean_(all[k2].text) === "") k2++;
    var tb = [];
    while (k2 < all.length && all[k2].bold) { tb.push(all[k2]); k2++; }
    var body = ptClean_(ptItemText_(all.slice(k2)));
    if (tb.length) title = ptClean_(ptItemText_(tb));
    if (title && body === "" && title.length > 90) { body = title; title = ""; }
    return { title: ptTitleClean_(title), text: ptSanitize_(body) };
  });
}

// ---- strategy B: itemized table  (# | ITEM | PRICE) with price + amount-in-words columns
function ptTableTasks_(lines) {
  var h = -1;
  for (var i = 0; i < lines.length; i++) {
    var its = lines[i].items;
    var hasHash = its.some(function (it) { return it.bold && /^#$/.test(ptClean_(it.text)); });
    var hasItem = its.some(function (it) { return it.bold && /\b(ITEM|DESCRIPTION|TASK|SCOPE)\b/i.test(it.text); });
    var hasPrice = its.some(function (it) { return it.bold && /PRICE|AMOUNT|COST/i.test(it.text); });
    if (hasHash && hasItem && hasPrice) { h = i; break; }
  }
  if (h < 0) return null;
  var descX = null;
  lines[h].items.forEach(function (it) { if (it.bold && /ITEM|DESCRIPTION|TASK|SCOPE/i.test(it.text) && descX === null) descX = it.x; });
  var body = [], priceR = 0;
  for (var j = h + 1; j < lines.length; j++) {
    var ln = lines[j];
    if (ln.end) break;
    var t = ptLineText_(ln);
    if (/^(TOTAL|BASE TOTAL|SUBTOTAL|OPTIONAL|OPTION|ALTERNATE|ADD)\b/i.test(t) || /^TOTAL\b/i.test(t) || /^OPTIONAL ADDS/i.test(t)) break;
    if (ptIsHeading_(ln) && body.length) break;
    body.push(ln);
    ln.items.forEach(function (it) { if (it.bold && /^\s*\$\s*[\d,]+(?:\.\d{2})?\s*$/.test(it.text) && it.x2 > priceR) priceR = it.x2; });
  }
  if (!priceR) return null;
  var boundary = 1e9;
  body.forEach(function (ln) {
    ln.items.forEach(function (it) {
      var tt = ptClean_(it.text);
      if (it.x2 >= priceR - 3 && (ptIsMoneyItem_(it) || /^dollars\.?$/i.test(tt)) && it.x < boundary) boundary = it.x;
    });
  });
  var rows = [], cur = null;
  body.forEach(function (ln) {
    var its = ln.items.filter(function (it) {
      return it.x < boundary - 1 && it.x >= (descX === null ? 0 : descX - 4) && !/^dollars\.?$/i.test(ptClean_(it.text));
    });
    if (!its.length) return;
    var starts = its[0].bold && Math.abs(its[0].x - descX) <= 4;
    if (starts || !cur) { cur = { items: [] }; rows.push(cur); }
    its.forEach(function (it) { cur.items.push(it); });
  });
  return rows.map(function (r) {
    var all = r.items, k = 0, tb = [];
    while (k < all.length && ptClean_(all[k].text) === "") k++;
    while (k < all.length && all[k].bold) { tb.push(all[k]); k++; }
    return { title: ptTitleClean_(ptItemText_(tb)), text: ptSanitize_(ptItemText_(all.slice(k))) };
  });
}

// ---- strategy C: numbered rows "1.  description ....  $price"
function ptNumberedTasks_(lines) {
  var start = -1;
  for (var i = 0; i < lines.length; i++) {
    if (/We hereby submit specifications/i.test(ptLineText_(lines[i]))) { start = i; break; }
  }
  if (start < 0) return null;
  var tasks = [], cur = null;
  for (var j = start + 1; j < lines.length; j++) {
    var ln = lines[j];
    if (ln.end) break;
    var t = ptLineText_(ln);
    if (/^(Revised\s+)?Total\b/i.test(t) || /^We propose hereby/i.test(t)) break;
    var its = ln.items.filter(function (it) { return !/\$/.test(it.text) && !/^\s*\[?TBD\]?\s*$/i.test(it.text); });
    if (!its.length) continue;
    var first = its[0];
    if (first.x < 62 && /^\s*\d{1,2}[.)]\s*$/.test(first.text)) {
      cur = { items: its.slice(1) }; tasks.push(cur); continue;
    }
    if (!cur) continue;
    if (ln.items.every(function (it) { return it.bold; })) { cur = null; continue; }
    its.forEach(function (it) { cur.items.push(it); });
  }
  return tasks.map(function (r) { return { title: "", text: ptSanitize_(ptItemText_(r.items)) }; });
}

// ---- strategy D: old PN form, one "- task" per line, with bold group headings between them
function ptDashTasks_(lines) {
  var tasks = [], cur = null, started = false, heading = "";
  for (var j = 0; j < lines.length; j++) {
    var ln = lines[j];
    if (ln.end) { if (started) break; continue; }
    var t = ptLineText_(ln);
    var first = ln.items[0];
    var isDash = first.x < 42 && (/^\s*[-–]/.test(first.text) || /^[-–]\s*\S/.test(t));
    if (started && ptIsTerminal_(ln)) break;
    if (isDash) {
      started = true;
      cur = { title: heading, items: ln.items.slice() };
      cur.items[0] = Object.assign({}, cur.items[0], { text: String(cur.items[0].text).replace(/^\s*[-–]+\s*/, "") });
      tasks.push(cur);
      continue;
    }
    if (!started) continue;
    var allBold = ln.items.every(function (it) { return it.bold || ptClean_(it.text) === ""; });
    if (allBold && t.length <= 60 && !/[.;]$/.test(t)) { heading = ptTitleClean_(t); cur = null; continue; }
    if (cur && first.x < 60) ln.items.forEach(function (it) { cur.items.push(it); });
  }
  if (!tasks.length) return null;
  return tasks.map(function (r) { return { title: r.title || "", text: ptSanitize_(ptItemText_(r.items)) }; });
}

function proposalTasksFromPdf_(bytes, fileName) {
  var ex;
  var nameNo = (/\b(JR\d{4,6}|PN\d{3,5})\b/i.exec(String(fileName || "")) || [""])[0].toUpperCase();
  try { ex = pdfTextExtract(bytes); } catch (e) { return { ok: false, reason: "parse-error", number: nameNo }; }
  if (!ex || !ex.ok) return { ok: false, reason: (ex && ex.reason) || "parse-error", number: nameNo };
  var lines = [];
  ex.pages.forEach(function (p) {
    pdfLines_(p.items, 2.5).forEach(function (l) { lines.push(l); });
  });
  lines = ptDropNoise_(lines);
  if (lines.length < 3) return { ok: false, reason: "no-text", number: nameNo };
  var tasks = null, strategy = "";
  var order = [["scope", function (l) { return ptScopeTasks_(l, false); }], ["table", ptTableTasks_], ["numbered", ptNumberedTasks_], ["dash", ptDashTasks_], ["scope", function (l) { return ptScopeTasks_(l, true); }]];
  for (var s = 0; s < order.length && !tasks; s++) {
    var r;
    try { r = order[s][1](lines); } catch (e2) { r = null; }
    if (r) {
      r = r.filter(function (t) { return (t.title || t.text); });
      if (r.length) { tasks = r; strategy = order[s][0]; }
    }
  }
  if (!tasks) return { ok: false, reason: "no-task-list", number: nameNo };
  var out = {
    ok: true,
    strategy: strategy,
    number: ptNumberFrom_(fileName, lines),
    title: ptDocTitle_(lines),
    address: ptAddress_(lines),
    tasks: tasks.map(function (t, i) { return { n: i + 1, title: t.title || "", text: t.text || "" }; })
  };
  // Fail closed: nothing that looks like money may remain anywhere in the output.
  var blob = JSON.stringify(out);
  if (ptLeaks_(blob.replace(/"strategy":"[a-z]+"/, ""))) return { ok: false, reason: "price-detected", number: nameNo };
  return out;
}
