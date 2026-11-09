import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import OxModel from '../../modules/ox-model';
import { EVAL_MEMORIES, EVAL_MESSAGES } from '@/eval/cases';
import { MESSAGE_INSTRUCTIONS, MERCHANT_INSTRUCTIONS, PLACE_INSTRUCTIONS, placePrompt } from '@/core/agent';
import { median, passesHighGate, p95, runModelCheck, type ModelCheckResult, type PlaceScore } from '@/eval/model-check';
import { EVAL_PLACES } from '@/eval/places';
import { modelAvailability, modelFor, type ModelBackend } from '@/platform/model';
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Empty, EmptyDescription, EmptyHeader, EmptyTitle, Progress, Text, spacing, useTheme } from '@/ui';

/**
 * Model check (docs/ox-model-design.md, section 10): runs the evaluation set through the built-in
 * model and the OX model with the app's own validation, and shows the measures the pass bar uses.
 * Only in builds made with EXPO_PUBLIC_OX_MODEL_CHECK=1; it reads and stores nothing of the person's.
 */
const ENABLED = process.env.EXPO_PUBLIC_OX_MODEL_CHECK === '1';

type Run = ModelCheckResult & { backend: ModelBackend; firstMillis: number; peakMB: number; sample: string; placeSample: string; firstError: string | null };

/**
 * The built-in model's results are stable across runs (60 of 60 answers, 18 of 30 purchases; see
 * docs/reports/OX-model-trial-report.md), so only the OX model is measured. `?backends=system,ox`
 * measures both again.
 */
const DEFAULT_BACKENDS: readonly ModelBackend[] = ['ox'];
const LABEL: Record<ModelBackend, string> = { system: 'Built-in model', ox: 'OX model' };

const seconds = (millis: number) => `${(millis / 1000).toFixed(2)} s`;
const percent = (part: number, whole: number) => (whole === 0 ? '–' : `${Math.round((part / whole) * 100)}%`);

async function measure(backend: ModelBackend, onProgress: (fraction: number) => void, every: number): Promise<Run> {
  await OxModel.release();
  let peakMB = OxModel.memoryFootprintMB();
  const model = modelFor(backend);
  // The first answer includes loading the model.
  const start = Date.now();
  await model.respond('You are OX.', 'Hello');
  const firstMillis = Date.now() - start;
  const result = await runModelCheck(
    model,
    Date.now,
    (done, total) => {
      peakMB = Math.max(peakMB, OxModel.memoryFootprintMB());
      onProgress(done / total);
    },
    every,
    {
      // Only the OX model reports its tokens; the built-in model's runs show times alone.
      lastRun: async () => (backend === 'ox' ? await OxModel.lastRun() : null),
      memoryMB: () => OxModel.memoryFootprintMB(),
    },
  );
  // One purchase message read directly, so a failure shows its error rather than a fallback.
  let sample: string;
  try {
    sample =
      backend === 'ox'
        ? JSON.stringify(await OxModel.respond(MERCHANT_INSTRUCTIONS, EVAL_MESSAGES[0]!.text, backend))
        : JSON.stringify(await OxModel.proposePurchase(MESSAGE_INSTRUCTIONS, EVAL_MESSAGES[0]!.text, backend));
  } catch (e) {
    sample = `error: ${e instanceof Error ? e.message : String(e)}`;
  }
  // The first place's raw reply, before parsing, so a reply that never parses shows why.
  let placeSample: string;
  try {
    placeSample = JSON.stringify(await OxModel.respond(PLACE_INSTRUCTIONS, placePrompt(EVAL_PLACES[0]!.pack), backend, { think: true }));
  } catch (e) {
    placeSample = `error: ${e instanceof Error ? e.message : String(e)}`;
  }
  // The first error the native call gives, which the app's own path turns into "no proposal". Over
  // the same cases as the run, so a half run (every=2) doesn't read every message again.
  let firstError: string | null = null;
  for (const c of EVAL_MESSAGES.filter((_, i) => i % every === 0)) {
    try {
      if (backend === 'ox') await OxModel.respond(MERCHANT_INSTRUCTIONS, c.text, backend);
      else await OxModel.proposePurchase(MESSAGE_INSTRUCTIONS, c.text, backend);
    } catch (e) {
      firstError = `${c.text} → ${e instanceof Error ? e.message : String(e)}`;
      break;
    }
  }
  return { ...result, backend, firstMillis, peakMB, sample, placeSample, firstError };
}

/** One mode's place measures (docs/place-kinds-design.md, section 8). */
function PlaceLines({ places }: { places: PlaceScore }) {
  const mode = places.think ? 'Places, thinking first' : 'Places, thinking off';
  return (
    <>
      <Text>{`${mode}: ${places.right} of ${places.total} right`}</Text>
      <Text>{`Proposals passing validation: ${places.valid} of ${places.total}`}</Text>
      <Text>{`Proposed as unsure: ${places.unsure} of ${places.total} (${percent(places.unsure, places.total)})`}</Text>
      <Text>{`Wrong high proposals: ${places.wrongHigh} of ${places.high} high (${percent(places.wrongHigh, places.high)}), gate ${passesHighGate(places) ? 'passes' : 'not passed'}`}</Text>
      <Text>{`Names on the sign proposed: ${places.knownAsRight} of ${places.knownAsExpected}`}</Text>
      <Text>{`Time per place: median ${seconds(median(places.millis))}, 95th percentile ${seconds(p95(places.millis))}`}</Text>
      <Text>
        {places.tokens.length === 0
          ? 'Tokens per place: not measured'
          : `Tokens per place: median ${median(places.tokens)}, most ${Math.max(...places.tokens)}; ${places.ceilings} hit the ceiling`}
      </Text>
      <Text>{`Peak app memory: ${Math.round(places.peakMB)} MB`}</Text>
      {Object.entries(places.byKind).map(([kind, k]) => (
        <Text key={kind} variant="muted">{`Expected ${kind}: ${k.right} of ${k.total}`}</Text>
      ))}
      {places.wrongHighTexts.map((t) => (
        <Text key={t} variant="muted">{t}</Text>
      ))}
      {places.failedTexts.map((t, i) => (
        <Text key={`failed-${i}`} variant="muted">{`No valid proposal: ${t}`}</Text>
      ))}
    </>
  );
}

function Result({ run }: { run: Run }) {
  const { answers, messages, places } = run;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{LABEL[run.backend]}</CardTitle>
        <CardDescription>{modelAvailability(run.backend)}</CardDescription>
      </CardHeader>
      <CardContent>
        <Text>{`Answers passing validation: ${answers.passed} of ${answers.total}`}</Text>
        <Text>{`Answers naming another assistant: ${answers.otherIdentity}`}</Text>
        <Text>{`Answers adding a reason for a key place (refused): ${answers.addedReason}`}</Text>
        <Text>{`Purchases read correctly: ${messages.read} of ${messages.expected}`}</Text>
        <Text>{`Messages handled correctly: ${messages.correct} of ${messages.total}`}</Text>
        <Text>{`Wrong purchases accepted: ${messages.wrongAccepted}`}</Text>
        <Text>{`Answer time, 95th percentile: ${seconds(p95(answers.millis))}`}</Text>
        <Text>{`Message time, 95th percentile: ${seconds(p95(messages.millis))}`}</Text>
        <Text>{`First answer, including loading: ${seconds(run.firstMillis)}`}</Text>
        <Text>{`Peak app memory: ${Math.round(run.peakMB)} MB`}</Text>
        <Text variant="muted">{`First message read as: ${run.sample}`}</Text>
        <Text variant="muted">{`First place read as: ${run.placeSample}`}</Text>
        {run.firstError !== null ? <Text variant="muted">{`First error: ${run.firstError}`}</Text> : null}
        {Object.entries(messages.misses).map(([why, n]) => (
          <Text key={why} variant="muted">{`Missed purchases, ${why}: ${n}`}</Text>
        ))}
        {[...answers.identityTexts, ...answers.reasonTexts].map((t) => (
          <Text key={t} variant="muted">{t}</Text>
        ))}
        {places.map((p) => (
          <PlaceLines key={String(p.think)} places={p} />
        ))}
      </CardContent>
    </Card>
  );
}

export default function ModelCheck() {
  const theme = useTheme();
  const [runs, setRuns] = useState<Run[]>([]);
  const [running, setRunning] = useState<{ backend: ModelBackend; fraction: number } | null>(null);
  // oxagent://model-check?run=1 starts the check on opening; every=2 runs every other case only.
  const { run: autorun, backends: named, every: everyParam } = useLocalSearchParams<{ run?: string; backends?: string; every?: string }>();
  const every = Math.max(1, Math.min(10, Number.parseInt(everyParam ?? '1', 10) || 1));
  const questionCount = Math.ceil(EVAL_MEMORIES.reduce((n, m) => n + m.questions.length, 0) / every);
  const messageCount = Math.ceil(EVAL_MESSAGES.length / every);
  const placeCount = Math.ceil(EVAL_PLACES.length / every);
  const backends = named === undefined ? DEFAULT_BACKENDS : named.split(',').filter((b): b is ModelBackend => b === 'system' || b === 'ox');

  const run = async () => {
    setRuns([]);
    for (const backend of backends) {
      setRunning({ backend, fraction: 0 });
      const result = await measure(backend, (fraction) => setRunning({ backend, fraction }), every);
      setRuns((r) => [...r, result]);
    }
    setRunning(null);
  };

  useEffect(() => {
    if (!ENABLED || autorun !== '1') return;
    const timer = setTimeout(() => void run(), 0);
    return () => clearTimeout(timer);
    // Once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!ENABLED) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Not in this build</EmptyTitle>
            <EmptyDescription>Model check is only included in builds made for the OX model trial.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
      <Card>
        <CardHeader>
          <CardTitle>Model check</CardTitle>
          <CardDescription>{`${questionCount} questions over 5 fictional memories and ${messageCount} made-up bank messages and ${placeCount} made-up places (thinking off, then first)${every > 1 ? ` (every ${every === 2 ? 'other' : `${every}th`} one)` : ''}, through the OX model and the app’s own checks.`}</CardDescription>
        </CardHeader>
        <CardContent>
          {running !== null ? (
            <View style={styles.progress}>
              <Text variant="muted">{`${LABEL[running.backend]}: ${Math.round(running.fraction * 100)}%`}</Text>
              <Progress value={running.fraction} label="Model check progress" />
            </View>
          ) : (
            <Button onPress={() => void run()}>Run model check</Button>
          )}
        </CardContent>
      </Card>
      {runs.map((r) => (
        <Result key={r.backend} run={r} />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5], gap: spacing[4] },
  progress: { gap: spacing[2] },
});
