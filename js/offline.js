// オフライン準備：大きなライブラリ・認識データを端末に保存し、進み具合を表示する
export const VENDOR_CACHE = "meiban-vendor-v1"; // sw.js と同じ名前

const root = new URL("../", import.meta.url).href;
export const VENDOR_FILES = [
  { path: "vendor/opencv/opencv.js", label: "画像処理（OpenCV）", size: 10872779 },
  { path: "vendor/tesseract/worker.min.js", label: "文字認識エンジン", size: 111307 },
  { path: "vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js", label: "文字認識エンジン本体", size: 3905767, group: "core" },
  { path: "vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js", label: "文字認識エンジン本体", size: 3899472, group: "core" },
  { path: "vendor/tesseract/core/tesseract-core-lstm.wasm.js", label: "文字認識エンジン本体", size: 3896484, group: "core" },
  { path: "vendor/tesseract/lang/jpn.traineddata.gz", label: "日本語の認識データ", size: 2030256 },
  { path: "vendor/tesseract/lang/eng.traineddata.gz", label: "英数字の認識データ", size: 2952873 },
];
export const TOTAL_BYTES = VENDOR_FILES.reduce((s, f) => s + f.size, 0);

const url = (f) => root + f.path;

/** 未保存のファイル一覧 */
export async function missingFiles() {
  if (!("caches" in window)) return [];
  const c = await caches.open(VENDOR_CACHE);
  const out = [];
  for (const f of VENDOR_FILES) if (!(await c.match(url(f)))) out.push(f);
  return out;
}

/** ダウンロードして保存（進捗コールバック付き） */
export async function downloadVendor(onProgress) {
  if (!("caches" in window)) return;
  const c = await caches.open(VENDOR_CACHE);
  const missing = await missingFiles();
  const total = missing.reduce((s, f) => s + f.size, 0);
  let done = 0;
  for (const f of missing) {
    const res = await fetch(url(f), { cache: "no-store" });
    if (!res.ok) throw new Error(`${f.label} を取得できません（${res.status}）`);
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      chunks.push(value);
      got += value.length;
      onProgress && onProgress({ file: f, loaded: done + Math.min(got, f.size), total });
    }
    const type = res.headers.get("content-type") || (f.path.endsWith(".js") ? "text/javascript" : "application/octet-stream");
    await c.put(url(f), new Response(new Blob(chunks, { type }), { headers: { "content-type": type } }));
    done += f.size;
    onProgress && onProgress({ file: f, loaded: done, total });
  }
}

/** Service Worker の登録（localhost では開発中の混乱を避けるため ?sw=1 のときだけ） */
export async function registerSW() {
  if (!("serviceWorker" in navigator)) return null;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (local && !new URLSearchParams(location.search).has("sw")) {
    const regs = await navigator.serviceWorker.getRegistrations();
    regs.forEach((r) => r.unregister());
    return null;
  }
  try {
    return await navigator.serviceWorker.register("sw.js");
  } catch (_) {
    return null;
  }
}

export async function storageInfo() {
  const out = { usage: 0, quota: 0, persisted: false };
  try {
    if (navigator.storage && navigator.storage.estimate) Object.assign(out, await navigator.storage.estimate());
    if (navigator.storage && navigator.storage.persisted) out.persisted = await navigator.storage.persisted();
  } catch (_) { /* noop */ }
  return out;
}

export async function requestPersist() {
  try { return navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; } catch (_) { return false; }
}
