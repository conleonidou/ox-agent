import { useEffect } from 'react';

import { MemoryScope, useLifeGraph } from '@/state/life-graph';

import { Places } from './index';

/**
 * The fictional Coffee Lab example as its own screen, pushed over home: "‹ Home" or a swipe goes back.
 * It reads and writes only the sample store; screens opened from here carry `memory=sample`.
 */
export default function Example() {
  return (
    <MemoryScope memory="sample">
      <SampleLoader />
      <Places />
    </MemoryScope>
  );
}

function SampleLoader() {
  const { openSample } = useLifeGraph();
  useEffect(() => {
    openSample();
    // Once per visit; reloading the sample keeps what the user deleted in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
