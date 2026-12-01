// 写真のピンチズーム・移動・ハイライト表示
export class Viewer {
  constructor(box) {
    this.box = box;
    this.stage = box.querySelector(".vw-stage");
    this.img = box.querySelector("img");
    this.hl = box.querySelector(".vw-hl");
    this.s = 1; this.x = 0; this.y = 0;
    this.ptrs = new Map();
    this.lastTap = 0;
    box.addEventListener("pointerdown", (e) => this.down(e));
    box.addEventListener("pointermove", (e) => this.move(e));
    ["pointerup", "pointercancel", "pointerleave"].forEach((t) => box.addEventListener(t, (e) => this.up(e)));
    box.addEventListener("wheel", (e) => { e.preventDefault(); const p = this.pt(e); this.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
    this.img.addEventListener("load", () => this.fit());
    window.addEventListener("resize", () => this.fit());
  }

  pt(e) {
    const r = this.box.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  setSrc(url) {
    this.img.src = url;
    this.highlight(null);
  }

  /** 画像を枠に収める */
  fit() {
    const bw = this.box.clientWidth, bh = this.box.clientHeight;
    const iw = this.img.naturalWidth || 1, ih = this.img.naturalHeight || 1;
    this.base = Math.min(bw / iw, bh / ih);
    this.stage.style.width = iw * this.base + "px";
    this.stage.style.height = ih * this.base + "px";
    this.s = 1;
    this.x = (bw - iw * this.base) / 2;
    this.y = (bh - ih * this.base) / 2;
    this.apply();
  }

  apply() {
    const bw = this.box.clientWidth, bh = this.box.clientHeight;
    const w = this.stage.offsetWidth * this.s, h = this.stage.offsetHeight * this.s;
    // はみ出し過ぎないように
    this.x = w <= bw ? (bw - w) / 2 : Math.min(0, Math.max(bw - w, this.x));
    this.y = h <= bh ? (bh - h) / 2 : Math.min(0, Math.max(bh - h, this.y));
    this.stage.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.s})`;
  }

  zoomAt(cx, cy, f) {
    const ns = Math.max(1, Math.min(8, this.s * f));
    const k = ns / this.s;
    this.x = cx - (cx - this.x) * k;
    this.y = cy - (cy - this.y) * k;
    this.s = ns;
    this.apply();
  }

  /** 正規化 bbox [x,y,w,h] を強調し、そこへ拡大 */
  highlight(bb) {
    if (!bb) { this.hl.hidden = true; return; }
    const pad = 0.01;
    const x = Math.max(0, bb[0] - pad), y = Math.max(0, bb[1] - pad);
    const w = Math.min(1 - x, bb[2] + pad * 2), h = Math.min(1 - y, bb[3] + pad * 2);
    Object.assign(this.hl.style, { left: x * 100 + "%", top: y * 100 + "%", width: w * 100 + "%", height: h * 100 + "%" });
    this.hl.hidden = false;
    this.hl.classList.remove("blink");
    void this.hl.offsetWidth;
    this.hl.classList.add("blink");
    requestAnimationFrame(() => {
      const bw = this.box.clientWidth, bh = this.box.clientHeight;
      const sw = this.stage.offsetWidth, sh = this.stage.offsetHeight;
      const s = Math.max(1, Math.min(6, Math.min((bw * 0.85) / (w * sw), (bh * 0.6) / (h * sh))));
      this.s = s;
      this.x = bw / 2 - (x + w / 2) * sw * s;
      this.y = bh / 2 - (y + h / 2) * sh * s;
      this.apply();
    });
  }

  down(e) {
    this.box.setPointerCapture(e.pointerId);
    const p = this.pt(e);
    this.ptrs.set(e.pointerId, p);
    if (this.ptrs.size === 1) {
      const now = Date.now();
      if (now - this.lastTap < 300) {
        // ダブルタップで拡大／戻す
        if (this.s > 1.05) this.fit(); else this.zoomAt(p.x, p.y, 2.5);
        this.lastTap = 0;
      } else this.lastTap = now;
    }
    this.pinch = null;
  }

  move(e) {
    if (!this.ptrs.has(e.pointerId)) return;
    const prev = this.ptrs.get(e.pointerId);
    const cur = this.pt(e);
    this.ptrs.set(e.pointerId, cur);
    if (this.ptrs.size === 1) {
      this.x += cur.x - prev.x;
      this.y += cur.y - prev.y;
      this.apply();
    } else if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (this.pinch) {
        this.zoomAt(c.x, c.y, d / this.pinch.d);
        this.x += c.x - this.pinch.c.x;
        this.y += c.y - this.pinch.c.y;
        this.apply();
      }
      this.pinch = { d, c };
    }
  }

  up(e) {
    this.ptrs.delete(e.pointerId);
    if (this.ptrs.size < 2) this.pinch = null;
  }
}
