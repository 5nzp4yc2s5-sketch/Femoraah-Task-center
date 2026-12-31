import { describe, expect, it } from 'vitest';
import { balanceView, carriedText, csvCell, daysOf, fmtDays, monthParam, rupeesInWords, shiftMonth } from '../../src/lib/hr';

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

describe('carriedText', () => {
  it('says nothing when nothing was carried in', () => {
    expect(carriedText({ carried: 0, opening: 0 })).toBe('');
    expect(carriedText({})).toBe('');
  });
  it('names carried and opening days', () => {
    expect(carriedText({ carried: 3, opening: 0 })).toBe('incl. 3 days carried from last year');
    expect(carriedText({ carried: 0, opening: 1.5 })).toContain('opening balance');
  });
});

describe('balanceView', () => {
  const base = { leave_type: 'Casual Leave', paid: true, can_apply: true, allowed: 24, used: 0, pending: 0, left: 24 };
  it('shows the month for people on a monthly limit', () => {
    expect(balanceView({ ...base, month_limit: 2, month_used: 1, month_left: 1 }).main).toBe('1 of 2 left this month');
  });
  it('shows the year otherwise', () => {
    expect(balanceView(base).main).toBe('24 of 24 left');
  });
  it('shows probation with the first day of paid leave', () => {
    expect(balanceView({ ...base, month_limit: 2, probation_end: '2027-03-09' }).note).toBe('Paid leave from 10 Mar 2027; unpaid leave until then');
  });
});

describe('balanceView before paid leave starts', () => {
  it('shows when the monthly allowance begins', () => {
    const b = { leave_type: 'Casual Leave', paid: true, can_apply: true, allowed: 24, used: 0, pending: 0, left: 24, month_limit: 2, month_left: 2, leave_from: '2027-01-01' };
    expect(balanceView(b)).toEqual({ main: 'None yet', note: '2 a month from 1 Jan 2027' });
  });
});

describe('balanceView for leave that adds up', () => {
  const b = { leave_type: 'Casual Leave', paid: true, can_apply: true, allowed: 24, used: 1, pending: 0, left: 23, month_limit: 2, month_left: 3, month_cumulative: true };
  it('shows what has built up so far', () => {
    expect(balanceView(b)).toEqual({ main: '3 left so far', note: '2 added each month, unused days add up' });
  });
  it('says so before it starts', () => {
    expect(balanceView({ ...b, leave_from: '2027-01-01' }).note).toBe('2 a month from 1 Jan 2027, unused days add up');
  });
});

describe('balanceView with extra days', () => {
  it('mentions extra days that can be used in any month', () => {
    const b = { leave_type: 'Casual Leave', paid: true, can_apply: true, allowed: 28.5, used: 0, pending: 0, left: 28.5, month_limit: 2, month_left: 2, month_cumulative: false, month_extra_left: 4.5 };
    expect(balanceView(b)).toEqual({ main: '2 of 2 left this month', note: 'Plus 4.5 extra days to use in any month' });
  });
});
