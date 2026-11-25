import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * The portal end to end, in one fresh workspace: onboarding, campaigns, leads from a simulated phone,
 * receipts, offers, locking, keyboard use, reflow, themes, a passkey-invited Compliance user handling a
 * deletion request, and re-authentication for Owner promotion. Runs against the production build the
 * API serves, so the strict CSP applies throughout; every page fails the run on console errors or CSP
 * violations unless a test expects that exact error.
 */

test.describe.configure({ mode: 'serial' });

const API = 'http://127.0.0.1:4021';
const RELAY = 'http://127.0.0.1:4121';
const DEV_SERVER = 'http://localhost:5185';
const OWNER = 'owner@coffeelab.example';
const PASSPHRASE = 'coffee lab test passphrase';
const MARKER = 'e2e-marker-5531';
const DIR = process.env.OXP_E2E_DIR!;
const STATE = join(DIR, 'phone.json');
const WEB = resolve(import.meta.dirname, '..');

function phone(...args: string[]): Record<string, unknown> {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'e2e/support/phone.ts', ...args], { cwd: WEB, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop()!) as Record<string, unknown>;
}

type Watch = { errors: string[]; allow: RegExp[] };
const watches: Watch[] = [];

/** Records console errors, page errors and CSP violations for the final check. */
async function watched(context: BrowserContext): Promise<{ page: Page; watch: Watch }> {
  const page = await context.newPage();
  const watch: Watch = { errors: [], allow: [] };
  watches.push(watch);
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
  });
  page.on('console', (m) => {
    if (m.type() === 'error') watch.errors.push(m.text());
  });
  page.on('pageerror', (e) => watch.errors.push(`pageerror: ${e.message}`));
  return { page, watch };
}

async function unlock(page: Page, passphrase = PASSPHRASE) {
  await expect(page.locator('#unlock-pass')).toBeFocused();
  await page.fill('#unlock-pass', passphrase);
  await page.locator('dialog').getByRole('button', { name: 'Unlock', exact: true }).click();
}

/** Client-side navigation, as a click on a link would do (no reload, so no new API round of requests). */
async function go(page: Page, path: string) {
  await page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

/** Presses Tab (or Shift+Tab) until the focused element matches `selector` and starts with `text`. */
async function tabTo(page: Page, selector: string, text = '', backwards = false) {
  for (let i = 0; i < 80; i++) {
    const hit = await page.evaluate(([sel, t]) => {
      const el = document.activeElement;
      return !!el?.matches(sel!) && (el.textContent ?? '').trim().startsWith(t!);
    }, [selector, text]);
    if (hit) return;
    await page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Could not reach ${selector} "${text}" by keyboard`);
}

let ownerContext: BrowserContext;
let owner: Page;

test.beforeAll(async ({ browser }) => {
  ownerContext = await browser.newContext();
  ({ page: owner } = await watched(ownerContext));
});
test.afterAll(async () => {
  await ownerContext.close();
});

test('the production build is served with a strict CSP', async ({ request }) => {
  const r = await request.get('/');
  expect(r.status()).toBe(200);
  const csp = r.headers()['content-security-policy'];
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("style-src 'self'");
  const html = await r.text();
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  expect(html).not.toMatch(/<style|style="/);
});

test('onboarding: development sign-in, key made in the browser, recovery kit, agreement', async () => {
  const page = owner;
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create the Owner account');
  await expect(page.getByRole('heading', { name: 'Development sign-in' })).toBeVisible();
  await page.fill('#dev-name', 'Eleni Georgiou');
  await page.fill('#dev-email', OWNER);
  await page.getByRole('button', { name: 'Sign in without a passkey' }).click();

  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tell us about your business');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#ob-display')).toBeFocused();
  await expect(page.locator('#err-display')).toHaveText('Enter the name customers know you by.');
  await page.fill('#ob-display', 'Coffee Lab');
  await expect(page.locator('#ob-id')).toHaveValue('coffee-lab');
  await page.fill('#ob-id', 'coffee-lab-nicosia');
  await page.fill('#ob-aliases', 'Coffee Lab, Coffee Lab Nicosia');
  await page.selectOption('#ob-purpose', 'Offers for regular customers');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Protect your inbox');
  await page.fill('#ob-pass', 'too short');
  await page.getByRole('button', { name: 'Create inbox key' }).click();
  await expect(page.locator('#err-pass')).toHaveText('Use at least 12 characters.');
  await page.fill('#ob-pass', PASSPHRASE);
  await page.fill('#ob-confirm', `${PASSPHRASE}!`);
  await page.getByRole('button', { name: 'Create inbox key' }).click();
  await expect(page.locator('#err-confirm')).toHaveText('The passphrases don’t match.');
  await page.fill('#ob-confirm', PASSPHRASE);
  const keyPut = page.waitForRequest((r) => r.url().endsWith('/api/partner/keys') && r.method() === 'PUT');
  await page.getByRole('button', { name: 'Create inbox key' }).click();
  const put = (await keyPut).postDataJSON() as Record<string, unknown>;
  expect(Object.keys(put).sort()).toEqual(['leadKey', 'receiptKey', 'wrappedKeys']);
  await expect(page.getByTestId('setup-fingerprint')).toHaveText(/^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);

  // The recovery kit is required before continuing.
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#err-kit')).toHaveText('Save the recovery file, then confirm that you’ve stored it.');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save recovery file' }).click();
  const kit = JSON.parse(readFileSync((await (await download).path())!, 'utf8')) as Record<string, any>;
  expect(kit.schema).toBe('ox-portal-recovery.v1');
  expect(kit.partnerId).toBe('coffee-lab-nicosia');
  expect(kit.wrapped.lead.schema).toBe('wrapped.v1');
  expect(JSON.stringify(kit)).not.toMatch(/privateKey|secretKey|passphrase/);
  await page.check('#ob-kit');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Accept the partner agreement');
  await page.getByRole('button', { name: 'Accept and send to OX' }).click();
  await expect(page.locator('#err-agree')).toHaveText('Tick every point to accept the agreement.');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'Accept and send to OX' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sent to OX for approval');
  await page.getByRole('button', { name: 'Go to the portal' }).click();

  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/, Eleni$/);
  // The key made here unlocks this tab without asking again.
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked on this device. Lock inbox');
  await expect(page).toHaveTitle('Overview · OX Merchant Portal');
});

test('campaign builder refuses a too-narrow rule and submits a valid one', async () => {
  const page = owner;
  let posted = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/campaigns')) posted++;
  });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Campaigns' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Campaigns');
  await page.getByRole('link', { name: 'New campaign' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('New campaign');
  await page.fill('#b-id', 'welcome-back-dec');
  await page.selectOption('#add-root', 'eventCount');
  await page.getByRole('button', { name: 'Add condition', exact: true }).click();
  const block = page.locator('#ruleList > li.cond').nth(1);
  await expect(block.getByLabel('Condition type')).toBeFocused();
  await block.getByLabel('Comparison').selectOption('between');
  await block.getByLabel('Minimum purchases').fill('7');
  await block.getByLabel('Maximum purchases').fill('7');

  // FR-18: refused, explained, nothing sent.
  const preview = page.getByTestId('rule-preview');
  await expect(preview).toContainText('A purchase-count range must cover at least 3 values');
  await expect(page.getByTestId('campaign-json')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send to OX for approval' }).click();
  await expect(page.locator('#builderForm').getByText(/thing to fix before saving/)).toBeVisible();
  await expect(block.getByLabel('Minimum purchases')).toBeFocused();
  expect(posted).toBe(0);

  await block.getByLabel('Maximum purchases').fill('12');
  await expect(preview).toContainText('They bought between 7 and 12 times in the last 30 days');
  const json = JSON.parse((await page.getByTestId('campaign-json').textContent())!) as Record<string, any>;
  expect(json).toMatchObject({ version: 1, id: 'welcome-back-dec', merchantId: 'coffee-lab-nicosia', synthetic: false, rule: { all: [{ stateIn: ['REGULAR'] }, { eventCount: { window: 'D30', min: 7, max: 12 } }] } });
  await expect(page.getByTestId('samples')).toContainText('Example A: weekly regular');
  await page.getByRole('button', { name: 'Send to OX for approval' }).click();
  await expect(page).toHaveURL(/\/campaigns$/);
  const card = page.getByTestId('campaign-card').filter({ hasText: 'welcome-back-dec' });
  await expect(card).toContainText('Waiting for OX approval');
  await expect(card).toContainText('Eligible when all of: they are a regular customer; they bought between 7 and 12 times in the last 30 days.');
  expect(posted).toBe(1);
});

test('leads: unlock and fetch, decrypt in the browser, sign a receipt', async () => {
  const page = owner;
  phone('catalog', '--api', API, '--email', OWNER, '--state', STATE);
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', `I’m a regular customer and would welcome offers. ${MARKER}`, '--campaign', 'welcome-back-dec');
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'An older-format lead with no reply key.', '--v1');
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'I used to come in often and would like to hear about anything new.');

  await page.reload(); // a new page load starts locked
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Leads' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Leads');
  await page.getByRole('button', { name: 'Unlock and check' }).click();
  await unlock(page, 'not the right passphrase');
  await expect(page.locator('#unlock-err')).toHaveText('That passphrase doesn’t match. Check for typing mistakes and try again.');
  await expect(page.locator('#unlock-pass')).toBeFocused();
  await page.fill('#unlock-pass', PASSPHRASE);
  await page.locator('dialog').getByRole('button', { name: 'Unlock', exact: true }).click();
  const rows = page.locator('#leadList .list-row');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('#leadList')).toContainText(MARKER);
  await expect(page.locator('#leadList')).not.toContainText('Opening…');

  await rows.filter({ hasText: MARKER }).click();
  await expect(page).toHaveURL(/\/leads\/[\w-]+$/);
  await expect(page.locator('#lead-h')).toBeFocused();
  await expect(page.getByTestId('lead-summary')).toContainText(MARKER);
  await expect(page.locator('.facts').first()).toContainText('welcome-back-dec');
  await page.getByRole('button', { name: 'Confirm receipt' }).click();
  await expect(page.locator('.tl-title').last()).toHaveText('Receipt confirmed');
  await expect(page.locator('#replyBtn')).toBeFocused();
  expect(phone('mailbox', '--relay', RELAY, '--state', STATE, '--customer', '0').receipts).toEqual([true]);

  // NFR-1: the server's files never contain the decrypted summary.
  for (const f of readdirSync(DIR).filter((n) => n.startsWith('portal.sqlite'))) expect(readFileSync(join(DIR, f)).includes(Buffer.from(MARKER))).toBe(false);
});

test('offers: links refused, a valid offer sent, withdrawn; lead.v1 cannot be replied to', async () => {
  const page = owner;
  let replyPosts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/leads\/[^/]+\/replies$/.test(r.url())) replyPosts++;
  });
  await page.locator('#replyBtn').click();
  await expect(page.locator('#of-title')).toBeFocused();
  await page.fill('#of-title', 'A flat white on us');
  await page.fill('#of-body', 'Details at www.coffeelab.example.com, since you last visited.');
  await expect(page.locator('#of-warn')).toContainText('This wording suggests you know when or what the customer bought.');
  await page.getByRole('button', { name: 'Send offer' }).click();
  await expect(page.locator('#err-ofbody')).toContainText('Remove links.');
  await expect(page.locator('#of-body')).toBeFocused();
  expect(replyPosts).toBe(0);
  await page.fill('#of-body', 'Show this in OX at the counter this month.');
  await page.getByRole('button', { name: 'Send offer' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#replyBtn')).toBeFocused();
  expect(replyPosts).toBe(1);
  await expect(page.locator('.list-li')).toContainText(['A flat white on us']);
  expect(phone('mailbox', '--relay', RELAY, '--state', STATE, '--customer', '0').replies).toEqual(['A flat white on us']);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Replies & offers' }).click();
  const state = page.getByTestId('reply-state');
  await expect(state).toHaveText('Sent · available to collect');
  await expect(state).not.toContainText(/delivered|read/i);
  await page.getByRole('button', { name: 'Withdraw “A flat white on us”' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(state).toHaveText('Withdrawn by you');
  await expect(page.getByRole('button', { name: 'Withdraw “A flat white on us”' })).toHaveCount(0);
  expect(phone('mailbox', '--relay', RELAY, '--state', STATE, '--customer', '0').replies).toEqual([]);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Leads' }).click();
  await page.locator('#leadList .list-row', { hasText: 'older-format' }).click();
  const reply = page.locator('#replyBtn');
  await expect(reply).toHaveAttribute('aria-disabled', 'true');
  await expect(reply).toHaveAccessibleDescription(/older version of the OX app/);
  await reply.click({ force: true });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('locking hides summaries and campaign IDs and stops filtering by them', async () => {
  const page = owner;
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Leads' }).click();
  await expect(page.locator('#leadList')).toContainText(MARKER);
  await page.getByTestId('lock-chip').click();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock with your passphrase');
  await expect(page.locator('#main')).not.toContainText(MARKER);
  await expect(page.locator('#main')).not.toContainText('welcome-back-dec');
  await expect(page.locator('#leadCampaign')).toBeDisabled();
  await page.locator('#leadList .list-row').first().click();
  await expect(page.getByRole('heading', { name: 'Inbox locked' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Campaigns' }).click();
  await expect(page.getByTestId('campaign-card').first()).toContainText('Leads from this campaign: unlock to count');
});

test('keyboard only: skip link, main routes, dialogs return focus', async () => {
  const page = owner;
  await page.goto('/overview');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();

  const routes: [string, string, string][] = [
    ['Leads', '/leads', 'Leads'],
    ['Replies & offers', '/replies', 'Replies & offers'],
    ['Campaigns', '/campaigns', 'Campaigns'],
    ['Deletion requests', '/deletions', 'Deletion requests'],
    ['Settings', '/settings', 'Settings'],
    ['Overview', '/overview', ''],
  ];
  for (const [label, path, heading] of routes) {
    await tabTo(page, 'aside nav a', label, true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    const h1 = page.locator('#main h1');
    await expect(h1).toBeFocused();
    if (heading) await expect(h1).toHaveText(heading);
  }

  // Settings tabs keep focus on the tab bar.
  await go(page, '/settings');
  await tabTo(page, '.tabs a', 'Team');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/settings\/team$/);
  await expect(page.getByRole('link', { name: 'Team' })).toBeFocused();

  // The unlock dialog: focus moves in, Escape closes it, focus returns to the lock chip.
  await tabTo(page, '[data-testid="lock-chip"]', '', true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#unlock-pass')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('lock-chip')).toBeFocused();
  // Unlock by keyboard alone.
  await page.keyboard.press('Enter');
  await page.keyboard.type(PASSPHRASE);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked on this device. Lock inbox');

  // The privacy explainer (FR-27) opens and closes from the keyboard.
  await tabTo(page, 'header [aria-label="How privacy works"]');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'How privacy works', level: 2 })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Your obligations');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('header').getByRole('button', { name: 'How privacy works' })).toBeFocused();
});

test('reflow at 320 px, mobile menu, light, dark and system themes', async () => {
  const page = owner;
  await page.setViewportSize({ width: 320, height: 720 });
  const leadId = (await page.request.get('/api/leads').then((r) => r.json())).leads[0].id as string;
  for (const path of ['/overview', '/leads', `/leads/${leadId}`, '/replies', '/campaigns', '/campaigns/new', '/deletions', '/settings/catalog', '/settings/keys', '/settings/team', '/settings/agreement']) {
    await go(page, path);
    await expect(page.locator('#main h1')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Main menu' });
  await expect(menu.getByRole('link', { name: 'Settings' })).toBeFocused();
  await menu.getByRole('link', { name: 'Leads' }).click();
  await expect(page).toHaveURL(/\/leads$/);
  await expect(menu).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const theme = page.getByTestId('theme-btn');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(theme).toHaveAccessibleName('Theme: System. Change theme');
  expect(await bg()).toBe('rgb(242, 242, 247)');
  await theme.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await theme.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await bg()).toBe('rgb(0, 0, 0)');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('theme-btn').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await bg()).toBe('rgb(0, 0, 0)');
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await bg()).toBe('rgb(242, 242, 247)');
});

test('a Compliance member joins with a passkey, matches and completes a deletion request', async ({ browser }) => {
  // Owner invites; the link is shown once.
  await go(owner, '/settings/team');
  await owner.getByRole('button', { name: 'Invite' }).click();
  await owner.fill('#iv-email', 'sofia@coffeelab.example');
  await owner.selectOption('#iv-role', 'COMPLIANCE');
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  const link = (await owner.locator('dialog .copy-text').textContent())!;
  expect(link).toMatch(/\/invite\/[\w-]+$/);
  await owner.getByRole('button', { name: 'Done' }).click();
  await expect(owner.locator('tbody')).toContainText('sofia@coffeelab.example');

  // A separate browser with a virtual platform authenticator.
  const context = await browser.newContext();
  const { page } = await watched(context);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join your team');
  await page.fill('#iv-name', 'Sofia Ioannou');
  await page.getByRole('button', { name: 'Create passkey and join' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(['Overview', 'Deletion requests', 'Settings']);
  await go(page, '/leads');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not available for your role');

  // The customer unsubscribes; Compliance fetches, unlocks and confirms.
  expect(phone('unsubscribe', '--relay', RELAY, '--state', STATE, '--customer', '0').deletions).toBe(1);
  await go(page, '/overview');
  await page.getByRole('button', { name: 'Unlock and check' }).click();
  await unlock(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await nav.getByRole('link', { name: /Deletion requests/ }).click();
  const row = page.getByTestId('deletion-open');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('1 lead, 1 offer');
  await expect(row).toContainText(/in 30 days/);
  await row.getByRole('button', { name: /Confirm deleted/ }).click();
  await page.getByRole('button', { name: 'Delete and confirm' }).click();
  await expect(page.locator('#err-copies')).toHaveText('Confirm that copies outside the portal are deleted.');
  await expect(page.locator('#dl-copies')).toBeFocused();
  await page.check('#dl-copies');
  await page.getByRole('button', { name: 'Delete and confirm' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Completed (1)' }).click();
  const done = page.getByTestId('deletion-done');
  await expect(done).toHaveCount(1);
  await expect(done.locator('td')).toHaveCount(4); // request, received, completed, outcome: nothing else
  await expect(done).toContainText('Deleted');
  await expect(page.locator('#main')).not.toContainText(/mbx_/);

  // Sign out and back in with the passkey.
  await page.getByRole('button', { name: /account menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByRole('button', { name: 'Continue with passkey' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock with your passphrase');
  await context.close();

  // The Owner's inbox no longer holds that customer's lead or replies.
  await go(owner, '/leads');
  await owner.reload(); // the Owner's tab learns of the deletion on its next load
  await expect(owner.locator('#leadList .list-row')).toHaveCount(2);
});

test('a lead can be deleted locally, and receipts can be signed automatically on fetch', async () => {
  const page = owner;
  await page.getByRole('button', { name: 'Unlock and check' }).click();
  await unlock(page);
  await page.locator('#leadList .list-row', { hasText: 'older-format' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete lead' }).click();
  await expect(page).toHaveURL(/\/leads$/);
  await expect(page.locator('#leadList .list-row')).toHaveCount(1);
  await expect(page.locator('#main')).not.toContainText('older-format');

  await go(page, '/settings/keys');
  const auto = page.getByRole('switch', { name: 'Confirm receipts automatically' });
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'Please let me know about seasonal offers.');
  await go(page, '/leads');
  await page.getByRole('button', { name: 'Check for new leads' }).click();
  const row = page.locator('#leadList .list-row', { hasText: 'seasonal offers' });
  await expect(row).toContainText('Receipt confirmed');
  await go(page, '/settings/keys');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'false');
});

test('promoting someone to Owner asks for a fresh sign-in first', async () => {
  const page = owner;
  const watch = watches[0]!;
  watch.allow.push(/status of 403/);
  let refused = false;
  await page.route('**/api/team/*', async (route) => {
    if (route.request().method() === 'PATCH' && !refused) {
      refused = true;
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'REAUTHENTICATE' }) });
    }
    return route.continue();
  });
  await go(page, '/settings/team');
  await page.getByLabel('Role for Sofia Ioannou').selectOption('OWNER');
  await expect(page.getByRole('heading', { name: 'Confirm it’s you' })).toBeVisible();
  await page.getByRole('button', { name: 'Development sign-in' }).click();
  await expect(page.getByText('Sofia Ioannou is now Owner.')).toBeVisible();
  await expect(page.getByLabel('Role for Sofia Ioannou')).toHaveValue('OWNER');
  await page.unroute('**/api/team/*');
});

test('Staff can read leads and draft campaigns, but not submit them, manage the team or see deletion requests', async ({ browser }) => {
  await go(owner, '/settings/team');
  await owner.getByRole('button', { name: 'Invite' }).click();
  await owner.fill('#iv-email', 'marios@coffeelab.example');
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  const link = (await owner.locator('dialog .copy-text').textContent())!;
  await owner.getByRole('button', { name: 'Done' }).click();

  const context = await browser.newContext();
  const { page } = await watched(context);
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto(link);
  await page.fill('#iv-name', 'Marios Constantinou');
  await page.getByRole('button', { name: 'Create passkey and join' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Overview', /^Leads/, 'Replies & offers', 'Campaigns', 'Settings']);
  await go(page, '/campaigns/new');
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to OX for approval' })).toHaveCount(0);
  await go(page, '/settings/team');
  await expect(page.getByRole('heading', { name: 'Team members' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite' })).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await go(page, '/deletions');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not available for your role');
  await context.close();
});

test('auto-lock after 15 minutes without activity', async ({ browser }) => {
  const context = await browser.newContext();
  const { page } = await watched(context);
  await page.clock.install();
  await page.goto('/sign-in');
  await page.fill('#dev-email', OWNER);
  await page.getByRole('button', { name: 'Sign in without a passkey' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await page.getByTestId('lock-chip').click();
  await unlock(page);
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked on this device. Lock inbox');
  await page.clock.fastForward('14:00');
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked on this device. Lock inbox');
  await page.clock.fastForward('01:30');
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock with your passphrase');
  await expect(page.getByText(/Inbox locked after 15 minutes without activity/)).toBeVisible();
  await context.close();
});

test('the Vite dev server proxies the API', async ({ browser }) => {
  const context = await browser.newContext();
  const { page } = await watched(context);
  await page.goto(`${DEV_SERVER}/sign-in`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
  await expect(page.getByRole('heading', { name: 'Development sign-in' })).toBeVisible();
  await context.close();
});

test('no console errors or CSP violations on any page', () => {
  const unexpected = watches.flatMap((w) => w.errors.filter((e) => !w.allow.some((a) => a.test(e))));
  expect(unexpected).toEqual([]);
});
