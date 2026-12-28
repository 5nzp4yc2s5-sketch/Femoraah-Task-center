import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { admin, db, login, memberId, provision, resetData, signIn } from './helpers';

// Sign-in checks against buddy logins: one account per device per day, and the network tag.
const DEV_A = 'device-aaaaaaaa-0000-0000-0000-000000000001';
const DEV_B = 'device-bbbbbbbb-0000-0000-0000-000000000002';
const ids: Record<string, string> = {};

async function userId(name: string): Promise<string> {
  const r = await db.query('select user_id from public.members where name = $1', [name]);
  return r.rows[0].user_id;
}

/** What the server does after a correct PIN: gate, sign in, record the device and network. */
async function serverSignIn(name: string, device: string, ip = '203.0.113.7', place = 'Mumbai, MH, IN') {
  const { data: gate, error } = await admin.rpc('service_device_gate', { p_device: device, p_identifier: name.toLowerCase(), p_ip: ip, p_place: place });
  expect(error).toBeNull();
  if (gate?.allowed === false) return false;
  await login(name);
  const { error: recErr } = await admin.rpc('service_record_attendance_signin', { p_user: await userId(name), p_device: device, p_ip: ip, p_place: place });
  expect(recErr).toBeNull();
  return true;
}

describe('attendance sign-in checks', () => {
  beforeAll(async () => {
    await resetData();
    for (const n of ['Kartik', 'Sanket', 'Dev']) {
      await provision(n);
      ids[n] = await memberId(n);
    }
  });
  beforeEach(async () => {
    await db.query('delete from public.attendance_device_logins; delete from public.attendance_flags; delete from public.attendance_sessions; delete from public.attendance_records');
  });
  afterAll(async () => {
    await db.end();
  });

  it('tags the open attendance session with the sign-in IP and place', async () => {
    expect(await serverSignIn('Sanket', DEV_A)).toBe(true);
    const r = await db.query('select login_ip, login_place from public.attendance_sessions where member_id = $1', [ids.Sanket]);
    expect(r.rows).toEqual([{ login_ip: '203.0.113.7', login_place: 'Mumbai, MH, IN' }]);
  });

  it('a repeated sign-in into the same open session keeps the first IP', async () => {
    await serverSignIn('Sanket', DEV_A, '203.0.113.7');
    await serverSignIn('Sanket', DEV_A, '198.51.100.9');
    const r = await db.query('select login_ip from public.attendance_sessions where member_id = $1', [ids.Sanket]);
    expect(r.rows.map((x) => x.login_ip)).toEqual(['203.0.113.7']);
  });

  it('the same person can sign in again on the same device', async () => {
    expect(await serverSignIn('Sanket', DEV_A)).toBe(true);
    expect(await serverSignIn('Sanket', DEV_A)).toBe(true);
  });

  it('blocks a second account on the same device that day and flags both people', async () => {
    expect(await serverSignIn('Sanket', DEV_A)).toBe(true);
    expect(await serverSignIn('Dev', DEV_A)).toBe(false);
    const s = await db.query('select count(*)::int as n from public.attendance_sessions where member_id = $1', [ids.Dev]);
    expect(s.rows[0].n).toBe(0);
    const f = await db.query(`select member_id, reason from public.attendance_flags where flag_type = 'Shared Device' order by reason`);
    expect(f.rows.map((x) => x.member_id).sort()).toEqual([ids.Sanket, ids.Dev].sort());
    expect(f.rows.find((x) => x.member_id === ids.Dev).reason).toContain('Sanket');
    const b = await db.query('select blocked from public.attendance_device_logins where member_id = $1', [ids.Dev]);
    expect(b.rows).toEqual([{ blocked: true }]);
  });

  it('a blocked attempt does not block the first person, and other devices still work', async () => {
    await serverSignIn('Sanket', DEV_A);
    await serverSignIn('Dev', DEV_A);
    expect(await serverSignIn('Sanket', DEV_A)).toBe(true);
    expect(await serverSignIn('Dev', DEV_B)).toBe(true);
  });

  it('the PIN re-check page is gated by user too', async () => {
    await serverSignIn('Sanket', DEV_A);
    const { data } = await admin.rpc('service_device_gate', { p_device: DEV_A, p_user: await userId('Dev') });
    expect(data.allowed).toBe(false);
  });

  it('a device used on an earlier day is free today', async () => {
    await db.query(`insert into public.attendance_device_logins (device_id, member_id, work_date) values ($1, $2, private.today() - 1)`, [DEV_A, ids.Sanket]);
    expect(await serverSignIn('Dev', DEV_A)).toBe(true);
  });

  it('signed-in users cannot call the service functions or write device rows', async () => {
    const c = await signIn('Dev');
    const g = await c.rpc('service_device_gate', { p_device: DEV_A, p_identifier: 'dev' });
    expect(g.error).not.toBeNull();
    const r = await c.rpc('service_record_attendance_signin', { p_user: await userId('Dev'), p_device: DEV_A, p_ip: '1.2.3.4' });
    expect(r.error).not.toBeNull();
    const k = await login('Dev');
    const ins = await k.from('attendance_device_logins').insert({ device_id: DEV_B, member_id: ids.Dev, work_date: '2026-12-28' });
    expect(ins.error).not.toBeNull();
    const upd = await k.from('attendance_sessions').update({ login_ip: '9.9.9.9' }).eq('member_id', ids.Dev).select();
    expect(upd.data ?? []).toEqual([]);
  });

  it('members read only their own device rows; admins read all', async () => {
    await serverSignIn('Sanket', DEV_A);
    await serverSignIn('Dev', DEV_B);
    const dev = await login('Dev');
    const mine = await dev.from('attendance_device_logins').select('member_id');
    expect(new Set((mine.data ?? []).map((x) => x.member_id))).toEqual(new Set([ids.Dev]));
    const k = await login('Kartik');
    const all = await k.from('attendance_device_logins').select('member_id');
    expect((all.data ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
