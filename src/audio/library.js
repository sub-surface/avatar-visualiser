/**
 * library.js: keeps audio, artwork, backdrops and models between visits, in this
 * browser only. Nothing is uploaded. Failing to store is never fatal.
 */
const NAME = 'avatar-visualiser';
const STORE = 'media';

let opening = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('storage is busy'));
  });
  return opening;
}

async function run(mode, work) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } catch (error) {
    console.warn('media storage unavailable:', error?.message ?? error);
    return undefined;
  }
}

/** Keys look like `audio:<trackId>`, `art:<trackId>`, `model`, `backdrop`. */
export const library = {
  /** @param {Blob|Blob[]|object} value */
  put: (key, value) => run('readwrite', (store) => store.put(value, key)),
  get: (key) => run('readonly', (store) => store.get(key)),
  remove: (key) => run('readwrite', (store) => store.delete(key)),
  keys: async () => (await run('readonly', (store) => store.getAllKeys())) ?? [],
  clear: () => run('readwrite', (store) => store.clear()),
};
