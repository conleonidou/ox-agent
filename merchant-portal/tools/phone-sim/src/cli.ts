import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Phone, type PhoneState } from './phone';

/**
 * Acts as an OX iPhone for local demos. Run `npm run catalog -- publish` first so the phone has a
 * signed catalog that includes your partner.
 *
 *   npm run phone -- lead --partner coffee-lab-nicosia --summary "I'm a regular…" [--campaign ID] [--v1]
 *   npm run phone -- mailbox --partner coffee-lab-nicosia
 *   npm run phone -- unsubscribe --partner coffee-lab-nicosia
 *   npm run phone -- demo --partner coffee-lab-nicosia     (sends three fictional leads)
 */

const PROJECT = resolve(import.meta.dirname, '../../..');
const STATE = join(PROJECT, '.data', 'phone.json');
const relayUrl = process.env.RELAY_URL ?? 'http://127.0.0.1:4100';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

function load(): Phone {
  if (!existsSync(STATE)) throw new Error('No catalog yet. Run `npm run catalog -- publish` first.');
  return new Phone(JSON.parse(readFileSync(STATE, 'utf8')) as PhoneState, relayUrl);
}
const save = (p: Phone) => writeFileSync(STATE, JSON.stringify(p.state, null, 2));

const DEMO_SUMMARIES = [
  'I’m a regular customer and would welcome offers.',
  'I used to come in often and would like to hear about anything new.',
  'I have previously purchased from Coffee Lab and would like to hear about relevant offers.',
];

async function main() {
  const command = process.argv[2];
  const phone = load();
  const partner = arg('partner') ?? phone.catalog().partners[0]?.id;
  if (!partner) throw new Error('The catalog has no partners.');
  switch (command) {
    case 'lead': {
      const summary = arg('summary');
      if (!summary) throw new Error('Give the lead a --summary.');
      const lead = await phone.sendLead(partner, summary, { campaignId: arg('campaign') ?? null, version: flag('v1') ? 'v1' : 'v2' });
      console.log(`Sealed and sent a ${lead.schema} lead to ${partner} from ${lead.replyTo}.`);
      break;
    }
    case 'demo': {
      // Each fictional customer is a separate phone with its own mailbox.
      for (const summary of DEMO_SUMMARIES) {
        const other = new Phone({ ...phone.state, subscriptions: [] }, relayUrl);
        await other.sendLead(partner, summary);
        phone.state.subscriptions.push(...other.state.subscriptions);
      }
      console.log(`Sent ${DEMO_SUMMARIES.length} fictional leads to ${partner}, each from its own mailbox.`);
      break;
    }
    case 'mailbox': {
      for (const sub of phone.state.subscriptions.filter((s) => s.partnerId === partner)) {
        const single = new Phone({ ...phone.state, subscriptions: [sub] }, relayUrl);
        const box = await single.checkMailbox(partner);
        console.log(`${sub.mailbox}: ${box.receipts.filter((r) => r.valid).length} verified receipt(s), ${box.receipts.filter((r) => !r.valid).length} invalid`);
        for (const r of box.replies) console.log(r.valid ? `  Offer: ${r.reply!.title}: ${r.reply!.body}` : '  A reply that failed verification');
      }
      break;
    }
    case 'unsubscribe': {
      let sent = 0;
      for (const sub of phone.state.subscriptions.filter((s) => s.partnerId === partner)) {
        const single = new Phone({ ...phone.state, subscriptions: [sub] }, relayUrl);
        sent += await single.unsubscribe(partner);
      }
      phone.state.subscriptions = phone.state.subscriptions.filter((s) => s.partnerId !== partner);
      console.log(`Unsubscribed from ${partner}: sent ${sent} sealed deletion request(s).`);
      break;
    }
    default:
      console.log('Usage: npm run phone -- lead|demo|mailbox|unsubscribe --partner ID [--summary TEXT] [--campaign ID] [--v1]');
      process.exitCode = 1;
      return;
  }
  save(phone);
}

try {
  await main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
