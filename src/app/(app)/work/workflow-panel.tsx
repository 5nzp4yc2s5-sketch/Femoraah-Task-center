'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { workflowAction } from './actions';
import type { Stage } from '@/lib/work';

type Member = { id: string; name: string };
type Op = 'start' | 'submit' | 'request_changes' | 'approve' | 'forward' | 'complete' | 'close' | 'reopen';

interface Props {
  taskId: string;
  stage: Stage;
  meId: string;
  isManager: boolean;
  ownerId: string;
  ownerName: string;
  assignedBy: string;
  createdBy: string;
  sentById: string | null;
  sentByName: string | null;
  reviewerId: string | null;
  reviewerName: string | null;
  reviewerApproved: boolean;
  members: Member[];
  archived: boolean;
}

const OP_TEXT: Record<Op, { label: string; title: string; button: string; person?: 'required' | 'optional'; note?: 'required' | 'optional'; notePh?: string }> = {
  start: { label: 'Start task', title: 'Start working on this task', button: 'Start' },
  submit: { label: 'Submit for review', title: 'Who should review it or take the next step?', button: 'Send for review', person: 'required', note: 'optional', notePh: 'What did you do, and what should they check?' },
  request_changes: { label: 'Request changes', title: 'What needs to change?', button: 'Send back', note: 'required', notePh: 'Be specific, e.g. "Add return rates by size"' },
  approve: { label: 'Approve & forward', title: 'Approve, and pass it to the next person if there is one', button: 'Approve', person: 'optional', note: 'optional', notePh: 'Feedback (optional)' },
  forward: { label: 'Pass to someone else', title: 'Pass this review to someone else without deciding', button: 'Pass on', person: 'required', note: 'optional', notePh: 'Why them? (optional)' },
  complete: { label: 'Mark completed', title: 'Mark the work completed', button: 'Mark completed', note: 'optional', notePh: 'Final note (optional)' },
  close: { label: 'Close task', title: 'Close the task for good', button: 'Close task', note: 'optional', notePh: 'Closing note (optional)' },
  reopen: { label: 'Reopen', title: 'Reopen this task', button: 'Reopen', person: 'optional', note: 'required', notePh: 'Why is it being reopened?' },
};

function Check() {
  return (
    <span className="pop-in flex h-9 w-9 items-center justify-center rounded-full bg-green-600 text-white shadow-sm">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}

function Initial({ name }: { name: string }) {
  return <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-navy-100 text-sm font-semibold text-navy-800 ring-2 ring-white">{name.slice(0, 1)}</span>;
}

/** After a handover: the task visibly moves from one person to the next. */
function Handoff({ from, to, label }: { from: string; to: string; label: string }) {
  return (
    <div className="pop-in flex items-center gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3" role="status">
      <Initial name={from} />
      <div className="relative h-1 flex-1 rounded-full bg-violet-200">
        <span className="handoff-dot h-2 w-2 rounded-full bg-violet-600" />
      </div>
      <Initial name={to} />
      <div className="min-w-0 text-sm">
        <div className="font-semibold text-violet-900">{label}</div>
        <div className="text-violet-800">{from} → {to}</div>
      </div>
    </div>
  );
}

export function WorkflowPanel(p: Props) {
  const [state, action, pending] = useActionState(workflowAction, undefined);
  const [open, setOpen] = useState<Op | null>(null);
  const [person, setPerson] = useState('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState<{ op: Op; from: string; to: string | null } | null>(null);
  // What was submitted, kept outside render state so the result survives the page refresh that follows.
  const sent = useRef<{ op: Op; person: string; from: string; sentBy: string | null } | null>(null);

  const holder = p.meId === p.ownerId;
  const can = holder || p.isManager;
  const canClose = p.isManager || [p.ownerId, p.assignedBy, p.createdBy].includes(p.meId);
  const canReopen = p.isManager || p.meId === p.assignedBy;
  const reviewPending = !!p.reviewerId && !p.reviewerApproved;

  useEffect(() => {
    const s = sent.current;
    if (state?.ok && s) {
      sent.current = null;
      const toName = p.members.find((m) => m.id === s.person)?.name ?? null;
      const to =
        s.op === 'request_changes'
          ? s.sentBy
          : s.op === 'approve'
            ? toName ?? s.sentBy
            : s.op === 'submit' || s.op === 'forward' || s.op === 'reopen'
              ? toName
              : null;
      setResult({ op: s.op, from: s.from, to });
      setOpen(null);
      setPerson('');
      setNote('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (p.archived) return null;

  const choose = (o: Op) => {
    setResult(null);
    if (o !== 'start') return setOpen(o);
    // Starting needs no questions: do it straight away.
    const fd = new FormData();
    fd.set('id', p.taskId);
    fd.set('op', 'start');
    setOpen('start');
    sent.current = { op: 'start', person: '', from: p.ownerName, sentBy: p.sentByName };
    startTransition(() => action(fd));
  };

  let primary: Op | null = null;
  const secondary: Op[] = [];
  switch (p.stage) {
    case 'Created':
    case 'Changes Requested':
    case 'Approved':
      if (can) {
        primary = p.stage === 'Approved' && !reviewPending ? 'complete' : 'start';
        secondary.push(...(['start', 'submit', 'complete'] as Op[]).filter((o) => o !== primary));
      }
      break;
    case 'In Progress':
      if (can) {
        primary = 'submit';
        secondary.push('complete');
      }
      break;
    case 'In Review':
      if (can) {
        primary = 'approve';
        secondary.push('request_changes', 'forward');
      }
      break;
    case 'Completed':
      if (canClose) primary = 'close';
      if (canReopen) secondary.push('reopen');
      break;
    case 'Closed':
      if (canReopen) primary = 'reopen';
      break;
  }
  // Completing is only offered when nothing would stop it; changes must go back through review.
  const visibleSecondary = secondary.filter((o) => !(o === 'complete' && (reviewPending || p.stage === 'Changes Requested')));

  const others = p.members.filter((m) => m.id !== p.ownerId);
  const t = open ? OP_TEXT[open] : null;

  const waiting =
    !can && p.stage !== 'Completed' && p.stage !== 'Closed'
      ? p.stage === 'In Review'
        ? `Waiting for ${p.ownerName} to review it.`
        : `${p.ownerName} has the next step.`
      : null;

  return (
    <div className="space-y-3">
      {result && result.to && result.op !== 'reopen' ? (
        <Handoff
          from={result.from}
          to={result.to}
          label={{ submit: 'Sent for review', request_changes: 'Sent back for changes', approve: 'Approved and passed on', forward: 'Passed on for review' }[result.op as 'submit'] ?? 'Handed over'}
        />
      ) : result && (result.op === 'approve' || result.op === 'complete' || result.op === 'close') ? (
        <div className="flex items-center gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-3" role="status">
          <Check />
          <span className="font-semibold text-green-900">{result.op === 'approve' ? 'Approved' : result.op === 'complete' ? 'Marked completed' : 'Task closed'}</span>
        </div>
      ) : state?.ok && !open ? (
        <p role="status" className="pop-in text-sm font-medium text-green-800">{state.ok}</p>
      ) : null}

      {waiting && <p className="text-sm text-slate-600">{waiting}</p>}
      {reviewPending && (p.stage === 'In Progress' || p.stage === 'Created' || p.stage === 'Changes Requested') && can && (
        <p className="text-xs text-slate-500">{p.reviewerName} must approve this before it can be completed.</p>
      )}

      {!open && (primary || visibleSecondary.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {primary && (
            <button
              type="button"
              className="btn-primary px-5 py-2.5 text-[15px] shadow-sm transition-transform active:scale-[0.98]"
              onClick={() => choose(primary!)}
              disabled={pending}
            >
              {pending && open === 'start' ? 'Starting…' : primary === 'approve' && p.stage === 'In Review' ? 'Approve & forward' : OP_TEXT[primary].label}
            </button>
          )}
          {visibleSecondary.map((o) => (
            <button key={o} type="button" className={o === 'request_changes' ? 'btn-secondary text-amber-800' : 'btn-secondary'} onClick={() => choose(o)}>
              {OP_TEXT[o].label}
            </button>
          ))}
          <a href="#log-time" className="btn-ghost">Log time</a>
        </div>
      )}

      {open && open !== 'start' && t && (
        <form
          className="slide-in space-y-3 rounded-xl border border-line bg-subtle p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            sent.current = { op: open, person, from: p.ownerName, sentBy: p.sentByName };
            startTransition(() => action(fd));
          }}
        >
          <input type="hidden" name="id" value={p.taskId} />
          <input type="hidden" name="op" value={open} />
          <div className="font-medium text-slate-900">{t.title}</div>
          {open === 'request_changes' && p.sentByName && <p className="text-sm text-slate-600">It goes back to {p.sentByName}.</p>}
          {open === 'approve' && !person && <p className="text-sm text-slate-600">Without a next person it goes back to {p.sentByName ?? 'whoever sent it'}.</p>}
          {t.person && (
            <select name="to" className="input" value={person} onChange={(e) => setPerson(e.target.value)} required={t.person === 'required'} aria-label="Person">
              <option value="">{t.person === 'required' ? 'Choose a person…' : open === 'reopen' ? `Keep with ${p.ownerName}` : 'No next person'}</option>
              {(open === 'reopen' ? p.members : others).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.id === p.reviewerId ? ' (reviewer)' : ''}
                </option>
              ))}
            </select>
          )}
          {t.note && (
            <textarea
              name="note"
              rows={3}
              className="input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t.notePh}
              required={t.note === 'required'}
              maxLength={2000}
              aria-label="Handover note"
            />
          )}
          {state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(null)}>Cancel</button>
            <button type="submit" className={open === 'request_changes' ? 'btn bg-amber-600 text-white hover:bg-amber-700' : 'btn-primary'} disabled={pending}>
              {pending ? 'Working…' : open === 'approve' && person ? 'Approve & forward' : t.button}
            </button>
          </div>
        </form>
      )}
      {open === 'start' && state?.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    </div>
  );
}
