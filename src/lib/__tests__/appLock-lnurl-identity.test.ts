import { beforeEach, describe, expect, it } from 'vitest';
import {
  getAutoLockSeconds,
  savePinAndBiometryLock,
  shouldConfirmSensitiveAction,
  updateLockPreferences,
  verifyPin,
} from '../appLock';
import { parseRecipientInput } from '../identity';
import { assertSafeHttpsUrl, decodePaymentCodeUnits, isExternalHandle, isPaymentCode } from '../lnurl';
import { addNetworkRelay, getNetworkRelays, normalizeRelayUrl, removeNetworkRelay } from '../network';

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

describe('security, lock, lnurl & relay validation', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });
  });

  it('saves PIN lock, enforces 5-try lockout, and updates lock preferences', async () => {
    await savePinAndBiometryLock('2468', false, 'Teste');
    expect(getAutoLockSeconds()).toBe(45);
    expect(shouldConfirmSensitiveAction()).toBe(true);

    expect((await verifyPin('2468')).ok).toBe(true);

    for (let i = 0; i < 4; i++) {
      const r = await verifyPin('0000');
      expect(r.ok).toBe(false);
      expect(r.waitSeconds).toBe(0);
    }
    const fifth = await verifyPin('0000');
    expect(fifth.ok).toBe(false);
    expect(fifth.waitSeconds).toBe(30);

    updateLockPreferences({ autoLockSeconds: 180, requireAuthForActions: false });
    expect(getAutoLockSeconds()).toBe(180);
    expect(shouldConfirmSensitiveAction()).toBe(false);
  });

  it('blocks SSRF/unsafe URLs and decodes Bolt11 invoice units', () => {
    expect(() => assertSafeHttpsUrl('http://exemplo.com')).toThrow();
    expect(() => assertSafeHttpsUrl('https://localhost/api')).toThrow();
    expect(() => assertSafeHttpsUrl('https://127.0.0.1/api')).toThrow();
    expect(() => assertSafeHttpsUrl('https://192.168.0.10/api')).toThrow();
    expect(() => assertSafeHttpsUrl('https://exemplo.com:8443/api')).toThrow();
    expect(assertSafeHttpsUrl('https://api.exemplo.com/pix').hostname).toBe('api.exemplo.com');

    expect(isPaymentCode('lightning:lnbc10u1p0qpzry9x8gf2tvdw0s3')).toBe(true);
    expect(decodePaymentCodeUnits('lnbc10u1p0qpzry9x8gf2tvdw0s3')).toBe(1000);
    expect(decodePaymentCodeUnits('lnbc2m1p0qpzry9x8gf2tvdw0s3')).toBe(200_000);
    expect(isExternalHandle('maria@walletofsatoshi.com')).toBe(true);
  });

  it('parses share links and Nostr recipient identifiers', () => {
    const hex = '1'.repeat(64);
    const parsedLink = parseRecipientInput(`https://mandagrana.app/?para=${hex}&valor=35.50&msg=Cafe`);
    expect(parsedLink.pk).toBe(hex);
    expect(parsedLink.amountBrl).toBe(35.5);
    expect(parsedLink.memo).toBe('Cafe');

    const parsedHandle = parseRecipientInput('joao@blink.sv');
    expect(parsedHandle.externalHandle).toBe('joao@blink.sv');
  });

  it('validates wss relays and keeps at least 1 relay active', () => {
    expect(() => normalizeRelayUrl('ws://relay.damus.io')).toThrow();
    expect(() => normalizeRelayUrl('wss://127.0.0.1')).toThrow();
    expect(normalizeRelayUrl('wss://relay.damus.io/')).toBe('wss://relay.damus.io');

    const added = addNetworkRelay('wss://relay.nostr.band/');
    expect(added).toContain('wss://relay.nostr.band');

    const current = getNetworkRelays();
    for (let i = 0; i < current.length - 1; i++) {
      removeNetworkRelay(current[i]);
    }
    expect(() => removeNetworkRelay(getNetworkRelays()[0])).toThrow(/pelo menos 1/i);
  });
});
