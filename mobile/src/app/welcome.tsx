import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';

import {
  BottomBar,
  CardStack,
  Page,
  PageDots,
  PagedScreen,
  Pages,
  PageTitle,
  TopBar,
  TopCapsule,
  usePager,
} from '@/components/pages';
import { ChangeStack, PrivacyStack, RoutinesStack, StepsStack } from '@/components/welcome-stacks';
import { useLifeGraph } from '@/state/life-graph';
import { Button } from '@/ui';

/**
 * The welcome before first use (docs/welcome-setup-design.md, section 3, decisions W1–W4): four
 * pages, each one title and one grey line over a card stack, then Set Up OX. Skip on every page
 * closes it and leaves home with its Set up OX card (W2). Nothing is asked of iOS here: location and
 * notifications are asked for only on their own setup page (W7; HIG Privacy: "Avoid requesting
 * permission at launch unless your app can't function without it").
 *
 * With `tour=1` (How OX works, at the end of home) it shows pages 1 to 3 without the setup, and
 * closes with Done (HIG Onboarding: "keep it easy to find in help, account, or settings").
 */
type WelcomePage = { title: string; line: string; stack: ReactNode };

export default function Welcome() {
  const router = useRouter();
  const { tour } = useLocalSearchParams<{ tour?: string }>();
  const isTour = tour === '1';
  const { setup, finishWelcome } = useLifeGraph();

  const pages: WelcomePage[] = [
    { title: 'OX learns your routines', line: 'From the places you pay at with Apple Pay.', stack: <RoutinesStack /> },
    { title: 'It tells you when one changes', line: 'Ask OX about any of your places, any time.', stack: <ChangeStack /> },
    {
      title: 'It stays on this iPhone',
      line: 'No account, and no OX server. Your purchases and places are kept here.',
      stack: <PrivacyStack />,
    },
  ];
  if (!isTour) {
    pages.push({
      title: 'Two steps to start',
      line: 'About two minutes. OX checks each one works.',
      stack: <StepsStack applePay={setup?.applePay.state ?? 'notYet'} visits={setup?.visits.state ?? 'notYet'} />,
    });
  }

  const pager = usePager(pages.length);
  const last = pager.index === pages.length - 1;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const skip = () => {
    if (!isTour) finishWelcome();
    close();
  };
  const primary = () => {
    if (!last) return pager.goTo(pager.index + 1);
    if (isTour) return close();
    // Set Up OX: the welcome never shows again, and the guided setup takes its place.
    finishWelcome();
    router.replace('/setup');
  };

  return (
    <PagedScreen>
      <TopBar
        onBack={pager.index > 0 ? () => pager.goTo(pager.index - 1) : undefined}
        trailing={
          isTour ? (
            <TopCapsule label="Close" onPress={close} />
          ) : (
            <TopCapsule label="Skip" onPress={skip} hint="Closes the welcome; you can set up OX from home" />
          )
        }
      />
      <Pages pager={pager} swipeable>
        {pages.map((page, i) => (
          <Page key={page.title} width={pager.width} current={i === pager.index} centered>
            <CardStack active={i === pager.index}>{page.stack}</CardStack>
            <PageTitle title={page.title} line={page.line} current={i === pager.index} centered />
          </Page>
        ))}
      </Pages>
      <BottomBar>
        <PageDots index={pager.index} count={pages.length} onChange={pager.goTo} />
        <Button onPress={primary} accessibilityHint={last && !isTour ? 'Opens the guided setup' : undefined}>
          {last ? (isTour ? 'Done' : 'Set Up OX') : 'Continue'}
        </Button>
      </BottomBar>
    </PagedScreen>
  );
}
