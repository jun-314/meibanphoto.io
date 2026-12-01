/* 画像処理ワーカー（OpenCV.js）
 * - analyze : プレビュー縮小画像から銘板の四隅・撮影条件の指標を求める
 * - burst*  : 連写フレームを受け取り、正面補正・位置合わせ・合成・文字認識用の前処理を行う
 */
/* global cv */
let cvReady = null;
const features = {};

function loadCV(url) {
  if (cvReady) return cvReady;
  cvReady = new Promise((resolve, reject) => {
    try { importScripts(url); } catch (e) { reject(e); return; }
    const c = self.cv;
    const done = (m) => {
      if (m && typeof m.then === "function") { try { delete m.then; } catch (_) { m.then = undefined; } }
      self.cv = m;
      features.ecc = typeof m.findTransformECC === "function";
      features.clahe = typeof m.CLAHE === "function";
      resolve(m);
    };
    if (!c) reject(new Error("OpenCV が読み込めません"));
    else if (c.Mat) done(c);
    else if (typeof c.then === "function") c.then(done);
    else c.onRuntimeInitialized = () => done(c);
  });
  return cvReady;
}

// ---------- 共通 ----------
function bitmapToImageData(bmp, maxSide) {
  let w = bmp.width, h = bmp.height;
  if (maxSide && Math.max(w, h) > maxSide) {
    const s = maxSide / Math.max(w, h);
    w = Math.round(w * s); h = Math.round(h * s);
  }
  const oc = new OffscreenCanvas(w, h);
  const g = oc.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, w, h);
  return g.getImageData(0, 0, w, h);
}
const cvErr = (p) => { try { return cv.exceptionFromPtr(p).msg; } catch (_) { return "cv error " + p; } };
const del = (...ms) => ms.forEach((m) => m && !m.isDeleted() && m.delete());
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // 左上（x+y 最小）から時計回り
  let k = 0;
  sorted.forEach((p, i) => { if (p.x + p.y < sorted[k].x + sorted[k].y) k = i; });
  return [0, 1, 2, 3].map((i) => sorted[(k + i) % 4]);
}

function angleAt(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) + 1e-9);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}

function quadGeometry(q) {
  const [tl, tr, br, bl] = q;
  const top = dist(tl, tr), bottom = dist(bl, br), left = dist(tl, bl), right = dist(tr, br);
  const angles = [angleAt(bl, tl, tr), angleAt(tl, tr, br), angleAt(tr, br, bl), angleAt(br, bl, tl)];
  return {
    top, bottom, left, right,
    sideRatio: Math.min(top / bottom, bottom / top, left / right, right / left),
    angleDev: Math.max(...angles.map((a) => Math.abs(a - 90))),
    w: Math.max(top, bottom), h: Math.max(left, right),
  };
}

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function grayMedian(gray) {
  const hist = new Uint32Array(256);
  const d = gray.data;
  const step = Math.max(1, Math.floor(d.length / 40000));
  let n = 0;
  for (let i = 0; i < d.length; i += step) { hist[d[i]]++; n++; }
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n / 2) return v; }
  return 128;
}

// ---------- 銘板の四隅検出 ----------
function polyArea(q) {
  let a = 0;
  for (let i = 0; i < q.length; i++) { const p = q[i], n = q[(i + 1) % q.length]; a += p.x * n.y - n.x * p.y; }
  return Math.abs(a) / 2;
}

function quadFromContour(c, frameW, frameH) {
  const hull = new cv.Mat();
  cv.convexHull(c, hull, false, true);
  const area = cv.contourArea(c), hullArea = cv.contourArea(hull);
  let best = null;
  if (hullArea > 0 && area / hullArea > 0.7) {
    const peri = cv.arcLength(hull, true);
    for (const eps of [0.02, 0.035, 0.05]) {
      const ap = new cv.Mat();
      cv.approxPolyDP(hull, ap, eps * peri, true);
      if (ap.rows === 4) {
        const pts = [];
        for (let i = 0; i < 4; i++) pts.push({ x: ap.data32S[i * 2], y: ap.data32S[i * 2 + 1] });
        ap.delete();
        const q = orderQuad(pts);
        const g = quadGeometry(q);
        const minSide = Math.min(g.top, g.bottom, g.left, g.right);
        if (g.angleDev < 40 && minSide > 0.12 * Math.min(frameW, frameH) && g.w / g.h < 6 && g.h / g.w < 6) {
          const quadArea = polyArea(q);
          // 画面の縁に接している候補（背景の扉など）は優先度を下げる
          const m = 0.012;
          const touches = q.some((p) => p.x < frameW * m || p.y < frameH * m || p.x > frameW * (1 - m) || p.y > frameH * (1 - m));
          best = { q, score: quadArea * (area / hullArea) * (touches ? 0.3 : 1) };
        }
        break;
      }
      ap.delete();
    }
  }
  hull.delete();
  return best;
}

function detectQuad(gray) {
  const W = gray.cols, H = gray.rows, frameArea = W * H;
  const blur = new cv.Mat();
  cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
  const cands = [];
  const scan = (bin) => {
    const contours = new cv.MatVector(), hier = new cv.Mat();
    cv.findContours(bin, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const a = cv.contourArea(c);
      if (a > 0.06 * frameArea && a < 0.985 * frameArea) {
        const r = quadFromContour(c, W, H);
        if (r) cands.push(r);
      }
      c.delete();
    }
    contours.delete(); hier.delete();
  };
  const med = grayMedian(blur);
  const k3 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  for (const [lo, hi] of [[Math.max(10, 0.33 * med), Math.max(30, 0.66 * med)], [20, 60]]) {
    const edges = new cv.Mat();
    cv.Canny(blur, edges, lo, hi);
    cv.dilate(edges, edges, k3, new cv.Point(-1, -1), 2);
    scan(edges);
    edges.delete();
  }
  if (!cands.length) {
    // エッジで見つからないときは明暗の二値化でも探す
    const bin = new cv.Mat();
    cv.threshold(blur, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    const k9 = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k9);
    scan(bin);
    cv.bitwise_not(bin, bin);
    scan(bin);
    del(bin, k9);
  }
  del(blur, k3);
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0].q;
}

// ---------- 指標 ----------
function warpQuad(src, q, outW, outH, interp) {
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y]));
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, outW, 0, outW, outH, 0, outH]);
  const M = cv.getPerspectiveTransform(srcPts, dstPts);
  const out = new cv.Mat();
  cv.warpPerspective(src, out, M, new cv.Size(outW, outH), interp ?? cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  del(srcPts, dstPts, M);
  return out;
}

function laplacianVar(gray) {
  const lap = new cv.Mat(), mean = new cv.Mat(), sd = new cv.Mat();
  cv.Laplacian(gray, lap, cv.CV_64F, 3);
  cv.meanStdDev(lap, mean, sd);
  const v = sd.data64F[0] ** 2;
  del(lap, mean, sd);
  return v;
}

function glareRatio(gray, thr = 250) {
  const bin = new cv.Mat();
  cv.threshold(gray, bin, thr - 1, 255, cv.THRESH_BINARY);
  const r = cv.countNonZero(bin) / (gray.rows * gray.cols);
  bin.delete();
  return r;
}

/** 文字らしい領域：形態学的勾配→二値化→連結成分の大きさで判定 */
function textStats(gray) {
  const W = gray.cols, H = gray.rows;
  const grad = new cv.Mat(), bin = new cv.Mat(), labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(3, 3));
  cv.morphologyEx(gray, grad, cv.MORPH_GRADIENT, k);
  cv.threshold(grad, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
  const n = cv.connectedComponentsWithStats(bin, labels, stats, cents, 8, cv.CV_32S);
  const hs = [];
  const S = stats.data32S, cols = stats.cols;
  for (let i = 1; i < n; i++) {
    const w = S[i * cols + 2], h = S[i * cols + 3], a = S[i * cols + 4];
    if (h >= 5 && h <= 0.3 * H && w >= 2 && w <= 0.35 * W && w / h < 6 && h / w < 8 && a >= 0.12 * w * h) hs.push(h - 2);
  }
  del(grad, bin, labels, stats, cents, k);
  // 上位側（漢字の部首で分かれた小片を除く）を代表値に
  const s = hs.sort((a, b) => a - b);
  const rep = s.length ? s[Math.floor(s.length * 0.6)] : 0;
  return { count: hs.length, charH: rep };
}

let prevSmall = null;

function analyze(bitmap) {
  const id = bitmapToImageData(bitmap);
  bitmap.close();
  const rgba = cv.matFromImageData(id);
  const W = rgba.cols, H = rgba.rows;
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  rgba.delete();

  // フレーム間差分（ブレ判定）
  const small = new cv.Mat();
  cv.resize(gray, small, new cv.Size(160, Math.max(1, Math.round((160 * H) / W))), 0, 0, cv.INTER_AREA);
  let diff = null;
  if (prevSmall && prevSmall.rows === small.rows) {
    const d = new cv.Mat();
    cv.absdiff(small, prevSmall, d);
    diff = cv.mean(d)[0];
    d.delete();
  }
  if (prevSmall) prevSmall.delete();
  prevSmall = small;

  const q = detectQuad(gray);
  const res = { w: W, h: H, diff, quad: null };
  if (q) {
    const g = quadGeometry(q);
    const pw = Math.max(40, Math.round(g.w)), ph = Math.max(40, Math.round(g.h));
    const plate = warpQuad(gray, q, pw, ph);
    const ix = Math.round(pw * 0.03), iy = Math.round(ph * 0.03);
    const inner = plate.roi(new cv.Rect(ix, iy, pw - 2 * ix, ph - 2 * iy));
    const mean = cv.mean(inner)[0];
    const ts = textStats(inner);
    Object.assign(res, {
      quad: q.map((p) => [p.x / W, p.y / H]),
      margin: Math.min(...q.map((p) => Math.min(p.x / W, p.y / H, 1 - p.x / W, 1 - p.y / H))),
      sideRatio: g.sideRatio,
      angleDev: g.angleDev,
      sharp: laplacianVar(inner),
      bright: mean,
      glare: glareRatio(inner),
      textCount: ts.count,
      charH: ts.charH,
      plateFrac: (g.w * g.h) / (W * H),
    });
    inner.delete(); plate.delete();
  } else {
    // 銘板が見つからないときは中央部で明るさだけ見る（ライト自動点灯のため）
    const roi = gray.roi(new cv.Rect(Math.round(W * 0.2), Math.round(H * 0.2), Math.round(W * 0.6), Math.round(H * 0.6)));
    res.bright = cv.mean(roi)[0];
    res.glare = glareRatio(roi);
    roi.delete();
  }
  gray.delete();
  return res;
}

// ---------- 連写の処理 ----------
const MAX_PLATE_SIDE = 2000;
let burst = null;

function burstStart(opts) {
  if (burst) burstReset();
  burst = { opts, frames: [], ref: null, size: null, bestBitmap: null, bestScore: -1 };
}
function burstReset() {
  if (!burst) return;
  burst.frames.forEach((f) => del(f.mat));
  if (burst.bestBitmap) burst.bestBitmap.close();
  burst = null;
}

function burstFrame(bitmap, torch) {
  const b = burst;
  const full = bitmapToImageData(bitmap);
  const W = full.width, H = full.height;
  // 四隅は縮小画像で検出して拡大
  const s = Math.min(1, 900 / Math.max(W, H));
  const rgba = cv.matFromImageData(full);
  const smallGray = new cv.Mat(), gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  cv.resize(gray, smallGray, new cv.Size(Math.round(W * s), Math.round(H * s)), 0, 0, cv.INTER_AREA);
  let q = detectQuad(smallGray);
  let quadFound = !!q;
  if (q) q = q.map((p) => ({ x: p.x / s, y: p.y / s }));
  else if (b.opts.previewQuad) q = b.opts.previewQuad.map(([x, y]) => ({ x: x * W, y: y * H }));
  else q = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  if (!b.size) {
    const g = quadGeometry(q);
    const k = Math.min(1, MAX_PLATE_SIDE / Math.max(g.w, g.h));
    b.size = { w: Math.round(g.w * k), h: Math.round(g.h * k) };
    b.quadFound = quadFound || !!b.opts.previewQuad;
  }
  const warped = warpQuad(rgba, q, b.size.w, b.size.h, cv.INTER_CUBIC);
  const wg = new cv.Mat();
  cv.cvtColor(warped, wg, cv.COLOR_RGBA2GRAY);
  const sharp = laplacianVar(wg);
  const glare = glareRatio(wg, 245);
  const bright = cv.mean(wg)[0];
  del(wg, smallGray, gray, rgba);
  const score = sharp * (1 - Math.min(0.9, glare * 10));
  b.frames.push({ mat: warped, torch, sharp, glare, bright, score, quadFound });
  // 元画像として最良の1枚だけ保持
  if (score > b.bestScore) {
    if (b.bestBitmap) b.bestBitmap.close();
    b.bestBitmap = bitmap;
    b.bestScore = score;
  } else bitmap.close();
  return { n: b.frames.length };
}

/** ECC による微調整（参照に合わせる） */
function alignECC(ref, cur) {
  if (!features.ecc) return null;
  const s = Math.min(1, 700 / Math.max(ref.cols, ref.rows));
  const a = new cv.Mat(), b = new cv.Mat(), ga = new cv.Mat(), gb = new cv.Mat();
  cv.cvtColor(ref, ga, cv.COLOR_RGBA2GRAY);
  cv.cvtColor(cur, gb, cv.COLOR_RGBA2GRAY);
  const sz = new cv.Size(Math.round(ref.cols * s), Math.round(ref.rows * s));
  cv.resize(ga, a, sz, 0, 0, cv.INTER_AREA);
  cv.resize(gb, b, sz, 0, 0, cv.INTER_AREA);
  const warp = cv.Mat.eye(2, 3, cv.CV_32F);
  let ok = false;
  try {
    const crit = new cv.TermCriteria(3 /* COUNT | EPS */, 60, 1e-4);
    const mask = new cv.Mat();
    cv.findTransformECC(a, b, warp, cv.MOTION_AFFINE, crit, mask, 5);
    mask.delete();
    const d = warp.data32F;
    // 平行移動を元の倍率に戻す
    d[2] /= s; d[5] /= s;
    const shift = Math.hypot(d[2], d[5]);
    ok = Math.abs(d[0] - 1) < 0.06 && Math.abs(d[4] - 1) < 0.06 && Math.abs(d[1]) < 0.06 && Math.abs(d[3]) < 0.06 && shift < 0.06 * Math.max(ref.cols, ref.rows);
  } catch (e) {
    features.eccError = typeof e === "number" ? cvErr(e) : String((e && e.message) || e);
    ok = false;
  }
  del(a, b, ga, gb);
  if (!ok) { warp.delete(); return null; }
  const out = new cv.Mat();
  cv.warpAffine(cur, out, warp, new cv.Size(ref.cols, ref.rows), cv.INTER_LINEAR + cv.WARP_INVERSE_MAP, cv.BORDER_REPLICATE);
  warp.delete();
  return out;
}

/** 複数フレームの合成。白飛び（反射）部分は他のフレームから補う */
function mergeFrames(sel, refIdx) {
  const ref = sel[refIdx];
  const W = ref.mat.cols, H = ref.mat.rows, N = W * H;
  const masks = [], gains = [], weights = [];
  const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9));
  const lum = (f) => {
    const g = new cv.Mat();
    cv.cvtColor(f.mat, g, cv.COLOR_RGBA2GRAY);
    return g;
  };
  const refGray = lum(ref);
  const refMean = cv.mean(refGray)[0];
  refGray.delete();
  for (const f of sel) {
    const g = lum(f);
    const m = new cv.Mat();
    cv.threshold(g, m, 234, 255, cv.THRESH_BINARY);
    cv.dilate(m, m, k);
    masks.push(m.data.slice());
    gains.push(Math.max(0.5, Math.min(4, refMean / Math.max(1, cv.mean(g)[0]))));
    weights.push(Math.max(0.05, f.score / Math.max(1e-6, ref.score)) * (f.torch === ref.torch ? 1 : 0.15));
    del(g, m);
  }
  k.delete();
  const datas = sel.map((f) => f.mat.data);
  const out = new Uint8ClampedArray(N * 4);
  const K = sel.length;
  for (let p = 0; p < N; p++) {
    let r = 0, g = 0, b = 0, w = 0;
    const o = p * 4;
    for (let i = 0; i < K; i++) {
      if (masks[i][p]) continue;
      const d = datas[i], wi = weights[i] * gains[i];
      r += d[o] * wi; g += d[o + 1] * wi; b += d[o + 2] * wi; w += weights[i];
    }
    if (w > 0) {
      out[o] = r / w; out[o + 1] = g / w; out[o + 2] = b / w;
    } else {
      // すべて白飛び：最も暗いフレームの値
      let bi = 0, bv = 1e9;
      for (let i = 0; i < K; i++) {
        const d = datas[i];
        const v = d[o] + d[o + 1] + d[o + 2];
        if (v < bv) { bv = v; bi = i; }
      }
      const d = datas[bi];
      out[o] = d[o]; out[o + 1] = d[o + 1]; out[o + 2] = d[o + 2];
    }
    out[o + 3] = 255;
  }
  const mat = cv.matFromImageData(new ImageData(out, W, H));
  // 合成でわずかに甘くなる分を軽く鮮鋭化
  const blur = new cv.Mat();
  cv.GaussianBlur(mat, blur, new cv.Size(0, 0), 1.2);
  cv.addWeighted(mat, 1.5, blur, -0.5, 0, mat);
  blur.delete();
  return mat;
}

async function matToBlob(mat, type, quality) {
  const id = new ImageData(new Uint8ClampedArray(mat.data), mat.cols, mat.rows);
  const oc = new OffscreenCanvas(mat.cols, mat.rows);
  oc.getContext("2d").putImageData(id, 0, 0);
  return oc.convertToBlob({ type, quality });
}

async function bitmapToBlob(bmp, type, quality, maxSide) {
  let w = bmp.width, h = bmp.height;
  if (maxSide && Math.max(w, h) > maxSide) { const s = maxSide / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s); }
  const oc = new OffscreenCanvas(w, h);
  oc.getContext("2d").drawImage(bmp, 0, 0, w, h);
  return oc.convertToBlob({ type, quality });
}

/** 二値画像から、点状のノイズと枠線・罫線（文字より大きすぎる塊）を消す */
function cleanBinary(bin, textIsWhite, ch) {
  const fg = new cv.Mat();
  if (textIsWhite) bin.copyTo(fg); else cv.bitwise_not(bin, fg);
  const labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  const n = cv.connectedComponentsWithStats(fg, labels, stats, cents, 8, cv.CV_32S);
  const S = stats.data32S, cols = stats.cols;
  const drop = new Uint8Array(n);
  const minArea = Math.max(6, ch * ch * 0.004);
  for (let i = 1; i < n; i++) {
    const w = S[i * cols + 2], h = S[i * cols + 3], a = S[i * cols + 4];
    if (a < minArea && h < ch * 0.3) drop[i] = 1;            // 点ノイズ
    else if (h > ch * 3.2 || w > ch * 25) drop[i] = 1;      // 枠・罫線・大きな汚れ
    else if (a > 0.85 * w * h && w > ch && h > ch * 0.8) drop[i] = 1; // 塗りつぶされた塊
  }
  const L = labels.data32S, B = bin.data;
  const bg = textIsWhite ? 0 : 255;
  for (let p = 0; p < L.length; p++) if (drop[L[p]]) B[p] = bg;
  del(fg, labels, stats, cents);
}

/** 文字認識用の前処理：拡大・コントラスト補正・白黒化。variant: bin | otsu | gray */
async function prepOCR(rgba, charH, variant) {
  const gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const ch = charH > 4 ? charH : 20;
  let s = Math.max(0.6, Math.min(3, 34 / ch));
  s = Math.min(s, 3000 / Math.max(gray.cols, gray.rows));
  const big = new cv.Mat();
  cv.resize(gray, big, new cv.Size(Math.round(gray.cols * s), Math.round(gray.rows * s)), 0, 0, s > 1 ? cv.INTER_CUBIC : cv.INTER_AREA);
  gray.delete();
  // ノイズを抑えてから二値化
  cv.GaussianBlur(big, big, new cv.Size(0, 0), Math.max(0.8, (ch * s) / 24));
  const eq = new cv.Mat();
  if (features.clahe) {
    const clahe = new cv.CLAHE(2.0, new cv.Size(8, 8));
    clahe.apply(big, eq);
    clahe.delete();
  } else cv.equalizeHist(big, eq);
  big.delete();
  const bin = new cv.Mat();
  if (variant === "otsu") {
    const b = new cv.Mat();
    cv.GaussianBlur(eq, b, new cv.Size(3, 3), 0);
    cv.threshold(b, bin, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
    b.delete();
  } else {
    let block = Math.round(ch * s * 1.4) | 1;
    block = Math.max(15, Math.min(151, block));
    cv.adaptiveThreshold(eq, bin, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, block, 12);
  }
  // 白地に黒文字へそろえる（黒地に白文字の銘板対策）
  const dark = 1 - cv.countNonZero(bin) / (bin.rows * bin.cols);
  const invert = dark > 0.5;
  if (variant !== "gray") cleanBinary(bin, invert, ch * s);
  let out;
  if (variant === "gray") {
    out = eq;
    if (invert) cv.bitwise_not(out, out);
    bin.delete();
  } else {
    out = bin;
    if (invert) cv.bitwise_not(out, out);
    eq.delete();
  }
  const rgbaOut = new cv.Mat();
  cv.cvtColor(out, rgbaOut, cv.COLOR_GRAY2RGBA);
  out.delete();
  const blob = await matToBlob(rgbaOut, "image/png");
  rgbaOut.delete();
  return { blob, scale: s };
}

async function burstFinish() {
  const b = burst;
  if (!b || !b.frames.length) throw new Error("フレームがありません");
  const frames = b.frames;
  const order = frames.map((f, i) => i).sort((x, y) => frames[y].score - frames[x].score);
  const M = Math.min(frames.length, Math.max(3, Math.ceil(frames.length * 0.6)));
  const selIdx = order.slice(0, M);
  // 反射があればライトなしの最良フレームを必ず含める
  const refF = frames[order[0]];
  if (refF.glare > 0.003) {
    const alt = order.find((i) => frames[i].torch !== refF.torch);
    if (alt != null && !selIdx.includes(alt)) selIdx.push(alt);
  }
  const sel = selIdx.map((i) => frames[i]);
  // 位置合わせ
  let aligned = 0;
  for (let i = 1; i < sel.length; i++) {
    const out = alignECC(sel[0].mat, sel[i].mat);
    if (out) { sel[i].mat.delete(); sel[i].mat = out; aligned++; }
  }
  const merged = sel.length > 1 ? mergeFrames(sel, 0) : sel[0].mat.clone();

  const mg = new cv.Mat();
  cv.cvtColor(merged, mg, cv.COLOR_RGBA2GRAY);
  const ts = textStats(mg);
  const metrics = {
    frames: frames.length, used: sel.length, aligned,
    quadFound: b.quadFound, sharp: refF.sharp, glare: glareRatio(mg, 250), bright: cv.mean(mg)[0],
    charH: ts.charH, textCount: ts.count, width: merged.cols, height: merged.rows,
    torchFrames: frames.filter((f) => f.torch).length,
    eccError: features.eccError || null,
  };
  mg.delete();

  // 文字認識用：合成画像＋上位2枚（1枚しかないときは前処理違い）
  const ocr = [];
  ocr.push(await prepOCR(merged, ts.charH, "bin"));
  const top = sel.slice(0, 2);
  if (top.length >= 2) {
    ocr.push(await prepOCR(top[0].mat, ts.charH, "bin"));
    ocr.push(await prepOCR(top[1].mat, ts.charH, "bin"));
  } else {
    ocr.push(await prepOCR(merged, ts.charH, "otsu"));
    ocr.push(await prepOCR(merged, ts.charH, "gray"));
  }

  const photo = await matToBlob(merged, "image/jpeg", 0.92);
  const tw = 320, th = Math.round((merged.rows * tw) / merged.cols);
  const thumbMat = new cv.Mat();
  cv.resize(merged, thumbMat, new cv.Size(tw, Math.max(1, th)), 0, 0, cv.INTER_AREA);
  const thumb = await matToBlob(thumbMat, "image/jpeg", 0.8);
  thumbMat.delete();
  merged.delete();
  let orig = null;
  if (b.opts.saveOriginal && b.bestBitmap) orig = await bitmapToBlob(b.bestBitmap, "image/jpeg", 0.9);
  burstReset();
  return { photo, thumb, orig, ocr, metrics };
}

// ---------- メッセージ ----------
self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    let result;
    if (type === "init") { await loadCV(e.data.url); result = { ...features }; }
    else if (type === "analyze") result = analyze(e.data.bitmap);
    else if (type === "burstStart") result = burstStart(e.data.opts);
    else if (type === "burstFrame") result = burstFrame(e.data.bitmap, e.data.torch);
    else if (type === "burstFinish") result = await burstFinish();
    else if (type === "burstCancel") result = burstReset();
    else if (type === "resetPreview") { if (prevSmall) prevSmall.delete(); prevSmall = null; result = true; }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    if (type && type.startsWith("burst")) { try { burstReset(); } catch (_) { /* noop */ } }
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
