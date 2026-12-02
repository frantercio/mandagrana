export interface PaymentEndpointInfo {
  callback: string;
  minUnits: number;
  maxUnits: number;
  commentAllowed: number;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }

  // IPv4 private/loopback/link-local ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

export function assertSafeHttpsUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Endereço de pagamento com formato inválido.');
  }
  if (url.protocol !== 'https:') {
    throw new Error('Por segurança, apenas conexões seguras (HTTPS) são aceitas.');
  }
  if (url.port && url.port !== '443') {
    throw new Error('Endereço externo com porta não permitida.');
  }
  if (isPrivateOrLocalHost(url.hostname) || !url.hostname.includes('.')) {
    throw new Error('Endereço de servidor externo inválido.');
  }
  return url;
}

export async function resolveExternalHandle(handle: string): Promise<PaymentEndpointInfo> {
  const clean = handle.trim().toLowerCase();
  const parts = clean.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Endereço de recebimento inválido. Exemplo: maria@carteira.com');
  }
  const [user, domain] = parts;
  if (domain.includes(':') || domain.includes('/') || isPrivateOrLocalHost(domain)) {
    throw new Error('Domínio do endereço de recebimento inválido.');
  }

  const endpointUrl = assertSafeHttpsUrl(
    `https://${domain}/.well-known/lnurlp/${encodeURIComponent(user)}`,
  );

  let res: Response;
  try {
    res = await fetch(endpointUrl.toString());
  } catch {
    throw new Error('Não foi possível conectar ao serviço desse endereço agora.');
  }
  if (!res.ok) {
    throw new Error('Esse endereço de recebimento não foi encontrado.');
  }
  const data = (await res.json()) as {
    status?: string;
    reason?: string;
    callback?: string;
    minSendable?: number;
    maxSendable?: number;
    commentAllowed?: number;
  };
  if (data.status === 'ERROR' || !data.callback) {
    throw new Error(data.reason || 'Esse endereço não aceita pagamentos no momento.');
  }

  const safeCallback = assertSafeHttpsUrl(data.callback);

  return {
    callback: safeCallback.toString(),
    minUnits: Math.max(1, Math.ceil((data.minSendable ?? 1000) / 1000)),
    maxUnits: Math.floor((data.maxSendable ?? 100_000_000_000) / 1000),
    commentAllowed: Number(data.commentAllowed ?? 0),
  };
}

export async function requestPaymentCodeForHandle(
  handle: string,
  amountUnits: number,
  comment?: string,
): Promise<string> {
  const expectedUnits = Math.round(amountUnits);
  const info = await resolveExternalHandle(handle);
  if (expectedUnits < info.minUnits) {
    throw new Error('O valor digitado é menor que o mínimo aceito por esse endereço.');
  }
  if (expectedUnits > info.maxUnits) {
    throw new Error('O valor digitado é maior que o limite aceito por esse endereço.');
  }
  const callbackUrl = assertSafeHttpsUrl(info.callback);
  callbackUrl.searchParams.set('amount', String(expectedUnits * 1000));
  if (comment && info.commentAllowed > 0) {
    callbackUrl.searchParams.set('comment', comment.slice(0, info.commentAllowed));
  }

  const res = await fetch(callbackUrl.toString());
  if (!res.ok) {
    throw new Error('Não foi possível gerar o código de pagamento para esse endereço.');
  }
  const data = (await res.json()) as { status?: string; reason?: string; pr?: string };
  if (data.status === 'ERROR' || !data.pr) {
    throw new Error(data.reason || 'Falha ao gerar cobrança para esse endereço.');
  }

  // Verify returned payment code matches the exact requested amount
  const decodedUnits = decodePaymentCodeUnits(data.pr);
  if (decodedUnits === null || decodedUnits !== expectedUnits) {
    throw new Error(
      'O servidor de destino devolveu uma cobrança com valor diferente do solicitado. Operação cancelada por segurança.',
    );
  }

  return data.pr;
}

/**
 * Decodes the integer amount in internal units from a standard payment code (lnbc...).
 * Returns null if the code has no embedded amount or cannot be parsed.
 */
export function decodePaymentCodeUnits(rawCode: string): number | null {
  const clean = rawCode.trim().toLowerCase().replace(/^lightning:/, '');
  const match = clean.match(/^ln(?:bc|tb|bcrt)(\d+)([munp])?1[023456789acdefghjklmnpqrstuvwxyz]+$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const mult = match[2];
  let units: number;
  switch (mult) {
    case 'm':
      units = num * 100_000;
      break;
    case 'u':
      units = num * 100;
      break;
    case 'n':
      units = num * 0.1;
      break;
    case 'p':
      units = num * 0.0001;
      break;
    default:
      units = num * 100_000_000;
      break;
  }
  return Math.round(units);
}

export function isPaymentCode(raw: string): boolean {
  const clean = raw.trim().toLowerCase().replace(/^lightning:/, '');
  return /^ln(?:bc|tb|bcrt)[0-9a-z]+$/.test(clean);
}

export function isExternalHandle(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}
