'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { friendlyError } from '@/lib/format';
import type { ActionState } from '@/lib/types';

// One row of the Access panel. It only calls what the Team page already uses (the members row's
// access level, finance_set_access and admin_set_areas), so the database's own rules still decide:
// only the Super Admin can change any of it, the last Super Admin cannot be removed, and admin areas
// can only go to an active Admin.

const schema = z.object({
  id: z.uuid(),
  role: z.enum(['member', 'manager', 'admin']),
  finance: z.boolean(),
  areas: z.array(z.enum(['attendance', 'settings', 'sheets', 'credentials'])).max(4),
});

export async function saveAccessAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const me = await requireAdmin();
  const parsed = schema.safeParse({
    id: formData.get('id'),
    role: formData.get('role'),
    finance: formData.get('finance') === 'on',
    areas: formData.getAll('area'),
  });
  if (!parsed.success) return { error: 'Something on this row was not understood. Refresh and try again.' };
  const { id, role, finance, areas } = parsed.data;
  if (id === me.memberId) return { error: 'You can’t change your own access here.' };

  const supabase = await createClient();
  const [{ data: current }, { data: fin }] = await Promise.all([
    supabase.from('members').select('access_role, is_active, name').eq('id', id).maybeSingle(),
    supabase.from('finance_access').select('member_id').eq('member_id', id).is('revoked_at', null).maybeSingle(),
  ]);
  if (!current) return { error: 'Unknown member.' };
  if (!current.is_active) return { error: `${current.name} is deactivated. Reactivate them on the Team page first.` };
  const changed: string[] = [];

  if (current.access_role !== role) {
    const { data, error } = await supabase.from('members').update({ access_role: role }).eq('id', id).select('id');
    if (error) return { error: friendlyError(error.message) };
    if (!data?.length) return { error: 'You do not have permission to change access levels.' };
    changed.push('access level');
  }

  if (Boolean(fin) !== finance) {
    const { error } = await supabase.rpc('finance_set_access', { p_member: id, p_on: finance });
    if (error) return { error: `${changed.length ? 'Access level saved, but ' : ''}Finance access could not be changed: ${friendlyError(error.message)}` };
    changed.push('Finance');
  }

  // Admin areas only exist for Admins; changing someone away from Admin removes them automatically.
  if (role === 'manager') {
    const { error } = await supabase.rpc('admin_set_areas', { p_member: id, p_areas: areas });
    if (error) return { error: `${changed.length ? `${changed.join(' and ')} saved, but ` : ''}admin areas could not be saved: ${friendlyError(error.message)}` };
    changed.push('admin areas');
  }

  revalidatePath('/', 'layout');
  return { ok: `Saved for ${current.name}.` };
}
