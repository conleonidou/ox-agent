import type { ReactNode } from 'react';
import { useData } from '../state/data';
import { Icon, type IconName } from '../ui/icons';
import { OBLIGATION_TEXT } from '../lib/obligations';

/** FR-27: phone → OX → your portal, what you see and never see, and your obligations. */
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
        <div className="flow" role="group" aria-label="How a customer’s message travels">
          <div className="flow-node">
            <Icon name="phone" />
            <strong>Customer’s iPhone</strong>Approves and locks the message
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
            <strong>Your portal</strong>Unlocked with your passkey
          </div>
        </div>
        {section(
          'inbox',
          'A customer chooses to say hello',
          <p>
            The OX app notices, privately on the customer’s iPhone, that they are a regular of yours. When they subscribe to you, it can suggest a short message, such as “I’m a regular customer and would welcome offers.” They
            read it, can edit it, and send it only if they choose. Subscribing alone sends you nothing.
          </p>,
        )}
        {section(
          'eye-off',
          'What you see, and what you never see',
          <>
            <p>You see the message, an anonymous reply address for sending offers, the campaign it came from (if any) and when it was sent.</p>
            <ul>
              <li>No name, email, phone or device ID.</li>
              <li>No amounts, purchases, visit dates, visit counts or locations.</li>
              <li>Each reply address belongs to one customer’s subscription to you only, so nobody can link it to other businesses.</li>
            </ul>
          </>,
        )}
        {section(
          'lock',
          'Only your team can read messages',
          <p>
            Each message is locked on the customer’s phone so that only your business can open it. OX passes it on without being able to read it, and deletes its copy once the portal receives it, or after 30 days at most. Your
            team unlocks the inbox in their own browser with their passkey; there is no readable copy on any server.
          </p>,
        )}
        {section('receipt', 'Confirming receipt', <p>When a message reaches your unlocked inbox, the portal confirms receipt (automatically, unless you switched that off), and the customer’s app shows “Received by {name}”. Until then it shows “Sent”.</p>)}
        {section(
          'target',
          'Campaigns run on customers’ phones',
          <p>
            You start from ready-made campaigns. After OX approves them, they reach customers’ phones with OX updates, and each phone checks them privately. You never learn who was invited, or how many. If an invited customer
            writes to you, their message names the campaign, which tells you only that they fit it. That’s why number ranges must be wide enough not to reveal an exact count or date.
          </p>,
        )}
        {section('send', 'Offers wait for the customer', <p>Only the customer can read your offer. Their app collects it when they open OX, within 30 days, so there’s no “delivered” or “read”. Each offer carries a personal code: when it’s checked at your counter, you see “Used”, and nothing else about the customer.</p>)}
        {section('trash', 'Unsubscribing means deleting', <p>When a customer unsubscribes, you receive a deletion request. Everything you hold for them must be deleted within one month. The portal does it automatically the next time anyone unlocks the inbox; you only delete copies made outside the portal.</p>)}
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
