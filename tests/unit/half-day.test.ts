import { describe, expect, it } from 'vitest';
import { flagTitle, halfDayState } from '../../src/app/(app)/attendance/lib';

const base = { flag_type: 'Early Logout', minutes: 45, decision: null, employee_explanation: '', status: 'Open' } as const;

describe('half day from early logout', () => {
  it('30+ minutes early is a Half Day', () => {
    expect(halfDayState({ ...base, minutes: 30 })).toBe('half');
    expect(flagTitle({ ...base, minutes: 30 })).toBe('Half Day (early logout)');
  });
  it('under 30 minutes early stays an Early Logout', () => {
    expect(halfDayState({ ...base, minutes: 29 })).toBeNull();
    expect(flagTitle({ ...base, minutes: 29 })).toBe('Early Logout');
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
