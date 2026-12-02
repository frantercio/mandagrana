import { getPublicKey, nip19 } from 'nostr-tools';
import type { AccountIdentity } from '../types';
import { lsGet, lsSet, STORAGE_KEYS } from './storage';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('Código de acesso inválido.');
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function skBytesFromIdentity(identity: AccountIdentity): Uint8Array {
  return hexToBytes(identity.skHex);
}

export function createNewIdentity(): AccountIdentity {
  const sk = crypto.getRandomValues(new Uint8Array(32));
  const pk = getPublicKey(sk);
  const identity: AccountIdentity = {
    skHex: bytesToHex(sk),
    pk,
    accountCode: nip19.npubEncode(pk),
  };
  lsSet(STORAGE_KEYS.skHex, identity.skHex);
  return identity;
}

export function loadSavedIdentity(): AccountIdentity | null {
  const skHex = lsGet<string | null>(STORAGE_KEYS.skHex, null);
  if (!skHex) return null;
  try {
    const sk = hexToBytes(skHex);
    const pk = getPublicKey(sk);
    return {
      skHex,
      pk,
      accountCode: nip19.npubEncode(pk),
    };
  } catch {
    return null;
  }
}

export function restoreIdentityFromSecret(secretInput: string): AccountIdentity {
  const clean = secretInput.trim();
  let sk: Uint8Array;
  try {
    if (clean.startsWith('nsec1')) {
      const decoded = nip19.decode(clean);
      if (decoded.type !== 'nsec') throw new Error('invalid');
      sk = decoded.data;
    } else if (/^[0-9a-fA-F]{64}$/.test(clean)) {
      sk = hexToBytes(clean);
    } else {
      throw new Error('invalid');
    }
  } catch {
    throw new Error('Código de recuperação inválido. Confira se copiou tudo certinho.');
  }
  const pk = getPublicKey(sk);
  const identity: AccountIdentity = {
    skHex: bytesToHex(sk),
    pk,
    accountCode: nip19.npubEncode(pk),
  };
  lsSet(STORAGE_KEYS.skHex, identity.skHex);
  return identity;
}

export function getRecoverySecret(identity: AccountIdentity): string {
  return nip19.nsecEncode(hexToBytes(identity.skHex));
}

export function encodeAccountCode(pk: string): string {
  try {
    return nip19.npubEncode(pk);
  } catch {
    return pk;
  }
}

export function shortAccountCode(pkOrCode: string): string {
  const code = pkOrCode.startsWith('npub1') ? pkOrCode : encodeAccountCode(pkOrCode);
  return `${code.slice(0, 11)}...${code.slice(-6)}`;
}

export function parseRecipientInput(raw: string): {
  pk?: string;
  accountCode?: string;
  externalHandle?: string;
  amountBrl?: number;
  memo?: string;
} {
  let clean = raw.trim();
  if (!clean) return {};

  // Handle shareable links (?para=...&valor=...&msg=...)
  if (clean.includes('para=') && (clean.startsWith('http') || clean.startsWith('?'))) {
    try {
      const url = new URL(clean.startsWith('http') ? clean : `https://app.local/${clean}`);
      const para = url.searchParams.get('para') ?? '';
      const valor = url.searchParams.get('valor');
      const msg = url.searchParams.get('msg') ?? undefined;
      const base = parseRecipientInput(para);
      return {
        ...base,
        amountBrl: valor && Number(valor) > 0 ? Number(valor) : undefined,
        memo: msg || undefined,
      };
    } catch {
      // fall through
    }
  }

  clean = clean.replace(/^nostr:/i, '').trim();

  if (clean.startsWith('npub1')) {
    try {
      const decoded = nip19.decode(clean);
      if (decoded.type === 'npub') {
        return { pk: decoded.data, accountCode: clean };
      }
    } catch {
      return {};
    }
  }

  if (clean.startsWith('nprofile1')) {
    try {
      const decoded = nip19.decode(clean);
      if (decoded.type === 'nprofile') {
        return {
          pk: decoded.data.pubkey,
          accountCode: nip19.npubEncode(decoded.data.pubkey),
        };
      }
    } catch {
      return {};
    }
  }

  if (/^[0-9a-fA-F]{64}$/.test(clean)) {
    const pk = clean.toLowerCase();
    return { pk, accountCode: encodeAccountCode(pk) };
  }

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { externalHandle: clean.toLowerCase() };
  }

  return {};
}
