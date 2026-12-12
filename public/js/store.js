// 本地存储：设置放在 localStorage，对话放在 IndexedDB（容量更大，适合存图片附件）

const SETTINGS_KEY = 'lingxi.settings';
const DB_NAME = 'lingxi-chat';
const STORE = 'conversations';

export const DEFAULT_SETTINGS = {
  profiles: [],
  activeProfileId: null,
  activeModel: '',
  stream: true,
  useTemperature: false,
  temperature: 0.7,
  maxTokens: '',
  contextCount: 20,
  systemPrompt: '',
  autoTitle: true,
  theme: 'system',
  accent: 'violet',
  fontSize: 'md',
  sendKey: 'enter',
  sidebarCollapsed: false,
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...saved, profiles: Array.isArray(saved.profiles) ? saved.profiles : [] };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('保存设置失败', err);
  }
}

let dbPromise = null;
let memoryFallback = null; // IndexedDB 不可用（如部分隐私模式）时退化为内存存储

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB 不可用'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function withStore(mode, fn) {
  if (memoryFallback) return fn(null);
  let db;
  try {
    db = await openDb();
  } catch {
    memoryFallback = new Map();
    return fn(null);
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const conversationStore = {
  get isPersistent() {
    return !memoryFallback;
  },
  all() {
    return withStore('readonly', (s) => (s ? s.getAll() : { result: [...memoryFallback.values()] }));
  },
  put(conv) {
    const plain = JSON.parse(JSON.stringify(conv));
    return withStore('readwrite', (s) => (s ? s.put(plain) : (memoryFallback.set(plain.id, plain), null)));
  },
  remove(id) {
    return withStore('readwrite', (s) => (s ? s.delete(id) : (memoryFallback.delete(id), null)));
  },
  clear() {
    return withStore('readwrite', (s) => (s ? s.clear() : (memoryFallback.clear(), null)));
  },
};
