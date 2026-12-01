// 自動撮影の条件判定
import { motionLevel } from "./motion.js";

export const CONDITIONS = [
  { key: "frame", label: "全体", msg: "銘板全体を枠に入れてください" },
  { key: "light", label: "明るさ", msg: "暗いです。明るくしてください" },
  { key: "size", label: "文字", msg: "もう少し近づいてください（ズーム可）" },
  { key: "tilt", label: "傾き", msg: "正面から撮影してください" },
  { key: "still", label: "静止", msg: "端末を静止してください" },
  { key: "focus", label: "ピント", msg: "ピントを合わせています" },
  { key: "glare", label: "反射", msg: "角度を少し変えてください（反射）" },
];

const HOLD_MS = 500;
export const TIMEOUT_MS = 10000;

export class AutoCapture {
  constructor() { this.reset(); }

  reset() {
    this.holdStart = null;
    this.sharpHist = [];
    this.prevQuad = null;
    this.startedAt = performance.now();
    this.darkCount = 0;
    this.lastQuadAt = 0;
  }

  /**
   * @param a 解析結果（cv-worker analyze）
   * @param ctx { torchOn, captureLong, minCharPx }
   */
  update(a, ctx) {
    const now = performance.now();
    const c = {};
    const q = a.quad;

    // ピントの履歴（直近 2 秒の最大値と比べる）
    if (q) {
      this.lastQuadAt = now;
      this.sharpHist.push({ t: now, v: a.sharp });
    } else if (now - this.lastQuadAt > 1000) this.sharpHist = [];
    while (this.sharpHist.length && now - this.sharpHist[0].t > 2000) this.sharpHist.shift();
    const sharpMax = Math.max(0, ...this.sharpHist.map((h) => h.v));

    // 四隅の移動量
    let shift = 0;
    if (q && this.prevQuad) shift = Math.max(...q.map((p, i) => Math.hypot(p[0] - this.prevQuad[i][0], p[1] - this.prevQuad[i][1])));
    this.prevQuad = q;

    const scale = ctx.captureLong / Math.max(a.w, a.h); // プレビュー画素 → 撮影画素
    const charPx = q ? a.charH * scale : 0;

    c.frame = !!q && a.margin >= 0.015;
    c.light = a.bright >= (ctx.torchOn ? 55 : 70);
    c.size = !!q && a.textCount >= 6 && charPx >= ctx.minCharPx;
    c.tilt = !!q && a.sideRatio >= 0.78 && a.angleDev <= 20;
    const m = motionLevel();
    const sensorStill = !m || (m.rot < 12 && m.acc < 0.8);
    c.still = sensorStill && (a.diff == null || a.diff < 5) && shift < 0.015;
    c.focus = !!q && a.sharp >= 8 && a.sharp >= sharpMax * 0.8;
    c.glare = (a.glare ?? 0) <= (ctx.torchOn ? 0.06 : 0.02);

    // 暗さが続いたらライトを点ける合図
    this.darkCount = a.bright < 70 ? this.darkCount + 1 : 0;
    const wantTorch = this.darkCount >= 3;

    const allOk = CONDITIONS.every((k) => c[k.key]);
    let progress = 0, trigger = false;
    if (allOk) {
      if (this.holdStart == null) this.holdStart = now;
      progress = Math.min(1, (now - this.holdStart) / HOLD_MS);
      trigger = progress >= 1;
    } else this.holdStart = null;

    const first = CONDITIONS.find((k) => !c[k.key]);
    let message = first ? first.msg : "そのまま静止…";
    if (first && first.key === "light" && ctx.torchOn) message = "暗すぎます。照明を当ててください";
    const timedOut = now - this.startedAt > TIMEOUT_MS;
    return { conds: c, allOk, progress, trigger, message, wantTorch, timedOut, charPx, unmet: CONDITIONS.filter((k) => !c[k.key]) };
  }

  /** 失敗理由の推定（撮影後の指標から） */
  static failReason(metrics, last) {
    if (!metrics.quadFound) return "全体が入っていない";
    if (metrics.bright < 50) return "暗い";
    if (metrics.glare > 0.08) return "反射";
    if (last && last.sharp && metrics.sharp < 4) return "ブレ";
    if (metrics.charH && metrics.charH < 10) return "文字が小さい";
    return "文字が読めない";
  }
}
