// 文字認識（Tesseract.js・端末内処理）
/* global Tesseract */
import { blocksToLines } from "./text.js";

const base = new URL("../vendor/tesseract/", import.meta.url).href;
export const OCR_PATHS = {
  workerPath: base + "worker.min.js",
  corePath: base + "core",
  langPath: base + "lang",
};

let scheduler = null;
let initPromise = null;
export let ocrWorkerCount = 0;

function chooseWorkerCount() {
  const mem = navigator.deviceMemory || 4;
  const cpu = navigator.hardwareConcurrency || 4;
  if (mem >= 6 && cpu >= 6) return 3;
  if (mem >= 4 && cpu >= 4) return 2;
  return 1;
}

/** 認識エンジンの準備（言語データは端末内のキャッシュから読む） */
export function initOCR(onProgress) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (typeof Tesseract === "undefined") throw new Error("文字認識エンジンが読み込めません");
    const n = chooseWorkerCount();
    scheduler = Tesseract.createScheduler();
    for (let i = 0; i < n; i++) {
      const w = await Tesseract.createWorker(["jpn", "eng"], 1, {
        ...OCR_PATHS,
        workerBlobURL: false,
        gzip: true,
        cacheMethod: "none",
        logger: (m) => onProgress && onProgress({ worker: i, total: n, ...m }),
      });
      await w.setParameters({
        tessedit_pageseg_mode: "6",
        preserve_interword_spaces: "1",
        user_defined_dpi: "300",
      });
      scheduler.addWorker(w);
      ocrWorkerCount = i + 1;
    }
    return n;
  })();
  initPromise.catch(() => { initPromise = null; });
  return initPromise;
}

/**
 * 複数画像を並列で認識
 * @param {{blob: Blob, scale: number}[]} images
 * @returns {Promise<{lines, text, confidence}[]>}
 */
export async function recognizeAll(images, onEach) {
  await initOCR();
  let done = 0;
  return Promise.all(
    images.map(async (img) => {
      const r = await scheduler.addJob("recognize", img.blob, {}, { text: true, blocks: true });
      done++;
      onEach && onEach(done, images.length);
      const data = r.data || r;
      return { lines: blocksToLines(data.blocks, img.scale), text: data.text, confidence: data.confidence };
    }),
  );
}
