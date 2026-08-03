import { useEffect, useState } from 'react';
import { api, type RuntimeHealth } from '../api';

export type RuntimeLabel = 'LIVE' | 'LOCAL' | 'FIXTURE';

export interface Runtime {
  label: RuntimeLabel;
  /** Whether generated assets come from providers or from deterministic fixtures. */
  providers: string;
  storage: string;
  spendCap: string;
  retention: string;
  mode: string;
  reachable: boolean;
}

const modeNames: Record<RuntimeHealth['runtime_mode'], string> = {
  demo: 'Demo',
  b2_only: 'B2 only',
  single_provider: 'Single provider',
  full: 'Full',
};

/**
 * Reads the backend runtime disclosure once per mount.
 *
 * The label answers the question a reviewer actually asks: is what I am looking
 * at real provider output (LIVE), real work kept on this machine (LOCAL), or
 * deterministic stand-in data (FIXTURE)? `fixtureData` covers the case where the
 * backend is live but the open project was seeded from a fixture.
 */
export function useRuntime(fixtureData = false): Runtime {
  const [health, setHealth] = useState<RuntimeHealth | null>(null);
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    let active = true;
    api.health()
      .then((result) => { if (active) setHealth(result); })
      .catch(() => { if (active) setUnreachable(true); });
    return () => { active = false; };
  }, []);

  const externalCalls = health ? health.runtime_mode === 'full' || health.runtime_mode === 'single_provider' : false;
  const label: RuntimeLabel = fixtureData || (health !== null && !externalCalls)
    ? 'FIXTURE'
    : health?.storage === 'b2' ? 'LIVE' : 'LOCAL';

  return {
    label,
    providers: externalCalls ? 'External provider calls enabled' : 'Deterministic fixtures, no provider calls',
    storage: health?.storage === 'b2' ? 'Backblaze B2' : 'Local disk',
    spendCap: health ? `${health.max_external_spend_usd.toFixed(2)} USD maximum external spend` : 'Unknown',
    retention: health?.provenance_retention_days !== undefined
      ? `Provenance retained ${health.provenance_retention_days} days`
      : 'Provenance retention not reported',
    mode: health ? modeNames[health.runtime_mode] : unreachable ? 'Backend unreachable' : 'Reading runtime',
    reachable: !unreachable,
  };
}
