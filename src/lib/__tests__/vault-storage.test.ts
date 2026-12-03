import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllLocalData,
  exportEncryptedBackup,
  importBackupFile,
  isEncryptedBackup,
  STORAGE_KEYS,
} from '../storage';
import {
  flushVaultWrites,
  getVaultProofs,
  getVaultSkHex,
  hasPersistedAccount,
  initAndUnlockVault,
  lockVaultInMemory,
  resetVaultTestState,
  setVaultProofs,
  setVaultSkHex,
} from '../vault';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('encrypted vault & portable backup', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
    resetVaultTestState();
  });

  it('encrypts skHex and wallet proofs in localStorage instead of storing plaintext', async () => {
    await initAndUnlockVault();
    const secretHex = 'a'.repeat(64);
    const mint = 'https://mint.minibits.cash/Bitcoin';
    const proofs = [{ id: 'k1', amount: 100, secret: 'sec1', C: '02abc' }];

    setVaultSkHex(secretHex);
    setVaultProofs(mint, proofs);
    await flushVaultWrites();

    expect(hasPersistedAccount()).toBe(true);
    expect(localStorage.getItem(STORAGE_KEYS.skHex)).toBeNull();
    const rawVault = localStorage.getItem(STORAGE_KEYS.vault) ?? '';
    expect(rawVault).toBeTruthy();
    expect(rawVault).not.toContain(secretHex);
    expect(rawVault).not.toContain('sec1');

    lockVaultInMemory();
    expect(getVaultSkHex()).toBeNull();

    await initAndUnlockVault();
    expect(getVaultSkHex()).toBe(secretHex);
    expect(getVaultProofs(mint)).toEqual(proofs);
  });

  it('migrates legacy plaintext skHex and proofs into encrypted vault on init', async () => {
    const legacySk = 'b'.repeat(64);
    const mint = 'https://mint.minibits.cash/Bitcoin';
    localStorage.setItem(STORAGE_KEYS.skHex, JSON.stringify(legacySk));
    localStorage.setItem(
      `mandagrana.v1.proofs.${mint}`,
      JSON.stringify([{ id: 'k2', amount: 50, secret: 'legacy-sec', C: '03def' }]),
    );

    await initAndUnlockVault();
    expect(getVaultSkHex()).toBe(legacySk);
    expect(getVaultProofs<{ secret: string }>(mint)[0]?.secret).toBe('legacy-sec');
    expect(localStorage.getItem(STORAGE_KEYS.skHex)).toBeNull();
    expect(localStorage.getItem(`mandagrana.v1.proofs.${mint}`)).toBeNull();
  });

  it('exports password-encrypted backup and restores vault contents cleanly', async () => {
    await initAndUnlockVault();
    const sk = 'c'.repeat(64);
    const mint = 'https://mint.minibits.cash/Bitcoin';
    setVaultSkHex(sk);
    setVaultProofs(mint, [{ id: 'k3', amount: 250, secret: 'backup-sec', C: '02xyz' }]);
    await flushVaultWrites();

    const json = await exportEncryptedBackup('SenhaForte123');
    expect(isEncryptedBackup(json)).toBe(true);
    expect(json).not.toContain(sk);

    clearAllLocalData();
    expect(getVaultSkHex()).toBeNull();

    await expect(importBackupFile(json, 'Errada')).rejects.toThrow(/incorreta/i);

    await importBackupFile(json, 'SenhaForte123');
    expect(getVaultSkHex()).toBe(sk);
    expect(getVaultProofs<{ amount: number }>(mint)[0]?.amount).toBe(250);
    expect(localStorage.getItem(STORAGE_KEYS.skHex)).toBeNull();
  });
});
