// 複数の文字認識結果を「文字ごとの多数決」で1つにまとめる
// results: [{ lines: [{ chars: [{c, conf, bbox}] }] }, ...]  先頭（合成画像）を基準とする

import { charsToText } from "./text.js";

function lev(a, b) {
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Int32Array(m + 1), cur = new Int32Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

export function similarity(a, b) {
  const A = a.replace(/\s/g, ""), B = b.replace(/\s/g, "");
  const L = Math.max(A.length, B.length);
  return L ? 1 - lev(A, B) / L : 1;
}

/** 行同士の対応付け（順序を保つ DP）。戻り値: map[i] = j | -1 */
export function matchLines(aTexts, bTexts, minSim = 0.35) {
  const n = aTexts.length, m = bTexts.length;
  const sim = Array.from({ length: n }, (_, i) => bTexts.map((bt) => similarity(aTexts[i], bt)));
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = sim[i - 1][j - 1];
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], s >= minSim ? dp[i - 1][j - 1] + s : -1);
    }
  }
  const map = new Array(n).fill(-1);
  let i = n, j = m;
  while (i > 0 && j > 0) {
    const s = sim[i - 1][j - 1];
    if (s >= minSim && Math.abs(dp[i][j] - (dp[i - 1][j - 1] + s)) < 1e-9) { map[i - 1] = j - 1; i--; j--; }
    else if (dp[i][j] === dp[i - 1][j]) i--;
    else j--;
  }
  return map;
}

/** 文字配列の編集距離アラインメント。戻り値: [[i|-1, j|-1], ...] */
export function alignChars(a, b) {
  const n = a.length, m = b.length;
  const W = m + 1;
  const dp = new Int32Array((n + 1) * W);
  for (let i = 0; i <= n; i++) dp[i * W] = i;
  for (let j = 0; j <= m; j++) dp[j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = dp[(i - 1) * W + j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      dp[i * W + j] = Math.min(sub, dp[(i - 1) * W + j] + 1, dp[i * W + j - 1] + 1);
    }
  }
  const pairs = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && dp[i * W + j] === dp[(i - 1) * W + j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { pairs.push([i - 1, j - 1]); i--; j--; }
    else if (i > 0 && dp[i * W + j] === dp[(i - 1) * W + j] + 1) { pairs.push([i - 1, -1]); i--; }
    else { pairs.push([-1, j - 1]); j--; }
  }
  return pairs.reverse();
}

const weight = (conf) => 1 + Math.max(0, Math.min(100, conf ?? 50)) / 200;

/** 基準行 base と、他の結果の対応行 others（null 可）から多数決で1行を作る */
function voteLine(base, others, total) {
  const n = base.length;
  const slots = base.map((ch) => [{ c: ch.c, conf: ch.conf, w: weight(ch.conf) + 0.01 }]);
  const gaps = Array.from({ length: n + 1 }, () => []); // 挿入候補（ソースごとの文字列）
  for (const o of others) {
    if (!o) continue;
    const pairs = alignChars(base.map((c) => c.c), o.map((c) => c.c));
    const ins = new Map(); // gap -> chars
    let nextBase = 0;
    for (const [i, j] of pairs) {
      if (i >= 0) {
        nextBase = i + 1;
        if (j >= 0) slots[i].push({ c: o[j].c, conf: o[j].conf, w: weight(o[j].conf) });
        else slots[i].push({ c: "", conf: 50, w: 1.25 });
      } else {
        const g = nextBase;
        if (!ins.has(g)) ins.set(g, []);
        ins.get(g).push(o[j]);
      }
    }
    for (const [g, chars] of ins) gaps[g].push(chars);
  }
  const out = [];
  const pushInsert = (g) => {
    const cands = gaps[g];
    if (cands.length < 2) return;
    // 同じ挿入文字列が2ソース以上（基準の「なし」1票に勝つ）
    const cnt = new Map();
    for (const chars of cands) {
      const key = charsToText(chars);
      if (!cnt.has(key)) cnt.set(key, []);
      cnt.get(key).push(chars);
    }
    for (const [, list] of cnt) {
      if (list.length >= 2) {
        const len = list[0].length;
        for (let k = 0; k < len; k++) {
          const conf = list.reduce((s, ch) => s + (ch[k].conf ?? 50), 0) / list.length;
          out.push({ c: list[0][k].c, conf, agree: list.length / total, bbox: null });
        }
        break;
      }
    }
  };
  for (let i = 0; i < n; i++) {
    pushInsert(i);
    const tally = new Map();
    for (const v of slots[i]) {
      const t = tally.get(v.c) || { w: 0, n: 0, conf: 0 };
      t.w += v.w; t.n += 1; t.conf += v.conf ?? 50;
      tally.set(v.c, t);
    }
    let best = null, bestKey = null;
    for (const [k, t] of tally) if (!best || t.w > best.w) { best = t; bestKey = k; }
    if (bestKey === "") continue; // 削除が多数
    out.push({ c: bestKey, conf: best.conf / best.n, agree: best.n / total, bbox: base[i].bbox });
  }
  pushInsert(n);
  return out;
}

/**
 * 多数決本体
 * @returns {{lines: {chars}[]}}
 */
export function voteResults(results) {
  const valid = results.filter((r) => r && r.lines);
  if (!valid.length) return { lines: [] };
  const total = valid.length;
  const base = valid[0];
  if (total === 1) return { lines: base.lines.map((l) => ({ chars: l.chars.map((c) => ({ ...c, agree: 1 })) })) };
  const baseTexts = base.lines.map((l) => charsToText(l.chars));
  const maps = valid.slice(1).map((r) => matchLines(baseTexts, r.lines.map((l) => charsToText(l.chars))));
  const lines = base.lines.map((l, i) => ({
    chars: voteLine(l.chars, valid.slice(1).map((r, k) => (maps[k][i] >= 0 ? r.lines[maps[k][i]].chars : null)), total),
  }));

  // 基準に無いが、他の2結果に共通してある行を補う
  if (valid.length >= 3) {
    const used1 = new Set(maps[0].filter((j) => j >= 0));
    const used2 = new Set(maps[1].filter((j) => j >= 0));
    const r1 = valid[1].lines, r2 = valid[2].lines;
    const rest1 = r1.map((l, j) => j).filter((j) => !used1.has(j));
    const rest2 = r2.map((l, j) => j).filter((j) => !used2.has(j));
    if (rest1.length && rest2.length) {
      const m12 = matchLines(rest1.map((j) => charsToText(r1[j].chars)), rest2.map((j) => charsToText(r2[j].chars)), 0.6);
      const inserts = [];
      m12.forEach((k, idx) => {
        if (k < 0) return;
        const j1 = rest1[idx];
        const chars = voteLine(r1[j1].chars, [r2[rest2[k]].chars], total).map((c) => ({ ...c, bbox: null }));
        // 挿入位置：r1 で直前にある、基準と対応済みの行の後ろ
        let pos = 0;
        for (let i = 0; i < maps[0].length; i++) if (maps[0][i] >= 0 && maps[0][i] < j1) pos = i + 1;
        inserts.push({ pos, chars });
      });
      inserts.sort((a, b) => b.pos - a.pos).forEach((ins) => lines.splice(ins.pos, 0, { chars: ins.chars }));
    }
  }
  return { lines: lines.filter((l) => l.chars.some((c) => c.c.trim())) };
}
