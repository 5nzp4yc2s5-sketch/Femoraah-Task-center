import type { ReactNode } from 'react';
import { requireHr } from '@/lib/session';
import { HrNav } from './nav';

export default async function HrLayout({ children }: { children: ReactNode }) {
  // Each page checks its own role again: layouts are not re-run on every navigation.
  const me = await requireHr();
  return (
    <>
      <HrNav hr={me.hr} />
      {children}
    </>
  );
}
