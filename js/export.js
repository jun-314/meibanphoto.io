// 書き出し（ダウンロード・共有・テキスト）
import { FIELDS, typeById } from "./fields.js";

const pad = (n) => String(n).padStart(2, "0");
export function fmtDateTime(ts, sep = " ") {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}${sep}${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const safe = (s) => String(s || "").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** ファイル名：撮影日時_機器種別_型式（例 20261201_1030_変圧器_XXXX） */
export function baseName(rec) {
  const d = new Date(rec.createdAt);
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const t = typeById(rec.typeId);
  const kind = safe(t ? t.short : "機器") || "機器";
  const model = safe(rec.fields.model && rec.fields.model.value) || "型式不明";
  return `${ts}_${kind}_${model}`;
}

/** テキスト（項目一覧＋全文） */
export function buildText(rec) {
  const t = typeById(rec.typeId);
  const L = [];
  L.push("銘板 文字起こし");
  L.push(`撮影日時：${fmtDateTime(rec.createdAt)}`);
  L.push(`現場名：${rec.site || ""}`);
  L.push(`機器名：${(rec.fields.equipmentName && rec.fields.equipmentName.value) || ""}`);
  L.push(`機器種別：${t ? t.name : ""}`);
  L.push("");
  L.push("【項目】");
  for (const f of FIELDS) {
    const v = rec.fields[f.key];
    if (f.group === "type" && !(v && v.value) && !(t && f.types.includes(t.id))) continue;
    L.push(`${f.label}：${(v && v.value) || ""}`);
  }
  L.push("");
  L.push("【全文】");
  L.push(rec.fullText || "");
  return L.join("\r\n") + "\r\n";
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function canShareFiles(files) {
  try { return !!(navigator.canShare && navigator.canShare({ files })); } catch (_) { return false; }
}

/** 共有（Drive・メール等）。共有できない端末はダウンロード */
export async function shareFiles(files, title) {
  if (canShareFiles(files)) {
    try {
      await navigator.share({ files, title });
      return "shared";
    } catch (e) {
      if (e && e.name === "AbortError") return "cancel";
    }
  }
  files.forEach((f) => download(f, f.name));
  return "downloaded";
}
