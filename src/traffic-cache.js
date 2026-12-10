const maxAge = 24 * 60 * 60 * 1000;
let database;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('quiet-miles-traffic', 1);
    request.onupgradeneeded = () => {
      const entries = request.result.createObjectStore('entries');
      entries.createIndex('expiresAt', 'expiresAt');
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Traffic cache is unavailable'));
    request.onsuccess = () => {
      const db = request.result;
      resolve(db);

      const expired = db.transaction('entries', 'readwrite').objectStore('entries')
        .index('expiresAt').openCursor(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    };
  }).catch(() => null);
}

function readEntry(db, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('entries').objectStore('entries').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function storeEntry(db, key, value) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('entries', 'readwrite');
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore('entries').put({ value, expiresAt: Date.now() + maxAge }, key);
  });
}

export async function cachedTraffic(parts, signal, download) {
  database ??= openDatabase();
  const db = await database;
  const key = JSON.stringify(parts);
  const entry = db && await readEntry(db, key).catch(() => null);
  signal.throwIfAborted();
  if (entry?.expiresAt > Date.now()) return entry.value;

  const value = await download();
  signal.throwIfAborted();
  if (db) await storeEntry(db, key, value).catch(() => {});
  return value;
}
