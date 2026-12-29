import { describe, expect, it } from 'vitest';
import { csvCell, daysOf, fmtDays, monthParam, rupeesInWords, shiftMonth } from '../../src/lib/hr';

describe('HR helpers', () => {
  it('writes rupees in words with Indian numbering', () => {
    expect(rupeesInWords(2663549)).toBe('Rupees Twenty-Six Thousand Six Hundred Thirty-Five and Forty-Nine Paise Only');
    expect(rupeesInWords(1250000000)).toBe('Rupees One Crore Twenty-Five Lakh Only');
    expect(rupeesInWords(0)).toBe('Rupees Zero Only');
  });
  it('shows days as plain counts with halves', () => {
    expect(daysOf(29.5, 31)).toBe('29½ of 31');
    expect(fmtDays(0.5)).toBe('½');
  });
  it('handles months', () => {
    expect(monthParam('2026-12', '2027-01-05')).toBe('2026-12-01');
    expect(monthParam('bad', '2027-01-05')).toBe('2027-01-01');
    expect(shiftMonth('2027-01-01', -1)).toBe('2026-12-01');
  });
  it('guards CSV cells against formulas', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('a,b')).toBe('"a,b"');
  });
});
