import { describe, expect, it } from 'vitest';
import { brlToUnits, formatBrl, parseBrlInput, unitsToBrl } from '../currency';

describe('currency helpers', () => {
  it('parses Brazilian currency strings cleanly', () => {
    expect(parseBrlInput('R$ 1.234,56')).toBe(1234.56);
    expect(parseBrlInput('20,00')).toBe(20);
    expect(parseBrlInput('0,50')).toBe(0.5);
    expect(parseBrlInput('abc')).toBe(0);
    expect(parseBrlInput('-10')).toBe(0);
  });

  it('converts between BRL and satoshi units consistently', () => {
    const rate = 500_000; // R$ 500k per 100M units
    const units = brlToUnits(50, rate);
    expect(units).toBe(10_000);
    expect(unitsToBrl(units, rate)).toBeCloseTo(50, 5);
    expect(brlToUnits(0, rate)).toBe(0);
    expect(unitsToBrl(-5, rate)).toBe(0);
  });

  it('formats BRL with R$ currency prefix', () => {
    const formatted = formatBrl(19.9);
    expect(formatted).toContain('R$');
    expect(formatted).toContain('19,90');
  });
});
