'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ActionState } from '@/lib/types';

const GENERIC = 'Username or PIN is incorrect.';
const LOCKED = 'This account is locked after too many wrong PINs. Ask your admin to reset your PIN.';
const UNAVAILABLE = 'Sign-in is unavailable right now. Please try again shortly.';
const SHARED_DEVICE =
  'This phone or laptop was already used today to sign in to another account. Please sign in on your own device. Your admin has been told about this attempt.';
const DEVICE_COOKIE = 'fm_device';

/** A random id for this browser, kept in an http-only cookie for 400 days. Created on first sign-in. */
async function deviceId(): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(DEVICE_COOKIE)?.value;
  if (existing && /^[0-9a-f-]{16,64}$/i.test(existing)) return existing;
  const id = crypto.randomUUID();
  jar.set(DEVICE_COOKIE, id, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 400 * 24 * 60 * 60 });
  return id;
}

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'unknown').trim();
}

/** "Mumbai, MH, IN" from the hosting platform's location headers (set by Vercel, not the browser), or null. */
async function clientPlace(): Promise<string | null> {
  const h = await headers();
  const part = (name: string) => {
    const v = h.get(name);
    if (!v) return '';
    try {
      return decodeURIComponent(v).trim();
    } catch {
      return v.trim();
    }
  };
  const place = [part('x-vercel-ip-city'), part('x-vercel-ip-country-region'), part('x-vercel-ip-country')].filter(Boolean).join(', ');
  return place ? place.slice(0, 120) : null;
}

/** One account per device per day: false when this device was already used today by someone else. */
async function deviceAllowed(target: { identifier?: string; user?: string }): Promise<boolean> {
  try {
    const [device, ip, place] = await Promise.all([deviceId(), clientIp(), clientPlace()]);
    const { data, error } = await createAdminClient().rpc('service_device_gate', {
      p_device: device,
      p_identifier: target.identifier ?? null,
      p_user: target.user ?? null,
      p_ip: ip,
      p_place: place,
    });
    if (error) return true; // The check must never lock everyone out if it fails.
    return data?.allowed !== false;
  } catch {
    return true;
  }
}

/** Log the device and tag the attendance session that was just opened with the sign-in network. Never blocks signing in. */
async function recordAttendanceSignIn(supabase: Awaited<ReturnType<typeof createClient>>): Promise<void> {
  try {
    const { data } = await supabase.auth.getUser();
    if (!data?.user) return;
    const [device, ip, place] = await Promise.all([deviceId(), clientIp(), clientPlace()]);
    await createAdminClient().rpc('service_record_attendance_signin', { p_user: data.user.id, p_device: device, p_ip: ip, p_place: place });
  } catch {
    // Best effort.
  }
}

export async function signInAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const identifier = String(formData.get('identifier') ?? '').trim().toLowerCase();
  const pin = String(formData.get('pin') ?? '').trim();
  if (!identifier || identifier.length > 254 || !/^\d{3}$/.test(pin)) return { error: 'Enter your username and 3-digit PIN.' };

  const ip = await clientIp();
  const admin = createAdminClient();
  // Per-username lockout lives with the PIN (service_pin_login); this only throttles one IP trying many usernames.
  const { data: gate, error: gateErr } = await admin.rpc('service_login_gate', { p_identifier: identifier, p_ip: ip });
  if (gateErr) return { error: UNAVAILABLE };
  if (gate?.ip_failures >= 20) return { error: 'Too many failed attempts. Please wait 15 minutes and try again.' };

  const { data: check, error: checkErr } = await admin.rpc('service_pin_login', { p_identifier: identifier, p_pin: pin });
  if (checkErr) return { error: UNAVAILABLE };
  if (!check?.ok) {
    await admin.rpc('service_record_login', { p_identifier: identifier, p_ip: ip, p_success: false });
    return { error: check?.error === 'locked' ? LOCKED : GENERIC };
  }

  // The PIN is right. One account per device per day: stop a second person signing in on this device.
  if (!(await deviceAllowed({ identifier }))) return { error: SHARED_DEVICE };

  // Start a session with a one-time magic-link token. No email is sent.
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email: check.email });
  const tokenHash = link?.properties?.hashed_token;
  if (linkErr || !tokenHash) return { error: UNAVAILABLE };
  const supabase = await createClient();
  const { error: otpErr } = await supabase.auth.verifyOtp({ type: 'email', token_hash: tokenHash });
  if (otpErr) return { error: UNAVAILABLE };
  const { data: verified } = await supabase.rpc('verify_pin', { p_pin: pin });
  await admin.rpc('service_record_login', { p_identifier: identifier, p_ip: ip, p_success: true });
  if (verified?.ok) await recordAttendanceSignIn(supabase);
  redirect(verified?.ok ? '/' : '/verify');
}

export async function verifyPinAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const pin = String(formData.get('pin') ?? '').trim();
  if (!/^\d{3}$/.test(pin)) return { error: 'Enter your 3-digit PIN.' };
  const supabase = await createClient();
  const { data: who } = await supabase.auth.getUser();
  if (who?.user && !(await deviceAllowed({ user: who.user.id }))) {
    await supabase.auth.signOut({ scope: 'local' });
    return { error: SHARED_DEVICE };
  }
  const { data, error } = await supabase.rpc('verify_pin', { p_pin: pin });
  if (error) return { error: 'Could not check your PIN. Please try again.' };
  if (data?.ok) {
    await recordAttendanceSignIn(supabase);
    redirect('/');
  }
  switch (data?.error) {
    case 'wrong_pin':
      return { error: `Incorrect PIN. ${data.remaining} attempt${data.remaining === 1 ? '' : 's'} left before the account locks.` };
    case 'locked':
      return { error: LOCKED };
    case 'no_pin':
      return { error: 'No PIN has been set for your account yet. Ask your admin to set one.' };
    default:
      redirect('/login');
  }
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc('end_session');
  await supabase.auth.signOut({ scope: 'local' });
  redirect('/login');
}

export async function signOutEverywhereAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.rpc('end_session');
  await supabase.auth.signOut({ scope: 'global' });
  redirect('/login?signedout=all');
}
