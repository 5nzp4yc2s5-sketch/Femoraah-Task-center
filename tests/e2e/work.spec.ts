import { expect, test, type Browser, type Page } from '@playwright/test';

// Task & Time Management, through the real screens: the three-employee review scenario.
// Expects logins shruti/222 (Admin), sanket/333, dev/444, zinia/555 and the work_tracking migration.
type Person = { user: string; pin: string; name: string };
const SHRUTI: Person = { user: 'shruti', pin: '222', name: 'Shruti' };
const A: Person = { user: 'sanket', pin: '333', name: 'Sanket' };
const B: Person = { user: 'dev', pin: '444', name: 'Dev' };
const C: Person = { user: 'zinia', pin: '555', name: 'Zinia' };
const SHOTS = process.env.E2E_SHOTS ?? 'test-results/work';
const TITLE = `Prepare Myntra sales report ${Date.now().toString().slice(-4)}`;

test.describe.configure({ mode: 'serial' });

async function as(browser: Browser, who: Person, mobile = false): Promise<Page> {
  const ctx = await browser.newContext(
    mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  );
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByLabel('Username').fill(who.user);
  await page.getByLabel('PIN').fill(who.pin);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => u.pathname === '/');
  return page;
}

async function logTime(page: Page, duration: string, note: string) {
  const card = page.locator('#log-time');
  await card.getByLabel('What did you do').fill(note);
  await card.getByLabel('Time spent').fill(duration);
  await card.getByRole('button', { name: 'Log', exact: true }).click();
  await expect(card.getByRole('status')).toContainText('Logged');
}

async function act(page: Page, button: string, opts: { person?: string; note?: string; confirm: string }) {
  await page.getByRole('button', { name: button, exact: true }).click();
  if (opts.person) await page.getByLabel('Person').selectOption({ label: opts.person });
  if (opts.note) await page.getByLabel('Handover note').fill(opts.note);
  await page.getByRole('button', { name: opts.confirm, exact: true }).click();
}

let taskUrl = '';

test('an employee logs work in seconds', async ({ browser }) => {
  const page = await as(browser, A);
  await page.goto('/work');
  await page.getByLabel('What did you work on').fill('Courier escalations');
  await page.getByRole('button', { name: '30m', exact: true }).click();
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Log', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Logged 30m');
  expect(Date.now() - t0).toBeLessThan(5000);
  await page.screenshot({ path: `${SHOTS}/60-my-work.png`, fullPage: true });
  await page.context().close();
});

test('manager assigns, A works 2h and submits, B asks for changes', async ({ browser }) => {
  const mgr = await as(browser, SHRUTI);
  await mgr.goto('/work/new');
  await mgr.getByLabel('Task name').fill(TITLE);
  await mgr.getByLabel('Description').fill('Product-wise sales, returns and revenue for November. Share with the team on Monday.');
  await mgr.locator('label', { hasText: 'Sanket' }).first().click();
  await mgr.getByLabel('Priority').selectOption('High');
  await mgr.getByLabel('Expected time').fill('3h');
  await mgr.getByLabel('Reviewer (optional)').selectOption({ label: 'Dev' });
  await mgr.getByLabel('Link 1', { exact: true }).fill('https://docs.google.com/spreadsheets/d/myntra-nov/edit');
  await mgr.getByLabel('Link 1 name').fill('November sales sheet');
  await mgr.screenshot({ path: `${SHOTS}/61-assign-task.png`, fullPage: true });
  await mgr.getByRole('button', { name: 'Assign task' }).click();
  await mgr.waitForURL(/\/tasks\/[0-9a-f-]{36}/);
  taskUrl = new URL(mgr.url()).pathname;
  await mgr.context().close();

  const a = await as(browser, A);
  await a.goto('/notifications');
  await expect(a.getByText(`Shruti assigned you “${TITLE}”`)).toBeVisible();
  await a.getByText(`Shruti assigned you “${TITLE}”`).click();
  await a.waitForURL(`**${taskUrl}`);
  await a.getByRole('button', { name: 'Start task', exact: true }).click();
  await expect(a.getByText('In Progress').first()).toBeVisible();
  await logTime(a, '2h', 'Built the product-wise sales and returns tables');
  await act(a, 'Submit for review', { person: 'Dev (reviewer)', note: 'First version ready. Please check the returns numbers.', confirm: 'Send for review' });
  await expect(a.getByRole('status').filter({ hasText: 'Sanket → Dev' })).toBeVisible();
  await a.screenshot({ path: `${SHOTS}/62-handover-animation.png` });
  await a.context().close();

  const b = await as(browser, B);
  await b.goto('/work?tab=review');
  await expect(b.getByText(TITLE, { exact: true })).toBeVisible();
  await b.screenshot({ path: `${SHOTS}/63-awaiting-my-review.png`, fullPage: true });
  await b.getByText(TITLE, { exact: true }).click();
  await b.waitForURL(`**${taskUrl}`);
  await logTime(b, '15m', 'Reviewed the returns numbers');
  await act(b, 'Request changes', { note: 'Add return rates by size, and split Myntra vs Myntra PPMP.', confirm: 'Send back' });
  await expect(b.getByRole('status').filter({ hasText: 'Sent back for changes' })).toBeVisible();
  await b.context().close();
});

test('A fixes it (30 min) and resubmits; B approves and forwards to C; C completes and closes', async ({ browser }) => {
  const a = await as(browser, A);
  await a.goto(taskUrl);
  await expect(a.getByText('Add return rates by size').first()).toBeVisible();
  await a.getByRole('button', { name: 'Start task', exact: true }).click();
  await expect(a.getByRole('button', { name: 'Submit for review', exact: true })).toBeVisible();
  await logTime(a, '30m', 'Added return rates by size and the PPMP split');
  await act(a, 'Submit for review', { person: 'Dev (reviewer)', note: 'Changes done.', confirm: 'Send for review' });
  await expect(a.getByRole('status').filter({ hasText: 'Sanket → Dev' })).toBeVisible();
  await a.goto('/work?tab=sent');
  await expect(a.getByText(TITLE, { exact: true })).toBeVisible();
  await a.screenshot({ path: `${SHOTS}/64-sent-for-review.png`, fullPage: true });
  await a.context().close();

  const b = await as(browser, B);
  await b.goto(taskUrl);
  await act(b, 'Approve & forward', { person: 'Zinia', note: 'Numbers check out. Zinia, please format and share it.', confirm: 'Approve & forward' });
  await expect(b.getByRole('status').filter({ hasText: 'Approved and passed on' })).toBeVisible();
  await b.context().close();

  const c = await as(browser, C);
  await c.goto('/notifications');
  await expect(c.getByText(`Dev approved “${TITLE}” and passed it to you`)).toBeVisible();
  await c.screenshot({ path: `${SHOTS}/65-notifications.png`, fullPage: true });
  await c.goto(taskUrl);
  await c.getByRole('button', { name: 'Start task', exact: true }).click();
  await expect(c.getByRole('button', { name: 'Submit for review', exact: true })).toBeVisible();
  await act(c, 'Mark completed', { note: 'Formatted and shared in the team group.', confirm: 'Mark completed' });
  await expect(c.getByRole('status').filter({ hasText: 'Marked completed' })).toBeVisible();
  await act(c, 'Close task', { confirm: 'Close task' });
  await expect(c.getByRole('status').filter({ hasText: 'Task closed' })).toBeVisible();
  await c.reload();
  await expect(c.getByText('Closed').first()).toBeVisible();
  await c.context().close();
});

test('the record: 2.5 hours from A, full history, owner changes and feedback', async ({ browser }) => {
  const mgr = await as(browser, SHRUTI);
  await mgr.goto(taskUrl);
  const time = mgr.locator('#log-time');
  // A logged 2h + 30m; B's 15 minutes of review are counted separately.
  await expect(time.locator('li', { hasText: 'Sanket' }).first()).toContainText('2h 30m');
  await expect(time.locator('li', { hasText: 'Dev' }).first()).toContainText('15m');
  await expect(time.getByText('2h 45m').first()).toBeVisible();
  const history = mgr.locator('section', { hasText: 'Activity history' });
  for (const line of [
    'Created and assigned to Sanket',
    'Sent for review: Sanket → Dev',
    'Asked for changes: Dev → Sanket',
    'Approved: Dev → Zinia',
    'Marked completed',
    'Closed the task',
    'Logged 2h',
    'Logged 30m',
  ]) {
    await expect(history.getByText(line).first()).toBeVisible();
  }
  await expect(mgr.getByText('Add return rates by size, and split Myntra vs Myntra PPMP.').first()).toBeVisible();
  await mgr.screenshot({ path: `${SHOTS}/66-task-detail-closed.png`, fullPage: true });

  await mgr.goto('/work/team');
  await expect(mgr.getByRole('heading', { name: 'Team Work' })).toBeVisible();
  await mgr.screenshot({ path: `${SHOTS}/67-team-work.png`, fullPage: true });
  await mgr.goto(`/work/team?member=${await memberId(mgr, 'Sanket')}`);
  await expect(mgr.getByText('Sanket’s activity')).toBeVisible();
  await mgr.screenshot({ path: `${SHOTS}/68-employee-activity.png`, fullPage: true });
  await mgr.context().close();
});

test('phone: My Work and a task page', async ({ browser }) => {
  const page = await as(browser, C, true);
  await page.goto('/work');
  await page.screenshot({ path: `${SHOTS}/69-my-work-phone.png`, fullPage: true });
  await page.goto(taskUrl);
  await page.screenshot({ path: `${SHOTS}/70-task-phone.png`, fullPage: true });
  await page.context().close();
});

async function memberId(page: Page, name: string) {
  await page.goto('/work/team');
  const row = page.locator('tr', { hasText: name });
  const href = await row.getByRole('link', { name: 'Activity' }).getAttribute('href');
  return new URL(href!, 'http://x').searchParams.get('member')!;
}
