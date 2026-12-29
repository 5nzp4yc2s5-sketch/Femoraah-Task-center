import { describe, expect, it } from 'vitest';
import { flagTitle, halfDayState } from '../../src/app/(app)/attendance/lib';

const base = { flag_type: 'Early Logout', minutes: 45, decision: null, employee_explanation: '', status: 'Open' } as const;

describe('half day from early logout', () => {
  it('more than the 30-minute sign-out grace is a Half Day', () => {
    expect(halfDayState({ ...base, minutes: 31 })).toBe('half');
    expect(flagTitle({ ...base, minutes: 31 })).toBe('Half Day (early logout)');
  });
  it('up to 30 minutes early is inside the grace and stays an Early Logout', () => {
    expect(halfDayState({ ...base, minutes: 30 })).toBeNull();
    expect(flagTitle({ ...base, minutes: 29 })).toBe('Early Logout');
  });
  it('uses the grace from HR settings, and none when the rule is off', () => {
    expect(halfDayState({ ...base, minutes: 45 }, 60)).toBeNull();
    expect(halfDayState({ ...base, minutes: 61 }, 60)).toBe('half');
    expect(halfDayState({ ...base, minutes: 300 }, null)).toBeNull();
  });
  it('an explanation sends it for approval', () => {
    expect(halfDayState({ ...base, employee_explanation: 'Doctor visit' })).toBe('sent');
  });
  it('approved or waived counts as a full day; rejected stays a Half Day', () => {
    expect(halfDayState({ ...base, decision: 'Approved', status: 'Resolved' })).toBe('approved');
    expect(halfDayState({ ...base, decision: 'Waived', status: 'Resolved' })).toBe('approved');
    expect(halfDayState({ ...base, decision: 'Rejected', status: 'Resolved', employee_explanation: 'x' })).toBe('half');
  });
  it('other exception types are never a Half Day', () => {
    expect(halfDayState({ ...base, flag_type: 'Late Login', minutes: 90 })).toBeNull();
  });
});
