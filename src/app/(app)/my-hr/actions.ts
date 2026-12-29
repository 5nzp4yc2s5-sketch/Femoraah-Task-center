'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { requireMe } from '@/lib/session';
import { friendlyError, isIsoDate } from '@/lib/format';
import type { ActionState } from '@/lib/types';

const UUID = z.uuid();

function field(fd: FormData, k: string): string {
  const v = fd.get(k);
  return typeof v === 'string' ? v : '';
}

function done() {
  for (const p of ['/my-hr', '/hr', '/attendance']) revalidatePath(p, 'layout');
}

export async function applyLeaveAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireMe();
  const type = field(fd, 'leave_type');
  const from = field(fd, 'start_date');
  const to = field(fd, 'end_date') || from;
  if (!type) return { error: 'Choose the type of leave' };
  if (!isIsoDate(from) || !isIsoDate(to)) return { error: 'Choose the first and last day' };
  if (to < from) return { error: 'The last day is before the first day' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('hr_leave_apply', { p_type: type, p_from: from, p_to: to, p_reason: field(fd, 'reason').trim().slice(0, 500) });
  if (error) return { error: friendlyError(error.message) };
  done();
  return { ok: 'Sent for approval. You will get a notification when it is decided.' };
}

export async function cancelLeaveAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireMe();
  const id = UUID.safeParse(field(fd, 'id'));
  if (!id.success) return { error: 'Not found' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('hr_leave_cancel', { p_id: id.data });
  if (error) return { error: friendlyError(error.message) };
  done();
  return { ok: 'Request cancelled.' };
}

export async function replyHalfDayAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  await requireMe();
  const id = UUID.safeParse(field(fd, 'id'));
  if (!id.success) return { error: 'Not found' };
  const text = field(fd, 'text').trim();
  if (!text) return { error: 'Type your answer' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('hr_half_day_reply', { p_id: id.data, p_text: text.slice(0, 1000) });
  if (error) return { error: friendlyError(error.message) };
  done();
  return { ok: 'Sent to your approver.' };
}
