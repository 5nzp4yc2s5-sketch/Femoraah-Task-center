import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { fmtDays, monthLabel, rupeesInWords, type SlipData } from './hr';

/*
 * Draws one salary slip as an A4 PDF from the frozen payroll line. Nothing is recalculated here: the figures
 * come from the finalised run. Lines hidden in HR Settings are folded into "Other allowances" / "Other deductions"
 * so the slip still adds up. Bank account, PAN and other sensitive data are never printed.
 */

const A4: [number, number] = [595.28, 841.89];
const M = 42; // page margin
const INK = rgb(0.09, 0.11, 0.16);
const GREY = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.85, 0.87, 0.9);
const SHADE = rgb(0.95, 0.96, 0.98);
const NAVY = rgb(0.1, 0.18, 0.36);
const NET_BG = rgb(0.91, 0.94, 0.99);

const AMOUNT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function rs(paise: number | null | undefined): string {
  return `Rs. ${AMOUNT.format((paise ?? 0) / 100)}`;
}

function day(d: string | null | undefined): string {
  if (!d) return '-';
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  if (!y || !m || !dd) return '-';
  return `${String(dd).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}

const BASIS: Record<string, string> = { calendar: 'days in the month', working: 'working days', fixed: 'fixed days' };

type Row = { label: string; amount: number };

class Writer {
  private safe: Set<number>;
  constructor(
    readonly page: PDFPage,
    readonly font: PDFFont,
    readonly bold: PDFFont,
  ) {
    this.safe = new Set(font.getCharacterSet());
  }

  /** Helvetica only knows Latin text: other characters are left out instead of breaking the PDF. */
  clean(s: string): string {
    let out = '';
    for (const ch of s.replace(/\s+/g, ' ')) if (this.safe.has(ch.codePointAt(0)!)) out += ch;
    out = out.replace(/\s+/g, ' ').trim();
    return out || (s.trim() ? '-' : '');
  }

  width(s: string, size: number, b = false): number {
    return (b ? this.bold : this.font).widthOfTextAtSize(this.clean(s), size);
  }

  text(s: string, x: number, y: number, size = 9.5, opts: { bold?: boolean; color?: ReturnType<typeof rgb>; right?: boolean; maxWidth?: number } = {}) {
    let t = this.clean(s);
    const f = opts.bold ? this.bold : this.font;
    if (opts.maxWidth && f.widthOfTextAtSize(t, size) > opts.maxWidth) {
      let cut = t;
      while (cut.length > 1 && f.widthOfTextAtSize(`${cut}…`, size) > opts.maxWidth) cut = cut.slice(0, -1);
      t = `${cut.trimEnd()}…`;
    }
    const w = f.widthOfTextAtSize(t, size);
    this.page.drawText(t, { x: opts.right ? x - w : x, y, size, font: f, color: opts.color ?? INK });
  }

  /** Word-wrap into lines no wider than maxWidth. */
  wrap(s: string, size: number, maxWidth: number, b = false): string[] {
    const lines: string[] = [];
    for (const para of s.split(/\r?\n/)) {
      let cur = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const next = cur ? `${cur} ${word}` : word;
        if (this.width(next, size, b) <= maxWidth || !cur) cur = next;
        else {
          lines.push(cur);
          cur = word;
        }
      }
      if (cur) lines.push(cur);
    }
    return lines;
  }

  rect(x: number, y: number, w: number, h: number, fill?: ReturnType<typeof rgb>, border = true) {
    this.page.drawRectangle({ x, y, width: w, height: h, color: fill, borderColor: border ? LINE : undefined, borderWidth: border ? 0.75 : 0 });
  }

  hline(x1: number, x2: number, y: number, color = LINE, thickness = 0.75) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });
  }
}

async function embedLogo(doc: PDFDocument, mime: string | null, data: string | null): Promise<PDFImage | null> {
  if (!data || !mime) return null;
  try {
    const bytes = Uint8Array.from(Buffer.from(data.replace(/^data:[^,]*,/, ''), 'base64'));
    if (mime === 'image/png') return await doc.embedPng(bytes);
    if (mime === 'image/jpeg' || mime === 'image/jpg') return await doc.embedJpg(bytes);
  } catch {
    // A logo that cannot be read is left out; the slip still prints.
  }
  return null;
}

/** The earnings and deductions to print, with hidden lines folded in so totals still add up. */
function slipRows(slip: SlipData): { earnings: Row[]; deductions: Row[]; gross: number; totalDed: number } {
  const hide = new Set(slip.hide ?? []);
  const e = slip.line.earnings ?? { basic: 0, hra: 0, special: 0, other: 0, incentives: 0, gross: 0 };
  const d = slip.line.deductions ?? { absence: 0, unpaid_leave: 0, half_day: 0, late: 0, pf: 0, esi: 0, pt: 0, tds: 0, other: 0, other_label: '', total: 0 };

  const earnings: Row[] = [{ label: 'Basic salary', amount: e.basic }];
  let foldE = 0;
  const optE: { key: string; label: string; amount: number }[] = [
    { key: 'hra', label: 'House rent allowance (HRA)', amount: e.hra },
    { key: 'special', label: 'Special allowance', amount: e.special },
    { key: 'incentives', label: 'Incentives and bonuses', amount: e.incentives },
  ];
  for (const r of optE) {
    if (hide.has(r.key)) foldE += r.amount;
    else if (r.amount) earnings.push({ label: r.label, amount: r.amount });
  }
  if (hide.has('other')) {
    foldE += e.other;
    if (foldE) earnings.push({ label: 'Other earnings', amount: foldE });
  } else if (e.other + foldE) earnings.push({ label: 'Other allowances', amount: e.other + foldE });

  const deductions: Row[] = [];
  const att: Row[] = [
    { label: 'Absent days', amount: d.absence },
    { label: 'Unpaid leave', amount: d.unpaid_leave },
    { label: 'Half days', amount: d.half_day },
    { label: 'Late marks', amount: d.late },
  ];
  for (const r of att) if (r.amount) deductions.push(r);
  let foldD = 0;
  const optD: { key: string; label: string; amount: number }[] = [
    { key: 'pf', label: 'Provident Fund (PF)', amount: d.pf },
    { key: 'esi', label: 'ESI', amount: d.esi },
    { key: 'pt', label: 'Professional tax', amount: d.pt },
    { key: 'tds', label: 'Income tax (TDS)', amount: d.tds },
  ];
  for (const r of optD) {
    if (hide.has(r.key)) foldD += r.amount;
    else if (r.amount) deductions.push({ label: r.label, amount: r.amount });
  }
  if (d.other + foldD) {
    const label = foldD || !d.other_label?.trim() ? 'Other deductions' : d.other_label.trim();
    deductions.push({ label, amount: d.other + foldD });
  }
  return { earnings, deductions, gross: e.gross, totalDed: d.total };
}

export async function buildSlipPdf(slip: SlipData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const line = slip.line;
  const title = `Salary slip — ${monthLabel(slip.month)}`;
  doc.setTitle(`${title} · ${line.name}`);
  doc.setSubject('Salary slip');
  doc.setCreator(slip.company.name || 'Payroll');
  doc.setProducer('HR & Payroll Centre');

  const page = doc.addPage(A4);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(page, font, bold);
  const [W, H] = A4;
  const right = W - M;
  const inner = W - 2 * M;
  let y = H - M;

  // ---- Header: logo, company name and address ----
  const logo = slip.company.logo_mime === 'image/webp' ? null : await embedLogo(doc, slip.company.logo_mime, slip.company.logo_data);
  let textX = M;
  let headerBottom = y;
  if (logo) {
    const s = Math.min(110 / logo.width, 52 / logo.height, 1);
    const lw = logo.width * s;
    const lh = logo.height * s;
    page.drawImage(logo, { x: M, y: y - lh, width: lw, height: lh });
    textX = M + lw + 14;
    headerBottom = y - lh;
  }
  let ty = y - 15;
  if (slip.company.name) {
    w.text(slip.company.name, textX, ty, 15, { bold: true, color: NAVY, maxWidth: right - textX });
    ty -= 14;
  }
  if (slip.company.address) {
    for (const l of w.wrap(slip.company.address, 8.5, right - textX).slice(0, 4)) {
      w.text(l, textX, ty, 8.5, { color: GREY });
      ty -= 11;
    }
  }
  y = Math.min(headerBottom, ty + 4) - 12;
  w.hline(M, right, y, NAVY, 1.2);

  // ---- Title ----
  y -= 24;
  w.text(title, M, y, 14, { bold: true });
  if (slip.version > 1) w.text(`(corrected, version ${slip.version})`, M + w.width(title, 14, true) + 8, y + 1, 9.5, { color: GREY });

  // ---- Employee details ----
  const hide = new Set(slip.hide ?? []);
  const halfDays = (line.counts?.half_days ?? 0) + (line.counts?.half_pending ?? 0);
  const details: [string, string][] = [
    ['Name', line.name],
    ...(!hide.has('employee_code') ? ([['Employee ID', line.employee_code || '-']] as [string, string][]) : []),
    ['Designation', line.designation || '-'],
    ...(!hide.has('department') ? ([['Department', line.department || '-']] as [string, string][]) : []),
    ...(!hide.has('date_of_joining') ? ([['Date of joining', day(line.date_of_joining)]] as [string, string][]) : []),
    ['Salary period', `${day(line.period_from)} to ${day(line.period_to)}`],
    ['Paid days', fmtDays(line.paid_days ?? 0)],
    ['Total working days', `${fmtDays(line.divisor ?? 0)}${line.divisor_basis ? ` (${BASIS[line.divisor_basis] ?? line.divisor_basis})` : ''}`],
    ['Unpaid leave days', fmtDays(line.counts?.unpaid_leave ?? 0)],
    ['Half days', fmtDays(halfDays)],
  ];
  const rowsPerCol = Math.ceil(details.length / 2);
  const rowH = 17;
  const boxH = rowsPerCol * rowH + 14;
  y -= 16;
  w.rect(M, y - boxH, inner, boxH, SHADE);
  const colW = inner / 2;
  details.forEach(([k, v], i) => {
    const col = i < rowsPerCol ? 0 : 1;
    const r = i < rowsPerCol ? i : i - rowsPerCol;
    const x = M + 12 + col * colW;
    const ry = y - 18 - r * rowH;
    w.text(k, x, ry, 8.5, { color: GREY });
    w.text(v, x + 100, ry, 9.5, { bold: k === 'Name', maxWidth: colW - 116 });
  });
  y -= boxH + 20;

  // ---- Earnings and deductions, side by side ----
  const { earnings, deductions, gross, totalDed } = slipRows(slip);
  const gap = 14;
  const tW = (inner - gap) / 2;
  const n = Math.max(earnings.length, deductions.length, 1);
  const lineH = 18;
  const headH = 22;
  const tableH = headH + n * lineH + lineH + 6;

  const table = (x: number, heading: string, rows: Row[], totalLabel: string, total: number) => {
    w.rect(x, y - tableH, tW, tableH);
    w.rect(x, y - headH, tW, headH, SHADE);
    w.text(heading, x + 10, y - 15, 9.5, { bold: true });
    w.text('Amount', x + tW - 10, y - 15, 9.5, { bold: true, right: true });
    rows.forEach((r, i) => {
      const ry = y - headH - (i + 1) * lineH + 5;
      w.text(r.label, x + 10, ry, 9.5, { maxWidth: tW - 110 });
      w.text(rs(r.amount), x + tW - 10, ry, 9.5, { right: true });
    });
    if (rows.length === 0) w.text('None', x + 10, y - headH - lineH + 5, 9.5, { color: GREY });
    const totY = y - tableH;
    w.hline(x, x + tW, totY + lineH + 6);
    w.text(totalLabel, x + 10, totY + 9, 9.5, { bold: true });
    w.text(rs(total), x + tW - 10, totY + 9, 9.5, { bold: true, right: true });
  };
  table(M, 'Earnings', earnings, 'Gross earnings', gross);
  table(M + tW + gap, 'Deductions', deductions, 'Total deductions', totalDed);
  y -= tableH + 20;

  // ---- Net pay ----
  const words = w.wrap(rupeesInWords(line.net ?? 0), 9, inner - 28);
  const netH = 38 + words.length * 12;
  page.drawRectangle({ x: M, y: y - netH, width: inner, height: netH, color: NET_BG, borderColor: NAVY, borderWidth: 1 });
  w.text('NET SALARY PAYABLE', M + 14, y - 22, 11, { bold: true, color: NAVY });
  w.text(rs(line.net), right - 14, y - 23, 15, { bold: true, color: NAVY, right: true });
  words.forEach((l, i) => w.text(l, M + 14, y - 40 - i * 12, 9, { color: GREY }));

  // ---- Footer ----
  const generated = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  w.hline(M, right, M + 22);
  w.text('This is a computer-generated salary slip.', M, M + 8, 8, { color: GREY });
  w.text(`Generated on ${generated}`, right, M + 8, 8, { color: GREY, right: true });

  return doc.save();
}
