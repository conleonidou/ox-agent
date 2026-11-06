import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { isValidLeadReview, leadHash, MAX_LEAD_SUMMARY, type LeadReview } from '@/core/leads';
import { useLifeGraph } from '@/state/life-graph';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DetailHeader,
  Elevated,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Footnote,
  Input,
  Text,
  haptic,
  initial,
  spacing,
  useTheme,
} from '@/ui';

/**
 * Review before subscribing (consent is purpose- and payload-bound, guardrail 10): the recipient,
 * the purpose and the exact text are shown, the text can be edited, and the receipt binds to what
 * is on screen when the user taps Subscribe. It is stored encrypted on this iPhone and sends nothing.
 */
/** A sheet over home, so its surfaces take Dark Mode's elevated set. */
export default function LeadReviewSheet() {
  return (
    <Elevated>
      <LeadReviewContent />
    </Elevated>
  );
}

function LeadReviewContent() {
  const theme = useTheme();
  const router = useRouter();
  const { merchantId } = useLocalSearchParams<{ merchantId: string }>();
  const { entries, mode, leadMatch, subscriptions, subscribe, unsubscribe } = useLifeGraph();
  const entry = entries.find((e) => e.merchant.id === merchantId);
  const match = entry === undefined ? null : leadMatch(entry);
  const current = match === null ? undefined : subscriptions.find((s) => s.merchantId === merchantId && s.recipientId === match.partner.id);
  const [summary, setSummary] = useState(current?.summary ?? match?.suggestedSummary ?? '');
  const [failed, setFailed] = useState(false);

  if (entry === undefined || match === null) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
        <Empty>
          <EmptyHeader>
            <EmptyMedia label="OX" />
            <EmptyTitle>No longer available</EmptyTitle>
            <EmptyDescription>Not enough reliable purchases, or not a partner.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </ScrollView>
    );
  }

  const { partner } = match;
  const review: LeadReview = {
    merchantId: entry.merchant.id,
    recipientId: partner.id,
    recipientName: partner.displayName,
    purpose: partner.purpose,
    summary,
    sample: mode === 'sample',
  };
  const valid = isValidLeadReview(review);
  const unchanged = current !== undefined && current.summary === summary;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <DetailHeader glyph={initial(partner.displayName)} caption={partner.demo ? 'Fictional partner' : undefined} title={`Offers from ${partner.displayName}`}>
        {match.reason}
      </DetailHeader>

      <Card>
        <CardHeader>
          <CardTitle>What you would share</CardTitle>
          <CardDescription>{`To ${partner.displayName} · for ${partner.purpose.toLowerCase()}`}</CardDescription>
        </CardHeader>
        <CardContent>
          <Input
            value={summary}
            onChangeText={setSummary}
            multiline
            maxLength={MAX_LEAD_SUMMARY}
            accessibilityLabel="The exact text you would share"
            style={styles.summary}
          />
          <Footnote>No amounts, dates, purchase counts or identity. You can edit it.</Footnote>
        </CardContent>
      </Card>

      <Alert variant="muted">
        <AlertTitle>Nothing is sent</AlertTitle>
        <AlertDescription>
          Your choice is saved, encrypted, on this iPhone. Delivery isn’t connected, and any future delivery asks you again for the exact text.
        </AlertDescription>
      </Alert>

      {failed ? <Text variant="muted">Couldn’t save. Try again.</Text> : null}

      <View style={styles.actions}>
        <Button
          disabled={!valid || unchanged}
          onPress={() => {
            const ok = subscribe(review, leadHash(review));
            setFailed(!ok);
            if (ok) {
              haptic.commit();
              router.back();
            }
          }}>
          {current !== undefined ? 'Save changes' : 'Subscribe'}
        </Button>
        {current !== undefined ? (
          <Button
            variant="secondary"
            onPress={() => {
              haptic.remove();
              unsubscribe(current.id);
              router.back();
            }}>
            Unsubscribe
          </Button>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8], gap: spacing[5] },
  summary: { minHeight: 96, textAlignVertical: 'top' },
  actions: { gap: spacing[3] },
});
