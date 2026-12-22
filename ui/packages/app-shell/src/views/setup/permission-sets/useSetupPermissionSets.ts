// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets: the reads the list and the set page draw from,
 * made once for the page and refreshed in place after a write (ui/AGENTS.md
 * #8: refresh data, never remount).
 *
 *  - permission sets: `GET /meta/permission?include=usage` — the positions
 *    granting each set in force and the distinct people it reaches, counted by
 *    the server (`permissionSetsModel.ts`);
 *  - positions: `GET /meta/position?include=grants`, for their labels, sources
 *    and head counts on the usage tab. A refused read leaves the list empty:
 *    the usage tab then names the positions by name alone;
 *  - packages: `GET /api/v1/packages/summary`, for an app's name and whether
 *    this caller may write a package (`null` when refused: nothing is writable);
 *  - capabilities: `GET /meta/capability`, the system functions the platform
 *    and the installed apps declare. A declaration bound to a package
 *    (`_packageId`) is the app's own gate, which the anchor guard excuses
 *    exactly as the server's `declared-capability-context.ts` does.
 */

import * as React from 'react';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { fetchPackageSummaries } from '../../studio-design/packageSummaryRead.js';
import type { PackageFacts, ServedPosition } from '../positions/positionsModel.js';
import type { ServedPermissionSetUsage } from './permissionSetsModel.js';

/** One capability as `GET /meta/capability` serves it. */
export interface ServedCapability {
  name: string;
  label?: unknown;
  description?: unknown;
  _packageId?: unknown;
  [key: string]: unknown;
}

export interface SetupPermissionSetsData {
  loading: boolean;
  error: string | null;
  sets: ServedPermissionSetUsage[];
  positions: ServedPosition[];
  positionsByName: ReadonlyMap<string, ServedPosition>;
  packages: ReadonlyMap<string, PackageFacts> | null;
  capabilities: ServedCapability[];
  /** The capability names an installed app declared (the guard's excusal input). */
  declaredCapabilities: readonly string[];
  refresh: () => Promise<void>;
}

function sentenceOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err ?? '');
}

function listOf<T>(settled: PromiseSettledResult<unknown>): T[] {
  return settled.status === 'fulfilled' && Array.isArray(settled.value) ? (settled.value as T[]) : [];
}

export function useSetupPermissionSets(): SetupPermissionSetsData {
  const client = useMetadataClient();
  const [state, setState] = React.useState<
    Omit<SetupPermissionSetsData, 'refresh' | 'positionsByName' | 'declaredCapabilities'>
  >({ loading: true, error: null, sets: [], positions: [], packages: null, capabilities: [] });
  const generation = React.useRef(0);

  const load = React.useCallback(async () => {
    const mine = ++generation.current;
    const [sets, positions, packages, capabilities] = await Promise.allSettled([
      client.list<ServedPermissionSetUsage>('permission', { include: 'usage' }),
      client.list<ServedPosition>('position', { include: 'grants' }),
      fetchPackageSummaries(),
      client.list<ServedCapability>('capability'),
    ]);
    if (mine !== generation.current) return;
    setState({
      loading: false,
      error: sets.status === 'rejected' ? sentenceOf(sets.reason) : null,
      sets: listOf<ServedPermissionSetUsage>(sets),
      positions: listOf<ServedPosition>(positions),
      packages:
        packages.status === 'fulfilled'
          ? new Map(packages.value.map((p) => [p.id, { id: p.id, name: p.name, writable: p.writable }]))
          : null,
      capabilities: listOf<ServedCapability>(capabilities).filter((cap) => cap && typeof cap.name === 'string'),
    });
  }, [client]);

  React.useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const positionsByName = React.useMemo(() => new Map(state.positions.map((p) => [p.name, p])), [state.positions]);
  const declaredCapabilities = React.useMemo(
    () =>
      state.capabilities
        .filter((cap) => typeof cap._packageId === 'string' && cap._packageId !== '')
        .map((cap) => cap.name),
    [state.capabilities],
  );

  return { ...state, positionsByName, declaredCapabilities, refresh: load };
}
