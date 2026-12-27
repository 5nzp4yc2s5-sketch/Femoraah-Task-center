import type { ReactNode } from 'react';

/** The Task Board opens a task in a side drawer (the @drawer slot); a direct visit gets the full page. */
export default function TasksLayout({ children, drawer }: { children: ReactNode; drawer: ReactNode }) {
  return (
    <>
      {children}
      {drawer}
    </>
  );
}
