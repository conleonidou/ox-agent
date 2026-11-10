import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { visitStage, type VisitStage } from '@/core/setup';
import { OxLocation, type VisitStatus } from '@/platform/visits';
import { useLifeGraph } from '@/state/life-graph';
import { haptic } from '@/ui';

/**
 * Turning visit recording on, shared by the visit sheet and the guided setup's visits page
 * (docs/visits-design.md 5.1, docs/welcome-setup-design.md 4.4). A tap on Continue asks iOS for
 * When In Use and then Always as needed; recording starts as soon as iOS reports Always and Precise
 * Location, whenever that is (after a prompt, or back from Settings).
 */
export function useVisitRecording(): {
  status: VisitStatus;
  stage: VisitStage;
  /** Shows the iOS requests still needed, then starts recording once they're granted. */
  turnOn(): Promise<void>;
  /** Stops recording; recorded visits stay. Ask first where the person might not expect it. */
  turnOff(): void;
  /** Reads the permission again (and reloads memory). */
  refresh(): void;
} {
  const { reload } = useLifeGraph();
  const [status, setStatus] = useState<VisitStatus>(() => OxLocation.status());
  const wantsOn = useRef(false);
  const refresh = useCallback(() => {
    const now = OxLocation.status();
    if (wantsOn.current && now.authorization === 'always' && now.precise && !now.enabled) {
      wantsOn.current = false;
      OxLocation.start();
      haptic.commit();
      setStatus({ ...now, enabled: true });
    } else {
      setStatus(now);
    }
    reload();
  }, [reload]);

  // Back from Settings: read the permission again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const turnOn = useCallback(async () => {
    wantsOn.current = true;
    let authorization = OxLocation.status().authorization;
    if (authorization === 'notDetermined') authorization = await OxLocation.requestWhenInUse();
    if (authorization === 'whenInUse') await OxLocation.requestAlways();
    refresh();
  }, [refresh]);

  const turnOff = useCallback(() => {
    wantsOn.current = false;
    OxLocation.stop();
    refresh();
  }, [refresh]);

  return { status, stage: visitStage(status), turnOn, turnOff, refresh };
}
