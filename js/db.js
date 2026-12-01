// 履歴の保存（IndexedDB・端末内のみ）
const DB_NAME = "meiban";
const VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("records")) {
        const s = db.createObjectStore("records", { keyPath: "id" });
        s.createIndex("createdAt", "createdAt");
      }
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(stores, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    Promise.resolve(fn(t)).then((v) => (out = v));
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("保存できませんでした（容量不足の可能性）"));
  }));
}
const req2p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  /** 記録と画像を保存 */
  save(record, blobs = {}) {
    return tx(["records", "blobs"], "readwrite", (t) => {
      t.objectStore("records").put(record);
      for (const [k, b] of Object.entries(blobs)) if (b) t.objectStore("blobs").put(b, `${record.id}:${k}`);
    });
  },
  update(record) {
    return tx(["records"], "readwrite", (t) => { t.objectStore("records").put(record); });
  },
  get(id) {
    return tx(["records"], "readonly", (t) => req2p(t.objectStore("records").get(id)));
  },
  blob(id, kind) {
    return tx(["blobs"], "readonly", (t) => req2p(t.objectStore("blobs").get(`${id}:${kind}`)));
  },
  /** 新しい順に全件 */
  list() {
    return tx(["records"], "readonly", (t) => req2p(t.objectStore("records").index("createdAt").getAll())).then((a) => a.reverse());
  },
  remove(ids) {
    return tx(["records", "blobs"], "readwrite", (t) => {
      for (const id of ids) {
        t.objectStore("records").delete(id);
        for (const k of ["photo", "orig", "thumb"]) t.objectStore("blobs").delete(`${id}:${k}`);
      }
    });
  },
  /** 指定日時より前の記録を削除 */
  async removeBefore(ts) {
    const all = await this.list();
    const ids = all.filter((r) => r.createdAt < ts).map((r) => r.id);
    if (ids.length) await this.remove(ids);
    return ids.length;
  },
};
