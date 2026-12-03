const VAULT_STORAGE_KEY = 'mandagrana.v1.vault';
const LEGACY_SK_KEY = 'mandagrana.v1.skHex';
const LEGACY_PROOFS_PREFIX = 'mandagrana.v1.proofs.';

const IDB_NAME = 'mandagrana-keystore';
const IDB_STORE = 'keys';
const IDB_KEY_ID = 'vault-device-key-v1';

interface VaultData {
  skHex: string | null;
  proofsByMint: Record<string, unknown[]>;
}

interface EncryptedVaultEnvelope {
  v: 1;
  iv: string;
  ct: string;
}

let vaultUnlocked = false;
let vaultCache: VaultData = { skHex: null, proofsByMint: {} };
let cachedCryptoKey: CryptoKey | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbGetKey(db: IDBDatabase): Promise<CryptoKey | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY_ID);
      req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPutKey(db: IDBDatabase, key: CryptoKey): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(key, IDB_KEY_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function getOrCreateDeviceKey(): Promise<CryptoKey> {
  if (cachedCryptoKey) return cachedCryptoKey;

  const db = await openKeyDb();
  if (db) {
    const existing = await idbGetKey(db);
    if (existing) {
      cachedCryptoKey = existing;
      db.close();
      return existing;
    }
    const created = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // Non-extractable key in IndexedDB so raw key bytes cannot be dumped from localStorage
      ['encrypt', 'decrypt'],
    );
    await idbPutKey(db, created);
    db.close();
    cachedCryptoKey = created;
    return created;
  }

  // Fallback for test/headless environments without IndexedDB
  const created = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  cachedCryptoKey = created;
  return created;
}

async function encryptVaultPayload(data: VaultData): Promise<string> {
  const key = await getOrCreateDeviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const env: EncryptedVaultEnvelope = {
    v: 1,
    iv: bytesToB64(iv),
    ct: bytesToB64(new Uint8Array(cipher)),
  };
  return JSON.stringify(env);
}

async function decryptVaultPayload(raw: string): Promise<VaultData | null> {
  try {
    const env = JSON.parse(raw) as Partial<EncryptedVaultEnvelope>;
    if (env.v !== 1 || !env.iv || !env.ct) return null;
    const key = await getOrCreateDeviceKey();
    const iv = b64ToBytes(env.iv);
    const ct = b64ToBytes(env.ct);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ct as unknown as BufferSource,
    );
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as Partial<VaultData>;
    return {
      skHex: typeof parsed.skHex === 'string' ? parsed.skHex : null,
      proofsByMint:
        parsed.proofsByMint && typeof parsed.proofsByMint === 'object'
          ? parsed.proofsByMint
          : {},
    };
  } catch {
    return null;
  }
}

function readLegacyPlaintextData(): VaultData {
  let skHex: string | null = null;
  const proofsByMint: Record<string, unknown[]> = {};
  try {
    const rawSk = localStorage.getItem(LEGACY_SK_KEY);
    if (rawSk) {
      const parsed = JSON.parse(rawSk) as unknown;
      if (typeof parsed === 'string') skHex = parsed;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_PROOFS_PREFIX)) {
        const mint = k.slice(LEGACY_PROOFS_PREFIX.length);
        try {
          const val = JSON.parse(localStorage.getItem(k) || '[]') as unknown;
          if (Array.isArray(val)) proofsByMint[mint] = val;
        } catch {
          // ignore malformed legacy proofs
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return { skHex, proofsByMint };
}

function removeLegacyPlaintextKeys(): void {
  try {
    const toRemove: string[] = [LEGACY_SK_KEY];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_PROOFS_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

function scheduleVaultPersist(): Promise<void> {
  const snapshot: VaultData = {
    skHex: vaultCache.skHex,
    proofsByMint: { ...vaultCache.proofsByMint },
  };
  writeQueue = writeQueue.then(async () => {
    try {
      const serialized = await encryptVaultPayload(snapshot);
      localStorage.setItem(VAULT_STORAGE_KEY, serialized);
    } catch {
      // ignore storage errors
    }
  });
  return writeQueue;
}

export function hasPersistedAccount(): boolean {
  try {
    if (localStorage.getItem(VAULT_STORAGE_KEY)) return true;
    const rawSk = localStorage.getItem(LEGACY_SK_KEY);
    return Boolean(rawSk && rawSk !== 'null');
  } catch {
    return false;
  }
}

export function isVaultUnlocked(): boolean {
  return vaultUnlocked;
}

export async function initAndUnlockVault(): Promise<void> {
  await writeQueue;
  await getOrCreateDeviceKey();

  const rawVault = localStorage.getItem(VAULT_STORAGE_KEY);
  const legacy = readLegacyPlaintextData();

  if (rawVault) {
    const decrypted = await decryptVaultPayload(rawVault);
    if (decrypted) {
      vaultCache = {
        skHex: decrypted.skHex ?? legacy.skHex,
        proofsByMint: { ...legacy.proofsByMint, ...decrypted.proofsByMint },
      };
      if (legacy.skHex || Object.keys(legacy.proofsByMint).length > 0) {
        await scheduleVaultPersist();
        removeLegacyPlaintextKeys();
      }
      vaultUnlocked = true;
      return;
    }
  }

  vaultCache = legacy;
  if (legacy.skHex || Object.keys(legacy.proofsByMint).length > 0) {
    await scheduleVaultPersist();
    removeLegacyPlaintextKeys();
  }
  vaultUnlocked = true;
}

export function lockVaultInMemory(): void {
  vaultUnlocked = false;
  vaultCache = { skHex: null, proofsByMint: {} };
}

export function getVaultSkHex(): string | null {
  if (vaultCache.skHex) return vaultCache.skHex;
  // Fallback if legacy data wasn't migrated yet
  if (!vaultUnlocked) return null;
  return null;
}

export function setVaultSkHex(skHex: string | null): void {
  vaultUnlocked = true;
  vaultCache.skHex = skHex;
  removeLegacyPlaintextKeys();
  void scheduleVaultPersist();
}

export function getVaultProofs<T = unknown>(mintUrl: string): T[] {
  const list = vaultCache.proofsByMint[mintUrl];
  return Array.isArray(list) ? (list as T[]) : [];
}

export function setVaultProofs(mintUrl: string, proofs: unknown[]): void {
  vaultUnlocked = true;
  vaultCache.proofsByMint = {
    ...vaultCache.proofsByMint,
    [mintUrl]: proofs,
  };
  void scheduleVaultPersist();
}

export function getAllVaultProofsMap(): Record<string, unknown[]> {
  return { ...vaultCache.proofsByMint };
}

export async function flushVaultWrites(): Promise<void> {
  await writeQueue;
}

export function clearVault(): void {
  vaultCache = { skHex: null, proofsByMint: {} };
  vaultUnlocked = false;
  try {
    localStorage.removeItem(VAULT_STORAGE_KEY);
  } catch {
    // ignore
  }
  removeLegacyPlaintextKeys();
}

export function resetVaultTestState(): void {
  vaultUnlocked = false;
  vaultCache = { skHex: null, proofsByMint: {} };
  cachedCryptoKey = null;
  writeQueue = Promise.resolve();
}
