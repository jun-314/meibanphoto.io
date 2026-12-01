// カメラ映像・ライト・ズーム
export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.track = null;
    this.caps = {};
    this.torchOn = false;
    this.zoom = 1; // 表示上のズーム倍率（ハードまたは画像拡大）
    this.digitalZoom = 1;
  }

  get torchSupported() { return !!this.caps.torch; }
  get hwZoom() { return this.caps.zoom && this.caps.zoom.max > this.caps.zoom.min ? this.caps.zoom : null; }
  get zoomRange() {
    const z = this.hwZoom;
    return z ? { min: z.min, max: z.max } : { min: 1, max: 4 };
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("この端末・ブラウザではカメラを使えません");
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } },
    });
    this.track = this.stream.getVideoTracks()[0];
    this.video.srcObject = this.stream;
    this.video.setAttribute("playsinline", "");
    this.video.muted = true;
    await this.video.play();
    this.caps = (this.track.getCapabilities && this.track.getCapabilities()) || {};
    // 最大解像度を要求
    if (this.caps.width && this.caps.height) {
      const s = this.track.getSettings();
      if (this.caps.width.max > s.width || this.caps.height.max > s.height) {
        try { await this.track.applyConstraints({ width: { ideal: this.caps.width.max }, height: { ideal: this.caps.height.max } }); } catch (_) { /* 非対応 */ }
      }
    }
    if ((this.caps.focusMode || []).includes("continuous")) {
      try { await this.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (_) { /* 非対応 */ }
    }
    await this.waitSize();
    this.zoom = this.hwZoom ? this.track.getSettings().zoom || this.hwZoom.min : 1;
    this.digitalZoom = 1;
    this.applyDigitalZoomCss();
    return this.info();
  }

  waitSize() {
    return new Promise((res) => {
      const ok = () => this.video.videoWidth > 0;
      if (ok()) return res();
      const t = setInterval(() => { if (ok()) { clearInterval(t); res(); } }, 50);
      setTimeout(() => { clearInterval(t); res(); }, 3000);
    });
  }

  info() {
    const s = this.track ? this.track.getSettings() : {};
    return { width: this.video.videoWidth, height: this.video.videoHeight, torch: this.torchSupported, zoom: !!this.hwZoom, settings: s };
  }

  stop() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null; this.track = null; this.torchOn = false;
    this.video.srcObject = null;
  }

  async setTorch(on) {
    if (!this.torchSupported || !this.track) return false;
    if (this.torchOn === on) return true;
    try {
      await this.track.applyConstraints({ advanced: [{ torch: on }] });
      this.torchOn = on;
      return true;
    } catch (_) {
      return false;
    }
  }

  /** ズーム（対応端末はカメラのズーム、非対応は画像の拡大） */
  async setZoom(z) {
    const r = this.zoomRange;
    z = Math.max(r.min, Math.min(r.max, z));
    if (this.hwZoom) {
      try {
        await this.track.applyConstraints({ advanced: [{ zoom: z }] });
        this.zoom = z;
        return z;
      } catch (_) { /* 画像拡大にフォールバック */ }
    }
    this.digitalZoom = Math.max(1, Math.min(4, z));
    this.zoom = this.digitalZoom;
    this.applyDigitalZoomCss();
    return this.zoom;
  }

  applyDigitalZoomCss() {
    this.video.style.transform = this.digitalZoom > 1 ? `scale(${this.digitalZoom})` : "";
  }

  /** 画像拡大ズーム時の切り出し範囲（映像の画素座標） */
  cropRect() {
    const W = this.video.videoWidth, H = this.video.videoHeight, z = this.digitalZoom;
    const w = Math.round(W / z), h = Math.round(H / z);
    return { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h };
  }

  /** 新しいフレームを待つ */
  nextFrame() {
    return new Promise((res) => {
      if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(() => res());
      else setTimeout(res, 40);
    });
  }

  /** 判定用の縮小画像 */
  grabSmall(longSide = 720) {
    const c = this.cropRect();
    const s = Math.min(1, longSide / Math.max(c.w, c.h));
    return createImageBitmap(this.video, c.x, c.y, c.w, c.h, { resizeWidth: Math.round(c.w * s), resizeHeight: Math.round(c.h * s), resizeQuality: "medium" });
  }

  /** 撮影用（最大解像度） */
  grabFull() {
    const c = this.cropRect();
    return createImageBitmap(this.video, c.x, c.y, c.w, c.h);
  }

  /** タップ位置にピント（対応端末のみ） */
  async focusAt(nx, ny) {
    if (!this.track) return;
    try {
      const adv = { pointsOfInterest: [{ x: nx, y: ny }] };
      if ((this.caps.focusMode || []).includes("single-shot")) adv.focusMode = "single-shot";
      await this.track.applyConstraints({ advanced: [adv] });
      if ((this.caps.focusMode || []).includes("continuous")) {
        setTimeout(() => this.track && this.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {}), 1500);
      }
    } catch (_) { /* 非対応 */ }
  }
}
