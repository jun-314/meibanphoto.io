// 音（アプリ内で生成）とバイブ
import { settings } from "./settings.js";

let ctx = null;

/** 撮影開始ボタンなどユーザー操作の中で呼ぶ（音の再生許可） */
export function unlockAudio() {
  try {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
  } catch (_) { /* 非対応 */ }
}

function out() {
  const g = ctx.createGain();
  g.gain.value = Math.max(0, Math.min(1, settings.get("volume") / 100));
  g.connect(ctx.destination);
  return g;
}

function tone(dest, { freq, t0, dur, type = "sine", gain = 0.5, slide = null }) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.setValueAtTime(gain, t0 + Math.max(0.01, dur - 0.04));
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(dest);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

function noise(dest, t0, dur, freq = 2500, gain = 0.8) {
  const len = Math.round(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = 0.8;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(dest);
  src.start(t0);
}

const SOUNDS = {
  // シャッター音（カシャッ）
  shutter(d, t) {
    noise(d, t, 0.05, 3200, 1.0);
    noise(d, t + 0.07, 0.08, 1800, 0.9);
  },
  // 完了音（上がる3音）
  success(d, t) {
    tone(d, { freq: 1046.5, t0: t, dur: 0.12, type: "triangle", gain: 0.5 });
    tone(d, { freq: 1318.5, t0: t + 0.11, dur: 0.12, type: "triangle", gain: 0.5 });
    tone(d, { freq: 1568, t0: t + 0.22, dur: 0.32, type: "triangle", gain: 0.55 });
  },
  // 失敗音（低いブッブー）
  fail(d, t) {
    tone(d, { freq: 190, t0: t, dur: 0.22, type: "square", gain: 0.35 });
    tone(d, { freq: 160, t0: t + 0.3, dur: 0.5, type: "square", gain: 0.35, slide: 120 });
  },
  // 注意音（同じ高さのピッ・ピッ）
  caution(d, t) {
    tone(d, { freq: 880, t0: t, dur: 0.12, type: "sine", gain: 0.6 });
    tone(d, { freq: 880, t0: t + 0.22, dur: 0.12, type: "sine", gain: 0.6 });
  },
  // 条件がそろい始めた合図（小さなクリック）
  tick(d, t) {
    tone(d, { freq: 1800, t0: t, dur: 0.03, type: "sine", gain: 0.15 });
  },
};

const VIBES = { success: [80], fail: [600], caution: [80, 120, 80], shutter: [30] };

export function play(name) {
  if (ctx && settings.get("volume") > 0) {
    try { SOUNDS[name](out(), ctx.currentTime + 0.01); } catch (_) { /* noop */ }
  }
  if (settings.get("vibrate") && VIBES[name] && navigator.vibrate) {
    try { navigator.vibrate(VIBES[name]); } catch (_) { /* noop */ }
  }
}
