// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the reads both pages draw from, made once for the page
 * and refreshed in place after a write (ui/AGENTS.md #8: refresh data, never
 * remount).
 *
 *  - positions: `GET /meta/position?include=grants` — the served holder count
 *    and granted sets (see `positionsModel.ts`);
 *  - permission sets: `GET /meta/permission?include=usage`, for their labels,
 *    packages and the one-line summary of each, and what an adjusted set grants
 *    in force, which the notice before a grant is judged by;
 *  - packages: `GET /api/v1/packages/summary`, for an app's name and whether
 *    this caller may write a package. A refused read leaves it `null`: every
 *    item in a package is then read as an app's, never as writable;
 *  - the everyone anchor's suggestions: `GET /security/suggested-bindings`,
 *    asked only of a caller who may author (the door answers 403 to anyone
 *    else). A refusal is kept with its sentence, so the page says why the
 *    suggestions are not shown — a walled host that declares the acceptance
 *    in configuration refuses the door, naming its option.
 */

import * as React from 'react';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { fetchPackageSummaries } from '../../studio-design/packageSummaryRead.js';
import { listSuggestedBindings, type SuggestedBinding } from '../../../services/suggestedBindingsApi.js';
import type { PackageFacts, ServedPermissionSet, ServedPosition } from './positionsModel.js';

export type SuggestionsRead =
  | { state: 'idle' }
  | { state: 'read'; rows: SuggestedBinding[] }
  | { state: 'refused'; sentence: string };

export interface SetupPositionsData {
  loading: boolean;
  error: string | null;
  positions: ServedPosition[];
  sets: ServedPermissionSet[];
  setsByName: ReadonlyMap<string, ServedPermissionSet>;
  packages: ReadonlyMap<string, PackageFacts> | null;
  suggestions: SuggestionsRead;
  /** Re-read everything, in place: the page keeps its state while it does. */
  refresh: () => Promise<void>;
}

function sentenceOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err ?? '');
}

export function useSetupPositions(opts: { canWrite: boolean }): SetupPositionsData {
  const client = useMetadataClient();
  const { canWrite } = opts;
  const [state, setState] = React.useState<Omit<SetupPositionsData, 'refresh' | 'setsByName'>>({
    loading: true,
    error: null,
    positions: [],
    sets: [],
    packages: null,
    suggestions: { state: 'idle' },
  });
  const generation = React.useRef(0);

  const load = React.useCallback(async () => {
    const mine = ++generation.current;
    const [positions, sets, packages, suggestions] = await Promise.allSettled([
      client.list<ServedPosition>('position', { include: 'grants' }),
      client.list<ServedPermissionSet>('permission', { include: 'usage' }),
      fetchPackageSummaries(),
      canWrite ? listSuggestedBindings() : Promise.resolve(null),
    ]);
    if (mine !== generation.current) return;
    setState({
      loading: false,
      error: positions.status === 'rejected' ? sentenceOf(positions.reason) : null,
      positions: positions.status === 'fulfilled' && Array.isArray(positions.value) ? positions.value : [],
      sets: sets.status === 'fulfilled' && Array.isArray(sets.value) ? sets.value : [],
      packages:
        packages.status === 'fulfilled'
          ? new Map(packages.value.map((p) => [p.id, { id: p.id, name: p.name, writable: p.writable }]))
          : null,
      suggestions:
        suggestions.status === 'rejected'
          ? { state: 'refused', sentence: sentenceOf(suggestions.reason) }
          : suggestions.value
            ? { state: 'read', rows: suggestions.value }
            : { state: 'idle' },
    });
  }, [client, canWrite]);

  React.useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const setsByName = React.useMemo(() => new Map(state.sets.map((s) => [s.name, s])), [state.sets]);

  return { ...state, setsByName, refresh: load };
}
