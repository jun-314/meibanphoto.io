// 文字列の正規化（1文字ごとに信頼度・位置を保ったまま行う）
// char = { c: 文字, conf: 0〜100, bbox: [x0,y0,x1,y1] | null, agree?: 0〜1 }

const CJK = /[々぀-ヿ㐀-鿿豈-﫿]/;
export const isCJK = (ch) => CJK.test(ch || "");

const EXTRA_MAP = {
  "△": "Δ", "▲": "Δ", "⊿": "Δ", "∆": "Δ",
  "〜": "~", "～": "~", "―": "-", "‐": "-", "−": "-", "ｰ": "ー",
  "“": '"', "”": '"', "’": "'", "‘": "'",
};

function mapChar(ch) {
  if (EXTRA_MAP[ch]) return EXTRA_MAP[ch];
  let n = ch.normalize("NFKC");
  if (EXTRA_MAP[n]) n = EXTRA_MAP[n];
  return n;
}

/** 文字配列を正規化：全角→半角、記号統一、和文間の空白除去、数字中の O/l の補正 */
export function normalizeChars(chars) {
  // 1) NFKC（1文字が複数文字に展開される場合は信頼度・位置を複製）
  let out = [];
  for (const ch of chars) {
    const m = mapChar(ch.c);
    for (const c of Array.from(m)) out.push({ ...ch, c });
  }
  // 2) 空白の整理：和文と和文の間の空白は除去、連続空白は1つに
  const res = [];
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (/\s/.test(ch.c)) {
      const prev = res[res.length - 1];
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j].c)) j++;
      const next = out[j];
      if (!prev || !next) continue;
      if (isCJK(prev.c) && isCJK(next.c)) {
        // 和文の文字間の空白は消す。ただし画像上で離れている（別の語）なら残す
        const pb = prev.bbox, nb = next.bbox;
        const wide = pb && nb && nb[0] - pb[2] > 0.9 * Math.max(pb[3] - pb[1], nb[3] - nb[1]);
        if (!wide) continue;
      }
      if (prev.c === " ") continue;
      res.push({ ...ch, c: " " });
      continue;
    }
    res.push(ch);
  }
  // 2b) 「2015 年 3 月」のような数字と単位漢字の間の空白を除去、行末の罫線くずを除去
  for (let pass = 0; pass < 2; pass++) for (let i = res.length - 2; i >= 1; i--) {
    if (res[i].c !== " ") continue;
    const a = res[i - 1].c, b = res[i + 1].c;
    const a2 = i >= 2 ? res[i - 2].c : "";
    if ((/\d/.test(a) && /[年月日号級相]/.test(b)) || (/[年月]/.test(a) && /\d/.test(a2) && /\d/.test(b))) res.splice(i, 1);
  }
  let run = 0;
  while (run < res.length && /[ー\-_=~|\s]/.test(res[res.length - 1 - run].c)) run++;
  if (run >= 2) res.splice(res.length - run, run);
  while (res.length && /\s/.test(res[res.length - 1].c)) res.pop();
  // 3) 数字に挟まれた O/o → 0、l/I/| → 1
  for (let i = 1; i < res.length - 1; i++) {
    const a = res[i - 1].c, b = res[i + 1].c;
    if (/\d/.test(a) && /\d/.test(b)) {
      if (/[Oo]/.test(res[i].c)) res[i] = { ...res[i], c: "0" };
      else if (/[lI|]/.test(res[i].c)) res[i] = { ...res[i], c: "1" };
    }
  }
  return res;
}

export const charsToText = (chars) => chars.map((c) => c.c).join("");

/** プレーン文字列から char 配列を作る（テスト・手入力用） */
export const textToChars = (s, conf = 95) => Array.from(s).map((c) => ({ c, conf, bbox: null }));

/** Tesseract の blocks 出力を行配列に変換（bbox は scale で割って元画像座標に） */
export function blocksToLines(blocks, scale = 1) {
  const lines = [];
  for (const b of blocks || []) {
    for (const p of b.paragraphs || []) {
      for (const l of p.lines || []) {
        const chars = [];
        for (const w of l.words || []) {
          if (chars.length) chars.push({ c: " ", conf: w.confidence ?? 50, bbox: null });
          const syms = w.symbols && w.symbols.length ? w.symbols : null;
          if (syms) {
            for (const s of syms) {
              const bb = s.bbox ? [s.bbox.x0 / scale, s.bbox.y0 / scale, s.bbox.x1 / scale, s.bbox.y1 / scale] : null;
              for (const c of Array.from(s.text || "")) chars.push({ c, conf: s.confidence ?? w.confidence ?? 50, bbox: bb });
            }
          } else {
            const bb = w.bbox ? [w.bbox.x0 / scale, w.bbox.y0 / scale, w.bbox.x1 / scale, w.bbox.y1 / scale] : null;
            for (const c of Array.from(w.text || "")) chars.push({ c, conf: w.confidence ?? 50, bbox: bb });
          }
        }
        const norm = normalizeChars(chars);
        if (norm.some((c) => c.c.trim())) lines.push({ chars: norm });
      }
    }
  }
  return lines;
}

/** 文字配列の範囲の bbox を合成 */
export function unionBBox(chars) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const c of chars) {
    if (!c.bbox) continue;
    x0 = Math.min(x0, c.bbox[0]); y0 = Math.min(y0, c.bbox[1]);
    x1 = Math.max(x1, c.bbox[2]); y1 = Math.max(y1, c.bbox[3]);
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

/** 低信頼度の判定 */
export const isLowChar = (c) => c.c !== " " && ((c.conf ?? 100) < 60 || (c.agree ?? 1) < 0.6);
