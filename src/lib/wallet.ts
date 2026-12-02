import {
  Amount,
  getDecodedToken,
  getEncodedToken,
  MintQuoteState,
  normalizeMintUrl,
  Wallet,
} from '@cashu/cashu-ts';
import type { Proof } from '@cashu/cashu-ts';
import type { PendingDeposit, PendingOutboundTransfer } from '../types';
import { lsGet, lsSet, STORAGE_KEYS } from './storage';
import { formatBrl, unitsToBrl } from './currency';

export const PRIMARY_MINT = 'https://mint.minibits.cash/Bitcoin';
export const TRUSTED_MINTS = [normalizeMint(PRIMARY_MINT)];

const walletCache = new Map<string, Promise<Wallet>>();
const depositLocks = new Map<string, Promise<number>>();
let memoryLockChain: Promise<void> = Promise.resolve();

function normalizeMint(url: string): string {
  const trimmed = url.trim();
  try {
    return normalizeMintUrl(trimmed);
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function isTrustedMint(mintUrl: string): boolean {
  return TRUSTED_MINTS.includes(normalizeMint(mintUrl));
}

async function withWalletLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('mandagrana-wallet-lock', fn);
  }
  const prev = memoryLockChain;
  let release!: () => void;
  memoryLockChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function proofsKey(mintUrl: string): string {
  return `mandagrana.v1.proofs.${normalizeMint(mintUrl)}`;
}

function hydrateProofs(proofs: Proof[]): Proof[] {
  return proofs.map((p) => ({
    ...p,
    amount: Amount.from(p.amount as unknown as string),
  }));
}

function loadProofs(mintUrl: string): Proof[] {
  return hydrateProofs(lsGet<Proof[]>(proofsKey(mintUrl), []));
}

function saveProofs(mintUrl: string, proofs: Proof[]): void {
  lsSet(proofsKey(mintUrl), proofs);
}

function addProofs(mintUrl: string, proofs: Proof[]): void {
  saveProofs(mintUrl, [...loadProofs(mintUrl), ...proofs]);
}

function sumProofs(proofs: Proof[]): number {
  return proofs.reduce((acc, p) => acc + Amount.from(p.amount as unknown as string).toNumber(), 0);
}

async function getWallet(mintUrl: string): Promise<Wallet> {
  const norm = normalizeMint(mintUrl);
  const cached = walletCache.get(norm);
  if (cached) return cached;
  const promise = (async () => {
    const w = new Wallet(norm, { unit: 'sat' });
    await w.loadMint();
    return w;
  })();
  walletCache.set(norm, promise);
  promise.catch(() => walletCache.delete(norm));
  return promise;
}

export function getTotalBalanceUnits(): number {
  return TRUSTED_MINTS.reduce((sum, mint) => sum + sumProofs(loadProofs(mint)), 0);
}

export function getPendingDeposits(): PendingDeposit[] {
  return lsGet<PendingDeposit[]>(STORAGE_KEYS.pendingDeposits, []);
}

function savePendingDeposits(list: PendingDeposit[]): void {
  lsSet(STORAGE_KEYS.pendingDeposits, list);
}

export function removePendingDeposit(quoteId: string): void {
  savePendingDeposits(getPendingDeposits().filter((d) => d.quoteId !== quoteId));
}

export function getPendingOutbound(): PendingOutboundTransfer[] {
  return lsGet<PendingOutboundTransfer[]>(STORAGE_KEYS.pendingOutbound, []);
}

function savePendingOutboundItem(item: PendingOutboundTransfer): void {
  const list = getPendingOutbound().filter((x) => x.id !== item.id);
  lsSet(STORAGE_KEYS.pendingOutbound, [item, ...list]);
}

export function clearPendingOutboundItem(id: string): void {
  lsSet(
    STORAGE_KEYS.pendingOutbound,
    getPendingOutbound().filter((x) => x.id !== id),
  );
}

export async function createDepositOrder(
  amountUnits: number,
  amountBrl: number,
  memo?: string,
): Promise<PendingDeposit> {
  if (!Number.isInteger(amountUnits) || amountUnits <= 0) {
    throw new Error('Digite um valor maior que zero para depositar.');
  }
  let wallet: Wallet;
  try {
    wallet = await getWallet(PRIMARY_MINT);
  } catch {
    throw new Error('Serviço de depósito temporariamente indisponível. Tente em instantes.');
  }
  const quote = await wallet.createMintQuoteBolt11(amountUnits, memo);
  const pending: PendingDeposit = {
    quoteId: quote.quote,
    mintUrl: normalizeMint(PRIMARY_MINT),
    paymentCode: quote.request,
    amountUnits,
    amountBrl,
    createdAt: Date.now(),
    expiresAt: quote.expiry ?? null,
  };
  savePendingDeposits([pending, ...getPendingDeposits().filter((d) => d.quoteId !== pending.quoteId)]);
  return pending;
}

export async function checkAndCreditDeposit(deposit: PendingDeposit): Promise<{
  status: 'paid' | 'waiting' | 'already_credited';
  unitsCredited: number;
}> {
  if (!isTrustedMint(deposit.mintUrl)) {
    removePendingDeposit(deposit.quoteId);
    throw new Error('Depósito de servidor não confiável foi cancelado por segurança.');
  }

  const existingLock = depositLocks.get(deposit.quoteId);
  if (existingLock) {
    const units = await existingLock;
    return { status: 'paid', unitsCredited: units };
  }

  const wallet = await getWallet(deposit.mintUrl);
  const latest = await wallet.checkMintQuoteBolt11(deposit.quoteId);

  if (latest.state === MintQuoteState.ISSUED) {
    removePendingDeposit(deposit.quoteId);
    return { status: 'already_credited', unitsCredited: 0 };
  }
  if (latest.state !== MintQuoteState.PAID) {
    return { status: 'waiting', unitsCredited: 0 };
  }

  const task = withWalletLock(async () => {
    const proofs = await wallet.mintProofsBolt11(deposit.amountUnits, latest);
    addProofs(deposit.mintUrl, proofs);
    removePendingDeposit(deposit.quoteId);
    return sumProofs(proofs);
  });

  depositLocks.set(deposit.quoteId, task);
  try {
    const unitsCredited = await task;
    return { status: 'paid', unitsCredited };
  } finally {
    depositLocks.delete(deposit.quoteId);
  }
}

export async function prepareTransferToken(
  amountUnits: number,
  recipientInfo: { recipientPk?: string; recipientName: string },
  memo?: string,
): Promise<{ pendingId: string; token: string; mintUrl: string; units: number }> {
  if (!Number.isInteger(amountUnits) || amountUnits <= 0) {
    throw new Error('Escolha um valor válido para enviar.');
  }

  return withWalletLock(async () => {
    const chosenMint = TRUSTED_MINTS.find((m) => sumProofs(loadProofs(m)) >= amountUnits);
    if (!chosenMint) {
      const total = getTotalBalanceUnits();
      throw new Error(
        `Saldo insuficiente. Você tem ${formatBrl(unitsToBrl(total))} disponíveis no app.`,
      );
    }

    const wallet = await getWallet(chosenMint);
    const proofs = loadProofs(chosenMint);
    const { send, keep } = await wallet.send(amountUnits, proofs);
    saveProofs(chosenMint, keep);

    const token = getEncodedToken({
      mint: chosenMint,
      proofs: send,
      unit: 'sat',
      memo,
    });
    const units = sumProofs(send);
    const pendingId = crypto.randomUUID();
    savePendingOutboundItem({
      id: pendingId,
      token,
      amountUnits: units,
      recipientPk: recipientInfo.recipientPk,
      recipientName: recipientInfo.recipientName,
      createdAt: Date.now(),
    });

    return { pendingId, token, mintUrl: chosenMint, units };
  });
}

export async function claimDigitalMoney(tokenString: string): Promise<{
  units: number;
  mintUrl: string;
}> {
  const clean = tokenString.trim();
  if (!clean) throw new Error('Código vazio.');
  const decoded = getDecodedToken(clean, []);
  if (decoded.unit && decoded.unit !== 'sat') {
    throw new Error('Moeda ou unidade do código recebido não é compatível.');
  }
  const mintUrl = normalizeMint(decoded.mint);
  if (!isTrustedMint(mintUrl)) {
    throw new Error(
      'Transferência bloqueada por segurança: veio de um servidor não reconhecido pelo app.',
    );
  }

  return withWalletLock(async () => {
    const wallet = await getWallet(mintUrl);
    const proofs = await wallet.receive(clean);
    addProofs(mintUrl, proofs);
    return { units: sumProofs(proofs), mintUrl };
  });
}

export async function recoverPendingOutboundTransfers(): Promise<number> {
  const items = getPendingOutbound();
  let recoveredUnits = 0;
  for (const item of items) {
    try {
      const res = await claimDigitalMoney(item.token);
      recoveredUnits += res.units;
      clearPendingOutboundItem(item.id);
    } catch {
      // If token was already spent/claimed by recipient or invalid, clear stale record after 5 min
      if (Date.now() - item.createdAt > 5 * 60 * 1000) {
        clearPendingOutboundItem(item.id);
      }
    }
  }
  return recoveredUnits;
}

export async function estimateExternalPayment(paymentCode: string): Promise<{
  amountUnits: number;
  maxFeeUnits: number;
  mintUrl: string;
}> {
  const clean = paymentCode.trim().replace(/^lightning:/i, '');
  const candidateMint =
    TRUSTED_MINTS.find((m) => sumProofs(loadProofs(m)) > 0) ?? TRUSTED_MINTS[0];
  const wallet = await getWallet(candidateMint);
  const quote = await wallet.createMeltQuoteBolt11(clean);
  return {
    amountUnits: quote.amount.toNumber(),
    maxFeeUnits: quote.fee_reserve.toNumber(),
    mintUrl: candidateMint,
  };
}

export async function payExternalPaymentCode(
  paymentCode: string,
  expectedUnits?: number,
): Promise<{
  amountUnits: number;
  feeUnits: number;
}> {
  const clean = paymentCode.trim().replace(/^lightning:/i, '');

  return withWalletLock(async () => {
    const mints = TRUSTED_MINTS.filter((m) => sumProofs(loadProofs(m)) > 0);
    if (mints.length === 0) {
      throw new Error('Seu saldo no app está zerado. Deposite antes de pagar.');
    }

    let lastErr: Error | null = null;
    for (const mintUrl of mints) {
      const proofs = loadProofs(mintUrl);
      const available = sumProofs(proofs);
      try {
        const wallet = await getWallet(mintUrl);
        const quote = await wallet.createMeltQuoteBolt11(clean);
        const quoteAmount = quote.amount.toNumber();
        if (expectedUnits !== undefined && quoteAmount !== Math.round(expectedUnits)) {
          throw new Error(
            'O valor da cobrança externa não confere com o valor digitado. Pagamento cancelado.',
          );
        }

        const need = quoteAmount + quote.fee_reserve.toNumber();
        if (available < need) {
          lastErr = new Error(
            `Saldo insuficiente. Precisa de cerca de ${formatBrl(unitsToBrl(need))} (com reserva de taxa).`,
          );
          continue;
        }

        // Isolate only the exact needed amount before melting
        const { send, keep } = await wallet.send(need, proofs);
        saveProofs(mintUrl, keep);

        try {
          const result = await wallet.meltProofsBolt11(quote, send);
          if (result.change.length > 0) {
            addProofs(mintUrl, result.change);
          }
          const feeUnits = Math.max(0, sumProofs(send) - quoteAmount - sumProofs(result.change));
          return { amountUnits: quoteAmount, feeUnits };
        } catch (meltErr) {
          // Try recovering isolated send proofs if the payment failed before spending them
          try {
            const recovered = await wallet.receive(
              getEncodedToken({ mint: mintUrl, proofs: send, unit: 'sat' }),
            );
            addProofs(mintUrl, recovered);
          } catch {
            // already spent on mint side
          }
          throw meltErr;
        }
      } catch (err) {
        lastErr =
          err instanceof Error
            ? err
            : new Error('Não foi possível concluir o pagamento externo.');
      }
    }

    throw lastErr ?? new Error('Não foi possível concluir o pagamento.');
  });
}
