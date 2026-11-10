import { useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { kindPhrase, type PlaceKind } from '@/core/places/kinds';
import { moreKindChoices } from '@/core/places/understanding';
import { useLifeGraph } from '@/state/life-graph';
import { haptic } from '@/ui';

import { ReplyChip, ReplyRow } from './key-place-replies';

/** "a café" as the person would finish the sentence, or "A café" when it stands alone. */
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Suggested replies to OX's open question about a place (docs/place-kinds-design.md, section 4),
 * in the same style as a key place's. Every answer goes through state's fixed rules, which write the
 * person's bubble and OX's next line; nothing here decides what counts.
 *
 * - Kind: **Yes**, **No, it’s…** and **Not sure**. "No, it’s…" opens the kind chips beside it: the
 *   three likeliest kinds, then "something else", which opens every other kind in its place,
 *   ending with "none of these" (kind `other`). Without a guess ("What kind of place is X?") the
 *   chips show at once, with **Not sure** after them.
 * - Name: the suggested name, the card name, **Skip**, and **Something else**, which hands the
 *   composer over for the one typed answer in this flow (`onNaming`).
 *
 * One haptic per answer, none for opening or closing the chips or the full list.
 */
export function PlaceReplies({ naming, onNaming, onLayout }: { naming: boolean; onNaming: (on: boolean) => void; onLayout?: () => void }) {
  const { openQuestions, answerPlaceKind, answerPlaceName } = useLifeGraph();
  const question = openQuestions.at(-1);
  // The chips are open for one question only, so a new question starts closed.
  const [choosingFor, setChoosingFor] = useState<string | null>(null);
  const choosing = question !== undefined && choosingFor === question.messageId;
  // "Something else" opens the rest of the kinds, also for one question only.
  const [allFor, setAllFor] = useState<string | null>(null);
  const all = question !== undefined && allFor === question.messageId;
  if (question?.about !== 'place') return null;
  const id = question.merchantId;

  if (question.step === 'name') {
    const names = [question.knownAs, question.cardName].filter((n, i, all) => n !== '' && all.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
    return (
      <ReplyRow onLayout={onLayout} id={question.messageId} label={`Replies to OX about the name of ${question.cardName}`}>
        {names.map((name) => (
          <ReplyChip
            key={name}
            text={name}
            onPress={() => {
              haptic.commit();
              onNaming(false);
              answerPlaceName(id, name);
            }}
          />
        ))}
        <ReplyChip
          text="Skip"
          onPress={() => {
            haptic.select();
            onNaming(false);
            answerPlaceName(id, null);
          }}
        />
        <ReplyChip text="Something else" hint="Type the name on the sign" selected={naming} onPress={() => onNaming(!naming)} />
      </ReplyRow>
    );
  }

  const kind = (k: PlaceKind | 'YES') => {
    haptic.commit();
    answerPlaceKind(id, k);
  };
  const notSure = () => {
    haptic.select();
    answerPlaceKind(id, 'NOT_SURE');
  };
  const showAll = () => {
    setAllFor(question.messageId);
    AccessibilityInfo.announceForAccessibility('Showing every kind');
  };
  const kindChips = (lead: (s: string) => string) => [
    ...question.kinds.map((k) => <ReplyChip key={k} text={lead(kindPhrase(k))} onPress={() => kind(k)} />),
    ...(all
      ? [
          ...moreKindChoices(question.asked, question.kinds).map((k) => <ReplyChip key={k} text={lead(kindPhrase(k))} onPress={() => kind(k)} />),
          <ReplyChip key="other" text={lead('none of these')} onPress={() => kind('other')} />,
        ]
      : [<ReplyChip key="more" text={lead('something else')} hint="Shows every other kind" selected={false} onPress={showAll} />]),
  ];

  if (question.asked === null) {
    return (
      <ReplyRow onLayout={onLayout} id={question.messageId} label={`Replies to OX about ${question.cardName}`}>
        {kindChips(capital)}
        <ReplyChip text="Not sure" onPress={notSure} />
      </ReplyRow>
    );
  }

  const toggle = () => {
    const next = !choosing;
    setChoosingFor(next ? question.messageId : null);
    // Closing the choices closes the full list too, so they open short again.
    if (!next) setAllFor(null);
    if (next) AccessibilityInfo.announceForAccessibility('Choose what it is');
  };
  return (
    <ReplyRow onLayout={onLayout} id={`${question.messageId}:${choosing ? 'kinds' : 'answer'}`} label={`Replies to OX about ${question.cardName}`}>
      {choosing ? (
        <>
          <ReplyChip text="No, it’s…" hint="Closes the choices" selected onPress={toggle} />
          {kindChips((s) => s)}
        </>
      ) : (
        <>
          <ReplyChip text="Yes" onPress={() => kind('YES')} />
          <ReplyChip text="No, it’s…" hint="Shows what else it could be" selected={false} onPress={toggle} />
          <ReplyChip text="Not sure" onPress={notSure} />
        </>
      )}
    </ReplyRow>
  );
}
