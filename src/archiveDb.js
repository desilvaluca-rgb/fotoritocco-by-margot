export const ARCHIVE_THEMES = [
  { id: 'uccelli', label: 'Uccelli' },
  { id: 'paesaggi', label: 'Paesaggi' },
  { id: 'fiori-piante', label: 'Fiori e piante' },
  { id: 'gatti', label: 'Gatti' },
  { id: 'insetti-macro', label: 'Insetti macro' },
  { id: 'altro', label: 'Altro' },
];

const DB_NAME = 'fotoritocco_margot_archive_v1';
const STORE_NAME = 'photos';
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('theme', 'theme', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Impossibile aprire IndexedDB'));
  });
}

export function getThemeLabel(themeId) {
  return ARCHIVE_THEMES.find((t) => t.id === themeId)?.label || 'Altro';
}

export async function createThumbnailBlob(sourceBlob, maxEdge = 460) {
  const url = URL.createObjectURL(sourceBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const thumbBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    return { thumbBlob: thumbBlob || sourceBlob, width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function savePhotoToArchive({ title, theme, note = '', blob, filename }) {
  const db = await openDb();
  const { thumbBlob, width, height } = await createThumbnailBlob(blob);
  const record = {
    id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: (title || 'Senza titolo').trim(),
    theme: ARCHIVE_THEMES.some((t) => t.id === theme) ? theme : 'altro',
    note: note.trim(),
    filename: filename || `${(title || 'foto').trim()}.jpg`,
    mime: blob.type || 'image/jpeg',
    size: blob.size,
    width,
    height,
    blob,
    thumbBlob,
    createdAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listArchivePhotos() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result || []).sort((a, b) => b.createdAt - a.createdAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function updateArchivePhotoTheme(id, newTheme) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const item = getReq.result;
      if (!item) {
        resolve(null);
        return;
      }
      item.theme = ARCHIVE_THEMES.some((t) => t.id === newTheme) ? newTheme : 'altro';
      store.put(item);
      tx.oncomplete = () => resolve(item);
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteArchivePhoto(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
