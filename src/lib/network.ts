import { finalizeEvent, nip17, nip59, SimplePool } from 'nostr-tools';
import type { Event } from 'nostr-tools';
import type {
  ChatPayload,
  Contact,
  PixDepositRequestPayload,
  PixWithdrawDeclinedPayload,
  PixWithdrawRequestPayload,
  RelayStatus,
  TransferPayload,
  UserProfile,
} from '../types';
import { encodeAccountCode } from './identity';
import { normalizePixKey } from './pix';
import { lsGet, lsSet, STORAGE_KEYS } from './storage';

export const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.wine',
];

export const pool = new SimplePool();

const profileCache = new Map<string, Contact>();

export function normalizeRelayUrl(raw: string): string {
  const clean = raw.trim();
  let url: URL;
  try {
    url = new URL(clean);
  } catch {
    throw new Error('Endereço de servidor inválido. Use wss://...');
  }
  if (url.protocol !== 'wss:') {
    throw new Error('Por segurança, use apenas servidores com wss://');
  }
  const host = url.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^(127\.|10\.|192\.168\.|169\.254\.)/.test(host)
  ) {
    throw new Error('Endereço de servidor local/privado não permitido.');
  }
  return url.toString().replace(/\/+$/, '');
}

export function getNetworkRelays(): string[] {
  const saved = lsGet<string[]>(STORAGE_KEYS.relays, []);
  const valid: string[] = [];
  for (const item of saved) {
    if (typeof item !== 'string') continue;
    try {
      const norm = normalizeRelayUrl(item);
      if (!valid.includes(norm)) valid.push(norm);
    } catch {
      // ignore invalid relay
    }
  }
  return valid.length > 0 ? valid : [...DEFAULT_RELAYS];
}

export function addNetworkRelay(rawUrl: string): string[] {
  const norm = normalizeRelayUrl(rawUrl);
  const current = getNetworkRelays();
  if (current.includes(norm)) return current;
  const next = [...current, norm];
  lsSet(STORAGE_KEYS.relays, next);
  return next;
}

export function removeNetworkRelay(url: string): string[] {
  const current = getNetworkRelays();
  if (current.length <= 1) {
    throw new Error('Mantenha pelo menos 1 servidor de rede ativo.');
  }
  const next = current.filter((r) => r !== url);
  lsSet(STORAGE_KEYS.relays, next);
  return next;
}

export function resetNetworkRelays(): string[] {
  lsSet(STORAGE_KEYS.relays, [...DEFAULT_RELAYS]);
  return [...DEFAULT_RELAYS];
}

async function publishEvent(event: Event): Promise<void> {
  const relays = getNetworkRelays();
  const results = await Promise.allSettled(pool.publish(relays, event));
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  if (ok === 0) {
    throw new Error('Sem conexão com a rede no momento. Verifique sua internet e tente de novo.');
  }
}

export async function publishMyProfile(
  sk: Uint8Array,
  profile: UserProfile,
): Promise<void> {
  const metadata: Record<string, string | boolean> = {
    name: profile.name.trim(),
    display_name: profile.name.trim(),
  };
  if (profile.about?.trim()) metadata.about = profile.about.trim();
  if (profile.picture?.trim()) metadata.picture = profile.picture.trim();
  if (profile.externalHandle?.trim()) metadata.lud16 = profile.externalHandle.trim();
  if (profile.pixKey?.trim()) {
    metadata.mandagrana_pix = profile.pixKey.trim();
    if (profile.acceptsPixExchange) {
      metadata.mandagrana_pix_ok = true;
    }
  }

  const ev = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify(metadata),
    },
    sk,
  );
  await publishEvent(ev);
}

function sanitizeHttpsImageUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return undefined;
    const h = u.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      /^(127\.|10\.|192\.168\.|169\.254\.)/.test(h)
    ) {
      return undefined;
    }
    return u.toString();
  } catch {
    return undefined;
  }
}

function sanitizePixKeyField(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    return normalizePixKey(raw);
  } catch {
    return undefined;
  }
}

function parseProfileEvent(ev: Event): Contact | null {
  if (ev.kind !== 0) return null;
  try {
    const raw = JSON.parse(ev.content) as Record<string, unknown>;
    const name =
      (typeof raw.display_name === 'string' && raw.display_name.trim()) ||
      (typeof raw.name === 'string' && raw.name.trim()) ||
      'Usuário da rede';
    const picture = sanitizeHttpsImageUrl(raw.picture);
    const externalHandle = typeof raw.lud16 === 'string' ? raw.lud16.trim() : undefined;
    const pixKey = sanitizePixKeyField(raw.mandagrana_pix);
    const acceptsPixExchange = Boolean(pixKey && raw.mandagrana_pix_ok === true);
    return {
      pk: ev.pubkey,
      accountCode: encodeAccountCode(ev.pubkey),
      name,
      picture,
      externalHandle: externalHandle || undefined,
      pixKey,
      acceptsPixExchange,
      addedAt: ev.created_at * 1000,
    };
  } catch {
    return null;
  }
}

export async function fetchContactProfile(pk: string): Promise<Contact> {
  const cached = profileCache.get(pk);
  if (cached) return cached;

  const events = await pool.querySync(
    getNetworkRelays(),
    { kinds: [0], authors: [pk], limit: 5 },
    { maxWait: 4500 },
  );
  const latest = [...events].sort((a, b) => b.created_at - a.created_at)[0];
  const parsed = latest ? parseProfileEvent(latest) : null;
  const contact: Contact = parsed ?? {
    pk,
    accountCode: encodeAccountCode(pk),
    name: `Conta ${encodeAccountCode(pk).slice(0, 10)}`,
    addedAt: Date.now(),
  };
  profileCache.set(pk, contact);
  return contact;
}

export async function fetchProfilesBatch(pks: string[]): Promise<Map<string, Contact>> {
  const result = new Map<string, Contact>();
  const missing: string[] = [];
  for (const pk of pks) {
    const cached = profileCache.get(pk);
    if (cached) result.set(pk, cached);
    else missing.push(pk);
  }
  if (missing.length > 0) {
    try {
      const events = await pool.querySync(
        getNetworkRelays(),
        { kinds: [0], authors: missing, limit: missing.length * 2 },
        { maxWait: 5000 },
      );
      const best = new Map<string, Event>();
      for (const ev of events) {
        const prev = best.get(ev.pubkey);
        if (!prev || prev.created_at < ev.created_at) best.set(ev.pubkey, ev);
      }
      for (const [pk, ev] of best.entries()) {
        const parsed = parseProfileEvent(ev);
        if (parsed) {
          profileCache.set(pk, parsed);
          result.set(pk, parsed);
        }
      }
    } catch {
      // ignore network error in batch fetch
    }
  }
  return result;
}

export async function searchPeopleOnNetwork(query: string): Promise<Contact[]> {
  const q = query.trim().toLowerCase();
  const events = await pool.querySync(
    getNetworkRelays(),
    { kinds: [0], limit: 80 },
    { maxWait: 4500 },
  );
  const latestByPk = new Map<string, Event>();
  for (const ev of events) {
    const prev = latestByPk.get(ev.pubkey);
    if (!prev || prev.created_at < ev.created_at) latestByPk.set(ev.pubkey, ev);
  }
  const contacts: Contact[] = [];
  for (const ev of latestByPk.values()) {
    const parsed = parseProfileEvent(ev);
    if (!parsed) continue;
    profileCache.set(parsed.pk, parsed);
    if (
      !q ||
      parsed.name.toLowerCase().includes(q) ||
      (parsed.externalHandle && parsed.externalHandle.toLowerCase().includes(q)) ||
      parsed.accountCode.toLowerCase().includes(q)
    ) {
      contacts.push(parsed);
    }
  }
  return contacts.slice(0, 20);
}

export async function searchPixExchangers(
  query = '',
  localContacts: Contact[] = [],
): Promise<Contact[]> {
  const q = query.trim().toLowerCase();
  const merged = new Map<string, Contact>();

  for (const c of localContacts) {
    if (c.pixKey) {
      merged.set(c.pk, c);
    }
  }

  const events = await pool.querySync(
    getNetworkRelays(),
    { kinds: [0], limit: 160 },
    { maxWait: 4500 },
  );
  const latestByPk = new Map<string, Event>();
  for (const ev of events) {
    const prev = latestByPk.get(ev.pubkey);
    if (!prev || prev.created_at < ev.created_at) latestByPk.set(ev.pubkey, ev);
  }

  const localPks = new Set(localContacts.map((c) => c.pk));
  for (const ev of latestByPk.values()) {
    const parsed = parseProfileEvent(ev);
    if (!parsed) continue;
    profileCache.set(parsed.pk, parsed);
    if (parsed.acceptsPixExchange && parsed.pixKey) {
      const existing = merged.get(parsed.pk);
      merged.set(parsed.pk, existing ? { ...existing, ...parsed } : parsed);
    }
  }

  const matches = [...merged.values()].filter((c) => {
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.pixKey && c.pixKey.toLowerCase().includes(q)) ||
      c.accountCode.toLowerCase().includes(q)
    );
  });

  // Prioritize saved contacts first, then network exchangers
  matches.sort((a, b) => Number(localPks.has(b.pk)) - Number(localPks.has(a.pk)));
  return matches.slice(0, 25);
}

export async function sendEncryptedTransfer(
  sk: Uint8Array,
  recipientPk: string,
  payload: TransferPayload,
): Promise<void> {
  const wrap = nip17.wrapEvent(sk, { publicKey: recipientPk }, JSON.stringify(payload));
  await publishEvent(wrap);
}

export async function sendEncryptedChat(
  sk: Uint8Array,
  recipientPk: string,
  payload: ChatPayload,
): Promise<void> {
  const wrap = nip17.wrapEvent(sk, { publicKey: recipientPk }, JSON.stringify(payload));
  await publishEvent(wrap);
}

export async function sendPixDepositRequest(
  sk: Uint8Array,
  recipientPk: string,
  payload: PixDepositRequestPayload,
): Promise<void> {
  const wrap = nip17.wrapEvent(sk, { publicKey: recipientPk }, JSON.stringify(payload));
  await publishEvent(wrap);
}

export async function sendPixWithdrawRequest(
  sk: Uint8Array,
  recipientPk: string,
  payload: PixWithdrawRequestPayload,
): Promise<void> {
  const wrap = nip17.wrapEvent(sk, { publicKey: recipientPk }, JSON.stringify(payload));
  await publishEvent(wrap);
}

export async function sendPixWithdrawDeclined(
  sk: Uint8Array,
  recipientPk: string,
  payload: PixWithdrawDeclinedPayload,
): Promise<void> {
  const wrap = nip17.wrapEvent(sk, { publicKey: recipientPk }, JSON.stringify(payload));
  await publishEvent(wrap);
}

export interface IncomingEnvelope {
  id: string;
  senderPk: string;
  createdAt: number;
  transfer?: TransferPayload;
  chat?: ChatPayload;
  pixDeposit?: PixDepositRequestPayload;
  pixWithdraw?: PixWithdrawRequestPayload;
  pixWithdrawDeclined?: PixWithdrawDeclinedPayload;
  plainText?: string;
}

function unwrapEnvelope(ev: Event, sk: Uint8Array): IncomingEnvelope | null {
  try {
    const rumor = nip59.unwrapEvent(ev, sk);
    if (rumor.kind !== 14) return null;

    let transfer: TransferPayload | undefined;
    let chat: ChatPayload | undefined;
    let pixDeposit: PixDepositRequestPayload | undefined;
    let pixWithdraw: PixWithdrawRequestPayload | undefined;
    let pixWithdrawDeclined: PixWithdrawDeclinedPayload | undefined;
    let plainText: string | undefined;

    try {
      const parsed = JSON.parse(rumor.content) as Record<string, unknown> | null;
      if (
        parsed &&
        parsed.type === 'mandagrana.transfer.v1' &&
        typeof parsed.token === 'string' &&
        typeof parsed.transferId === 'string'
      ) {
        transfer = parsed as unknown as TransferPayload;
      } else if (
        parsed &&
        parsed.type === 'mandagrana.chat.v1' &&
        typeof parsed.text === 'string'
      ) {
        chat = parsed as unknown as ChatPayload;
      } else if (
        parsed &&
        parsed.type === 'mandagrana.pix_deposit.v1' &&
        typeof parsed.requestId === 'string' &&
        typeof parsed.txid === 'string' &&
        typeof parsed.amountBrl === 'number' &&
        typeof parsed.amountUnits === 'number' &&
        typeof parsed.pixKeyUsed === 'string'
      ) {
        pixDeposit = parsed as unknown as PixDepositRequestPayload;
      } else if (
        parsed &&
        parsed.type === 'mandagrana.pix_withdraw.v1' &&
        typeof parsed.requestId === 'string' &&
        typeof parsed.txid === 'string' &&
        typeof parsed.amountBrl === 'number' &&
        typeof parsed.amountUnits === 'number' &&
        typeof parsed.destinationPixKey === 'string' &&
        typeof parsed.token === 'string'
      ) {
        pixWithdraw = parsed as unknown as PixWithdrawRequestPayload;
      } else if (
        parsed &&
        parsed.type === 'mandagrana.pix_withdraw_declined.v1' &&
        typeof parsed.requestId === 'string'
      ) {
        pixWithdrawDeclined = parsed as unknown as PixWithdrawDeclinedPayload;
      } else {
        plainText = rumor.content;
      }
    } catch {
      plainText = rumor.content;
    }

    return {
      id: rumor.id,
      senderPk: rumor.pubkey,
      createdAt: rumor.created_at,
      transfer,
      chat,
      pixDeposit,
      pixWithdraw,
      pixWithdrawDeclined,
      plainText,
    };
  } catch {
    return null;
  }
}

export async function fetchIncomingMessages(
  sk: Uint8Array,
  pk: string,
  sinceUnix?: number,
): Promise<IncomingEnvelope[]> {
  const filter: { kinds: number[]; '#p': string[]; limit: number; since?: number } = {
    kinds: [1059],
    '#p': [pk],
    limit: 250,
  };
  if (sinceUnix && sinceUnix > 0) {
    filter.since = sinceUnix;
  }
  const events = await pool.querySync(getNetworkRelays(), filter, { maxWait: 6000 });

  const seen = new Set<string>();
  const out: IncomingEnvelope[] = [];

  for (const ev of events) {
    const env = unwrapEnvelope(ev, sk);
    if (!env || seen.has(env.id)) continue;
    seen.add(env.id);
    out.push(env);
  }

  return out.sort((a, b) => a.createdAt - b.createdAt);
}

export function subscribeIncomingMessages(
  sk: Uint8Array,
  pk: string,
  onEnvelope: (env: IncomingEnvelope) => void,
): () => void {
  const seen = new Set<string>();
  const sub = pool.subscribeMany(
    getNetworkRelays(),
    {
      kinds: [1059],
      '#p': [pk],
      since: Math.floor(Date.now() / 1000) - 3 * 86400,
    },
    {
      onevent(ev) {
        const env = unwrapEnvelope(ev, sk);
        if (!env || seen.has(env.id)) return;
        seen.add(env.id);
        onEnvelope(env);
      },
    },
  );
  return () => {
    try {
      sub.close();
    } catch {
      // ignore close errors
    }
  };
}

export async function checkNetworkHealth(): Promise<boolean> {
  try {
    await pool.querySync(getNetworkRelays().slice(0, 2), { kinds: [0], limit: 1 }, { maxWait: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function checkRelaysStatus(): Promise<RelayStatus[]> {
  const relays = getNetworkRelays();
  return Promise.all(
    relays.map(
      (url) =>
        new Promise<RelayStatus>((resolve) => {
          const started = Date.now();
          let settled = false;
          let ws: WebSocket | null = null;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            try {
              ws?.close();
            } catch {
              // ignore
            }
            resolve({
              url,
              ok,
              latencyMs: ok ? Date.now() - started : undefined,
            });
          };
          const timer = setTimeout(() => finish(false), 3500);
          try {
            ws = new WebSocket(url);
            ws.onopen = () => {
              clearTimeout(timer);
              finish(true);
            };
            ws.onerror = () => {
              clearTimeout(timer);
              finish(false);
            };
          } catch {
            clearTimeout(timer);
            finish(false);
          }
        }),
    ),
  );
}
