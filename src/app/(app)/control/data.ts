/**
 * Control Center: the pages Kartik opens every day, his scheduled checks and what waits on him.
 *
 * KEPT BY HAND. These live in Claude (pages, scheduled checks, Claude's Tasks list), which this app
 * cannot read. Update SNAPSHOT_AT and the lists below when a check is added, moved or switched off.
 * Never put a password, key or code in this file.
 */

export const SNAPSHOT_AT = '2026-12-27T18:25:00Z';

export type Hue = 'gold' | 'violet' | 'teal' | 'rose' | 'sky' | 'amber' | 'emerald' | 'fuchsia';

export interface Launch {
  label: string;
  hint: string;
  href: string;
  icon: string;
  hue: Hue;
  external?: boolean;
}

/** Icon paths (24×24, stroke). */
const I = {
  tag: 'M7 7h.01M3 11V4a1 1 0 011-1h7l10 10-8 8L3 11z',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  wallet: 'M3 7h18v10H3zM7 7v10M17 7v10M12 10.5a1.5 1.5 0 100 3 1.5 1.5 0 000-3z',
  calendar: 'M8 3v4M16 3v4M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
  target: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12h.01',
  slides: 'M3 4h18v12H3zM8 20h8M12 16v4',
  people: 'M17 20h5v-2a3 3 0 00-5.4-1.8M7 20H2v-2a3 3 0 015.4-1.8M15 7a3 3 0 11-6 0 3 3 0 016 0z',
  check: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
};

export const LAUNCHES: Launch[] = [
  { label: 'Pricing Monitor', hint: 'Prices and profit', href: 'https://claude.ai/artifact/XxUiiAstSSNdSEosfrimxi', icon: I.tag, hue: 'gold', external: true },
  { label: 'Insights', hint: 'Design winners', href: 'https://insights.svarnjewels.com', icon: I.spark, hue: 'violet', external: true },
  { label: 'Cash Flow', hint: 'Balance and plan', href: '/finance', icon: I.wallet, hue: 'emerald' },
  { label: 'Payments due', hint: 'EMIs, cards, bills', href: '/finance/payables?month=this', icon: I.calendar, hue: 'rose' },
  { label: 'Myntra ads', hint: 'Ads audit', href: 'https://claude.ai/artifact/ReXF6VJzrxaoXn9zGQif3P', icon: I.target, hue: 'fuchsia', external: true },
  { label: 'Seed deck', hint: 'Investor deck', href: 'https://claude.ai/artifact/GC2RiXKADwY95y7nDRKiW3', icon: I.slides, hue: 'sky', external: true },
  { label: 'Creators', hint: 'Collab shortlist', href: 'https://claude.ai/artifact/7HsYUnSypRs8aTpScchJKW', icon: I.people, hue: 'amber', external: true },
  { label: 'My Work', hint: 'Your tasks', href: '/work', icon: I.check, hue: 'teal' },
];

export type Cadence = 'daily' | 'weekly' | 'monthly' | 'off';

export interface Check {
  name: string;
  /** When it runs, IST, as shown. */
  when: string;
  /** Sort key: minutes after midnight IST of the first run. */
  at: number;
  cadence: Cadence;
  /** Last recorded run (UTC ISO), as of SNAPSHOT_AT. */
  lastRun: string | null;
  /** What it gives you, a few words. */
  what: string;
  offNote?: string;
  /** Run times, minutes after midnight IST (defaults to [at]). */
  times?: number[];
  /** Weekdays it runs on, 0 = Sunday (daily: all days unless listed; weekly: the day). */
  days?: number[];
  /** Days of the month it runs on (monthly). */
  monthDays?: number[];
  /** Where the result shows up, when it is a page. */
  href?: string;
}

export const CHECKS: Check[] = [
  { name: 'Insights page refresh', when: '6:52 AM', at: 412, cadence: 'daily', lastRun: '2026-12-26T01:22:28Z', what: 'Updates insights page', href: 'https://insights.svarnjewels.com' },
  { name: 'Check-ins', when: '7:34 AM · 1:34 PM · 7:34 PM', at: 454, cadence: 'daily', lastRun: '2026-12-27T14:04:27Z', what: 'What needs you', times: [454, 814, 1174] },
  { name: 'Daily blog', when: '7:54 AM', at: 474, cadence: 'daily', lastRun: '2026-12-27T02:24:21Z', what: 'Publishes a blog post' },
  { name: 'Morning brief', when: '8:04 AM', at: 484, cadence: 'daily', lastRun: '2026-12-27T02:34:33Z', what: 'Your day ahead' },
  { name: 'Myntra ads daily monitor', when: '9:08 AM · not Mon', at: 548, cadence: 'daily', lastRun: '2026-12-27T03:38:29Z', what: 'Ads alerts', days: [0, 2, 3, 4, 5, 6] },
  { name: 'New-launch check', when: '9:37 AM', at: 577, cadence: 'daily', lastRun: '2026-12-27T04:10:37Z', what: 'New winners and drops' },
  { name: 'Pricing audit', when: '10:23 AM', at: 623, cadence: 'daily', lastRun: '2026-12-27T04:53:16Z', what: 'Fills Pricing Monitor', href: 'https://claude.ai/artifact/XxUiiAstSSNdSEosfrimxi' },
  { name: 'Card bill reminders', when: '7:37 PM', at: 1177, cadence: 'daily', lastRun: '2026-12-27T14:09:06Z', what: 'Calendar reminders' },
  { name: 'WhatsApp brief reminder', when: '8:41 PM · 9:41 PM', at: 1241, cadence: 'daily', lastRun: '2026-12-27T16:11:31Z', what: 'Nudge to read chats', times: [1241, 1301] },
  { name: 'Myntra ads weekly engine', when: 'Mon 9:45 AM', at: 585, cadence: 'weekly', lastRun: '2026-12-21T04:15:34Z', what: 'Ad proposals', days: [1] },
  { name: 'Monthly COGS report', when: '1st · 9:34 AM', at: 574, cadence: 'monthly', lastRun: '2026-12-01T04:05:04Z', what: 'Stock and COGS', monthDays: [1] },
  { name: 'Security check', when: '1st & 16th · 10:43 AM', at: 643, cadence: 'monthly', lastRun: '2026-12-16T05:13:29Z', what: 'Account safety', monthDays: [1, 16] },
  { name: 'Myntra ads monthly review', when: '1st · 10:58 AM', at: 658, cadence: 'monthly', lastRun: '2026-12-01T05:28:49Z', what: 'Month review', monthDays: [1] },
  { name: 'LinkedIn comment replies', when: '7:56 AM', at: 476, cadence: 'off', lastRun: '2026-12-17T02:26:22Z', what: 'Reply drafts', offNote: 'Ended 17 Dec' },
  { name: 'Myntra keyword finder', when: 'Tue 11:13 AM', at: 673, cadence: 'off', lastRun: null, what: 'Keyword ideas', offNote: 'Off since 11 Dec' },
  { name: 'Myntra 4-day optimise', when: 'Every 4 days', at: 585, cadence: 'off', lastRun: '2026-11-08T08:35:52Z', what: 'Old ads optimiser', offNote: 'Off since 9 Nov' },
  { name: 'Old Command Center', when: '8:54 AM', at: 534, cadence: 'off', lastRun: '2026-10-29T14:04:29Z', what: 'Old daily audit', offNote: 'Off since 9 Oct' },
];

export interface Waiting {
  title: string;
  ask: string;
  due?: string;
}

/** Claude's Tasks list items that wait on you, as of SNAPSHOT_AT. */
export const WAITING: Waiting[] = [
  { title: 'Why website orders dropped', ask: 'Read the findings', due: '2026-12-30' },
  { title: 'EMI and bills table', ask: 'Your answer needed' },
  { title: 'Instagram collab campaign', ask: 'Your answer needed' },
  { title: 'Cashflow tracker in this app', ask: 'Your answer needed' },
  { title: 'Old Myntra account at 3.5x', ask: 'Ready to mark done' },
];
