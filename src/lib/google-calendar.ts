import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { GoogleError, accessTokenFrom, base, googleConfig } from '@/lib/gmail';

/*
 * Read-only Google Calendar for the Super Admin's Control Center. It reuses the Google permission
 * saved for the Cash Flow bank-alert mailbox (Finance > Bank emails), so there is no second
 * sign-in. It only lists events; calendar.readonly cannot create, change or delete anything.
 * Callers must check requireAdmin() first: this reads the saved permission with the server key.
 */

export interface CalEvent {
  id: string;
  title: string;
  /** ISO start; for all-day events a date (YYYY-MM-DD). */
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  meetLink: string | null;
  htmlLink: string | null;
  /** The viewer's own response, if they are a guest. */
  response: 'accepted' | 'declined' | 'tentative' | 'needsAction' | null;
}

export type CalendarResult =
  | { state: 'ok'; email: string; events: CalEvent[] }
  | { state: 'not_set_up' }
  | { state: 'no_mailbox' }
  | { state: 'needs_permission'; email: string }
  | { state: 'error'; email?: string; message: string };

interface GEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  hangoutLink?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
}

function safeLink(u: string | undefined, hosts: RegExp): string | null {
  if (!u) return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && hosts.test(url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Events from the primary calendar between two instants (at most 50, earliest first). */
export async function calendarEvents(memberId: string, from: Date, to: Date): Promise<CalendarResult> {
  if (!googleConfig()) return { state: 'not_set_up' };
  const admin = createAdminClient();
  const { data: rows } = await admin
    .from('fin_gmail_connections')
    .select('id, email, connected_by, connected_at')
    .is('disconnected_at', null)
    .order('connected_at', { ascending: false });
  const list = (rows ?? []) as { id: string; email: string; connected_by: string | null }[];
  const c = list.find((r) => r.connected_by === memberId) ?? list[0];
  if (!c) return { state: 'no_mailbox' };

  try {
    const { data: token, error } = await admin.rpc('fin_gmail_token', { p_id: c.id });
    if (error || typeof token !== 'string' || token.length < 20) return { state: 'error', email: c.email, message: 'The saved Google permission could not be read.' };
    const access = await accessTokenFrom(token);
    const p = new URLSearchParams({
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '50',
    });
    const res = await fetch(`${base().calendar}/calendars/primary/events?${p}`, {
      headers: { authorization: `Bearer ${access}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 403 || res.status === 401) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: { reason?: string }[] } };
      const reason = body.error?.errors?.[0]?.reason ?? '';
      const msg = body.error?.message ?? '';
      if (/insufficient|scope/i.test(`${reason} ${msg}`)) return { state: 'needs_permission', email: c.email };
      if (/accessNotConfigured|has not been used|disabled/i.test(`${reason} ${msg}`)) {
        return { state: 'error', email: c.email, message: 'The Google Calendar API is switched off for this app in Google Cloud.' };
      }
      return { state: 'error', email: c.email, message: 'Google refused the calendar request.' };
    }
    if (!res.ok) return { state: 'error', email: c.email, message: `Google answered ${res.status}.` };
    const json = (await res.json()) as { items?: GEvent[] };
    const events: CalEvent[] = (json.items ?? [])
      .filter((e) => e.status !== 'cancelled')
      .map((e): CalEvent => {
        const allDay = !e.start?.dateTime;
        const me = e.attendees?.find((a) => a.self);
        const r = me?.responseStatus;
        return {
          id: e.id,
          title: (e.summary ?? '(No title)').slice(0, 200),
          start: e.start?.dateTime ?? e.start?.date ?? '',
          end: e.end?.dateTime ?? e.end?.date ?? '',
          allDay,
          location: e.location ? e.location.slice(0, 120) : null,
          meetLink: safeLink(e.hangoutLink, /^meet\.google\.com$/),
          htmlLink: safeLink(e.htmlLink, /^(www\.)?google\.com$|^calendar\.google\.com$/),
          response: r === 'accepted' || r === 'declined' || r === 'tentative' || r === 'needsAction' ? r : null,
        };
      })
      .filter((e) => e.start);
    return { state: 'ok', email: c.email, events };
  } catch (e) {
    const message = e instanceof GoogleError ? e.message : 'Google Calendar did not answer.';
    if (e instanceof GoogleError && e.code === 'invalid_grant') return { state: 'error', email: c.email, message };
    return { state: 'error', email: c.email, message };
  }
}
