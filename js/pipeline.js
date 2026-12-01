// 連写 → 合成・補正 → 文字認識 → 多数決 → 項目抽出
import { detector } from "./detector.js";
import { recognizeAll } from "./ocr.js";
import { voteResults } from "./vote.js";
import { extractFields, meaningfulChars } from "./extract.js";
import { isLowChar, charsToText } from "./text.js";
import { AutoCapture } from "./autocapture.js";
import { settings } from "./settings.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 連写。ライト点灯中は「ライトあり→なし」の両方で撮る
 * @returns 撮影枚数
 */
export async function captureBurst(camera, { previewQuad, onFrame }) {
  const n = Math.max(5, Math.min(8, settings.get("frames")));
  await detector.burstStart({ previewQuad, saveOriginal: settings.get("saveOriginal") });
  const torchWas = camera.torchOn;
  const plan = [];
  if (torchWas) {
    const on = Math.ceil(n * 0.6);
    for (let i = 0; i < n; i++) plan.push(i < on);
  } else for (let i = 0; i < n; i++) plan.push(false);

  const jobs = [];
  let count = 0;
  for (let i = 0; i < plan.length; i++) {
    if (i > 0 && plan[i] !== plan[i - 1]) {
      await camera.setTorch(plan[i]);
      await sleep(700); // 露出が落ち着くのを待つ
    }
    await camera.nextFrame();
    const bmp = await camera.grabFull();
    jobs.push(detector.burstFrame(bmp, plan[i]));
    count++;
    onFrame && onFrame(count, plan.length);
    await sleep(60);
  }
  if (torchWas && !camera.torchOn) camera.setTorch(true);
  await Promise.all(jobs);
  return count;
}

/** 静止画1枚から（写真から読み込む） */
export async function feedStill(bitmap) {
  await detector.burstStart({ previewQuad: null, saveOriginal: settings.get("saveOriginal") });
  await detector.burstFrame(bitmap, false);
}

/**
 * 合成・文字認識・抽出
 * @returns {{ status, reason?, record, blobs }}
 */
export async function finishAndRecognize({ onStage, lastAnalysis }) {
  onStage && onStage("merge", 0);
  const proc = await detector.burstFinish();
  onStage && onStage("ocr", 0, proc.ocr.length);
  const results = await recognizeAll(proc.ocr, (d, t) => onStage && onStage("ocr", d, t));
  onStage && onStage("extract");
  // 信頼度が極端に低い結果（ノイズの多いフレーム）は多数決に入れない
  const best = Math.max(...results.map((r) => r.confidence || 0));
  const conf = (r) => r.confidence || 0;
  const voters = results
    .filter((r) => conf(r) >= best * 0.6 || conf(r) >= 60)
    // 基準は合成画像（残っていれば）、次いで信頼度順
    .sort((a, b) => (a === results[0] ? -1 : b === results[0] ? 1 : conf(b) - conf(a)));
  const voted = voteResults(voters);
  const ex = extractFields(voted.lines);
  const W = proc.metrics.width, H = proc.metrics.height;

  // 項目の位置を 0〜1 に
  const fields = {};
  for (const [k, f] of Object.entries(ex.fields)) {
    fields[k] = { ...f, bbox: f.bbox ? [f.bbox[0] / W, f.bbox[1] / H, (f.bbox[2] - f.bbox[0]) / W, (f.bbox[3] - f.bbox[1]) / H] : null };
  }
  const lines = voted.lines.map((l) => ({ t: charsToText(l.chars), low: l.chars.map((c) => (isLowChar(c) ? 1 : 0)).join("") }));
  const nChars = meaningfulChars(voted.lines);
  const nFields = Object.keys(fields).filter((k) => k !== "equipmentName" && fields[k].value).length;

  let status = "ok";
  let reason = null;
  if (nChars < 8 || nFields === 0) {
    status = "fail";
    reason = AutoCapture.failReason(proc.metrics, lastAnalysis);
  } else if (ex.missing.length) status = "partial";

  const record = {
    id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    createdAt: Date.now(),
    site: settings.get("site") || "",
    typeId: ex.typeId,
    fields,
    missing: ex.missing,
    lines,
    fullText: ex.fullText,
    textEdited: false,
    status,
    photoW: W,
    photoH: H,
    hasOrig: !!proc.orig,
    metrics: { ...proc.metrics, ocrConf: results.map((r) => Math.round(r.confidence || 0)) },
  };
  return { status, reason, record, blobs: { photo: proc.photo, orig: proc.orig, thumb: proc.thumb }, ocrImages: proc.ocr, ocrResults: results };
}
