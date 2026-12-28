'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A record opened beside the list it came from. It is a route (the address changes), so Back
 * closes it, a refresh opens the full page, and the list keeps its filters and scroll.
 */
export function RouteDrawer({ children, title, fullHref }: { children: ReactNode; title: string; fullHref: string }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        router.back();
      }}
      onClick={(e) => e.target === ref.current && router.back()}
    >
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
          <span className="truncate text-[13px] font-medium text-ink-3">{title}</span>
          <div className="flex items-center gap-1">
            {/* A full page load, so the drawer is not opened again on top of it. */}
            <a href={fullHref} className="btn-ghost btn-sm">
              Open full page
            </a>
            <button type="button" className="btn-icon" aria-label="Close" onClick={() => router.back()}>
              <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </dialog>
  );
}

/** Leaves the drawer for the full page (used when a form sends you to a record it just made). */
export function HardRedirect({ to }: { to: string }) {
  useEffect(() => {
    window.location.replace(to);
  }, [to]);
  return null;
}
