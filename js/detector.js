// 画像処理ワーカーとのやり取り
const OPENCV_URL = new URL("../vendor/opencv/opencv.js", import.meta.url).href;

class Detector {
  constructor() {
    this.worker = null;
    this.seq = 0;
    this.pending = new Map();
    this.ready = null;
    this.features = {};
  }
  init() {
    if (this.ready) return this.ready;
    this.worker = new Worker(new URL("./cv-worker.js", import.meta.url));
    this.worker.onmessage = (e) => {
      const { id, ok, result, error } = e.data;
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      ok ? p.resolve(result) : p.reject(new Error(error));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || "画像処理でエラー"));
      this.pending.clear();
    };
    this.ready = this.call("init", { url: OPENCV_URL }).then((f) => (this.features = f));
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }
  call(type, data = {}, transfer = []) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type, ...data }, transfer);
    });
  }
  analyze(bitmap) { return this.call("analyze", { bitmap }, [bitmap]); }
  resetPreview() { return this.call("resetPreview"); }
  burstStart(opts) { return this.call("burstStart", { opts }); }
  burstFrame(bitmap, torch) { return this.call("burstFrame", { bitmap, torch }, [bitmap]); }
  burstFinish() { return this.call("burstFinish"); }
  burstCancel() { return this.call("burstCancel"); }
}

export const detector = new Detector();
