/** Shared between the Access page (server) and its rows (client). */

export type Role = 'member' | 'manager' | 'admin';
export const AREA_COLS = [
  { key: 'attendance', label: 'Attendance admin' },
  { key: 'settings', label: 'Company settings' },
  { key: 'sheets', label: 'Google Sheets admin' },
  { key: 'credentials', label: 'Credentials admin' },
] as const;

export interface AccessPerson {
  id: string;
  name: string;
  title: string;
  role: Role;
  finance: boolean;
  areas: string[];
  hasLogin: boolean;
  isSelf: boolean;
}

