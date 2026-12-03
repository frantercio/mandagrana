import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  crc16Ccitt,
  generatePixPayload,
  isValidPixCode,
  looksLikePixCode,
  normalizePixKey,
  requestPixBridgeWithdraw,
} from '../pix';

describe('pix helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes CPF, CNPJ, email, phone, and EVP keys', () => {
    expect(normalizePixKey('123.456.789-01')).toBe('12345678901');
    expect(normalizePixKey('12.345.678/0001-99')).toBe('12345678000199');
    expect(normalizePixKey(' Maria@Exemplo.COM ')).toBe('maria@exemplo.com');
    expect(normalizePixKey('(11) 99999-8888')).toBe('+5511999998888');
    expect(normalizePixKey('+55 11 98888-7777')).toBe('+5511988887777');
    expect(normalizePixKey('A1B2C3D4-E5F6-4789-ABCD-0123456789EF')).toBe(
      'a1b2c3d4-e5f6-4789-abcd-0123456789ef',
    );
  });

  it('rejects invalid Pix keys', () => {
    expect(() => normalizePixKey('')).toThrow();
    expect(() => normalizePixKey('12345')).toThrow();
    expect(() => normalizePixKey('invalido@')).toThrow();
  });

  it('generates valid EMVCo Pix BRCode with matching CRC16', () => {
    const payload = generatePixPayload({
      pixKey: '12345678901',
      merchantName: 'João da Silva',
      city: 'São Paulo',
      amountBrl: 25.5,
      txid: 'MG12345',
    });
    expect(isValidPixCode(payload)).toBe(true);
    expect(looksLikePixCode(payload)).toBe(true);
    expect(payload).toContain('540525.50');
    expect(payload).toContain('5913Joao da Silva');
    expect(crc16Ccitt(payload.slice(0, -4))).toBe(payload.slice(-4));
    expect(isValidPixCode(payload.slice(0, -1) + '0')).toBe(false);
  });

  it('validates Pix bridge withdraw responses and rejects inflated quotes', async () => {
    const validBolt11 = 'lnbc20u1p0qpzry9x8gf2tvdw0s3';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ paymentCode: validBolt11 }),
      }),
    );

    const res = await requestPixBridgeWithdraw('https://ponte.exemplo.com/api', {
      pixKey: '12345678901',
      amountBrl: 12,
      amountUnits: 2000,
    });
    expect(res.paymentCode).toBe(validBolt11);
    expect(res.quoteUnits).toBe(2000);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ paymentCode: 'lnbc50u1p0qpzry9x8gf2tvdw0s3' }),
      }),
    );
    await expect(
      requestPixBridgeWithdraw('https://ponte.exemplo.com/api', {
        pixKey: '12345678901',
        amountBrl: 12,
        amountUnits: 2000,
      }),
    ).rejects.toThrow(/acima do esperado/i);
  });
});
