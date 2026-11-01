/** Local merchant subscriptions, ported from the Kotlin LeadConsentTest, plus deletion propagation. */
import { nodeSqlite } from '../../test/node-sqlite';
import { leadHash, type LeadReview } from '../core/leads';
import { DeterministicPrivacyGate, deny, type PrivacyGate } from '../core/privacy';
import { fixedClock } from '../core/time';
import { LeadConsentRepository, type SummaryCipher } from './leads';
import { openLifeGraph } from './schema';

const NOW = Date.parse('2026-11-01T10:00:00Z');

/** Reversible test cipher that, like AES-GCM, refuses a changed binding. */
const cipher: SummaryCipher = {
  encrypt: (text, binding) => new TextEncoder().encode(`${binding}|${[...text].reverse().join('')}`),
  decrypt: (bytes, binding) => {
    const [bound, body] = new TextDecoder().decode(bytes).split(/\|(.*)/s);
    if (bound !== binding) throw new Error('binding mismatch');
    return [...(body ?? '')].reverse().join('');
  },
};

const review = (summary = 'I have previously purchased from Coffee Lab and would like to hear about relevant offers.'): LeadReview => ({
  merchantId: 'merchant',
  recipientId: 'partner',
  recipientName: 'Coffee Lab',
  purpose: 'Relevant coffee offers',
  summary,
  sample: true,
});

function setup(gate: PrivacyGate = new DeterministicPrivacyGate(fixedClock(NOW))) {
  const sql = openLifeGraph(nodeSqlite());
  let n = 0;
  return { sql, repo: new LeadConsentRepository(sql, cipher, fixedClock(NOW), gate, () => `id-${n++}`) };
}

describe('LeadConsentRepository', () => {
  it('is idempotent; an edited review replaces the grant and withdrawal scrubs the summary', () => {
    const { sql, repo } = setup();
    const first = repo.optIn(review(), leadHash(review()));
    expect(repo.optIn(review(), leadHash(review()))).toEqual(first);
    expect(first).toMatchObject({ summary: review().summary, revokedAtMillis: null, sample: true });

    const edited = review('Coffee Lab regular, happy to hear about offers.');
    const second = repo.optIn(edited, leadHash(edited));
    expect(second.id).not.toBe(first.id);
    const old = sql.get<{ ciphertext: Uint8Array; revokedAt: string | null }>('SELECT ciphertext, revokedAt FROM lead_consents WHERE id = ?', first.id)!;
    expect(old.ciphertext.length).toBe(0);
    expect(old.revokedAt).not.toBeNull();
    expect(repo.active('merchant', 'partner')?.id).toBe(second.id);

    repo.withdraw(second.id);
    repo.withdraw(second.id);
    expect(repo.consents().every((c) => c.summary === '' && c.revokedAtMillis !== null)).toBe(true);

    // A withdrawn grant is never silently reactivated: opting in again makes a new receipt.
    const fresh = repo.optIn(edited, leadHash(edited));
    expect(fresh.id).not.toBe(second.id);
    expect(repo.optIn(edited, leadHash(edited))).toEqual(fresh);
  });

  it('audits decisions without payloads, digests or receipt IDs', () => {
    const { sql, repo } = setup();
    const secret = review('Secret summary text 12345');
    const consent = repo.optIn(secret, leadHash(secret));
    repo.withdraw(consent.id);
    const audit = sql.all<Record<string, string | null>>('SELECT * FROM egress_audit ORDER BY rowid');
    expect(audit.map((r) => [r.purpose, r.destinationClass, r.payloadClass, r.decision, r.reasonCode])).toEqual([
      ['LOCAL_PREVIEW', 'LOCAL_ONLY', 'REVIEWED_SUMMARY', 'ALLOW', 'LOCAL_ONLY_PROCESSING'],
      ['LOCAL_PREVIEW', 'LOCAL_ONLY', 'REVIEWED_SUMMARY', 'DENY', 'CONSENT_WITHDRAWN'],
    ]);
    const text = JSON.stringify(audit);
    for (const leaked of ['Secret summary', leadHash(secret), consent.id]) expect(text).not.toContain(leaked);
  });

  it('rejects a changed review and detects tampered metadata', () => {
    const { sql, repo } = setup();
    expect(() => repo.optIn(review('Edited after review'), leadHash(review()))).toThrow('Review changed');
    expect(repo.consents()).toEqual([]);
    repo.optIn(review(), leadHash(review()));
    sql.run("UPDATE lead_consents SET recipientName = 'Someone else'");
    expect(() => repo.consents()).toThrow();
  });

  it('rolls back when the gate denies or the decision cannot be audited', () => {
    const denying = setup({ evaluate: () => deny('PROTOCOL_NOT_ENABLED') });
    expect(() => denying.repo.optIn(review(), leadHash(review()))).toThrow('denied');
    expect(denying.repo.consents()).toEqual([]);
    // As in Kotlin, the whole opt-in transaction rolls back, its audit row included.
    expect(denying.sql.all('SELECT reasonCode FROM egress_audit')).toEqual([]);

    const broken = setup();
    broken.sql.run('DROP TABLE egress_audit');
    expect(() => broken.repo.optIn(review(), leadHash(review()))).toThrow();
    expect(broken.sql.all('SELECT id FROM lead_consents')).toEqual([]);
  });

  it('withdraws subscriptions whose merchant no longer matches (deletion propagates)', () => {
    const { repo } = setup();
    repo.optIn(review(), leadHash(review()));
    expect(repo.withdrawUnmatched(new Set(['merchant|partner']))).toBe(0);
    expect(repo.withdrawUnmatched(new Set())).toBe(1);
    expect(repo.active('merchant', 'partner')).toBeNull();
  });
});
