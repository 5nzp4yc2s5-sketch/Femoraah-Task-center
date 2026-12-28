'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A GET filter form that applies as soon as a select, checkbox or date changes (text fields apply on
 * Enter). The filters live in the address, so Back, refresh and shared links keep them.
 */
export function FilterForm({ children, className = '', action, label }: { children: ReactNode; className?: string; action?: string; label?: string }) {
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={ref}
      role="search"
      action={action}
      aria-label={label}
      className={className}
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (t.tagName === 'SELECT' || t.type === 'checkbox' || t.type === 'date' || t.type === 'radio') ref.current?.requestSubmit();
      }}
    >
      {children}
    </form>
  );
}

const KEY = (path: string) => `opspulse:filters:${path}`;

/**
 * Keeps a list's filters while you work: opening a record and coming back from the menu or the
 * breadcrumb brings the same filters back. "Clear" links add ?reset=1, which forgets them.
 */
export function RememberFilters() {
  const path = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const qs = params.toString();
  useEffect(() => {
    try {
      if (params.get('reset') === '1') {
        sessionStorage.removeItem(KEY(path));
        router.replace(path, { scroll: false });
        return;
      }
      if (qs) sessionStorage.setItem(KEY(path), qs);
      else {
        const saved = sessionStorage.getItem(KEY(path));
        if (saved) router.replace(`${path}?${saved}`, { scroll: false });
      }
    } catch {
      /* storage blocked: filters still work through the address */
    }
  }, [path, qs, params, router]);
  return null;
}
