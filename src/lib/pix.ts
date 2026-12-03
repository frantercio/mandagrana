import { assertSafeHttpsUrl, decodePaymentCodeUnits, isPaymentCode } from './lnurl';

export function normalizePixKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Digite uma Chave Pix válida.');
  }

  // E-mail
  if (trimmed.includes('@')) {
    const lower = trimmed.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
      throw new Error('E-mail de Chave Pix inválido.');
    }
    return lower;
  }

  // Random EVP key (UUID v4)
  if (/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  // Phone starting with +
  if (trimmed.startsWith('+')) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      throw new Error('Número de telefone Pix inválido. Exemplo: +5511999999999');
    }
    return `+${digits}`;
  }

  // Brazilian phone with parentheses e.g. (11) 99999-9999
  if (trimmed.includes('(') || trimmed.includes(')')) {
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 10 || digits.length === 11) {
      return `+55${digits}`;
    }
  }

  // CPF (11 digits) or CNPJ (14 digits)
  const onlyDigits = trimmed.replace(/\D/g, '');
  if (onlyDigits.length === 11 || onlyDigits.length === 14) {
    return onlyDigits;
  }

  throw new Error(
    'Chave Pix inválida. Use CPF, CNPJ, e-mail, celular (+55119...) ou chave aleatória.',
  );
}

export function crc16Ccitt(payload: string): string {
  const bytes = new TextEncoder().encode(payload);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id: string, value: string): string {
  const byteLen = new TextEncoder().encode(value).length;
  return `${id}${String(byteLen).padStart(2, '0')}${value}`;
}

function sanitizeAsciiField(raw: string, maxLen: number, fallback: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function generatePixTxid(): string {
  const rand = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const time = Date.now().toString(36).toUpperCase().slice(-6);
  return `MG${time}${rand}`.slice(0, 20);
}

export function generatePixPayload(opts: {
  pixKey: string;
  merchantName: string;
  city?: string;
  amountBrl?: number;
  txid?: string;
}): string {
  const key = normalizePixKey(opts.pixKey);
  const name = sanitizeAsciiField(opts.merchantName, 25, 'MandaGrana');
  const city = sanitizeAsciiField(opts.city || 'BRASIL', 15, 'BRASIL');
  const txid =
    (opts.txid || '***')
      .replace(/[^A-Za-z0-9*]/g, '')
      .slice(0, 25) || '***';

  const merchantAccount = tlv('00', 'br.gov.bcb.pix') + tlv('01', key);
  const additionalData = tlv('05', txid);

  let body =
    tlv('00', '01') +
    tlv('26', merchantAccount) +
    tlv('52', '0000') +
    tlv('53', '986');

  if (opts.amountBrl && opts.amountBrl > 0) {
    body += tlv('54', opts.amountBrl.toFixed(2));
  }

  body +=
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', city) +
    tlv('62', additionalData) +
    '6304';

  return body + crc16Ccitt(body);
}

export function isValidPixCode(code: string): boolean {
  const clean = code.trim();
  if (!clean.startsWith('000201') || clean.length < 24) return false;
  const bodyWithoutCrc = clean.slice(0, -4);
  const crc = clean.slice(-4).toUpperCase();
  return crc16Ccitt(bodyWithoutCrc) === crc;
}

export async function requestPixBridgeDeposit(
  bridgeUrl: string,
  input: { amountBrl: number; amountUnits: number; paymentCode: string },
): Promise<{ pixCode: string; expiresAt?: number }> {
  const safeUrl = assertSafeHttpsUrl(bridgeUrl);
  let res: Response;
  try {
    res = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amountBrl: Number(input.amountBrl.toFixed(2)),
        amountUnits: input.amountUnits,
        paymentCode: input.paymentCode,
      }),
    });
  } catch {
    throw new Error('Não foi possível conectar à ponte Pix configurada.');
  }

  if (!res.ok) {
    throw new Error('A ponte Pix recusou ou não conseguiu gerar a cobrança agora.');
  }

  const data = (await res.json()) as {
    pixCode?: string;
    brcode?: string;
    qrCodeText?: string;
    expiresAt?: number;
    error?: string;
  };
  const pixCode = (data.pixCode || data.brcode || data.qrCodeText || '').trim();
  if (!pixCode || !isValidPixCode(pixCode)) {
    throw new Error(data.error || 'A ponte Pix retornou um código Pix inválido.');
  }

  return { pixCode, expiresAt: data.expiresAt };
}

export function looksLikePixCode(raw: string): boolean {
  const clean = raw.trim();
  return clean.startsWith('000201') && clean.toLowerCase().includes('br.gov.bcb.pix');
}

export async function requestPixBridgeWithdraw(
  bridgeUrl: string,
  input: { pixKey: string; amountBrl: number; amountUnits: number },
): Promise<{ paymentCode: string; quoteUnits: number }> {
  const safeUrl = assertSafeHttpsUrl(bridgeUrl);
  const cleanPixKey = normalizePixKey(input.pixKey);

  let res: Response;
  try {
    res = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'withdraw',
        pixKey: cleanPixKey,
        amountBrl: Number(input.amountBrl.toFixed(2)),
        amountUnits: input.amountUnits,
      }),
    });
  } catch {
    throw new Error('Não foi possível conectar à ponte Pix configurada.');
  }

  if (!res.ok) {
    throw new Error('A ponte Pix não aceitou este saque agora.');
  }

  const data = (await res.json()) as {
    paymentCode?: string;
    pr?: string;
    invoice?: string;
    error?: string;
  };
  const paymentCode = (data.paymentCode || data.pr || data.invoice || '').trim();
  if (!paymentCode || !isPaymentCode(paymentCode)) {
    throw new Error(data.error || 'A ponte Pix retornou uma cobrança de saque inválida.');
  }

  const quoteUnits = decodePaymentCodeUnits(paymentCode);
  if (quoteUnits === null || quoteUnits <= 0) {
    throw new Error('A ponte Pix retornou uma cobrança sem valor definido.');
  }
  const maxAllowed = Math.max(input.amountUnits + 10, Math.round(input.amountUnits * 1.05));
  if (quoteUnits > maxAllowed) {
    throw new Error(
      'O valor cobrado pela ponte Pix está acima do esperado. Saque cancelado por segurança.',
    );
  }

  return { paymentCode, quoteUnits };
}
