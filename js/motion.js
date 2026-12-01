// 端末の動き（DeviceMotionEvent）
let last = null;
let listening = false;
const hist = [];

function onMotion(e) {
  const a = e.acceleration;
  const r = e.rotationRate;
  const acc = a && a.x != null ? Math.hypot(a.x, a.y, a.z) : null;
  const rot = r && r.alpha != null ? Math.hypot(r.alpha, r.beta, r.gamma) : null;
  last = { acc, rot, t: performance.now() };
  hist.push(last);
  while (hist.length && last.t - hist[0].t > 300) hist.shift();
}

export function startMotion() {
  if (listening) return;
  listening = true;
  window.addEventListener("devicemotion", onMotion);
}
export function stopMotion() {
  listening = false;
  window.removeEventListener("devicemotion", onMotion);
}

/** 直近 0.3 秒の動き。センサーが無ければ null */
export function motionLevel() {
  if (!last || performance.now() - last.t > 1000) return null;
  let acc = 0, rot = 0;
  for (const h of hist) { acc = Math.max(acc, h.acc || 0); rot = Math.max(rot, h.rot || 0); }
  return { acc, rot };
}
