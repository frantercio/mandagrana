import {
  clearVault,
  flushVaultWrites,
  getAllVaultProofsMap,
  getVaultSkHex,
  setVaultProofs,
  setVaultSkHex,
} from './vault';

const PREFIX = 'mandagrana.v1.';
const PROOFS_PREFIX = `${PREFIX}proofs.`;

export const STORAGE_KEYS = {
  skHex: `${PREFIX}skHex`,
  vault: `${PREFIX}vault`,
  profile: `${PREFIX}profile`,
  contacts: `${PREFIX}contacts`,
  transactions: `${PREFIX}transactions`,
  pendingDeposits: `${PREFIX}pendingDeposits`,
  pendingOutbound: `${PREFIX}pendingOutbound`,
  pendingPixWithdrawals: `${PREFIX}pendingPixWithdrawals`,
  processedIds: `${PREFIX}processedIds`,
  lastInboxSync: `${PREFIX}lastInboxSync`,
  chatEntries: `${PREFIX}chatEntries`,
  rateCache: `${PREFIX}rateCache`,
  hideBalance: `${PREFIX}hideBalance`,
  appLock: `${PREFIX}appLock`,
  appLockAttempts: `${PREFIX}appLockAttempts`,
  notifications: `${PREFIX}notifications`,
  notificationSettings: `${PREFIX}notificationSettings`,
  pixBridgeUrl: `${PREFIX}pixBridgeUrl`,
  incomingPixRequests: `${PREFIX}incomingPixRequests`,
  relays: `${PREFIX}relays`,
  trustedMints: `${PREFIX}trustedMints`,
  preferredMint: `${PREFIX}preferredMint`,
};

export function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function lsSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or restricted
  }
}

function collectBackupData(): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX) && k !== STORAGE_KEYS.vault) {
      try {
        data[k] = JSON.parse(localStorage.getItem(k) || 'null');
      } catch {
        data[k] = localStorage.getItem(k);
      }
    }
  }
  const vaultSk = getVaultSkHex();
  if (vaultSk) {
    data[STORAGE_KEYS.skHex] = vaultSk;
  }
  for (const [mint, proofs] of Object.entries(getAllVaultProofsMap())) {
    if (Array.isArray(proofs) && proofs.length > 0) {
      data[`${PROOFS_PREFIX}${mint}`] = proofs;
    }
  }
  return data;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations: 200_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function exportEncryptedBackup(password: string): Promise<string> {
  if (password.trim().length < 6) {
    throw new Error('Crie uma senha de pelo menos 6 caracteres para proteger sua cópia.');
  }
  const plainPayload = JSON.stringify({
    app: 'MandaGrana',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: collectBackupData(),
  });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plainPayload),
  );

  return JSON.stringify(
    {
      app: 'MandaGrana',
      encrypted: true,
      version: 2,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
    },
    null,
    2,
  );
}

export function isEncryptedBackup(jsonText: string): boolean {
  try {
    const parsed = JSON.parse(jsonText) as { app?: string; encrypted?: boolean };
    return parsed?.app === 'MandaGrana' && parsed?.encrypted === true;
  } catch {
    return false;
  }
}

export async function importBackupFile(jsonText: string, password?: string): Promise<void> {
  let plainJson = jsonText;
  const envelope = JSON.parse(jsonText) as {
    app?: string;
    encrypted?: boolean;
    salt?: string;
    iv?: string;
    ciphertext?: string;
    data?: Record<string, unknown>;
  };

  if (envelope?.app !== 'MandaGrana') {
    throw new Error('Este arquivo não é uma cópia de segurança válida do MandaGrana.');
  }

  if (envelope.encrypted) {
    if (!password) {
      throw new Error('Digite a senha que você usou ao salvar esta cópia.');
    }
    if (!envelope.salt || !envelope.iv || !envelope.ciphertext) {
      throw new Error('Arquivo de cópia criptografada está corrompido.');
    }
    try {
      const salt = base64ToBytes(envelope.salt);
      const iv = base64ToBytes(envelope.iv);
      const cipher = base64ToBytes(envelope.ciphertext);
      const key = await deriveAesKey(password, salt);
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv as unknown as BufferSource },
        key,
        cipher as unknown as BufferSource,
      );
      plainJson = new TextDecoder().decode(plainBuf);
    } catch {
      throw new Error('Senha incorreta ou arquivo alterado.');
    }
  }

  const parsed = JSON.parse(plainJson) as {
    app?: string;
    data?: Record<string, unknown>;
  };
  if (parsed?.app !== 'MandaGrana' || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('Este arquivo não é uma cópia de segurança válida do MandaGrana.');
  }
  const importedSk = parsed.data[STORAGE_KEYS.skHex];
  if (typeof importedSk !== 'string') {
    throw new Error('Cópia de segurança incompleta: conta não encontrada.');
  }

  clearVault();
  const toRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX)) toRemove.push(k);
  }
  for (const k of toRemove) localStorage.removeItem(k);

  for (const [k, v] of Object.entries(parsed.data)) {
    if (!k.startsWith(PREFIX) || k === STORAGE_KEYS.vault) continue;
    if (k === STORAGE_KEYS.skHex) {
      setVaultSkHex(String(v));
      continue;
    }
    if (k.startsWith(PROOFS_PREFIX) && Array.isArray(v)) {
      setVaultProofs(k.slice(PROOFS_PREFIX.length), v);
      continue;
    }
    localStorage.setItem(k, JSON.stringify(v));
  }
  await flushVaultWrites();
}

export function clearAllLocalData(): void {
  clearVault();
  const toRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX)) toRemove.push(k);
  }
  for (const k of toRemove) localStorage.removeItem(k);
}
