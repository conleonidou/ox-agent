import { createContext, use, useMemo, useState, type ReactNode } from 'react';

import { openDeviceLifeGraph } from '@/data/expo-sqlite';
import { IntelligenceRepository, type IntelligenceEntry } from '@/data/repositories';
import { loadCoffeeLabSample } from '@/data/sample';
import type { Sql } from '@/data/sql';

/**
 * Which memory the app is showing. The Coffee Lab sample lives in its own database file, so viewing
 * or loading it never imports into, or deletes from, personal memory.
 */
export type MemoryMode = 'personal' | 'sample';

const PERSONAL_DB = 'personal-life-graph.db';
const SAMPLE_DB = 'coffee-lab-sample.db';

type Snapshot = { entries: IntelligenceEntry[]; error: string | null };

type LifeGraph = Snapshot & {
  mode: MemoryMode;
  exploreSample(): void;
  showPersonal(): void;
  retry(): void;
};

const LifeGraphContext = createContext<LifeGraph | null>(null);

/** One connection per store for the app's lifetime, opened on first use. */
const stores = new Map<MemoryMode, Sql>();

function store(which: MemoryMode): Sql {
  let sql = stores.get(which);
  if (sql === undefined) {
    sql = openDeviceLifeGraph(which === 'sample' ? SAMPLE_DB : PERSONAL_DB);
    stores.set(which, sql);
  }
  return sql;
}

export function LifeGraphProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<MemoryMode>('personal');
  const [revision, setRevision] = useState(0);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const snapshot = useMemo<Snapshot>(() => {
    try {
      return { entries: new IntelligenceRepository(store(mode)).snapshot(), error: null };
    } catch {
      return { entries: [], error: 'Local memory could not be read on this iPhone.' };
    }
    // `revision` re-reads after writes and retries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, revision]);

  const value = useMemo<LifeGraph>(
    () => ({
      ...snapshot,
      error: (mode === 'sample' ? sampleError : null) ?? snapshot.error,
      mode,
      exploreSample: () => {
        try {
          loadCoffeeLabSample(store('sample'));
          setSampleError(null);
        } catch {
          setSampleError('The Coffee Lab sample could not be loaded.');
        }
        setMode('sample');
        setRevision((r) => r + 1);
      },
      showPersonal: () => setMode('personal'),
      retry: () => setRevision((r) => r + 1),
    }),
    [snapshot, mode, sampleError],
  );

  return <LifeGraphContext value={value}>{children}</LifeGraphContext>;
}

export function useLifeGraph(): LifeGraph {
  const value = use(LifeGraphContext);
  if (value === null) throw new Error('useLifeGraph must be used inside LifeGraphProvider');
  return value;
}
