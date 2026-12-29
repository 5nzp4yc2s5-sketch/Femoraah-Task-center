import { zipSync } from 'fflate';
import { getHrAccess, requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { buildSlipPdf } from '@/lib/slip-pdf';
import type { SlipData, SlipListItem } from '@/lib/hr';

export const dynamic = 'force-dynamic';

function plain(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function fileName(slip: SlipData): string {
  const name = slip.line.name.replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'employee';
  return `salary-slip-${name}-${slip.month.slice(0, 7)}${slip.version > 1 ? `-v${slip.version}` : ''}.pdf`;
}

/** Every current salary slip of one month in a ZIP. Payroll only. */
export async function GET(request: Request) {
  await requireMe();
  const hr = await getHrAccess();
  if (!hr.payroll && !hr.hrAdmin) return plain(403, 'Only payroll can download salary slips.');
  const month = new URL(request.url).searchParams.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return plain(400, 'Choose a month.');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_slips', { p_month: `${month}-01`, p_member: null, p_year: null });
  if (error) return plain(500, 'Could not load the salary slips. Please try again.');
  const list = ((data ?? []) as SlipListItem[]).filter((s) => s.current);
  if (list.length === 0) return plain(404, 'No salary slips for this month.');

  const files: Record<string, Uint8Array> = {};
  for (const item of list) {
    const { data: one, error: e } = await supabase.rpc('hr_slip', { p_id: item.id });
    if (e || !one) return plain(500, `Could not make the slip for ${item.name}. Please try again.`);
    const slip = one as SlipData;
    let name = fileName(slip);
    for (let i = 2; files[name]; i++) name = fileName(slip).replace(/\.pdf$/, `-${i}.pdf`);
    files[name] = await buildSlipPdf(slip);
  }
  const zip = zipSync(files, { level: 6 });
  return new Response(Buffer.from(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="salary-slips-${month}.zip"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
