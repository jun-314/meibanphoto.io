// 文字認識結果から銘板の項目を抽出し、値と単位を整える
import { FIELDS, SKIP_LABELS, TYPES, expectedFields } from "./fields.js";
import { charsToText, unionBBox, isLowChar, isCJK } from "./text.js";

// ---------- 和暦 ----------
export function toWareki(y, m) {
  const era = (name, n) => `${name}${n === 1 ? "元" : n}年`;
  if (m == null) {
    if (y === 2019) return "平成31年／令和元年";
    if (y === 1989) return "昭和64年／平成元年";
  } else if (y === 1989 && m === 1) return "昭和64年／平成元年1月";
  const mm = m != null ? `${m}月` : "";
  if (y > 2019 || (y === 2019 && m >= 5)) return era("令和", y - 2018) + mm;
  if (y > 1989 || (y === 1989 && m >= 2)) return era("平成", y - 1988) + mm;
  if (y >= 1926) return era("昭和", y - 1925) + mm;
  return null;
}
const ERA_BASE = { 令和: 2018, R: 2018, 平成: 1988, H: 1988, 昭和: 1925, S: 1925 };

function fmtDate(y, m) {
  const w = toWareki(y, m);
  const west = m != null ? `${y}年${m}月` : `${y}年`;
  return w ? `${west}（${w}）` : west;
}

/** 製造年月の解析。strict=true ではラベル無しでも日付と分かる形だけ */
export function parseDate(t, strict = false) {
  let m;
  // 和暦（令和5年10月、H27.3、平成元年）
  if ((m = /(令和|平成|昭和|(?<![A-Za-z])[RHS])\s*(元|\d{1,2})\s*(?:年|\.|-|\/)\s*(?:(\d{1,2})\s*月?)?/.exec(t))) {
    const n = m[2] === "元" ? 1 : +m[2];
    const y = ERA_BASE[m[1]] + n;
    const mo = m[3] != null ? +m[3] : null;
    if (n >= 1 && n <= 64 && (mo == null || (mo >= 1 && mo <= 12)) && (m[1].length > 1 || m[3] != null))
      return { value: fmtDate(y, mo), s: m.index, e: m.index + m[0].length };
  }
  // 西暦 年月（2015年3月, 2015.03, 2015-3, 2015/03）
  if ((m = /((?:19|20)\d{2})\s*(年|\.|-|\/)\s*(\d{1,2})(?!\d)\s*月?/.exec(t))) {
    const mo = +m[3];
    if (mo >= 1 && mo <= 12 && (!strict || m[2] === "年")) return { value: fmtDate(+m[1], mo), s: m.index, e: m.index + m[0].length };
  }
  // 月/年（03/2015）
  if (!strict && (m = /(?<!\d)(\d{1,2})\s*[\/.\-]\s*((?:19|20)\d{2})(?!\d)/.exec(t))) {
    const mo = +m[1];
    if (mo >= 1 && mo <= 12) return { value: fmtDate(+m[2], mo), s: m.index, e: m.index + m[0].length };
  }
  // 201503
  if (!strict && (m = /(?<!\d)((?:19|20)\d{2})(0[1-9]|1[0-2])(?!\d)/.exec(t))) {
    return { value: fmtDate(+m[1], +m[2]), s: m.index, e: m.index + m[0].length };
  }
  // 年のみ
  if ((m = /(?<!\d)((?:19|20)\d{2})(?!\d)\s*(年)?/.exec(t)) && (!strict || m[2])) {
    return { value: fmtDate(+m[1], null), s: m.index, e: m.index + m[0].length };
  }
  return null;
}

// ---------- 値の形式ごとの解析 ----------
const clean = (s) => s.replace(/\s+/g, "");
const lead = /^[\s:：=＝\-・.]*/;

function leadingNumber(t) {
  const m = /^([\s:：=\-]*)(\d+(?:\.\d+)?)(?![\d.])/.exec(t);
  return m ? { n: m[2], s: m[1].length, e: m[0].length } : null;
}

const UNIT_V = (u) => (/^k/i.test(u) ? "kV" : "V");
const UNIT_A = (u) => (/^k/i.test(u) ? "kA" : /^m/i.test(u) ? "mA" : "A");

export const PARSERS = {
  voltage(t, labeled) {
    const m = /((?:AC|DC)\s*)?([FR]?\d+(?:\.\d+)?(?:\s*[-\/~]\s*[FR]?\d+(?:\.\d+)?)*)\s*(kV|V)(?![a-zA-Z])(\s*(?:AC|DC)(?![a-zA-Z]))?/i.exec(t);
    if (m) {
      const pre = (m[1] || m[4] || "").trim().toUpperCase();
      return { value: `${pre}${clean(m[2])}${UNIT_V(m[3])}`, s: m.index, e: m.index + m[0].length };
    }
    if (labeled) {
      const n = leadingNumber(t);
      if (n && +n.n >= 100) return { value: `${n.n}V`, s: n.s, e: n.e, implied: true };
    }
    return null;
  },
  current(t, labeled) {
    const m = /(\d+(?:\.\d+)?(?:\s*[-\/]\s*\d+(?:\.\d+)?)*)\s*(kA|mA|A)(?![a-zA-Z])/i.exec(t);
    if (m) return { value: `${clean(m[1])}${UNIT_A(m[2])}`, s: m.index, e: m.index + m[0].length };
    if (labeled) {
      const n = leadingNumber(t);
      if (n) return { value: `${n.n}A`, s: n.s, e: n.e, implied: true };
    }
    return null;
  },
  capacity(t) {
    const m = /(\d+(?:[.,]\d+)?)\s*(MVA|kvar|kVA|VA|var)(?![a-zA-Z])/i.exec(t);
    if (!m) return null;
    const u = m[2].toLowerCase();
    const unit = u === "mva" ? "MVA" : u === "kva" ? "kVA" : u === "kvar" ? "kvar" : u === "va" ? "VA" : "var";
    return { value: `${m[1].replace(/,(?=\d{3}\b)/, "")}${unit}`, s: m.index, e: m.index + m[0].length };
  },
  freq(t, labeled) {
    let m = /(?<!\d)(50|60)(?:\s*[\/・,]\s*(50|60))?\s*Hz/i.exec(t);
    if (m) return { value: m[2] ? `${m[1]}/${m[2]}Hz` : `${m[1]}Hz`, s: m.index, e: m.index + m[0].length };
    if (labeled && (m = /^([\s:：=\-]*)(50|60)(?!\d)/.exec(t))) return { value: `${m[2]}Hz`, s: m[1].length, e: m[0].length, implied: true };
    return null;
  },
  phase(t, labeled) {
    let m = /(三相|3\s*相|3\s*[φΦ]|3\s*PH(?:ASE)?\b|単相|1\s*相|1\s*[φΦ]|1\s*PH(?:ASE)?\b)/i.exec(t);
    if (m) return { value: /^(三|3)/.test(m[1]) ? "3相" : "単相", s: m.index, e: m.index + m[0].length };
    if (labeled && (m = /^([\s:：=\-]*)([13])(?!\d)/.exec(t))) return { value: m[2] === "3" ? "3相" : "単相", s: m[1].length, e: m[0].length };
    return null;
  },
  percent(t, labeled) {
    const m = /(\d+(?:\.\d+)?)\s*%/.exec(t);
    if (m) return { value: `${m[1]}%`, s: m.index, e: m.index + m[0].length };
    if (labeled) {
      const n = leadingNumber(t);
      if (n && +n.n < 100) return { value: `${n.n}%`, s: n.s, e: n.e, implied: true };
    }
    return null;
  },
  connection(t, labeled) {
    // Δ は A と読まれやすい（長さは変えない）
    t = t.replace(/(?<![A-Za-z])A(?=\s*-\s*[YΔ])|(?<=[YΔ]\s*-\s*)A(?![A-Za-z])/g, "Δ");
    const m = /(Y\s*-\s*Δ|Δ\s*-\s*Y|Δ\s*-\s*Δ|Y\s*-\s*Y|V\s*-\s*V|Dyn\s*\d{1,2}|Dy\s*\d{1,2}|Yd\s*\d{1,2}|Yyn?\s*\d{1,2}|Dd\s*\d{1,2}|Yzn?\s*\d{1,2})/.exec(t)
      || (labeled ? /(YΔ|ΔY|ΔΔ|YY|VV|Δ|Y|V結線|スター|デルタ)/.exec(t) : null);
    if (m) return { value: clean(m[1]), s: m.index, e: m.index + m[0].length };
    return null;
  },
  volume(t) {
    const m = /(\d+(?:[.,]\d+)?)\s*(L|l|リットル)(?![a-zA-Z])/.exec(t);
    if (!m) return null;
    return { value: `${m[1].replace(/,(?=\d{3}\b)/, "")}L`, s: m.index, e: m.index + m[0].length };
  },
  mass(t) {
    const m = /(\d+(?:[.,]\d+)?)\s*(kg|t)(?![a-zA-Z])/i.exec(t);
    if (!m) return null;
    const n = m[1].replace(/,(?=\d{3}\b)/, "");
    return { value: m[2].toLowerCase() === "t" ? `${n}t` : `${n}kg`, s: m.index, e: m.index + m[0].length };
  },
  ratio(t, labeled) {
    const m = /(\d+(?:\.\d+)?\s*(?:kV|V|A)?\s*\/\s*\d+(?:\.\d+)?\s*(?:kV|V|A)?(?:\s*\/\s*\d+(?:\.\d+)?\s*(?:kV|V|A)?)?)/.exec(t);
    if (!m) return null;
    if (!labeled && !/(V|A)/.test(m[1])) return null;
    return { value: clean(m[1]), s: m.index, e: m.index + m[0].length };
  },
  class(t) {
    const m = /(?<![\d.])(\d(?:\.\d)?)\s*(級|PS|P|T)?(?![\d.])/i.exec(t);
    if (!m) return null;
    const suf = m[2] ? (m[2] === "級" ? "級" : m[2].toUpperCase()) : "級";
    return { value: `${m[1]}${suf}`, s: m.index, e: m.index + m[0].length };
  },
  va(t, labeled) {
    const m = /(\d+(?:\.\d+)?)\s*VA(?![a-zA-Z])/i.exec(t);
    if (m) return { value: `${m[1]}VA`, s: m.index, e: m.index + m[0].length };
    if (labeled) {
      const n = leadingNumber(t);
      if (n) return { value: `${n.n}VA`, s: n.s, e: n.e, implied: true };
    }
    return null;
  },
  date(t, labeled) {
    return parseDate(t, !labeled);
  },
  standard(t, labeled) {
    const re = /(J\s?[I1l|]?\s?S\s*C\s*\d{4}(?:\s*[-:]\s*\d{4})?|JEC\s*-?\s*\d{3,4}(?:\s*[-:]\s*\d{4})?|JEM\s*-?\s*\d{4}|IEC\s*\d{4,5}(?:-\d+)*)/gi;
    const found = [];
    let m, s = -1, e = -1;
    while ((m = re.exec(t))) {
      let v = m[1].toUpperCase().replace(/\s+/g, "");
      v = v.replace(/^J[I1L|]?SC/, "JIS C ").replace(/^JEC-?/, "JEC-").replace(/^JEM-?/, "JEM ").replace(/^IEC/, "IEC ");
      if (!found.includes(v)) found.push(v);
      if (s < 0) s = m.index;
      e = m.index + m[0].length;
    }
    if (found.length) return { value: found.join("、"), s, e };
    if (labeled) return PARSERS.text(t);
    return null;
  },
  code(t) {
    const s0 = (lead.exec(t) || [""])[0].length;
    let v = t.slice(s0);
    const no = /^No\.?\s*/i.exec(v);
    let s = s0 + (no ? no[0].length : 0);
    v = t.slice(s);
    // 和文が2文字以上続いたところで区切る（次の説明文）
    let cut = v.length;
    for (let i = 1; i < v.length; i++) if (isCJK(v[i]) && isCJK(v[i - 1]) && i > 1) { cut = i - 1; break; }
    const gap = /\s{2,}/.exec(v);
    if (gap && gap.index < cut) cut = gap.index;
    v = v.slice(0, Math.min(cut, 32)).trim();
    if (!v || !/[0-9A-Z]/i.test(v)) return null;
    return { value: v, s, e: s + v.length };
  },
  text(t) {
    const s = (lead.exec(t) || [""])[0].length;
    const v = t.slice(s, s + 40).trim();
    if (!v) return null;
    return { value: v, s, e: s + v.length };
  },
  none() {
    return null;
  },
};

// ---------- 抽出本体 ----------
const KNOWN_MAKER = /(?:株式会社\s*)?(三菱電機|東芝|日立産機システム|日立製作所|日立|富士電機|明電舎|日新電機|ダイヘン|愛知電機|北芝電機|戸上電機製作所|戸上電機|河村電器産業|光商工|大崎電気|東光高岳|高岳製作所|指月電機製作所|指月電機|ニチコン|岡谷電機|エナジーサポート|大阪変圧器|MITSUBISHI\s*ELECTRIC|MITSUBISHI|TOSHIBA|HITACHI|FUJI\s*ELECTRIC|MEIDEN(?:SHA)?|NISSIN\s*ELECTRIC|DAIHEN|AICHI\s*ELECTRIC|KITASHIBA|TOGAMI|KAWAMURA|TAKAOKA|SHIZUKI|NICHICON|ENERGY\s*SUPPORT)(?:\s*(?:株式会社|製作所|CO\.?,?\s*LTD\.?|CORP(?:ORATION)?\.?))?/i;
const COMPANY = /(?:株式会社|\(株\)|㈱)\s*[^\s]{2,16}|[^\s]{2,16}?(?:株式会社|製作所|\(株\)|㈱)|[A-Z][\w.&\s]{2,30}?(?:CO\.?,?\s*LTD|CORP(?:ORATION)?|INC)\.?/i;

const FALLBACK = [
  { key: "mfgDate", kind: "date" },
  { key: "standard", kind: "standard" },
  { key: "frequency", kind: "freq" },
  { key: "phases", kind: "phase" },
  { key: "ratedCapacity", kind: "capacity" },
  { key: "connection", kind: "connection" },
  { key: "ratio", kind: "ratio", types: ["VT", "VCT", "CT", "ZCT"] },
  { key: "ratedVoltage", kind: "voltage", types: ["LBS", "VCB", "PAS", "UGS", "DS", "PF", "PC", "LA", "ZPD", "SC", "SR"], test: (v) => /kV$/.test(v) },
  { key: "ratedCurrent", kind: "current", types: ["LBS", "VCB", "PAS", "UGS", "DS", "PF", "PC"], test: (v) => /\d+A$/.test(v) && !/[-\/]/.test(v) },
];

function makeLine(l) {
  const chars = l.chars;
  // 文字列の位置 → 文字配列の位置
  let text = "";
  const off = [];
  chars.forEach((c, i) => {
    for (let k = 0; k < c.c.length; k++) off.push(i);
    text += c.c;
  });
  off.push(chars.length);
  return { chars, text, off, used: new Uint8Array(text.length + 1) };
}

function rangeInfo(line, s, e) {
  const cs = line.chars.slice(line.off[s], line.off[Math.max(s, e - 1)] + 1).filter((c) => c.c.trim());
  const conf = cs.length ? cs.reduce((a, c) => a + (c.conf ?? 50), 0) / cs.length : 0;
  const agree = cs.length ? Math.min(...cs.map((c) => c.agree ?? 1)) : 0;
  return { conf: Math.round(conf), low: cs.some(isLowChar) || conf < 70, bbox: unionBBox(cs), agree };
}

const markUsed = (line, s, e) => { for (let i = s; i < e; i++) line.used[i] = 1; };
const isFree = (line, s, e) => { for (let i = s; i < e; i++) if (line.used[i]) return false; return true; };
/** 未使用の連続区間 [[s,e], ...] */
function freeSegments(line) {
  const segs = [];
  let i = 0;
  while (i < line.text.length) {
    while (i < line.text.length && line.used[i]) i++;
    let j = i;
    while (j < line.text.length && !line.used[j]) j++;
    if (j > i) segs.push([i, j]);
    i = j;
  }
  return segs;
}

/**
 * @param {{chars}[]} rawLines 多数決後の行
 * @returns {{typeId, fields, fullText, missing}}
 */
export function extractFields(rawLines) {
  const lines = rawLines.map(makeLine);
  const fields = {};
  const aux = {};

  // 1) ラベルの検出（具体的な定義から順に確保）
  const defs = [...SKIP_LABELS, ...FIELDS];
  const hits = lines.map(() => []);
  for (const def of defs) {
    for (const re of def.labels || []) {
      const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
      lines.forEach((line, li) => {
        let m;
        g.lastIndex = 0;
        while ((m = g.exec(line.text))) {
          if (!m[0].length) { g.lastIndex++; continue; }
          const s = m.index, e = s + m[0].length;
          if (isFree(line, s, e)) {
            markUsed(line, s, e);
            hits[li].push({ def, s, e });
          }
        }
      });
    }
  }

  // 2) ラベルの後ろ（次のラベルまで）を値として解析
  const assign = (key, res, line, s, e, src) => {
    if (fields[key]) return false;
    fields[key] = { value: res.value, src, ...rangeInfo(line, s, e) };
    if (res.implied) fields[key].low = true;
    markUsed(line, s, e);
    return true;
  };
  lines.forEach((line, li) => {
    const hs = hits[li].sort((a, b) => a.s - b.s);
    hs.forEach((h, k) => {
      const end = k + 1 < hs.length ? hs[k + 1].s : line.text.length;
      const parser = PARSERS[h.def.kind] || PARSERS.text;
      let seg = line.text.slice(h.e, end);
      let res = parser(seg, true);
      let target = line, base = h.e;
      // 同じ行に値が無いときは次の行の先頭を見る
      if (!res && !seg.replace(/[\s:：=\-]/g, "") && li + 1 < lines.length) {
        const nl = lines[li + 1];
        const nh = hits[li + 1].slice().sort((a, b) => a.s - b.s);
        const nend = nh.length ? nh[0].s : nl.text.length;
        if (nend > 0) {
          seg = nl.text.slice(0, nend);
          res = parser(seg, true);
          target = nl; base = 0;
        }
      }
      if (!res) return;
      if (h.def.key.startsWith("_")) {
        if (!aux[h.def.key]) aux[h.def.key] = res.value;
        markUsed(target, base + res.s, base + res.e);
        return;
      }
      assign(h.def.key, res, target, base + res.s, base + res.e, "label");
    });
  });

  // 3) 機器種別と名称
  let typeId = null;
  for (const line of lines) {
    for (const t of TYPES) {
      const m = t.re.exec(line.text);
      if (!m) continue;
      typeId = t.id;
      if (!fields.equipmentName) {
        let s = m.index, e = s + m[0].length;
        if (isCJK(m[0][0])) {
          const ok = (ch) => isCJK(ch) && !/[:：]/.test(ch);
          while (s > 0 && ok(line.text[s - 1])) s--;
          while (e < line.text.length && ok(line.text[e])) e++;
          fields.equipmentName = { value: line.text.slice(s, e), src: "type", ...rangeInfo(line, s, e) };
        } else {
          fields.equipmentName = { value: t.name, src: "type", ...rangeInfo(line, s, e) };
        }
      }
      break;
    }
    if (typeId) break;
  }

  // 4) ラベル無しでも形で分かる値
  for (const fb of FALLBACK) {
    if (fields[fb.key]) continue;
    if (fb.types && !fb.types.includes(typeId)) continue;
    outer: for (const line of lines) {
      // 未使用の区間ごとに探す
      let i = 0;
      while (i < line.text.length) {
        while (i < line.text.length && line.used[i]) i++;
        let j = i;
        while (j < line.text.length && !line.used[j]) j++;
        if (j > i) {
          const res = PARSERS[fb.kind](line.text.slice(i, j), false);
          if (res && (!fb.test || fb.test(res.value))) {
            assign(fb.key, res, line, i + res.s, i + res.e, "pattern");
            break outer;
          }
        }
        i = j;
      }
    }
  }
  // 製造者（会社名らしい部分。他の項目に使っていない文字から探す）
  if (!fields.manufacturer) {
    outer: for (const re of [KNOWN_MAKER, COMPANY]) {
      for (const line of lines) {
        for (const [i, j] of freeSegments(line)) {
          const m = re.exec(line.text.slice(i, j));
          if (m) {
            assign("manufacturer", { value: m[0].trim() }, line, i + m.index, i + m.index + m[0].length, "pattern");
            break outer;
          }
        }
      }
    }
  }
  // 変成比（一次/二次の値から）
  if (!fields.ratio && ["CT", "ZCT"].includes(typeId) && aux._primaryCurrent && aux._secondaryCurrent) {
    const p = aux._primaryCurrent.replace(/A$/, ""), s = aux._secondaryCurrent;
    fields.ratio = { value: `${p}/${s}`, src: "derived", conf: 80, low: false, bbox: null };
  }
  if (!fields.ratio && ["VT", "VCT"].includes(typeId) && fields.primaryVoltage && fields.secondaryVoltage) {
    const p = fields.primaryVoltage.value.replace(/V$/, "");
    fields.ratio = { value: `${p}/${fields.secondaryVoltage.value}`, src: "derived", conf: Math.min(fields.primaryVoltage.conf, fields.secondaryVoltage.conf), low: fields.primaryVoltage.low || fields.secondaryVoltage.low, bbox: null };
  }

  const fullText = lines.map((l) => l.text).join("\n");
  const missing = expectedFields(typeId).filter((k) => !fields[k] || !fields[k].value);
  return { typeId, fields, fullText, missing };
}

/** 有効な文字数（信頼度の低い文字を除く） */
export function meaningfulChars(lines) {
  let n = 0;
  for (const l of lines) for (const c of l.chars) if (/[0-9A-Za-z぀-ヿ㐀-鿿]/.test(c.c) && (c.conf ?? 0) >= 50) n++;
  return n;
}
