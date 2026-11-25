import type { ReactNode } from 'react';
import { useData } from '../state/data';
import { Icon, type IconName } from '../ui/icons';
import { OBLIGATION_TEXT } from '../lib/obligations';

/** FR-27: phone → relay → your devices, what you see and never see, and your obligations. */
export function PrivacyExplainer({ onClose }: { onClose: () => void }) {
  const { partner } = useData();
  const name = partner?.displayName ?? 'your business';
  const section = (icon: IconName, title: string, body: ReactNode) => (
    <section className="explain">
      <h3>
        <Icon name={icon} />
        {title}
      </h3>
      {body}
    </section>
  );
  return (
    <>
      <div className="modal-head">
        <div className="stack-sm">
          <h2 id="privacy-title">How privacy works</h2>
          <p className="small muted">What you see, what you don’t, and why.</p>
        </div>
        <button type="button" className="icon-btn plain" aria-label="Close" data-autofocus onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="modal-body" tabIndex={0} role="region" aria-labelledby="privacy-title">
        <div className="flow" role="group" aria-label="How a lead travels">
          <div className="flow-node">
            <Icon name="phone" />
            <strong>Customer’s iPhone</strong>Approves and locks the lead
          </div>
          <div className="flow-arrow" aria-hidden="true">
            <Icon name="arrow-r" />
          </div>
          <div className="flow-node">
            <Icon name="server" />
            <strong>OX (EU servers)</strong>Passes it on, can’t read it
          </div>
          <div className="flow-arrow" aria-hidden="true">
            <Icon name="arrow-r" />
          </div>
          <div className="flow-node">
            <Icon name="laptop" />
            <strong>Your portal</strong>Unlocked with your passphrase
          </div>
        </div>
        {section(
          'inbox',
          'A lead is one approved message',
          <p>
            The OX app notices, privately on the customer’s iPhone, that they are a regular of yours. When they subscribe to you, it can suggest a short message, such as “I’m a regular customer and would welcome offers.” They
            read it, can edit it, and send it only if they choose. Subscribing alone sends you nothing.
          </p>,
        )}
        {section(
          'eye-off',
          'What you see, and what you never see',
          <>
            <p>You see the message, an anonymous mailbox you can reply to, the campaign it came from (if any) and when it was sent.</p>
            <ul>
              <li>No name, email, phone or device ID.</li>
              <li>No amounts, purchases, visit dates, visit counts or locations.</li>
              <li>Each anonymous mailbox belongs to one customer’s subscription to you only, so nobody can link it to other businesses.</li>
            </ul>
          </>,
        )}
        {section(
          'lock',
          'Only your devices can read leads',
          <p>
            Each lead is locked on the customer’s phone so that only your inbox key can open it. OX passes it on without being able to read it, and deletes its copy once you receive it, or after 30 days at most. The portal keeps
            leads and your key locked with your passphrase. That’s why you unlock the inbox in your browser: there is no readable copy on any server.
          </p>,
        )}
        {section('receipt', 'Confirming receipt', <p>When you confirm receipt, the customer’s app shows “Received by {name}”. Until then it shows “Sent”. OX never claims more than it can prove.</p>)}
        {section(
          'target',
          'Campaigns run on customers’ phones',
          <p>
            You build rules from ready-made blocks. After OX approves them, they reach customers’ phones with OX app updates, and each phone checks them privately. You never learn who matched, or how many. A match only lets OX
            suggest a lead. If the customer sends it, the lead names the campaign, which tells you only that they met its rule. That’s why number ranges must be wide enough not to reveal an exact count or date.
          </p>,
        )}
        {section('send', 'Offers wait for the customer', <p>Only the customer can read your offer. Their app collects it when they open OX, within 30 days, so there’s no “delivered” or “read”. You won’t learn whether it was opened.</p>)}
        {section('trash', 'Unsubscribing means deleting', <p>When a customer unsubscribes, you receive a deletion request. You must delete what you hold for them within one month and confirm it in the portal; the portal does most of the work.</p>)}
        {section(
          'shield',
          'Your obligations',
          <ul>
            {Object.values(OBLIGATION_TEXT).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>,
        )}
      </div>
    </>
  );
}
