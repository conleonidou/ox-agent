import { useRef, useState, type FormEvent } from 'react';
import { displayRedemptionCode, normaliseRedemptionCode } from '@ox-portal/portal-core';
import { api, errorMessage } from '../lib/api';
import { fmtDate, fmtDayWords, fmtTime } from '../lib/format';
import type { CodeResult, CodeStatus } from '../lib/types';
import { useData } from '../state/data';
import { BusyButton, FieldError, Note, PageHead, usePageTitle } from '../ui/common';
import { Icon, type IconName } from '../ui/icons';

type Tone = 'ok' | 'warn' | 'alert';
const VIEW: Record<CodeStatus, { tone: Tone; icon: IconName; title: string }> = {
  VALID: { tone: 'ok', icon: 'check', title: 'Valid · not used yet' },
  REDEEMED: { tone: 'ok', icon: 'check', title: 'Marked as used' },
  ALREADY_USED: { tone: 'warn', icon: 'alert', title: 'Already used' },
  EXPIRED: { tone: 'warn', icon: 'clock', title: 'Expired' },
  WITHDRAWN: { tone: 'warn', icon: 'x', title: 'Withdrawn' },
  UNKNOWN: { tone: 'alert', icon: 'x', title: 'Not recognised' },
};

function detail(r: CodeResult): string {
  const o = r.offer;
  switch (r.status) {
    case 'VALID':
      return o ? `“${o.title}”, valid until ${fmtDayWords(o.expiresAt)}. Mark it as used when you give the customer their offer.` : 'Mark it as used when you give the customer their offer.';
    case 'REDEEMED':
      return o ? `Give the customer “${o.title}”. The code can’t be used again.` : 'The code can’t be used again.';
    case 'ALREADY_USED':
      return r.redeemedAt ? `Used on ${fmtDate(r.redeemedAt)} at ${fmtTime(r.redeemedAt)}${r.redeemedBy ? ` by ${r.redeemedBy}` : ''}${o ? ` (“${o.title}”)` : ''}. Each code works once.` : 'Each code works once.';
    case 'EXPIRED':
      return o ? `“${o.title}” ended on ${fmtDayWords(o.expiresAt)}.` : 'This offer has ended.';
    case 'WITHDRAWN':
      return o ? `You withdrew “${o.title}”, so its code can’t be used.` : 'This offer was withdrawn, so its code can’t be used.';
    case 'UNKNOWN':
      return 'Check it for typing mistakes and try again. Codes from customers who asked to be forgotten are no longer recognised, and codes from other businesses never are.';
  }
}

/**
 * Check a code at the counter (redesign item 5): one big field, works one-handed, ignores case,
 * spaces and dashes. The answer is colour, icon and words together; "Mark as used" only when valid.
 */
export function CheckCode() {
  usePageTitle('Check a code');
  const data = useData();
  const [code, setCode] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CodeResult | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'check' | 'redeem'>(null);
  const input = useRef<HTMLInputElement>(null);
  const resultH = useRef<HTMLHeadingElement>(null);
  const redeemBtn = useRef<HTMLButtonElement>(null);

  const check = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setError(null);
    const n = normaliseRedemptionCode(code);
    if (!code.trim()) {
      setFieldError('Type the code the customer shows you.');
      input.current?.focus();
      return;
    }
    if (!n) {
      setFieldError('That doesn’t look like a code. Codes are letters and numbers, like CL-7K2Q-9M3X.');
      setResult(null);
      input.current?.focus();
      return;
    }
    setFieldError(null);
    setBusy('check');
    try {
      const r = await api<CodeResult>('POST', '/api/redemptions/check', { code: n });
      setResult(r);
      setChecked(displayRedemptionCode(n));
      requestAnimationFrame(() => (r.status === 'VALID' ? redeemBtn.current : resultH.current)?.focus());
    } catch (err) {
      setResult(null);
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const redeem = async () => {
    if (!checked || busy) return;
    setBusy('redeem');
    setError(null);
    try {
      const r = await api<CodeResult>('POST', '/api/redemptions/redeem', { code: checked });
      setResult(r);
      if (r.status === 'REDEEMED') void data.reload('replies', 'stats');
      requestAnimationFrame(() => resultH.current?.focus());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const again = () => {
    setCode('');
    setResult(null);
    setChecked(null);
    setError(null);
    input.current?.focus();
  };

  const v = result ? VIEW[result.status] : null;

  return (
    <div className="counter-page">
      <PageHead title="Check a code" sub="Type the code the customer shows you in their OX app." back={{ to: '/offers', label: 'Offers' }} />
      <form className="card card-pad stack" noValidate onSubmit={(e) => void check(e)}>
        <div className="field">
          <label htmlFor="code-input">Code</label>
          <input
            ref={input}
            id="code-input"
            className="input input-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              if (result) {
                setResult(null);
                setChecked(null);
              }
            }}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            enterKeyHint="search"
            placeholder="CL-7K2Q-9M3X"
            maxLength={40}
            aria-invalid={fieldError ? 'true' : 'false'}
            aria-describedby="code-hint code-err"
          />
          <span className="hint" id="code-hint">
            Capitals, spaces and dashes don’t matter.
          </span>
          <FieldError id="code-err" message={fieldError} />
        </div>
        <BusyButton type="submit" className="btn btn-primary btn-xl btn-block" busy={busy === 'check'} busyLabel="Checking…">
          <Icon name="search" />
          Check
        </BusyButton>
      </form>

      {error ? (
        <div className="mt-16">
          <Note icon="alert" alert role="alert">
            {error}
          </Note>
        </div>
      ) : null}

      <div aria-live="polite" className="mt-16">
        {result && v ? (
          <section className={`code-result ${v.tone}`} aria-labelledby="code-result-h" data-testid="code-result" data-status={result.status}>
            <span className="code-result-ic" aria-hidden="true">
              <Icon name={v.icon} size="lg" />
            </span>
            <div className="grow stack-sm">
              <h2 id="code-result-h" tabIndex={-1} ref={resultH}>
                {v.title}
              </h2>
              <p className="mono small">{checked}</p>
              <p>{detail(result)}</p>
              {result.status === 'REDEEMED' && result.repeat ? <p className="small">It was already marked as used by you a moment ago; nothing changed.</p> : null}
              <div className="row mt-8 code-actions">
                {result.status === 'VALID' ? (
                  <BusyButton ref={redeemBtn} type="button" className="btn btn-primary btn-xl" busy={busy === 'redeem'} busyLabel="Marking…" onClick={() => void redeem()}>
                    <Icon name="check" />
                    Mark as used
                  </BusyButton>
                ) : null}
                <button type="button" className={result.status === 'VALID' ? 'btn btn-ghost btn-lg' : 'btn btn-secondary btn-lg'} onClick={again}>
                  Check another code
                </button>
              </div>
            </div>
          </section>
        ) : null}
      </div>
      <p className="xs muted mt-16">The portal never stores the codes themselves, only a scrambled copy, and checking one tells you nothing about who the customer is.</p>
    </div>
  );
}
