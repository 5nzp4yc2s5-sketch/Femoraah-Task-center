'use client';

import { useState, useTransition } from 'react';
import { toast } from '@/components/toast';
import { decideLeaveAction } from '../actions';

/** Approve / Not approve a leave request, with an optional note. */
export function LeaveDecision({ id }: { id: string }) {
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();

  const decide = (approve: boolean) => {
    const fd = new FormData();
    fd.set('id', id);
    fd.set('approve', approve ? '1' : '0');
    fd.set('note', note);
    setError('');
    start(async () => {
      const r = await decideLeaveAction(undefined, fd);
      if (r?.error) setError(r.error);
      else if (r?.ok) toast(r.ok);
    });
  };

  return (
    <div className="space-y-2">
      {showNote && (
        <textarea
          rows={2}
          maxLength={500}
          className="input"
          placeholder="Note for them (optional)"
          aria-label="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary btn-sm" disabled={pending} onClick={() => decide(true)}>
          {pending ? 'Working…' : 'Approve'}
        </button>
        <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => decide(false)}>
          Not approve
        </button>
        {!showNote && (
          <button type="button" className="btn-ghost btn-sm" onClick={() => setShowNote(true)}>
            Add a note
          </button>
        )}
      </div>
    </div>
  );
}
