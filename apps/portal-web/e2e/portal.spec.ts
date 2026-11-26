import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * The redesigned portal end to end (usability redesign B10, docs/api-contract-v2.md), in one fresh
 * workspace: an Owner who signs up with a passkey (Chrome virtual authenticator with PRF), guided
 * setup with a backup file, a campaign from a template, customers arriving by themselves, automatic
 * receipts, an offer with a redemption code, checking and redeeming the code at the counter, a Staff
 * member given access with one tap, a Compliance member using the backup password, a deletion
 * request handled automatically (and one by hand), keyboard-only use, 320 px reflow, themes, the
 * lock warning, restore from the backup file and replacing the inbox key while keeping old customers
 * readable. Runs against the production build under the real CSP; any console error or CSP violation
 * fails the run unless a test expects that exact error.
 */

test.describe.configure({ mode: 'serial' });

const API = 'http://127.0.0.1:4021';
const RELAY = 'http://127.0.0.1:4121';
const DEV_SERVER = 'http://localhost:5185';
const OWNER = 'owner@coffeelab.example';
const PASSPHRASE = 'coffee lab test passphrase';
const MARKER = 'e2e-marker-5531';
const NEXT_UPDATE = 'Goes live with the next OX update, expected 15 December 2026';
const DIR = process.env.OXP_E2E_DIR!;
const STATE = join(DIR, 'phone.json');
const WEB = resolve(import.meta.dirname, '..');

type Mailbox = { receipts: boolean[]; replies: (string | null)[]; bodies: (string | null)[] };
function phone(...args: string[]): Record<string, unknown> {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'e2e/support/phone.ts', ...args], { cwd: WEB, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop()!) as Record<string, unknown>;
}
const mailbox = (customer: number) => phone('mailbox', '--relay', RELAY, '--state', STATE, '--customer', String(customer)) as unknown as Mailbox;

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

/** A platform passkey with the WebAuthn PRF extension (contract §3.4). */
async function passkeyDevice(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
  });
}

/** Opens the unlock sheet if needed and unlocks with the backup password (the fallback). */
async function unlockWithPassword(page: Page, passphrase = PASSPHRASE) {
  const dialog = page.locator('dialog[open]');
  const other = dialog.locator('details.unlock-other');
  if (!(await other.evaluate((d) => (d as HTMLDetailsElement).open))) await other.locator('summary').click();
  await page.fill('#unlock-pass', passphrase);
  await dialog.getByRole('button', { name: 'Unlock with password' }).click();
}

/** Client-side navigation, as a click on a link would do (no reload). */
async function go(page: Page, path: string) {
  await page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[?]/g, '\\?')}$`));
}

/** Presses Tab (or Shift+Tab) until the focused element matches `selector` and starts with `text`. */
async function tabTo(page: Page, selector: string, text = '', backwards = false) {
  for (let i = 0; i < 90; i++) {
    const hit = await page.evaluate(
      ([sel, t]) => {
        const el = document.activeElement;
        return !!el?.matches(sel!) && (el.textContent ?? '').trim().startsWith(t!);
      },
      [selector, text],
    );
    if (hit) return;
    await page.keyboard.press(backwards ? 'Shift+Tab' : 'Tab');
  }
  throw new Error(`Could not reach ${selector} "${text}" by keyboard`);
}

/** Reads a file the API may be writing to (it fetches from the relay every second): Windows may report EBUSY briefly. */
async function readShared(path: string): Promise<Buffer> {
  for (let i = 0; ; i++) {
    try {
      return readFileSync(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EBUSY' || i >= 20) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

const navTo = (page: Page, label: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: new RegExp(`^${label}`) }).click();

let ownerContext: BrowserContext;
let owner: Page;
let backupPath = '';
let campaignId = '';
let firstCode = '';
let withdrawnCode = '';

test.beforeAll(async ({ browser }) => {
  ownerContext = await browser.newContext();
  ({ page: owner } = await watched(ownerContext));
  await passkeyDevice(ownerContext, owner);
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

test('setup: one passkey sign-up, the inbox is made automatically, backup file, agreement', async () => {
  const page = owner;
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create the Owner account');
  await expect(page.getByRole('heading', { name: 'Development sign-in' })).toBeVisible();
  await page.fill('#su-name', 'Eleni Georgiou');
  await page.fill('#su-email', OWNER);
  const verify = page.waitForRequest((r) => r.url().endsWith('/api/auth/register/verify'));
  const accessKey = page.waitForRequest((r) => r.url().endsWith('/api/me/access-key') && r.method() === 'PUT');
  await page.getByRole('button', { name: 'Create passkey and continue' }).click();
  // The passkey's PRF output never leaves the browser (contract §0.1).
  const sent = (await verify).postDataJSON() as { response: { clientExtensionResults: { prf?: Record<string, unknown> } } };
  expect(sent.response.clientExtensionResults.prf ?? {}).not.toHaveProperty('results');
  const ak = (await accessKey).postDataJSON() as Record<string, unknown>;
  expect(Object.keys(ak).sort()).toEqual(['credentialId', 'prfSalt', 'publicKey', 'wrapped']);

  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tell us about your business');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#ob-display')).toBeFocused();
  await expect(page.locator('#err-display')).toHaveText('Enter the name customers know you by.');
  await page.fill('#ob-display', 'Coffee Lab');
  await expect(page.locator('#ob-id')).toHaveValue('coffee-lab');
  await expect(page.locator('#ob-aliases')).toHaveValue('Coffee Lab');
  await page.getByText('Business ID (made from your name)').click();
  await page.fill('#ob-id', 'coffee-lab-nicosia');
  await page.fill('#ob-aliases', 'Coffee Lab, Coffee Lab Nicosia');
  await page.getByRole('button', { name: 'Continue' }).click();

  // The inbox is made automatically; the only task is the backup.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Save your backup');
  await expect(page.locator('#main')).toContainText('Your private inbox is ready.');
  await expect(page.locator('#main')).not.toContainText(/key pair|encrypt|fingerprint|relay/i);
  await page.fill('#ob-pass', 'too short');
  await page.getByRole('button', { name: 'Save backup file' }).click();
  await expect(page.locator('#err-pass')).toHaveText('Use at least 12 characters.');
  await page.fill('#ob-pass', PASSPHRASE);
  await page.fill('#ob-confirm', `${PASSPHRASE}!`);
  await page.getByRole('button', { name: 'Save backup file' }).click();
  await expect(page.locator('#err-confirm')).toHaveText('The passwords don’t match.');
  await page.fill('#ob-confirm', PASSPHRASE);
  const keyPut = page.waitForRequest((r) => r.url().endsWith('/api/partner/keys') && r.method() === 'PUT');
  const grant = page.waitForRequest((r) => /\/api\/team\/[^/]+\/grant$/.test(r.url()) && r.method() === 'PUT');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save backup file' }).click();
  const put = (await keyPut).postDataJSON() as Record<string, unknown>;
  expect(Object.keys(put).sort()).toEqual(['leadKey', 'receiptKey', 'wrappedKeys']);
  backupPath = (await (await download).path())!;
  const kit = JSON.parse(readFileSync(backupPath, 'utf8')) as Record<string, any>;
  expect(kit.schema).toBe('ox-portal-recovery.v1');
  expect(kit.partnerId).toBe('coffee-lab-nicosia');
  expect(kit.keyVersion).toBe(1);
  expect(kit.wrapped.lead.schema).toBe('wrapped.v1');
  expect(JSON.stringify(kit)).not.toMatch(/privateKey|secretKey|passphrase/);
  // The Owner's own browser gives the Owner access, so their passkey unlocks from now on.
  const g = (await grant).postDataJSON() as { grant: Record<string, unknown> };
  expect(g.grant.schema).toBe('grant.v1');
  expect(JSON.stringify(g)).not.toMatch(/PrivateKey|keyring/);

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('#err-kit')).toHaveText('Confirm that you’ve stored the backup file somewhere safe.');
  await page.check('#ob-kit');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Accept the partner agreement');
  await page.getByRole('button', { name: 'Accept and send to OX' }).click();
  await expect(page.locator('#err-agree')).toHaveText('Tick every point to accept the agreement.');
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'Accept and send to OX' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re all set');
  await expect(page.locator('#main')).toContainText('expected 15 December 2026');
  await page.getByRole('button', { name: 'Go to Home' }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/, Eleni$/);
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await expect(page).toHaveTitle('Home · OX Merchant Portal');
  const me = await (await page.request.get('/api/me/grant')).json();
  expect(me.status).toBe('GRANTED');
});

test('a campaign from a template, with the honest go-live date; the advanced builder still refuses narrow rules', async () => {
  const page = owner;
  const posted: Record<string, any>[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/campaigns')) posted.push(r.postDataJSON() as Record<string, any>);
  });
  await navTo(page, 'Offers');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Offers');
  await page.getByRole('navigation', { name: 'Offers sections' }).getByRole('link', { name: 'Campaigns' }).click();
  await expect(page).toHaveURL(/\/offers\/campaigns$/);
  await page.getByRole('link', { name: 'New campaign' }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('New campaign');
  await page.getByRole('link', { name: /Win back someone you haven’t seen in a while/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Win back someone you haven’t seen in a while');
  await page.getByLabel('Six weeks or more').check();
  await expect(page.getByTestId('template-summary')).toContainText('45');
  await expect(page.getByTestId('template-goes-live')).toHaveText(NEXT_UPDATE);
  // A scheduled start after the next update says so.
  await page.getByLabel('On a day I choose').check();
  await page.fill('#cn-date', '2027-01-10');
  await expect(page.getByTestId('template-goes-live')).toHaveText('Starts 10 January 2027');
  await page.getByLabel('As soon as possible').check();
  await page.getByRole('button', { name: 'Send to OX for approval' }).click();
  await expect(page).toHaveURL(/\/offers\/campaigns$/);
  const card = page.getByTestId('campaign-card').filter({ hasText: 'Win back someone you haven’t seen in a while' });
  await expect(card).toContainText('Waiting for OX approval');
  await expect(card.getByTestId('goes-live')).toHaveText(NEXT_UPDATE);
  expect(posted).toHaveLength(1);
  expect(posted[0]!.campaign.rule).toEqual({ all: [{ stateIn: ['AT_RISK', 'LAPSED'] }, { daysSinceLastPurchase: { min: 45 } }] });
  campaignId = posted[0]!.campaign.id as string;
  expect(campaignId).toMatch(/^win-back-\d{4}-\d{2}$/);

  // Advanced: the full builder with its privacy explanations (FR-18).
  await page.getByRole('link', { name: 'New campaign' }).first().click();
  await page.getByRole('link', { name: 'Open the rule builder' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Build your own campaign');
  await page.fill('#b-id', 'welcome-back-dec');
  await page.selectOption('#add-root', 'eventCount');
  await page.getByRole('button', { name: 'Add condition', exact: true }).click();
  const block = page.locator('#ruleList > li.cond').nth(1);
  await expect(block.getByLabel('Condition type')).toBeFocused();
  await block.getByLabel('Comparison').selectOption('between');
  await block.getByLabel('Minimum purchases').fill('7');
  await block.getByLabel('Maximum purchases').fill('7');
  const preview = page.getByTestId('rule-preview');
  await expect(preview).toContainText('A purchase-count range must cover at least 3 values');
  await expect(page.getByTestId('campaign-json')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send to OX for approval' }).click();
  await expect(page.locator('#builderForm').getByText(/thing to fix before saving/)).toBeVisible();
  await expect(block.getByLabel('Minimum purchases')).toBeFocused();
  expect(posted).toHaveLength(1);
  await block.getByLabel('Maximum purchases').fill('12');
  await expect(preview).toContainText('They bought between 7 and 12 times in the last 30 days');
  const json = JSON.parse((await page.getByTestId('campaign-json').textContent())!) as Record<string, any>;
  expect(json).toMatchObject({ version: 1, id: 'welcome-back-dec', merchantId: 'coffee-lab-nicosia', synthetic: false, rule: { all: [{ stateIn: ['REGULAR'] }, { eventCount: { window: 'D30', min: 7, max: 12 } }] } });
  await page.getByRole('button', { name: 'Send to OX for approval' }).click();
  await expect(page).toHaveURL(/\/offers\/campaigns$/);
  await expect(page.getByTestId('campaign-card').filter({ hasText: 'Welcome back dec' })).toContainText('Waiting for OX approval');
  expect(posted).toHaveLength(2);
});

test('customers arrive by themselves; one passkey tap unlocks; receipts are confirmed automatically', async () => {
  const page = owner;
  phone('catalog', '--api', API, '--email', OWNER, '--state', STATE);
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', `I’m a regular customer and would welcome offers. ${MARKER}`, '--campaign', campaignId);
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'An older-format message with no reply key.', '--v1');
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'I used to come in often and would like to hear about anything new.');

  await page.reload(); // a new page load starts locked
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock');
  await navTo(page, 'Customers');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers');
  await expect(page.getByTestId('sync-status')).toContainText(/Up to date · checked|Checking/);
  // No "check" button needed: the API fetched them and the page asks what changed.
  const rows = page.locator('#customerList .list-row');
  await expect(rows).toHaveCount(3, { timeout: 45_000 });
  await expect(page.locator('#customerList')).not.toContainText(MARKER);

  // One sign-in: the passkey unlocks, no password.
  await page.getByTestId('lock-chip').click();
  await expect(page.locator('#unlock-passkey')).toBeFocused();
  await expect(page.locator('#unlock-pass')).toBeHidden();
  await page.locator('#unlock-passkey').click();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await expect(page.locator('#customerList')).toContainText(MARKER);
  await expect(page.locator('#customerList')).not.toContainText('Opening…');
  await expect(page.locator('#customerList')).not.toContainText(/mbx_/);

  await rows.filter({ hasText: MARKER }).click();
  await expect(page).toHaveURL(/\/customers\/[\w-]+$/);
  await expect(page.locator('#thread-h')).toBeFocused();
  await expect(page.locator('#thread-h')).toHaveText(/^Customer [0-9A-Z?]{1,4}$/);
  await expect(page.getByTestId('lead-summary')).toContainText(MARKER);
  await expect(page.locator('.thread')).toContainText('Win back someone you haven’t seen in a while');
  // Automatic receipt (on by default): the customer's app shows "Received by Coffee Lab".
  await expect(page.locator('.thread')).toContainText('Their app shows “Received by Coffee Lab”');
  await expect.poll(() => mailbox(0).receipts).toEqual([true]);

  // NFR-1: the server's files never contain the decrypted message.
  for (const f of readdirSync(DIR).filter((n) => n.startsWith('portal.sqlite'))) expect((await readShared(join(DIR, f))).includes(Buffer.from(MARKER))).toBe(false);
});

test('an offer from a template carries a code; links are refused; the stored copy never holds the code', async () => {
  const page = owner;
  const posts: Record<string, any>[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/leads\/[^/]+\/replies$/.test(r.url())) posts.push(r.postDataJSON() as Record<string, any>);
  });
  await page.locator('#replyBtn').click();
  const dialog = page.getByRole('dialog', { name: 'Send an offer' });
  // Suggested for the win-back campaign.
  await expect(dialog.getByLabel('We’d love to see you again')).toBeChecked();
  await expect(dialog.getByTestId('offer-preview')).toContainText(/CL-[0-9A-Z]{4}-[0-9A-Z]{4}/);
  await dialog.getByText('Change the wording').click();
  await page.fill('#of-body', 'Details at www.coffeelab.example.com, since you last visited. {code}');
  await expect(page.locator('#of-warn')).toContainText('This wording suggests you know when or what the customer bought.');
  await dialog.getByRole('button', { name: 'Send offer' }).click();
  await expect(page.locator('#err-ofbody')).toContainText('Remove links.');
  await expect(page.locator('#of-body')).toBeFocused();
  expect(posts).toHaveLength(0);
  await dialog.getByLabel('A thank-you treat').check();
  await expect(page.locator('#of-title')).toHaveValue('A treat from Coffee Lab');
  await expect(page.locator('#of-body')).toHaveValue(/Show code \{code\} at the counter before \d{1,2} [A-Z][a-z]+ \d{4}\./);
  await dialog.getByRole('button', { name: 'Send offer' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#replyBtn')).toBeFocused();
  expect(posts).toHaveLength(1);
  const sent = posts[0]!;
  firstCode = sent.redemption.code as string;
  expect(firstCode).toMatch(/^CL-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  expect(sent.redemption.campaignId).toBe(campaignId);
  expect(sent.body).toContain('{code}');
  // The code goes to the API once, beside the offer; the copy the API keeps has {code} instead.
  expect(`${sent.title} ${sent.body}`).not.toContain(firstCode);
  const box = mailbox(0);
  expect(box.replies).toEqual(['A treat from Coffee Lab']);
  expect(box.bodies[0]).toContain(firstCode);
  await expect(page.getByTestId('offer-state')).toHaveText('Sent');
  await expect(page.getByTestId('thread-offer')).not.toContainText(firstCode);

  // A second offer, to the third customer, to be withdrawn later.
  await navTo(page, 'Customers');
  await page.locator('#customerList .list-row', { hasText: 'anything new' }).click();
  await page.locator('#replyBtn').click();
  await page.getByRole('dialog', { name: 'Send an offer' }).getByRole('button', { name: 'Send offer' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(posts).toHaveLength(2);
  withdrawnCode = posts[1]!.redemption.code as string;
  expect(posts[1]!.redemption.campaignId).toBeUndefined();

  // An older-format message can't be answered, and says why.
  await navTo(page, 'Customers');
  await page.locator('#customerList .list-row', { hasText: 'older-format' }).click();
  const reply = page.locator('#replyBtn');
  await expect(reply).toHaveAttribute('aria-disabled', 'true');
  await expect(reply).toHaveAccessibleDescription(/older version of the OX app/);
  await reply.click({ force: true });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('check a code at the counter: valid, mark as used, already used, unknown, withdrawn; results update', async () => {
  const page = owner;
  await navTo(page, 'Home');
  await page.getByRole('link', { name: /Check a code/ }).first().click();
  await expect(page).toHaveURL(/\/offers\/check$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Check a code');
  const input = page.locator('#code-input');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.locator('#code-err')).toHaveText('Type the code the customer shows you.');
  await input.fill('hello');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.locator('#code-err')).toContainText('doesn’t look like a code');
  // Lower case, spaces instead of dashes: still fine.
  await input.fill(firstCode.toLowerCase().replace(/-/g, ' '));
  await input.press('Enter');
  const result = page.getByTestId('code-result');
  await expect(result).toHaveAttribute('data-status', 'VALID');
  await expect(result.getByRole('heading')).toHaveText('Valid · not used yet');
  await expect(result).toContainText('A treat from Coffee Lab');
  await expect(page.getByRole('button', { name: 'Mark as used' })).toBeFocused();
  await page.getByRole('button', { name: 'Mark as used' }).click();
  await expect(result).toHaveAttribute('data-status', 'REDEEMED');
  await expect(result.getByRole('heading')).toHaveText('Marked as used');
  await page.getByRole('button', { name: 'Check another code' }).click();
  await expect(input).toBeFocused();
  await input.fill(firstCode);
  await input.press('Enter');
  await expect(result).toHaveAttribute('data-status', 'ALREADY_USED');
  await expect(result).toContainText('by Eleni Georgiou');
  await input.fill('CL-0000-0000');
  await input.press('Enter');
  await expect(result).toHaveAttribute('data-status', 'UNKNOWN');
  await expect(result.getByRole('heading')).toHaveText('Not recognised');

  // Withdraw the second offer from Offers; its code then shows as withdrawn.
  await navTo(page, 'Offers');
  await expect(page.getByTestId('offers-used')).toHaveText('1 of 2 offers used');
  const withdraw = page.getByRole('button', { name: 'Withdraw “A treat from Coffee Lab”' });
  await expect(withdraw).toHaveCount(1);
  await withdraw.click();
  await page.locator('dialog').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page.getByTestId('reply-state')).toHaveText(['Withdrawn by you', /^Used /]);
  await expect(page.getByTestId('reply-state').first()).not.toContainText(/delivered|read/i);
  expect(mailbox(2).replies).toEqual([]);
  await page.getByRole('link', { name: 'Check a code' }).first().click();
  await page.fill('#code-input', withdrawnCode);
  await page.locator('#code-input').press('Enter');
  await expect(page.getByTestId('code-result')).toHaveAttribute('data-status', 'WITHDRAWN');

  await navTo(page, 'Home');
  await expect(page.getByTestId('used-summary')).toHaveText('1 of 2');
});

test('locking hides what customers wrote and campaign names, and stops searching', async () => {
  const page = owner;
  await navTo(page, 'Customers');
  await expect(page.locator('#customerList')).toContainText(MARKER);
  await page.getByTestId('lock-chip').click();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock');
  await expect(page.locator('#main')).not.toContainText(MARKER);
  await expect(page.locator('#main')).not.toContainText('Win back');
  await expect(page.locator('#customerSearch')).toHaveCount(0);
  await page.locator('#customerList .list-row').first().click();
  await expect(page.locator('.lock-inline').first()).toContainText('Locked');
  await navTo(page, 'Offers');
  await page.getByRole('navigation', { name: 'Offers sections' }).getByRole('link', { name: 'Campaigns' }).click();
  await expect(page.getByTestId('campaign-card').first()).toContainText('Unlock to count customers who wrote via it');
});

test('keyboard only: skip link, the four places, tabs, unlock with passkey, privacy explainer', async () => {
  const page = owner;
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();

  const routes: [string, RegExp, string][] = [
    ['Customers', /\/customers$/, 'Customers'],
    ['Offers', /\/offers$/, 'Offers'],
    ['Settings', /\/settings$/, 'Settings'],
    ['Home', /\/$/, ''],
  ];
  for (const [label, path, heading] of routes) {
    await tabTo(page, 'aside nav a', label, true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(path);
    const h1 = page.locator('#main h1');
    await expect(h1).toBeFocused();
    if (heading) await expect(h1).toHaveText(heading);
  }

  // Offers tabs keep focus on the tab bar.
  await go(page, '/offers');
  await tabTo(page, '.tabs a', 'Templates');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/offers\/templates$/);
  await expect(page.getByRole('link', { name: 'Templates' })).toBeFocused();

  // The unlock sheet: focus moves in, Escape closes it, focus returns to the lock button.
  await tabTo(page, '[data-testid="lock-chip"]', '', true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#unlock-passkey')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('lock-chip')).toBeFocused();
  // Unlock by keyboard alone: Enter opens it, Enter uses the passkey.
  await page.keyboard.press('Enter');
  await expect(page.locator('#unlock-passkey')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');

  // The privacy explainer (FR-27) opens and closes from the keyboard.
  await tabTo(page, 'header [aria-label="How privacy works"]');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'How privacy works', level: 2 })).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Your obligations');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('header').getByRole('button', { name: 'How privacy works' })).toBeFocused();

  // Checking a code by keyboard.
  await go(page, '/offers/check');
  await page.locator('#code-input').focus();
  await page.keyboard.type(firstCode);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('code-result')).toHaveAttribute('data-status', 'ALREADY_USED');
  await expect(page.locator('#code-result-h')).toBeFocused();
});

test('phone first: 320 px reflow, bottom tab bar with 44 px targets, old addresses redirect, light, dark and system themes', async () => {
  const page = owner;
  await page.setViewportSize({ width: 320, height: 720 });
  const leadId = (await page.request.get('/api/leads').then((r) => r.json())).leads[0].id as string;
  const paths = [
    '/',
    '/customers',
    `/customers/${leadId}`,
    '/offers',
    '/offers/campaigns',
    '/offers/templates',
    '/offers/check',
    '/offers/campaigns/new',
    '/offers/campaigns/new/win-back',
    '/offers/campaigns/custom',
    '/settings',
    '/settings/business',
    '/settings/team',
    '/settings/security',
    '/settings/privacy',
    '/settings/agreement',
    '/settings/device',
  ];
  for (const path of paths) {
    await go(page, path);
    await expect(page.locator('#main h1')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
  const tabs = page.getByRole('navigation', { name: 'Main' });
  await expect(tabs.getByRole('link')).toHaveText(['Home', /^Customers/, 'Offers', 'Settings']);
  for (const link of await tabs.getByRole('link').all()) {
    const box = (await link.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  await tabs.getByRole('link', { name: /^Customers/ }).click();
  await expect(page).toHaveURL(/\/customers$/);
  // Primary buttons on phones are at least 44 px tall.
  const check = await page.getByRole('button', { name: 'Check now' }).boundingBox();
  expect(check!.height).toBeGreaterThanOrEqual(44);

  // Addresses from before the redesign still work.
  for (const [from, to] of [
    ['/overview', /\/$/],
    ['/leads', /\/customers$/],
    [`/leads/${leadId}`, new RegExp(`/customers/${leadId}$`)],
    ['/replies', /\/offers$/],
    ['/campaigns', /\/offers\/campaigns$/],
    ['/deletions', /\/settings\/privacy$/],
    ['/settings/keys', /\/settings\/security$/],
  ] as const) {
    await page.evaluate((p) => {
      history.pushState({}, '', p);
      dispatchEvent(new PopStateEvent('popstate'));
    }, from);
    await expect(page).toHaveURL(to);
  }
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
  // The same choice from Settings, This device.
  await go(page, '/settings/device');
  await page.getByLabel('Dark').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('System').check();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
});

test('a Staff member joins with a passkey and gets access with one tap from the Owner', async ({ browser }) => {
  await go(owner, '/settings/team');
  await owner.getByRole('button', { name: 'Invite' }).click();
  await owner.fill('#iv-email', 'marios@coffeelab.example');
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  await expect(owner.locator('dialog')).toContainText('Give access');
  await expect(owner.locator('dialog')).not.toContainText(/passphrase/i);
  const link = (await owner.locator('dialog .copy-text').textContent())!;
  expect(link).toMatch(/\/invite\/[\w-]+$/);
  await owner.getByRole('button', { name: 'Done' }).click();

  const context = await browser.newContext();
  const { page } = await watched(context);
  await passkeyDevice(context, page);
  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join your team');
  await page.fill('#iv-name', 'Marios Constantinou');
  const accessKey = page.waitForRequest((r) => r.url().endsWith('/api/me/access-key') && r.method() === 'PUT');
  await page.getByRole('button', { name: 'Create passkey and join' }).click();
  await accessKey;
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Home', /^Customers/, 'Offers', 'Settings']);
  await expect(page.getByTestId('todo')).toContainText('Waiting for access');

  // The Owner sees the task on Home and gives access in one tap (their inbox is unlocked).
  await go(owner, '/');
  const give = owner.getByRole('button', { name: 'Give Marios Constantinou access' });
  await expect(give).toBeVisible({ timeout: 40_000 });
  await give.click();
  // The Owner's inbox locked when the page reloaded: one passkey tap, then access is given.
  await owner.locator('#unlock-passkey').click();
  await expect(owner.getByText('Marios Constantinou now has access.', { exact: false })).toBeVisible();
  await expect(give).toHaveCount(0);

  // Staff: passkey unlock, no password ever.
  await page.getByTestId('lock-chip').click();
  await page.locator('#unlock-passkey').click();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await go(page, '/customers');
  await expect(page.locator('#customerList')).toContainText(MARKER);

  // Staff can check codes and prepare campaign drafts, but not send them, manage the team or see privacy tasks.
  await go(page, '/offers/campaigns/new/thank-loyal');
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send to OX for approval' })).toHaveCount(0);
  await go(page, '/offers/check');
  await page.fill('#code-input', firstCode);
  await page.locator('#code-input').press('Enter');
  await expect(page.getByTestId('code-result')).toHaveAttribute('data-status', 'ALREADY_USED');
  await go(page, '/settings/team');
  await expect(page.getByRole('heading', { name: 'Team members' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite' })).toHaveCount(0);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await go(page, '/settings/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not available for your role');
  await context.close();
});

test('deletion requests are handled automatically; a Compliance member unlocks with the backup password and sees the privacy log', async ({ browser }) => {
  test.setTimeout(240_000);
  await go(owner, '/settings/team');
  await owner.getByRole('button', { name: 'Invite' }).click();
  await owner.fill('#iv-email', 'sofia@coffeelab.example');
  await owner.selectOption('#iv-role', 'COMPLIANCE');
  await owner.getByRole('button', { name: 'Create invitation' }).click();
  const link = (await owner.locator('dialog .copy-text').textContent())!;
  await owner.getByRole('button', { name: 'Done' }).click();

  // The first customer unsubscribes. The Owner's unlocked browser deletes their details by itself.
  expect(phone('unsubscribe', '--relay', RELAY, '--state', STATE, '--customer', '0').deletions).toBe(1);
  await go(owner, '/');
  await expect(owner.getByText('1 customer asked to be forgotten. Their details were deleted automatically.')).toBeVisible({ timeout: 45_000 });
  await expect(owner.locator('#main')).toContainText('delete that copy too');
  await go(owner, '/customers');
  await expect(owner.locator('#customerList .list-row')).toHaveCount(2);
  await expect(owner.locator('#main')).not.toContainText(MARKER);

  // Compliance: joins with a passkey; no grant yet, so the backup password is the fallback.
  const context = await browser.newContext();
  const { page } = await watched(context);
  await passkeyDevice(context, page);
  await page.goto(link);
  await page.fill('#iv-name', 'Sofia Ioannou');
  await page.getByRole('button', { name: 'Create passkey and join' }).click();
  await expect(page).toHaveURL(/\/$/);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(['Home', 'Settings']);
  await go(page, '/customers');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not available for your role');
  await go(page, '/settings/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy tasks');
  await page.getByRole('button', { name: 'Completed (1)' }).click();
  const done = page.getByTestId('deletion-done');
  await expect(done).toHaveCount(1);
  await expect(done.locator('td')).toHaveCount(4); // request, received, completed, how: nothing else
  await expect(done).toContainText('Deleted automatically');
  await expect(page.getByTestId('privacy-log')).toContainText('Customer’s details deleted');
  await expect(page.getByTestId('privacy-log')).toContainText('Automatically (in Eleni Georgiou’s browser)');
  await expect(page.locator('#main')).not.toContainText(/mbx_/);

  // By hand, when automatic handling is off: the Owner switches it off, another customer unsubscribes.
  await go(owner, '/settings/privacy');
  const auto = owner.getByRole('switch', { name: 'Handle deletion requests automatically' });
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  expect(phone('unsubscribe', '--relay', RELAY, '--state', STATE, '--customer', '1').deletions).toBe(1);
  await page.getByTestId('lock-chip').click();
  await expect(page.locator('#unlock-pass')).toBeVisible();
  await unlockWithPassword(page, 'not the right password');
  await expect(page.locator('#unlock-err')).toHaveText('That password doesn’t match. Check for typing mistakes and try again.');
  await expect(page.locator('#unlock-pass')).toBeFocused();
  await page.fill('#unlock-pass', PASSPHRASE);
  await page.locator('dialog').getByRole('button', { name: 'Unlock with password' }).click();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await page.getByRole('button', { name: 'Check now' }).click();
  await page.getByRole('button', { name: /^Open/ }).click();
  const row = page.getByTestId('deletion-open');
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(row).toContainText('1 message');
  await expect(row).toContainText(/in 30 days/);
  await row.getByRole('button', { name: /Confirm deleted/ }).click();
  await page.getByRole('button', { name: 'Delete and confirm' }).click();
  await expect(page.locator('#err-copies')).toHaveText('Confirm that copies outside the portal are deleted.');
  await expect(page.locator('#dl-copies')).toBeFocused();
  await page.check('#dl-copies');
  await page.getByRole('button', { name: 'Delete and confirm' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Completed (2)' }).click();
  await expect(page.getByTestId('deletion-done')).toHaveCount(2);
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'true');

  // Sign out and back in with the passkey.
  await page.getByRole('button', { name: /account menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByRole('button', { name: 'Sign in with passkey' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock');
  await context.close();
});

test('receipts can be confirmed by hand when automatic receipts are off; a conversation can be deleted', async () => {
  const page = owner;
  await go(page, '/settings/privacy');
  const auto = page.getByRole('switch', { name: 'Confirm receipt automatically' });
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'Please let me know about seasonal offers.');
  await go(page, '/');
  await expect(page.getByTestId('todo')).toContainText('1 new customer to welcome', { timeout: 45_000 });
  await expect(page.getByTestId('todo')).toContainText('Confirm you received 1 message');
  await go(page, '/customers');
  await page.locator('#customerList .list-row', { hasText: 'seasonal offers' }).click();
  await page.getByRole('button', { name: 'Confirm you received it' }).click();
  await expect(page.locator('.thread')).toContainText('Their app shows “Received by Coffee Lab”');
  await page.getByRole('button', { name: 'Delete conversation' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.locator('#main')).not.toContainText('seasonal offers');
  await go(page, '/settings/privacy');
  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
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
  await page.getByRole('button', { name: 'Sign in with passkey' }).click();
  await expect(page.getByText('Sofia Ioannou is now Owner.')).toBeVisible();
  await expect(page.getByLabel('Role for Sofia Ioannou')).toHaveValue('OWNER');
  await page.unroute('**/api/team/*');
});

test('restore from the backup file; replace the inbox key and keep earlier customers readable', async () => {
  const page = owner;
  await go(page, '/settings/security');
  await expect(page.getByTestId('passkey-status')).toHaveText('Your passkey unlocks the inbox. No password needed.');
  await page.getByRole('button', { name: 'Restore from backup file' }).click();
  const dialog = page.getByRole('dialog', { name: 'Restore from backup file' });
  await dialog.locator('#rs-file').setInputFiles(backupPath);
  await expect(dialog).toContainText('backup for Coffee Lab');
  await page.fill('#rs-pass', 'wrong password here');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(page.locator('#err-rs-pass')).toHaveText('That password doesn’t open this backup file.');
  await page.fill('#rs-pass', PASSPHRASE);
  await dialog.getByRole('button', { name: 'Restore' }).click();
  // The Owner signed in recently (the promotion above), so no extra prompt is needed.
  await expect(page.getByText('Backup checked: it matches the key in use.', { exact: false })).toBeVisible();

  // Replace the inbox key: old customers stay readable (previous keys kept), access renewed automatically.
  const grants: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'PUT' && /\/api\/team\/[^/]+\/grant$/.test(r.url())) grants.push(r.url());
  });
  await page.getByRole('button', { name: 'Replace inbox key…' }).click();
  const rk = page.getByRole('dialog', { name: 'Replace your inbox key?' });
  await expect(rk).toContainText('Nothing becomes unreadable straight away.');
  await page.fill('#rk-pass', PASSPHRASE);
  await page.fill('#rk-confirm', PASSPHRASE);
  await rk.getByRole('button', { name: 'Replace inbox key' }).click();
  const save = page.getByRole('dialog', { name: 'Save your new backup file' });
  const download = page.waitForEvent('download');
  await save.getByRole('button', { name: 'Save new backup file' }).click();
  const kit = JSON.parse(readFileSync((await (await download).path())!, 'utf8')) as Record<string, any>;
  expect(kit.keyVersion).toBe(2);
  expect(kit.previous.map((p: { version: number }) => p.version)).toEqual([1]);
  await page.check('#rk-tick');
  await save.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Older keys still in use')).toBeVisible();
  await expect.poll(() => grants.length).toBeGreaterThanOrEqual(1);

  // After a reload, the renewed passkey access still opens customers who wrote to the old key.
  await page.reload();
  await page.getByTestId('lock-chip').click();
  await page.locator('#unlock-passkey').click();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await go(page, '/customers');
  await expect(page.locator('#customerList')).toContainText('anything new');
});

test('lock when I step away: a warning a minute before, then it locks; the time limit can be changed', async ({ browser }) => {
  const context = await browser.newContext();
  const { page } = await watched(context);
  await page.clock.install();
  await page.goto('/sign-in');
  await page.fill('#dev-email', OWNER);
  await page.getByRole('button', { name: 'Sign in without a passkey' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.getByTestId('lock-chip').click();
  await unlockWithPassword(page);
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await page.clock.fastForward('14:00');
  await expect(page.getByText(/Your inbox locks in about a minute/)).toBeVisible();
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await page.clock.fastForward('01:30');
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock');
  await expect(page.getByText(/Inbox locked after 15 minutes without use/)).toBeVisible();

  await go(page, '/settings/security');
  await page.selectOption('#lock-after', '5');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await unlockWithPassword(page);
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox unlocked. Lock now');
  await page.clock.fastForward('05:30');
  await expect(page.getByTestId('lock-chip')).toHaveAccessibleName('Inbox locked. Unlock');
  await expect(page.getByText(/Inbox locked after 5 minutes without use/)).toBeVisible();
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
