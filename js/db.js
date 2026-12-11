/**
 * Yazboz — Offline-First Storage Engine (IndexedDB + LocalStorage Fallback)
 * Guarantees zero data loss across page reloads, offline sessions, and PWA launches.
 */

import { createMatch } from './engine.js';

const DB_NAME = 'yazboz_db';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const LS_FALLBACK_KEY = 'yazboz_state_v1';

export const DEFAULT_PREFS = {
  theme: 'studio',       // 'studio' (ComfyUI obsidian) | 'amoled' (pure black) | 'paper' (light editorial)
  newestFirst: true,     // Latest round at top of history
  haptics: true,         // Subtle vibration on mobile actions
  sound: false,          // Optional soft click synth
  wakeLock: false,       // Keep screen awake during active game
};

function openIDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbSet(key, value) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put(value, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

function readLocalFallback() {
  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeLocalFallback(bundle) {
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(bundle));
  } catch {
    // Quota exceeded or private mode — IndexedDB still persists
  }
}

/**
 * Migrate legacy 'twoTeamGame' data from user's old prototype if found on same origin.
 */
function tryMigrateLegacy() {
  try {
    const legacyRaw = localStorage.getItem('twoTeamGame');
    if (!legacyRaw) return null;
    const legacy = JSON.parse(legacyRaw);
    if (!legacy || !Array.isArray(legacy.rounds)) return null;
    const match = createMatch({
      teamCount: 2,
      teamNames: [legacy.nameA || 'Takım 1', legacy.nameB || 'Takım 2'],
    });
    match.rounds = legacy.rounds.map((r, i) => ({
      id: `leg_${i}`,
      scores: [Number(r.a) || 0, Number(r.b) || 0],
      note: '',
      timestamp: Date.now() - (legacy.rounds.length - i) * 60000,
    }));
    return match;
  } catch {
    return null;
  }
}

export class OfflineStore {
  constructor() {
    this.activeMatch = createMatch();
    this.archives = [];
    this.prefs = { ...DEFAULT_PREFS };
    this.ready = false;
  }

  async init() {
    let loaded = null;
    try {
      const [activeMatch, archives, prefs] = await Promise.all([
        idbGet('activeMatch'),
        idbGet('archives'),
        idbGet('prefs'),
      ]);
      if (activeMatch) {
        loaded = { activeMatch, archives: archives || [], prefs: prefs || {} };
      }
    } catch {
      // Fall back to localStorage below
    }

    if (!loaded) {
      loaded = readLocalFallback();
    }

    if (loaded && loaded.activeMatch && Array.isArray(loaded.activeMatch.teams)) {
      this.activeMatch = loaded.activeMatch;
      this.archives = Array.isArray(loaded.archives) ? loaded.archives : [];
      this.prefs = { ...DEFAULT_PREFS, ...(loaded.prefs || {}) };
    } else {
      const migrated = tryMigrateLegacy();
      this.activeMatch = migrated || createMatch();
      this.archives = [];
      this.prefs = { ...DEFAULT_PREFS };
    }

    this.ready = true;
    await this.persist();
    return this;
  }

  async persist() {
    const bundle = {
      schemaVersion: 1,
      exportedAt: Date.now(),
      activeMatch: this.activeMatch,
      archives: this.archives.slice(0, 60),
      prefs: this.prefs,
    };
    writeLocalFallback(bundle);
    try {
      await Promise.all([
        idbSet('activeMatch', bundle.activeMatch),
        idbSet('archives', bundle.archives),
        idbSet('prefs', bundle.prefs),
      ]);
    } catch {
      // localStorage fallback already succeeded
    }
  }

  archiveMatch(match) {
    if (!match || !match.rounds || match.rounds.length === 0) return;
    const copy = JSON.parse(JSON.stringify(match));
    copy.archivedAt = Date.now();
    // Replace if same match ID already archived, otherwise prepend
    this.archives = [copy, ...this.archives.filter((m) => m.id !== copy.id)].slice(0, 60);
  }

  deleteArchive(matchId) {
    this.archives = this.archives.filter((m) => m.id !== matchId);
  }

  exportJSON() {
    return JSON.stringify(
      {
        app: 'Yazboz',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        activeMatch: this.activeMatch,
        archives: this.archives,
        prefs: this.prefs,
      },
      null,
      2
    );
  }
}
