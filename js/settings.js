// 設定（端末内に保存）
const KEY = "meiban.settings.v1";
const DEFAULTS = {
  volume: 80,          // 0〜100
  vibrate: true,
  frames: 6,           // 合成枚数 5〜8
  autoDownload: false, // 撮影ごとに写真を自動ダウンロード
  saveOriginal: true,  // 元画像（連写の最良1枚）を保存
  torchMode: "auto",   // auto | on | off
  site: "",            // 現場名（前回の値）
  minCharPx: 14,       // 文字の高さの下限（撮影画像の画素）
};

let cache = null;
function load() {
  if (cache) return cache;
  try { cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; }
  catch (_) { cache = { ...DEFAULTS }; }
  return cache;
}

export const settings = {
  get(k) { return load()[k]; },
  set(k, v) {
    load()[k] = v;
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch (_) { /* 保存不可 */ }
  },
  all() { return { ...load() }; },
};
