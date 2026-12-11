// Minimal IndexedDB wrapper.
//  records: this officer's captures (with photo Blobs), the source of truth until uploaded.
//  remote:  a cached copy of every facility in the database, for the shared map and search offline.
//  drafts:  the form currently being filled in, so it survives the app being closed (e.g. by Android
//           freeing memory while the camera is open).
window.DB = (() => {
  const DB_NAME = "facility-collector";
  let dbPromise;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 3);
        req.onupgradeneeded = (e) => {
          const db = req.result;
          if (e.oldVersion < 1) db.createObjectStore("records", { keyPath: "id" }).createIndex("createdAt", "createdAt");
          if (e.oldVersion < 2) db.createObjectStore("remote", { keyPath: "id" });
          if (e.oldVersion < 3) db.createObjectStore("drafts", { keyPath: "key" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const result = fn(t.objectStore(store));
      t.oncomplete = () => resolve(result && "result" in result ? result.result : result);
      t.onerror = () => reject(t.error);
    });
  }

  return {
    all: () => tx("records", "readonly", (s) => s.getAll()),
    get: (id) => tx("records", "readonly", (s) => s.get(id)),
    put: (rec) => tx("records", "readwrite", (s) => s.put(rec)),
    remove: (id) => tx("records", "readwrite", (s) => s.delete(id)),
    remoteAll: () => tx("remote", "readonly", (s) => s.getAll()),
    remoteGet: (id) => tx("remote", "readonly", (s) => s.get(id)),
    // Replace the whole cache in one transaction.
    remoteReplace: (rows) => tx("remote", "readwrite", (s) => { s.clear(); rows.forEach((r) => s.put(r)); }),
    draftGet: (key) => tx("drafts", "readonly", (s) => s.get(key)),
    draftPut: (d) => tx("drafts", "readwrite", (s) => s.put(d)),
    draftDelete: (key) => tx("drafts", "readwrite", (s) => s.delete(key)),
  };
})();
