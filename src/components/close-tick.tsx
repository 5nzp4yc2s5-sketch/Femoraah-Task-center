'use client';

import { useActionState } from 'react';
import { workflowAction } from '@/app/(app)/work/actions';
import { SubmitButton } from './forms';

/**
 * One-tap close for a task that is already completed (status Done) but not yet closed.
 * Uses the same "close" step as the task page, so the same people can do it and it is logged the same way.
 */
export function CloseTick({ id, title }: { id: string; title: string }) {
  const [state, action] = useActionState(workflowAction, undefined);
  if (state?.ok) return <span role="status" className="whitespace-nowrap text-xs font-medium text-green-700">Closed ✓</span>;
  return (
    <form action={action} className="inline-flex flex-col items-start gap-0.5">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value="close" />
      <SubmitButton
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-green-600/40 bg-white px-2 py-0.5 text-xs font-medium text-green-700 transition-colors hover:bg-green-50"
        pendingText="Closing…"
      >
        <span aria-hidden>✓</span>
        <span>Close</span>
        <span className="sr-only">{title}</span>
      </SubmitButton>
      {state?.error && <span role="alert" className="text-xs text-red-700">{state.error}</span>}
    </form>
  );
}

/** Shown in place of the tick once a task is closed. */
export function ClosedMark() {
  return <span className="whitespace-nowrap text-xs font-medium text-slate-500">Closed</span>;
}
