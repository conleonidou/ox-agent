import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/** After screenshots for docs/ux-review/redesign (fictional data only). */
const OUT = resolve(import.meta.dirname, '../../../docs/ux-review/redesign');
const API = 'http://127.0.0.1:4031';
const RELAY = 'http://127.0.0.1:4131';
const STATE = join(process.env.OXP_SHOTS_DIR!, 'phone.json');
const WEB = resolve(import.meta.dirname, '..');
const PASS = 'harbour lemon bicycle tram';
const phone = (...a: string[]) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', 'e2e/support/phone.ts', ...a], { cwd: WEB, encoding: 'utf8' }).trim().split('\n').pop()!) as Record<string, unknown>;

async function passkeyDevice(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
  });
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` });
const settle = (page: Page) => page.waitForTimeout(700);
/** In-app navigation (a reload would lock the inbox again). */
const go = (page: Page, path: string) =>
  page.evaluate((p) => {
    history.pushState({}, '', p);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

test('after: redesigned UI', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, colorScheme: 'light' });
  const page = await ctx.newPage();
  await passkeyDevice(ctx, page);
  await page.goto('/');
  await settle(page);
  await shot(page, 'after-desktop-01-sign-up');
  await page.fill('#su-name', 'Eleni Georgiou');
  await page.fill('#su-email', 'owner@coffeelab.example');
  await page.getByRole('button', { name: 'Create passkey and continue' }).click();
  await page.fill('#ob-display', 'Coffee Lab');
  await page.fill('#ob-aliases', 'Coffee Lab, Coffee Lab Nicosia');
  await page.getByText('Business ID (made from your name)').click();
  await page.fill('#ob-id', 'coffee-lab-nicosia');
  await shot(page, 'after-desktop-02-setup-business');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.fill('#ob-pass', PASS);
  await page.fill('#ob-confirm', PASS);
  await shot(page, 'after-desktop-03-setup-backup');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save backup file' }).click();
  await dl;
  await page.check('#ob-kit');
  await page.getByRole('button', { name: 'Continue' }).click();
  for (const box of await page.getByRole('checkbox').all()) await box.check();
  await page.getByRole('button', { name: 'Accept and send to OX' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re all set');
  await shot(page, 'after-desktop-04-setup-done');
  await page.getByRole('button', { name: 'Go to Home' }).click();

  // A campaign from a template.
  await page.goto('/offers/campaigns/new');
  await settle(page);
  await shot(page, 'after-desktop-05-campaign-templates');
  await page.getByRole('link', { name: /Win back someone/ }).click();
  await settle(page);
  await shot(page, 'after-desktop-06-campaign-from-template');
  const posted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/campaigns'));
  await page.getByRole('button', { name: 'Send to OX for approval' }).click();
  const campaignId = ((await posted).postDataJSON() as { campaign: { id: string } }).campaign.id;
  await settle(page);
  await shot(page, 'after-desktop-07-campaigns');

  phone('catalog', '--api', API, '--email', 'owner@coffeelab.example', '--state', STATE);
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'I’m a regular customer and would welcome offers.', '--campaign', campaignId);
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'I used to come in often and would like to hear about anything new.');
  phone('lead', '--relay', RELAY, '--state', STATE, '--summary', 'Please let me know about seasonal offers.');
  await page.waitForTimeout(3000);
  await page.goto('/');
  await settle(page);
  await shot(page, 'after-desktop-08-home-locked');
  await page.getByTestId('lock-chip').click();
  await settle(page);
  await shot(page, 'after-desktop-09-unlock-passkey');
  await page.locator('#unlock-passkey').click();
  await page.waitForTimeout(1500);
  await shot(page, 'after-desktop-10-home-todo');
  await go(page, '/customers');
  await page.locator('#customerList .list-row', { hasText: 'regular customer' }).click();
  await page.waitForTimeout(1500);
  await shot(page, 'after-desktop-11-customer-thread');
  await page.locator('#replyBtn').click();
  await settle(page);
  await shot(page, 'after-desktop-12-send-offer');
  const reply = page.waitForRequest((r) => r.method() === 'POST' && /\/replies$/.test(r.url()));
  await page.getByRole('dialog', { name: 'Send an offer' }).getByRole('button', { name: 'Send offer' }).click();
  const code = ((await reply).postDataJSON() as { redemption: { code: string } }).redemption.code;
  await go(page, '/offers/check');
  await page.fill('#code-input', code);
  await page.locator('#code-input').press('Enter');
  await page.getByTestId('code-result').waitFor();
  await shot(page, 'after-desktop-13-check-code-valid');
  await page.getByRole('button', { name: 'Mark as used' }).click();
  await settle(page);
  await go(page, '/offers');
  await settle(page);
  await shot(page, 'after-desktop-14-offers-results');
  await page.goto('/settings');
  await settle(page);
  await shot(page, 'after-desktop-15-settings');
  await page.goto('/settings/security');
  await settle(page);
  await shot(page, 'after-desktop-16-settings-security');

  // Phone, 360 px.
  await page.setViewportSize({ width: 360, height: 780 });
  phone('unsubscribe', '--relay', RELAY, '--state', STATE, '--customer', '2');
  await page.goto('/');
  await page.getByTestId('lock-chip').click();
  await page.locator('#unlock-passkey').click();
  await expect(page.getByText(/asked to be forgotten/).first()).toBeVisible({ timeout: 40_000 });
  await settle(page);
  await shot(page, 'after-phone-01-home');
  await page.evaluate(() => window.scrollTo(0, 600));
  await settle(page);
  await shot(page, 'after-phone-02-home-results');
  await page.goto('/customers');
  await page.getByTestId('lock-chip').click();
  await settle(page);
  await shot(page, 'after-phone-03-unlock-sheet');
  await page.locator('#unlock-passkey').click();
  await page.waitForTimeout(1500);
  await shot(page, 'after-phone-04-customers');
  await page.locator('#customerList .list-row', { hasText: 'anything new' }).click();
  await page.waitForTimeout(1000);
  await shot(page, 'after-phone-05-thread');
  await page.locator('#replyBtn').click();
  await settle(page);
  await shot(page, 'after-phone-06-offer-sheet');
  await page.keyboard.press('Escape');
  await go(page, '/offers/check');
  await page.fill('#code-input', code.toLowerCase());
  await page.locator('#code-input').press('Enter');
  await page.getByTestId('code-result').waitFor();
  await settle(page);
  await shot(page, 'after-phone-07-check-code-used');
  await page.fill('#code-input', 'CL-0000-0000');
  await page.locator('#code-input').press('Enter');
  await settle(page);
  await shot(page, 'after-phone-08-check-code-unknown');
  await page.goto('/offers/campaigns/new/welcome-new-regular');
  await settle(page);
  await shot(page, 'after-phone-09-campaign-template');
  await page.goto('/settings');
  await settle(page);
  await shot(page, 'after-phone-10-settings');
  await page.goto('/settings/privacy');
  await settle(page);
  await shot(page, 'after-phone-11-privacy-tasks');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await settle(page);
  await shot(page, 'after-phone-12-home-dark');
  await page.goto('/offers/check');
  await page.fill('#code-input', code);
  await page.locator('#code-input').press('Enter');
  await page.getByTestId('code-result').waitFor();
  await settle(page);
  await shot(page, 'after-phone-13-check-code-dark');
  await ctx.close();
});
