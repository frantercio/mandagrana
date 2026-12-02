import { lsGet, lsSet, STORAGE_KEYS } from './storage';

const UNITS_PER_WHOLE = 100_000_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const FALLBACK_BRL_PER_WHOLE = 580_000;

interface RateCache {
  brlPerWhole: number;
  updatedAt: number;
}

export function getCachedBrlRate(): number {
  const cached = lsGet<RateCache | null>(STORAGE_KEYS.rateCache, null);
  if (cached && Number.isFinite(cached.brlPerWhole) && cached.brlPerWhole > 0) {
    return cached.brlPerWhole;
  }
  return FALLBACK_BRL_PER_WHOLE;
}

export async function refreshBrlRate(): Promise<number> {
  const cached = lsGet<RateCache | null>(STORAGE_KEYS.rateCache, null);
  if (cached && Date.now() - cached.updatedAt < CACHE_TTL_MS && cached.brlPerWhole > 0) {
    return cached.brlPerWhole;
  }

  const isValidRate = (v: number) => Number.isFinite(v) && v >= 50_000 && v <= 20_000_000;

  const sources = [
    async () => {
      const res = await fetch('https://economia.awesomeapi.com.br/json/last/BTC-BRL');
      if (!res.ok) throw new Error('rate error');
      const data = (await res.json()) as { BTCBRL?: { bid?: string } };
      const val = Number(data?.BTCBRL?.bid);
      if (!isValidRate(val)) throw new Error('invalid');
      return val;
    },
    async () => {
      const res = await fetch(
        'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=brl',
      );
      if (!res.ok) throw new Error('rate error');
      const data = (await res.json()) as { bitcoin?: { brl?: number } };
      const val = Number(data?.bitcoin?.brl);
      if (!isValidRate(val)) throw new Error('invalid');
      return val;
    },
    async () => {
      const res = await fetch('https://api.coinbase.com/v2/exchange-rates?currency=BTC');
      if (!res.ok) throw new Error('rate error');
      const data = (await res.json()) as { data?: { rates?: { BRL?: string } } };
      const val = Number(data?.data?.rates?.BRL);
      if (!isValidRate(val)) throw new Error('invalid');
      return val;
    },
  ];

  const settled = await Promise.allSettled(sources.map((fn) => fn()));
  const values = settled
    .filter((r): r is PromiseFulfilledResult<number> => r.status === 'fulfilled')
    .map((r) => r.value)
    .sort((a, b) => a - b);

  if (values.length > 0) {
    const median = values[Math.floor(values.length / 2)];
    lsSet<RateCache>(STORAGE_KEYS.rateCache, {
      brlPerWhole: median,
      updatedAt: Date.now(),
    });
    return median;
  }

  return getCachedBrlRate();
}

export function unitsToBrl(units: number, brlRate = getCachedBrlRate()): number {
  if (!Number.isFinite(units) || units <= 0) return 0;
  return (units / UNITS_PER_WHOLE) * brlRate;
}

export function brlToUnits(brl: number, brlRate = getCachedBrlRate()): number {
  if (!Number.isFinite(brl) || brl <= 0) return 0;
  return Math.max(1, Math.round((brl / brlRate) * UNITS_PER_WHOLE));
}

export function formatBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatUnitsAsBrl(units: number, brlRate = getCachedBrlRate()): string {
  return formatBrl(unitsToBrl(units, brlRate));
}

export function parseBrlInput(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

export function formatDateTime(tsSecondsOrMs: number): string {
  const ms = tsSecondsOrMs < 1e12 ? tsSecondsOrMs * 1000 : tsSecondsOrMs;
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}
