import 'server-only';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { fmtDays, monthLabel, rupeesInWords, type SlipData } from './hr';
import { LETTERHEAD, LETTERHEAD_LOGO_PNG_BASE64 } from './letterhead';

/*
 * Draws one salary slip as an A4 PDF on the company letterhead (logo, legal name, faint logo watermark,
 * address, contact, GST and CIN in the footer), from the frozen payroll line. Nothing is recalculated here:
 * the figures come from the finalised run. One-off incentives and deductions added on the payroll page are
 * printed as their own lines, with the label they were given. Lines hidden in HR Settings are folded into
 * "Other allowances" / "Other deductions" so the slip still adds up. Bank account, PAN and other sensitive
 * data are never printed.
 */

const A4: [number, number] = [595.28, 841.89];
const M = 48; // page margin
const PAGE = rgb(254 / 255, 251 / 255, 244 / 255);
const GREEN = rgb(0x34 / 255, 0x49 / 255, 0x39 / 255);
const GOLD = rgb(0x89 / 255, 0x5c / 255, 0x00 / 255);
const SOFT = rgb(0xc0 / 255, 0xa8 / 255, 0x75 / 255);
const PANEL = rgb(0xf7 / 255, 0xf2 / 255, 0xe7 / 255);
const LINE = rgb(0xd9 / 255, 0xcf / 255, 0xb8 / 255);
const ROW_LINE = rgb(0.93, 0.91, 0.86);
const INK = rgb(0x1f / 255, 0x1f / 255, 0x1f / 255);
const MUTED = rgb(0x6b / 255, 0x6b / 255, 0x6b / 255);
const WHITE = rgb(1, 1, 1);

const AMOUNT = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function amt(paise: number | null | undefined): string {
  return AMOUNT.format((paise ?? 0) / 100);
}

function day(d: string | null | undefined): string {
  if (!d) return '-';
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  if (!y || !m || !dd) return '-';
  return `${String(dd).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}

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
    for (const ch of s.replace(/\s+/g, ' ').replace(/[\u2212\u2010\u2011]/g, '-')) if (this.safe.has(ch.codePointAt(0)!)) out += ch;
    out = out.replace(/\s+/g, ' ').trim();
    return out || (s.trim() ? '-' : '');
  }

  width(s: string, size: number, b = false): number {
    return (b ? this.bold : this.font).widthOfTextAtSize(this.clean(s), size);
  }

  text(s: string, x: number, y: number, size = 9.5, opts: { bold?: boolean; color?: RGB; right?: boolean; center?: boolean; maxWidth?: number } = {}) {
    let t = this.clean(s);
    const f = opts.bold ? this.bold : this.font;
    if (opts.maxWidth && f.widthOfTextAtSize(t, size) > opts.maxWidth) {
      let cut = t;
      while (cut.length > 1 && f.widthOfTextAtSize(`${cut}…`, size) > opts.maxWidth) cut = cut.slice(0, -1);
      t = `${cut.trimEnd()}…`;
    }
    const w = f.widthOfTextAtSize(t, size);
    const at = opts.right ? x - w : opts.center ? x - w / 2 : x;
    this.page.drawText(t, { x: at, y, size, font: f, color: opts.color ?? INK });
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

  /** A rectangle with rounded corners; (x, y) is the bottom-left corner. */
  round(x: number, y: number, w: number, h: number, r: number, fill?: RGB, border?: RGB, roundBottom = true) {
    const rb = roundBottom ? r : 0;
    // SVG space: y grows downwards from the path's origin, which sits at the rectangle's top-left.
    const p = [
      `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r}`,
      `V ${h - rb}`,
      rb ? `Q ${w} ${h} ${w - rb} ${h}` : '',
      `H ${rb}`,
      rb ? `Q 0 ${h} 0 ${h - rb}` : '',
      `V ${r} Q 0 0 ${r} 0 Z`,
    ].join(' ');
    this.page.drawSvgPath(p, { x, y: y + h, color: fill, borderColor: border, borderWidth: border ? 0.8 : 0 });
  }

  hline(x1: number, x2: number, y: number, color: RGB = LINE, thickness = 0.8) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });
  }

  vline(x: number, y1: number, y2: number, color: RGB = LINE, thickness = 0.8) {
    this.page.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness, color });
  }

  /** Several short texts on one line, centred at cx, with a wide gap between them. */
  spread(parts: string[], cx: number, y: number, size: number, color: RGB, gap = 18) {
    const widths = parts.map((t) => this.width(t, size, true));
    let x = cx - (widths.reduce((a, b) => a + b, 0) + gap * (parts.length - 1)) / 2;
    parts.forEach((t, i) => {
      this.text(t, x, y, size, { bold: true, color });
      x += widths[i] + gap;
    });
  }

  /** Width of the rupee sign drawn by rupee() at this size. */
  rupeeWidth(size: number): number {
    return size * 0.504;
  }

  /** The rupee sign, drawn as lines because Helvetica has no glyph for it. (x, y) is the left end of the baseline. */
  rupee(x: number, y: number, size: number, color: RGB, bold = false) {
    const cap = size * 0.72;
    const s = cap / 10;
    const path = 'M 0 0.7 H 7 M 0 3.6 H 7 M 0.4 0.7 H 2.4 C 5.9 0.7 5.9 6.3 2.4 6.3 H 0.6 L 6.4 10';
    this.page.drawSvgPath(path, { x, y: y + cap, scale: s, borderColor: color, borderWidth: bold ? 1.4 : 1.05});
  }

  /** "₹ 1,234.00", right-aligned at x. */
  money(paise: number | null | undefined, x: number, y: number, size: number, color: RGB, bold = false) {
    const t = amt(paise);
    this.text(t, x, y, size, { bold, color, right: true });
    this.rupee(x - this.width(t, size, bold) - size * 0.3 - this.rupeeWidth(size), y, size, color, bold);
  }

  /** "AMOUNT (₹)", right-aligned at x. */
  amountHeading(x: number, y: number, size: number, color: RGB) {
    const close = ')';
    let at = x - this.width(close, size, true);
    this.text(close, x, y, size, { bold: true, color, right: true });
    at -= this.rupeeWidth(size) + 1;
    this.rupee(at, y, size, color, true);
    this.text('AMOUNT (', at - 1, y, size, { bold: true, color, right: true });
  }
}

/** The earnings and deductions to print, with hidden lines folded in so totals still add up. */
function slipRows(slip: SlipData): { earnings: Row[]; deductions: Row[]; gross: number; totalDed: number } {
  const hide = new Set(slip.hide ?? []);
  const e = slip.line.earnings ?? { basic: 0, hra: 0, special: 0, other: 0, incentives: 0, gross: 0 };
  const d = slip.line.deductions ?? { absence: 0, unpaid_leave: 0, half_day: 0, late: 0, pf: 0, esi: 0, pt: 0, tds: 0, other: 0, other_label: '', total: 0 };
  const adj = slip.line.adjustments ?? [];
  const adjIn = adj.filter((a) => a.kind === 'incentive' && a.amount_paise > 0);
  const adjOut = adj.filter((a) => a.kind === 'deduction' && a.amount_paise > 0);
  const adjInSum = adjIn.reduce((s, a) => s + a.amount_paise, 0);
  const adjOutSum = adjOut.reduce((s, a) => s + a.amount_paise, 0);

  // ---- Earnings ----
  const earnings: Row[] = [{ label: 'Basic salary', amount: e.basic }];
  let foldE = 0;
  const optE: { key: string; label: string; amount: number }[] = [
    { key: 'hra', label: 'House rent allowance (HRA)', amount: e.hra },
    { key: 'special', label: 'Special allowance', amount: e.special },
  ];
  for (const r of optE) {
    if (hide.has(r.key)) foldE += r.amount;
    else if (r.amount) earnings.push({ label: r.label, amount: r.amount });
  }
  if (hide.has('incentives')) foldE += e.incentives;
  else if (adjIn.length && adjInSum === e.incentives) {
    // Each one-off payment added on the payroll page, under its own name.
    for (const a of adjIn) earnings.push({ label: a.label?.trim() || 'Incentive', amount: a.amount_paise });
  } else if (e.incentives) earnings.push({ label: 'Incentives and bonuses', amount: e.incentives });
  if (hide.has('other')) {
    foldE += e.other;
    if (foldE) earnings.push({ label: 'Other earnings', amount: foldE });
  } else if (e.other + foldE) earnings.push({ label: 'Other allowances', amount: e.other + foldE });

  // ---- Deductions ----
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
  // "other" holds the salary's standing deduction plus this month's one-off deductions: print them apart.
  const split = adjOut.length > 0 && adjOutSum <= d.other;
  const standing = split ? d.other - adjOutSum : d.other;
  if (standing + foldD) {
    const label = foldD || !d.other_label?.trim() ? 'Other deductions' : d.other_label.trim();
    deductions.push({ label, amount: standing + foldD });
  }
  if (split) for (const a of adjOut) deductions.push({ label: a.label?.trim() || 'Deduction', amount: a.amount_paise });
  return { earnings, deductions, gross: e.gross, totalDed: d.total };
}

export async function buildSlipPdf(slip: SlipData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const line = slip.line;
  const month = monthLabel(slip.month);
  const company = LETTERHEAD.legalName;
  doc.setTitle(`Salary slip - ${line.name} - ${month}`);
  doc.setSubject('Salary slip');
  doc.setAuthor(company);
  doc.setCreator(company);
  doc.setProducer('HR & Payroll Centre');

  const page = doc.addPage(A4);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(page, font, bold);
  const [W, H] = A4;
  const R = W - M;
  const inner = R - M;
  const cx = W / 2;

  // ---- Paper and watermark ----
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: PAGE });
  let logo: PDFImage | null = null;
  try {
    logo = await doc.embedPng(Uint8Array.from(Buffer.from(LETTERHEAD_LOGO_PNG_BASE64, 'base64')));
  } catch {
    // A logo that cannot be read is left out; the slip still prints.
  }
  if (logo) {
    const wh = H * 0.8;
    const ww = (wh * logo.width) / logo.height;
    page.drawImage(logo, { x: cx - ww / 2, y: (H - wh) / 2 - 10, width: ww, height: wh, opacity: 0.05 });
  }

  // ---- Letterhead ----
  let y = H - 30;
  if (logo) {
    const lw = 30;
    const lh = (lw * logo.height) / logo.width;
    page.drawImage(logo, { x: cx - lw / 2, y: y - lh, width: lw, height: lh });
    y -= lh + 22;
  } else y -= 22;
  w.text(company, cx, y, 19, { bold: true, color: GREEN, center: true });
  y -= 12;
  w.hline(M, R, y, GREEN, 1.4);

  // ---- Title ----
  y -= 30;
  w.text('SALARY SLIP', cx, y, 12.5, { bold: true, color: GOLD, center: true });
  y -= 16;
  w.text(`For the month of ${month}${slip.version > 1 ? ` (corrected, version ${slip.version})` : ''}`, cx, y, 10, { color: MUTED, center: true });

  // ---- Employee details ----
  const hide = new Set(slip.hide ?? []);
  const c = line.counts;
  const leaveDays = (c?.paid_leave ?? 0) + (c?.unpaid_leave ?? 0);
  const halfDays = (c?.half_days ?? 0) + (c?.half_pending ?? 0);
  const location = line.work_location?.trim();
  type Pair = [string, string];
  const left: Pair[] = [['Employee name', line.name]];
  if (!hide.has('employee_code')) left.push(['Employee ID', line.employee_code || '-']);
  left.push(['Designation', line.designation || '-']);
  if (!hide.has('department') && line.department) left.push(['Department', line.department]);
  if (!hide.has('date_of_joining')) left.push(['Date of joining', day(line.date_of_joining)]);
  if (location) left.push(['Work location', location]);
  const right: Pair[] = [
    ['Pay period', `${day(line.period_from)} - ${day(line.period_to)}`],
    [line.divisor_basis === 'working' ? 'Working days' : 'Days in month', fmtDays(line.divisor ?? line.days_in_month ?? 0)],
    ['Paid days', fmtDays(line.paid_days ?? 0)],
    ['Leave taken', fmtDays(leaveDays)],
  ];
  if (halfDays) right.push(['Half days', fmtDays(halfDays)]);
  right.push(['Loss of pay days', fmtDays(line.unpaid_days ?? 0)]);
  const rows = Math.max(left.length, right.length);
  const rowH = 19.5;
  const ph = rows * rowH + 20;
  y -= 20;
  w.round(M, y - ph, inner, ph, 6, PANEL, LINE);
  const mid = cx + 24;
  for (let i = 0; i < rows; i++) {
    const ry = y - 24 - i * rowH;
    if (left[i]) {
      w.text(left[i][0], M + 14, ry, 8.6, { color: MUTED });
      w.text(left[i][1], M + 96, ry, 9.3, { bold: true, maxWidth: mid - M - 110 });
    }
    if (right[i]) {
      w.text(right[i][0], mid, ry, 8.6, { color: MUTED });
      w.text(right[i][1], mid + 78, ry, 9.3, { bold: true, maxWidth: R - mid - 84 });
    }
  }
  y -= ph + 24;

  // ---- Earnings and deductions, one table with two halves ----
  const { earnings, deductions, gross, totalDed } = slipRows(slip);
  const tw = inner / 2;
  const rh = 26;
  const n = Math.max(earnings.length, deductions.length, 1);
  w.round(M, y - rh, inner, rh, 4, GREEN, undefined, false);
  w.text('EARNINGS', M + 12, y - 17, 9.8, { bold: true, color: WHITE });
  w.amountHeading(M + tw - 12, y - 17, 9.8, WHITE);
  w.text('DEDUCTIONS', M + tw + 12, y - 17, 9.8, { bold: true, color: WHITE });
  w.amountHeading(R - 12, y - 17, 9.8, WHITE);
  const top = y - rh;
  const body = n * rh;
  page.drawRectangle({ x: M, y: top - body, width: inner, height: body, color: WHITE });
  for (let i = 0; i < n; i++) {
    const ry = top - i * rh - 17;
    if (i > 0) w.hline(M, R, top - i * rh, ROW_LINE, 0.6);
    const er = earnings[i];
    const dr = deductions[i];
    if (er) {
      w.text(er.label, M + 12, ry, 10, { maxWidth: tw - 110 });
      w.text(amt(er.amount), M + tw - 12, ry, 10, { right: true });
    }
    if (dr) {
      w.text(dr.label, M + tw + 12, ry, 10, { maxWidth: tw - 110 });
      w.text(amt(dr.amount), R - 12, ry, 10, { right: true });
    }
  }
  if (deductions.length === 0) w.text('None', M + tw + 12, top - 17, 10, { color: MUTED });
  const totTop = top - body;
  page.drawRectangle({ x: M, y: totTop - rh, width: inner, height: rh, color: PANEL });
  w.text('Gross earnings', M + 12, totTop - 17, 10, { bold: true, color: GREEN });
  w.text(amt(gross), M + tw - 12, totTop - 17, 10, { bold: true, color: GREEN, right: true });
  w.text('Total deductions', M + tw + 12, totTop - 17, 10, { bold: true, color: GREEN });
  w.text(amt(totalDed), R - 12, totTop - 17, 10, { bold: true, color: GREEN, right: true });
  const tableBottom = totTop - rh;
  w.hline(M, R, totTop);
  page.drawRectangle({ x: M, y: tableBottom, width: inner, height: top - tableBottom, borderColor: LINE, borderWidth: 0.8 });
  w.vline(M + tw, tableBottom, top);
  y = tableBottom - 24;

  // ---- Net pay ----
  const words = w.wrap(rupeesInWords(line.net ?? 0), 9.2, inner - 230);
  const nh = 46 + words.length * 14;
  w.round(M, y - nh, inner, nh, 6, GREEN);
  w.text('NET PAY', M + 16, y - 22, 9, { bold: true, color: SOFT });
  w.text('Gross earnings - Total deductions', M + 16, y - 38, 9, { color: WHITE });
  words.forEach((l, i) => w.text(l, M + 16, y - 53 - i * 13, 9.2, { color: WHITE }));
  w.money(line.net, R - 16, y - nh / 2 - 8, 22, WHITE, true);
  y -= nh + 30;
  w.text('This is a computer-generated salary slip and does not require a signature.', cx, y, 8.5, { color: MUTED, center: true });

  // ---- Footer: company details ----
  const address = slip.company.address?.trim() || LETTERHEAD.address;
  w.hline(M, R, 82, GREEN, 1);
  w.text(address, cx, 66, 8.6, { bold: true, color: GOLD, center: true, maxWidth: inner });
  w.spread([`E: ${LETTERHEAD.email}`, `M: ${LETTERHEAD.phone}`, `W: ${LETTERHEAD.website}`], cx, 53, 8.6, GOLD);
  w.spread([`GST: ${LETTERHEAD.gst}`, `CIN: ${LETTERHEAD.cin}`], cx, 40, 8.6, GOLD);

  return doc.save();
}
