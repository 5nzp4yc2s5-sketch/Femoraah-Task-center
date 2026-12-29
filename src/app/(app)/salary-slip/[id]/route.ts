import { requireMe } from '@/lib/session';
import { createClient } from '@/lib/supabase/server';
import { buildSlipPdf } from '@/lib/slip-pdf';
import type { SlipData } from '@/lib/hr';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function plain(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function slipFileName(slip: SlipData): string {
  const name = slip.line.name.replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'employee';
  return `salary-slip-${name}-${slip.month.slice(0, 7)}${slip.version > 1 ? `-v${slip.version}` : ''}.pdf`;
}

/** One salary slip as a PDF. The database decides who may see it (payroll, or the employee for their own published slip). */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireMe();
  const { id } = await params;
  if (!UUID.test(id)) return plain(404, 'Salary slip not found.');
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('hr_slip', { p_id: id });
  if (error || !data) return plain(404, 'Salary slip not found.');
  const slip = data as SlipData;
  const pdf = await buildSlipPdf(slip);
  const inline = new URL(request.url).searchParams.get('inline') === '1';
  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${slipFileName(slip)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
