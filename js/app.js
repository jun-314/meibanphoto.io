// 銘板撮影アプリ 本体（画面遷移・撮影フロー）
import { settings } from "./settings.js";
import { Camera } from "./camera.js";
import { detector } from "./detector.js";
import { initOCR } from "./ocr.js";
import { AutoCapture, CONDITIONS } from "./autocapture.js";
import { startMotion, stopMotion } from "./motion.js";
import { captureBurst, feedStill, finishAndRecognize } from "./pipeline.js";
import { unlockAudio, play } from "./sound.js";
import { db } from "./db.js";
import { Viewer } from "./viewer.js";
import { FIELDS, FIELD_GROUPS, visibleFields, typeById, expectedFields, fieldByKey } from "./fields.js";
import { baseName, buildText, download, shareFiles, fmtDateTime } from "./export.js";
import { missingFiles, downloadVendor, registerSW, storageInfo, requestPersist, TOTAL_BYTES, VENDOR_CACHE } from "./offline.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const mb = (b) => (b / 1048576).toFixed(1) + "MB";
const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

const state = {
  screen: "home",
  ready: false,
  camera: null,
  running: false,       // 判定ループ
  capturing: false,
  ac: new AutoCapture(),
  lastAnalysis: null,
  smoothQuad: null,
  wakeLock: null,
  rec: null,            // 表示中の記録
  recFrom: "home",
  urls: {},
  viewer: null,
  timeoutShown: false,
};

// ---------- 画面遷移 ----------
function show(name, { push = false, replace = false } = {}) {
  state.screen = name;
  $$(".screen").forEach((s) => s.classList.toggle("active", s.id === "scr-" + name));
  const nav = $("#scr-" + name).dataset.nav;
  document.body.classList.toggle("no-nav", nav === "none");
  $$("#tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.go === nav));
  if (push) history.pushState({ s: name }, "");
  else if (replace) history.replaceState({ s: name }, "");
  if (name === "history") renderHistory();
  if (name === "settings") renderSettings();
}

window.addEventListener("popstate", () => {
  if (state.screen === "camera") { stopCamera(); show("home", { push: false }); }
  else if (state.screen === "result") { revokeUrls(); show(state.recFrom === "history" ? "history" : "home"); }
});

function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.tid);
  toast.tid = setTimeout(() => (t.hidden = true), ms);
}

function busy(on, text = "", sub = "", frac = null) {
  $("#busy").hidden = !on;
  if (!on) return;
  $("#busy-text").textContent = text;
  $("#busy-sub").textContent = sub;
  $("#busy-bar").style.width = frac == null ? "0" : Math.round(frac * 100) + "%";
}

function confirmDlg(text, okLabel = "削除する") {
  return new Promise((res) => {
    const d = $("#dlg");
    $("#dlg-text").textContent = text;
    $("#dlg-ok").textContent = okLabel;
    d.returnValue = "";
    d.onclose = () => res(d.returnValue === "ok");
    d.showModal();
  });
}

// ---------- 画面スリープ防止 ----------
async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener("release", () => (state.wakeLock = null));
    } else if (!on && state.wakeLock) {
      await state.wakeLock.release();
      state.wakeLock = null;
    }
  } catch (_) { /* 非対応 */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (state.screen === "camera" || state.capturing)) keepAwake(true);
});

// ---------- 準備（オフライン・エンジン） ----------
async function checkReady() {
  const badge = $("#prep-badge"), text = $("#prep-text"), btn = $("#btn-prep");
  let missing = [];
  try { missing = await missingFiles(); } catch (_) { missing = []; }
  if (missing.length) {
    badge.textContent = "未準備";
    badge.className = "badge warn";
    const size = missing.reduce((s, f) => s + f.size, 0);
    text.textContent = `初回は文字認識データなど（約${mb(size)}）を端末に保存します。Wi-Fi環境での読み込みをおすすめします。`;
    btn.textContent = `準備する（約${mb(size)}）`;
    btn.hidden = false;
    return;
  }
  btn.hidden = true;
  await startEngines();
}

async function prepare() {
  const btn = $("#btn-prep"), bar = $("#prep-progress"), detail = $("#prep-detail");
  btn.disabled = true;
  bar.hidden = false;
  try {
    await downloadVendor(({ file, loaded, total }) => {
      $(".progress-bar", bar).style.width = Math.round((loaded / total) * 100) + "%";
      detail.textContent = `${file.label}… ${mb(loaded)} / ${mb(total)}`;
    });
    requestPersist();
    detail.textContent = "";
    bar.hidden = true;
    btn.hidden = true;
    await startEngines();
  } catch (e) {
    detail.textContent = "読み込みに失敗しました：" + e.message + "（通信状態を確認して再度お試しください）";
    btn.disabled = false;
  }
}

async function startEngines() {
  const badge = $("#prep-badge"), text = $("#prep-text"), detail = $("#prep-detail");
  badge.textContent = "起動中";
  badge.className = "badge";
  text.textContent = "画像処理と文字認識の準備をしています…";
  try {
    await detector.init();
    detail.textContent = "文字認識を起動中…";
    await initOCR((m) => {
      if (m.status && typeof m.progress === "number") detail.textContent = `文字認識を起動中…（${m.worker + 1}/${m.total}）`;
    });
    detail.textContent = "";
    state.ready = true;
    badge.textContent = "準備完了";
    badge.className = "badge ok";
    text.textContent = "圏外でも撮影・文字起こしができます。";
    $("#btn-start").disabled = false;
  } catch (e) {
    badge.textContent = "エラー";
    badge.className = "badge ng";
    text.textContent = "準備に失敗しました：" + e.message;
    $("#btn-prep").hidden = false;
    $("#btn-prep").disabled = false;
    $("#btn-prep").textContent = "もう一度準備する";
  }
}

// ---------- カメラ ----------
function renderConds(conds) {
  $("#cam-conds").innerHTML = CONDITIONS.map((c) => {
    const v = conds ? conds[c.key] : null;
    return `<span class="cond ${v == null ? "" : v ? "on" : "off"}">${v ? "✓" : "・"}${c.label}</span>`;
  }).join("");
}

function updateTorchUI() {
  const cam = state.camera;
  const btn = $("#btn-torch");
  if (!cam || !cam.torchSupported) { btn.hidden = true; return; }
  btn.hidden = false;
  const mode = settings.get("torchMode");
  $("#torch-label").innerHTML = `ライト<br>${{ auto: "自動", on: "ON", off: "OFF" }[mode]}`;
  btn.classList.toggle("lit", cam.torchOn);
}

async function startCamera(nav = { push: true }) {
  show("camera", nav);
  keepAwake(true);
  startMotion();
  $("#cam-msg").textContent = "カメラを起動しています…";
  $("#cam-msg").classList.remove("ready");
  $("#cam-fail").hidden = true;
  $("#cam-timeout").hidden = true;
  renderConds(null);
  try {
    if (!state.camera) state.camera = new Camera($("#cam-video"));
    const info = await state.camera.start();
    $("#cam-res").textContent = `${info.width}×${info.height}`;
    if (settings.get("torchMode") === "on") await state.camera.setTorch(true);
    updateTorchUI();
    updateZoomUI();
    if (!info.torch) toast("この端末はライトを操作できません。明るい場所で撮影してください", 4000);
    await detector.resetPreview();
    state.ac.reset();
    state.timeoutShown = false;
    state.running = true;
    loop();
  } catch (e) {
    $("#cam-msg").textContent = "カメラを使えません：" + (e.name === "NotAllowedError" ? "カメラの使用を許可してください" : e.message);
  }
}

function stopCamera() {
  state.running = false;
  if (state.camera) state.camera.stop();
  stopMotion();
  keepAwake(false);
  const cv = $("#cam-overlay");
  cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);
}

function updateZoomUI() {
  const z = state.camera ? state.camera.zoom : 1;
  $("#zoom-val").textContent = z.toFixed(1) + "×";
}

/** 映像の表示範囲（object-fit: contain） */
function videoRect() {
  const v = $("#cam-video"), view = $("#cam-view");
  const W = view.clientWidth, H = view.clientHeight;
  const vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  const s = Math.min(W / vw, H / vh);
  return { x: (W - vw * s) / 2, y: (H - vh * s) / 2, w: vw * s, h: vh * s };
}

function drawOverlay(a, res) {
  const cv = $("#cam-overlay");
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const r = videoRect();
  // 四隅の表示は少しなめらかに
  if (a && a.quad) {
    if (!state.smoothQuad) state.smoothQuad = a.quad.map((p) => p.slice());
    else state.smoothQuad = state.smoothQuad.map((p, i) => [p[0] * 0.4 + a.quad[i][0] * 0.6, p[1] * 0.4 + a.quad[i][1] * 0.6]);
  } else state.smoothQuad = null;
  const q = state.smoothQuad;
  if (!q) {
    // 目安の枠
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.setLineDash([10, 8]);
    g.lineWidth = 2;
    g.strokeRect(r.x + r.w * 0.08, r.y + r.h * 0.2, r.w * 0.84, r.h * 0.6);
    g.setLineDash([]);
    return;
  }
  const pts = q.map(([x, y]) => [r.x + x * r.w, r.y + y * r.h]);
  const color = res.allOk ? "#37c978" : res.conds.frame ? "#f5c518" : "#ff5a5f";
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = res.allOk ? "rgba(55,201,120,0.18)" : "rgba(245,197,24,0.10)";
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = color;
  g.stroke();
  g.fillStyle = color;
  pts.forEach(([x, y]) => { g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill(); });
}

function setShutterProgress(p) {
  $("#sh-prog").style.strokeDashoffset = String(289 * (1 - p));
}

async function loop() {
  let lastT = 0;
  while (state.running) {
    const cam = state.camera;
    if (!cam || !cam.stream) break;
    await cam.nextFrame();
    const now = performance.now();
    if (now - lastT < 90) continue;
    lastT = now;
    if (state.capturing || !state.running) continue;
    let a;
    try {
      a = await detector.analyze(await cam.grabSmall(720));
    } catch (e) {
      await new Promise((r) => setTimeout(r, 200));
      continue;
    }
    if (!state.running || state.capturing) continue;
    state.lastAnalysis = a;
    const crop = cam.cropRect();
    const res = state.ac.update(a, {
      torchOn: cam.torchOn,
      captureLong: Math.max(crop.w, crop.h),
      minCharPx: settings.get("minCharPx"),
    });
    // ライト自動点灯
    if (res.wantTorch && settings.get("torchMode") === "auto" && cam.torchSupported && !cam.torchOn) {
      await cam.setTorch(true);
      updateTorchUI();
      toast("暗いためライトを点灯しました");
    }
    let msg = res.message;
    if (!res.conds.light && !cam.torchSupported) msg = "暗いです。明るい場所で撮影してください";
    $("#cam-msg").textContent = msg;
    $("#cam-msg").classList.toggle("ready", res.allOk);
    renderConds(res.conds);
    drawOverlay(a, res);
    setShutterProgress(res.progress);
    if (res.timedOut && !state.timeoutShown) {
      state.timeoutShown = true;
      $("#cam-timeout").hidden = false;
      $("#cam-timeout").textContent = `満たしていない条件：${res.unmet.map((u) => u.label).join("・") || "なし"}\n手動シャッターで撮影できます`;
      $("#btn-shutter").classList.add("pulse");
      setTimeout(() => ($("#cam-timeout").hidden = true), 5000);
    }
    if (res.trigger) await capture(false);
  }
}

async function capture(manual) {
  if (state.capturing || !state.camera || !state.camera.stream) return;
  state.capturing = true;
  $("#btn-shutter").classList.remove("pulse");
  $("#cam-timeout").hidden = true;
  $("#cam-fail").hidden = true;
  setShutterProgress(0);
  const scr = $("#scr-camera");
  play("shutter");
  scr.classList.remove("flash"); void scr.offsetWidth; scr.classList.add("flash");
  $("#cam-msg").textContent = "撮影中… 動かさないでください";
  const t0 = performance.now();
  try {
    const a = state.lastAnalysis;
    await captureBurst(state.camera, {
      previewQuad: a && a.quad ? a.quad : null,
      onFrame: (i, n) => ($("#cam-msg").textContent = `撮影中… ${i}/${n}`),
    });
    state.burstMs = Math.round(performance.now() - t0);
    await processAndShow(performance.now(), manual);
  } catch (e) {
    busy(false);
    try { await detector.burstCancel(); } catch (_) { /* noop */ }
    play("fail");
    showFail("処理に失敗しました：" + e.message);
  } finally {
    state.capturing = false;
  }
}

function showFail(text) {
  const f = $("#cam-fail");
  f.textContent = text;
  f.hidden = false;
  clearTimeout(showFail.tid);
  showFail.tid = setTimeout(() => (f.hidden = true), 5000);
  state.ac.reset();
  state.timeoutShown = false;
}

async function processAndShow(t0, manual, fromStill = false) {
  const stageText = { merge: "合成・補正中…", ocr: "文字認識中…", extract: "項目を整理中…" };
  busy(true, "合成・補正中…", "", 0.1);
  const out = await finishAndRecognize({
    lastAnalysis: state.lastAnalysis,
    onStage: (st, d, t) => {
      const frac = st === "merge" ? 0.15 : st === "ocr" ? 0.3 + 0.6 * ((d || 0) / (t || 3)) : 0.95;
      busy(true, stageText[st], st === "ocr" && t ? `${d}/${t}` : "", frac);
    },
  });
  busy(false);
  out.record.metrics.procMs = Math.round(performance.now() - t0); // 連写終了〜結果表示
  out.record.metrics.burstMs = fromStill ? 0 : state.burstMs;
  out.record.metrics.manual = !!manual;
  out.record.metrics.still = fromStill;
  if (out.status === "fail") {
    play("fail");
    const msg = `認識できませんでした：${out.reason}`;
    if (fromStill) toast(msg, 4000);
    else showFail(msg);
    return;
  }
  await db.save(out.record, out.blobs).catch((e) => toast("保存できませんでした：" + e.message, 4000));
  play(out.status === "ok" ? "success" : "caution");
  if (settings.get("autoDownload")) download(out.blobs.photo, baseName(out.record) + ".jpg");
  if (!fromStill) stopCamera();
  await openResult(out.record, fromStill ? "home" : "camera", out.blobs);
}

// ---------- 結果 ----------
function revokeUrls() {
  Object.values(state.urls).forEach((u) => u && URL.revokeObjectURL(u));
  state.urls = {};
}

async function openResult(rec, from, blobs) {
  state.rec = rec;
  state.recFrom = from;
  revokeUrls();
  const photo = (blobs && blobs.photo) || (await db.blob(rec.id, "photo"));
  const orig = rec.hasOrig ? (blobs && blobs.orig) || (await db.blob(rec.id, "orig")) : null;
  state.urls.photo = photo ? URL.createObjectURL(photo) : "";
  state.urls.orig = orig ? URL.createObjectURL(orig) : "";
  state.blobs = { photo, orig };
  show("result", from === "camera" ? { replace: true } : { push: true });
  setTab("photo");
  $$("#seg-img button").forEach((b) => b.classList.toggle("active", b.dataset.img === "photo"));
  $("#seg-img [data-img=orig]").disabled = !orig;
  if (!state.viewer) state.viewer = new Viewer($("#viewer"));
  state.viewer.setSrc(state.urls.photo);
  renderResult();
}

function renderResult() {
  const rec = state.rec;
  const t = typeById(rec.typeId);
  const name = (rec.fields.equipmentName && rec.fields.equipmentName.value) || (t ? t.name : "機器不明");
  $("#res-title").textContent = name;
  $("#res-sub").textContent = `${fmtDateTime(rec.createdAt)}${rec.site ? "・" + rec.site : ""}`;
  updateMissing();
  $("#res-site").value = rec.site || "";
  $("#res-name").value = (rec.fields.equipmentName && rec.fields.equipmentName.value) || "";
  $("#res-name").classList.toggle("low", !!(rec.fields.equipmentName && rec.fields.equipmentName.low));

  const vis = visibleFields(rec.typeId, rec.fields).filter((f) => f.key !== "equipmentName");
  const exp = new Set(expectedFields(rec.typeId));
  $("#res-fields").innerHTML = FIELD_GROUPS.map((g) => {
    const fs = vis.filter((f) => f.group === g.id);
    if (!fs.length) return "";
    const title = g.id === "type" && t ? `${g.label}（${t.short}）` : g.label;
    return `<div class="fgroup"><div class="fgroup-title">${esc(title)}</div>${fs.map((f) => {
      const v = rec.fields[f.key];
      const val = v ? v.value : "";
      const cls = [v && v.low ? "low" : "", !val ? "empty" : ""].join(" ");
      const ph = exp.has(f.key) ? "（読めず）" : "";
      return `<div class="frow"><button class="frow-label ${v && v.bbox ? "has-pos" : ""}" data-key="${f.key}">${esc(f.label)}</button><input type="text" class="${cls}" data-key="${f.key}" value="${esc(val)}" placeholder="${ph}"></div>`;
    }).join("")}</div>`;
  }).join("");
  renderFullText();
}

/** 読めなかった項目の表示（手入力で埋まれば消える） */
function updateMissing() {
  const rec = state.rec;
  const missing = expectedFields(rec.typeId).filter((k) => !rec.fields[k] || !rec.fields[k].value);
  const st = $("#res-status");
  st.textContent = missing.length ? "一部未読" : "読取完了";
  st.className = "badge " + (missing.length ? "warn" : "ok");
  const mn = $("#res-missing");
  mn.hidden = !missing.length;
  mn.innerHTML = `読めなかった項目：<b>${missing.map((k) => esc(fieldByKey(k).label)).join("、")}</b><br><span class="small muted">写真を見て入力できます</span>`;
}

function renderFullText() {
  const rec = state.rec;
  const pre = $("#res-full");
  if (rec.textEdited || !rec.lines) { pre.textContent = rec.fullText || ""; return; }
  pre.innerHTML = rec.lines.map((l) => {
    const chars = Array.from(l.t);
    let html = "", inLow = false;
    chars.forEach((c, i) => {
      const low = l.low[i] === "1";
      if (low && !inLow) { html += '<span class="low">'; inLow = true; }
      if (!low && inLow) { html += "</span>"; inLow = false; }
      html += esc(c);
    });
    if (inLow) html += "</span>";
    return html;
  }).join("\n");
}

let saveTid = null;
function saveRecSoon() {
  clearTimeout(saveTid);
  saveTid = setTimeout(() => state.rec && db.update(state.rec).catch(() => {}), 400);
}

function setTab(name) {
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".tab-body").forEach((b) => b.classList.toggle("active", b.id === "tab-" + name));
  if (name === "photo" && state.viewer) requestAnimationFrame(() => state.viewer.fit());
}

function goBackFromResult() {
  history.back();
}

function fieldsText(rec) {
  return buildText(rec).split("【全文】")[0].trim();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (_) {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand("copy"); ta.remove();
  }
  toast("コピーしました");
}

// ---------- 履歴 ----------
let histUrls = [];
async function renderHistory() {
  histUrls.forEach((u) => URL.revokeObjectURL(u));
  histUrls = [];
  const q = $("#hist-q").value.trim().toLowerCase();
  const all = await db.list().catch(() => []);
  const list = q
    ? all.filter((r) => [r.site, r.fullText, ...Object.values(r.fields || {}).map((f) => f.value)].join(" ").toLowerCase().includes(q))
    : all;
  $("#hist-count").textContent = `${list.length}件`;
  $("#hist-empty").hidden = list.length > 0;
  const ul = $("#hist-list");
  ul.innerHTML = "";
  for (const r of list) {
    const t = typeById(r.typeId);
    const name = (r.fields.equipmentName && r.fields.equipmentName.value) || (t ? t.name : "機器不明");
    const model = (r.fields.model && r.fields.model.value) || "—";
    const li = document.createElement("li");
    li.className = "hist-item";
    li.innerHTML = `<img alt=""><div class="hist-main"><div class="hist-name ellipsis">${esc(name)}</div><div class="hist-meta ellipsis">型式：${esc(model)}</div><div class="hist-meta ellipsis">${fmtDateTime(r.createdAt)}${r.site ? "・" + esc(r.site) : ""}</div></div>`;
    li.addEventListener("click", () => openResult(r, "history"));
    ul.appendChild(li);
    db.blob(r.id, "thumb").then((b) => {
      if (!b) return;
      const u = URL.createObjectURL(b);
      histUrls.push(u);
      $("img", li).src = u;
    });
  }
  const s = await storageInfo();
  $("#storage-info").textContent = s.quota ? `使用量 ${mb(s.usage)}（上限の目安 ${mb(s.quota)}）` : "";
}

// ---------- 設定 ----------
async function renderSettings() {
  const st = settings.all();
  $("#set-volume").value = st.volume;
  $("#vol-val").textContent = st.volume;
  $("#set-vibrate").checked = st.vibrate;
  $("#set-frames").value = st.frames;
  $("#frames-val").textContent = st.frames + "枚";
  $("#set-autodl").checked = st.autoDownload;
  $("#set-orig").checked = st.saveOriginal;
  const s = await storageInfo();
  $("#set-storage").textContent = `使用量 ${mb(s.usage)}${s.quota ? " ／ 上限の目安 " + mb(s.quota) : ""}・${s.persisted ? "消されにくい設定：有効" : "消されにくい設定：未設定"}・認識データ約${mb(TOTAL_BYTES)}`;
}

// ---------- 写真から読み込む ----------
async function processStillBlob(blob) {
  if (!state.ready) { toast("準備が終わってからお試しください"); return; }
  const t0 = performance.now();
  busy(true, "読み込み中…", "", 0.05);
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
    state.lastAnalysis = null;
    await feedStill(bmp);
    await processAndShow(t0, true, true);
  } catch (e) {
    busy(false);
    try { await detector.burstCancel(); } catch (_) { /* noop */ }
    play("fail");
    toast("処理に失敗しました：" + e.message, 4000);
  }
}

// ---------- イベント ----------
function bind() {
  $$("#tabbar button").forEach((b) => b.addEventListener("click", () => show(b.dataset.go)));
  $("#btn-prep").addEventListener("click", prepare);
  $("#in-site").value = settings.get("site");
  $("#in-site").addEventListener("input", (e) => settings.set("site", e.target.value.trim()));

  $("#btn-start").addEventListener("click", () => {
    unlockAudio(); // 音の再生許可
    keepAwake(true); // 画面スリープ防止
    startCamera();
  });
  $("#in-file").addEventListener("change", (e) => {
    unlockAudio();
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) processStillBlob(f);
  });

  // カメラ
  $("#btn-cam-back").addEventListener("click", () => history.back());
  $("#btn-shutter").addEventListener("click", () => capture(true));
  $("#btn-torch").addEventListener("click", async () => {
    const order = ["auto", "on", "off"];
    const next = order[(order.indexOf(settings.get("torchMode")) + 1) % 3];
    settings.set("torchMode", next);
    if (next === "on") await state.camera.setTorch(true);
    if (next === "off") await state.camera.setTorch(false);
    updateTorchUI();
  });
  $("#btn-zoom-in").addEventListener("click", async () => { await state.camera.setZoom(state.camera.zoom * 1.25); updateZoomUI(); });
  $("#btn-zoom-out").addEventListener("click", async () => { await state.camera.setZoom(state.camera.zoom / 1.25); updateZoomUI(); });
  $("#cam-view").addEventListener("click", (e) => {
    const r = videoRect();
    const view = $("#cam-view").getBoundingClientRect();
    const nx = (e.clientX - view.left - r.x) / r.w, ny = (e.clientY - view.top - r.y) / r.h;
    if (nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1 && state.camera) state.camera.focusAt(nx, ny);
  });

  // 結果
  $("#btn-res-back").addEventListener("click", goBackFromResult);
  $$(".tab").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
  $$("#seg-img button").forEach((b) => b.addEventListener("click", () => {
    if (b.disabled) return;
    $$("#seg-img button").forEach((x) => x.classList.toggle("active", x === b));
    state.viewer.setSrc(state.urls[b.dataset.img]);
  }));
  $("#res-fields").addEventListener("click", (e) => {
    const lb = e.target.closest(".frow-label");
    if (!lb) return;
    const f = state.rec.fields[lb.dataset.key];
    if (!f || !f.bbox) { toast("写真上の位置がありません"); return; }
    $$("#seg-img button").forEach((x) => x.classList.toggle("active", x.dataset.img === "photo"));
    state.viewer.setSrc(state.urls.photo);
    setTab("photo");
    setTimeout(() => state.viewer.highlight(f.bbox), 60);
  });
  $("#res-fields").addEventListener("input", (e) => {
    const k = e.target.dataset.key;
    if (!k) return;
    const old = state.rec.fields[k] || {};
    state.rec.fields[k] = { ...old, value: e.target.value.trim(), src: "user", low: false };
    e.target.classList.remove("low", "empty");
    saveRecSoon();
  });
  $("#res-fields").addEventListener("change", () => updateMissing());
  $("#res-site").addEventListener("input", (e) => { state.rec.site = e.target.value.trim(); saveRecSoon(); });
  $("#res-name").addEventListener("input", (e) => {
    const old = state.rec.fields.equipmentName || {};
    state.rec.fields.equipmentName = { ...old, value: e.target.value.trim(), src: "user", low: false };
    e.target.classList.remove("low");
    $("#res-title").textContent = e.target.value.trim() || "機器不明";
    saveRecSoon();
  });
  $("#btn-edit-full").addEventListener("click", () => {
    const ta = $("#res-full-edit"), pre = $("#res-full"), btn = $("#btn-edit-full");
    if (ta.hidden) {
      ta.value = state.rec.fullText || "";
      ta.hidden = false; pre.hidden = true; btn.textContent = "完了";
      ta.focus();
    } else {
      if (ta.value !== state.rec.fullText) { state.rec.fullText = ta.value; state.rec.textEdited = true; saveRecSoon(); }
      ta.hidden = true; pre.hidden = false; btn.textContent = "編集";
      renderFullText();
    }
  });
  $("#btn-copy-fields").addEventListener("click", () => copy(fieldsText(state.rec)));
  $("#btn-copy-full").addEventListener("click", () => copy(state.rec.fullText || ""));
  const photoFile = () => {
    const kind = $("#seg-img .active").dataset.img;
    const blob = state.blobs[kind] || state.blobs.photo;
    return new File([blob], baseName(state.rec) + (kind === "orig" ? "_元画像" : "") + ".jpg", { type: "image/jpeg" });
  };
  const txtFile = () => new File([buildText(state.rec)], baseName(state.rec) + ".txt", { type: "text/plain;charset=utf-8" });
  $("#btn-save-photo").addEventListener("click", () => { const f = photoFile(); download(f, f.name); toast("ダウンロードしました（Download フォルダ）"); });
  $("#btn-share-photo").addEventListener("click", () => shareFiles([photoFile()], "銘板写真"));
  $("#btn-save-txt").addEventListener("click", () => { const f = txtFile(); download(f, f.name); toast("テキストを保存しました"); });
  $("#btn-share-txt").addEventListener("click", () => shareFiles([txtFile()], "銘板文字起こし"));
  $("#btn-next").addEventListener("click", () => {
    unlockAudio();
    revokeUrls();
    startCamera({ replace: true });
  });

  // 履歴
  $("#hist-q").addEventListener("input", () => { clearTimeout(bind.qt); bind.qt = setTimeout(renderHistory, 200); });
  $("#btn-purge").addEventListener("click", async () => {
    const days = +$("#sel-purge").value;
    const label = $("#sel-purge").selectedOptions[0].textContent;
    if (!(await confirmDlg(`${label}の履歴を削除します。元に戻せません。`))) return;
    const n = await db.removeBefore(days ? Date.now() - days * 864e5 : Infinity);
    toast(`${n}件削除しました`);
    renderHistory();
  });

  // 設定
  $("#set-volume").addEventListener("input", (e) => { settings.set("volume", +e.target.value); $("#vol-val").textContent = e.target.value; });
  $("#set-volume").addEventListener("change", () => { unlockAudio(); play("success"); });
  $("#set-vibrate").addEventListener("change", (e) => settings.set("vibrate", e.target.checked));
  $("#set-frames").addEventListener("input", (e) => { settings.set("frames", +e.target.value); $("#frames-val").textContent = e.target.value + "枚"; });
  $("#set-autodl").addEventListener("change", (e) => settings.set("autoDownload", e.target.checked));
  $("#set-orig").addEventListener("change", (e) => settings.set("saveOriginal", e.target.checked));
  $$("[data-test-sound]").forEach((b) => b.addEventListener("click", () => { unlockAudio(); play(b.dataset.testSound); }));
  $("#btn-persist").addEventListener("click", async () => {
    const ok = await requestPersist();
    toast(ok ? "保存領域を消されにくくしました" : "ブラウザが許可しませんでした（ホーム画面に追加すると許可されやすくなります）", 4000);
    renderSettings();
  });
  $("#btn-reprep").addEventListener("click", async () => {
    if (!(await confirmDlg("認識データを削除して再取得します（約27MB・通信が必要）。", "再取得する"))) return;
    await caches.delete(VENDOR_CACHE);
    location.reload();
  });
}

// ---------- 起動 ----------
async function main() {
  bind();
  renderConds(null);
  registerSW();
  await checkReady();
  if (isLocal) window.__meiban = { processStillBlob, state, db };
}
main();
