// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47802 — one package's numbers, read one way by the Studio menu,
 * the All types tiles and the Issues page, so the three say what the package's
 * lists show (`scopeListRows`).
 *
 * A package's number of a type is its own items plus the items its
 * `<base>.custom` pair adds (ADR-0146 D3, "On top, one surface"):
 *  - the server's sweep of a package counts the items that package owns. An
 *    object it only extends is another package's, and counts there;
 *  - an override saved in the pair is served as the base's item, so the base's
 *    sweep counts it and the pair's does not: once, with nothing to take off.
 *
 * The organization customization package is the one exception its list makes
 * too: it lists the platform's extensible objects (`platformObjects.ts`,
 * objectstack#44452), so they are its object count.
 */

import * as React from 'react';
import type { MetadataClient, MetadataDiagnosticsEntry, MetadataDiagnosticsSummary } from '@object-ui/data-objectstack';
import { customizationPackageId } from '@objectstack/spec/browser-safe';
import { useGlobalDiagnostics } from '../metadata-admin/useMetadata.js';
import { diagnosticsTallies, type DiagnosticsTallies } from '../metadata-admin/diagnosticsTallies.js';
import { fetchListedPackageSummaries } from './packageSummaryRead.js';
import { platformObjectCountOf } from './platformObjects.js';

type Stats = NonNullable<MetadataDiagnosticsSummary['stats']>;

/**
 * A base's sweep with its pair's added: counts and locks summed, and the
 * pair's findings after the base's. A type the pair adds to names the base
 * among its packages, so the directory rule lists it there (objectstack#42003:
 * the extension types live in the pair only). A finding both sweeps answer is
 * one item's, an override's, and stays once. `scannedItems` stays the base's:
 * both sweeps visit the same overrides, so their sum would count no real set.
 */
export function sweepWithPairAdditions(
  base: MetadataDiagnosticsSummary,
  pair: MetadataDiagnosticsSummary,
  packageId: string,
): MetadataDiagnosticsSummary {
  const stats: Stats = { ...base.stats };
  for (const [type, added] of Object.entries(pair.stats ?? {})) {
    if (added.count <= 0) continue;
    const own = stats[type];
    stats[type] = {
      count: (own?.count ?? 0) + added.count,
      locked: (own?.locked ?? 0) + (added.locked ?? 0),
      packages: [...new Set([...(own?.packages ?? []), ...(added.packages ?? []), packageId])].sort(),
    };
  }
  const key = (e: { type: string; name: string }) => JSON.stringify([e.type, e.name]);
  const named = new Set(base.entries.map(key));
  const entries = [...base.entries, ...pair.entries.filter((e) => !named.has(key(e)))];
  return { ...base, entries, total: entries.length, stats };
}

/** The organization customization package's sweep, counting the objects its list holds; any other's as it is. */
export function sweepWithPlatformObjects(
  sweep: MetadataDiagnosticsSummary,
  packageId: string | null,
): MetadataDiagnosticsSummary {
  const count = platformObjectCountOf(packageId, 'object');
  if (!packageId || count === 0) return sweep;
  const object = sweep.stats?.object;
  return {
    ...sweep,
    stats: {
      ...sweep.stats,
      object: { ...object, count, packages: [...new Set([...(object?.packages ?? []), packageId])].sort() },
    },
  };
}

/** How many items a sweep's types count together: the Issues page's "items" on a package. */
export function countedItems(countsByType: Readonly<Record<string, number>>): number {
  return Object.values(countsByType).reduce((sum, n) => sum + n, 0);
}

/** What the pair's read came to. `sweep: null` with no error: the base has no pair installed. */
interface PairRead {
  key: string;
  sweep: MetadataDiagnosticsSummary | null;
  error: string | null;
}

export interface PackageDiagnostics extends DiagnosticsTallies {
  /** The package's own sweep is being read. The pair's is not waited for. */
  loading: boolean;
  /** The package's own sweep failed. */
  error: string | null;
  /** Whether what the pair adds is still unknown. */
  pairLoading: boolean;
  /** The pair, or the package list that names it, could not be read: the numbers are the package's own. */
  pairError: string | null;
  summary: MetadataDiagnosticsSummary;
  /**
   * The pair's id for a finding of `summary` that only the pair's sweep named,
   * else `null`. The item opens with that id, as its row in the list does:
   * read as the base's it is not found.
   */
  pairOfEntry: (entry: MetadataDiagnosticsEntry) => string | null;
  /** Reads both sweeps again. */
  reload: () => void;
}

/**
 * {@link useGlobalDiagnostics} for one package and its pair; with no package
 * it is that hook's whole sweep.
 *
 * The pair is swept only when the package list names it (objectstack#43260): a
 * base nobody customized has none, and a sweep scoped to a package that is not
 * installed is a full sweep the server then refuses. The list is asked again
 * on `objectui:packages-changed` (this tab made the pair) and on `reload`.
 *
 * `withPair: false` leaves the pair out and asks nothing of it: Setup's lists,
 * outside a package's area, hold the package's own rows alone.
 */
export function usePackageDiagnostics(
  client: MetadataClient,
  severity: 'error' | 'warning',
  packageId: string | null,
  withPair = true,
): PackageDiagnostics {
  const own = useGlobalDiagnostics(client, severity, packageId ?? undefined);
  const pairId = React.useMemo(() => {
    if (!packageId || !withPair) return null;
    const pair = customizationPackageId(packageId);
    return pair.ok ? pair.value : null;
  }, [packageId, withPair]);
  const key = pairId ? `${severity} ${pairId}` : null;
  const [tick, setTick] = React.useState(0);
  const [pairRead, setPairRead] = React.useState<PairRead | null>(null);
  React.useEffect(() => {
    const changed = () => setTick((n) => n + 1);
    window.addEventListener('objectui:packages-changed', changed);
    return () => window.removeEventListener('objectui:packages-changed', changed);
  }, []);
  React.useEffect(() => {
    if (!pairId || !key) return undefined;
    let cancelled = false;
    fetchListedPackageSummaries()
      .then((listed) => (cancelled || !listed.has(pairId) ? null : client.diagnostics({ severity, packageId: pairId })))
      .then(
        (sweep) => {
          if (!cancelled) setPairRead({ key, sweep, error: null });
        },
        (err: unknown) => {
          if (!cancelled) setPairRead({ key, sweep: null, error: err instanceof Error ? err.message : String(err) });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [client, severity, pairId, key, tick]);

  const pair = key !== null && pairRead?.key === key ? pairRead : null;
  const pairSweep = pair?.sweep ?? null;
  const answered = !own.loading && !own.error;
  const summary = React.useMemo(() => {
    if (!packageId || !answered) return own.summary;
    return sweepWithPlatformObjects(
      pairSweep ? sweepWithPairAdditions(own.summary, pairSweep, packageId) : own.summary,
      packageId,
    );
  }, [own.summary, answered, pairSweep, packageId]);
  // Nothing was added: the hook's own tallies stand, not counted a second time.
  const added = React.useMemo(
    () => (summary === own.summary ? null : diagnosticsTallies(summary)),
    [summary, own.summary],
  );
  const tallies: DiagnosticsTallies = added ?? {
    byType: own.byType,
    warnByType: own.warnByType,
    countsByType: own.countsByType,
    lockedByType: own.lockedByType,
    packagesByType: own.packagesByType,
    allPackages: own.allPackages,
  };
  const pairEntries = React.useMemo(() => new Set(pairSweep?.entries), [pairSweep]);
  const reloadOwn = own.reload;
  return {
    ...tallies,
    loading: own.loading,
    error: own.error,
    pairLoading: key !== null && pair === null,
    pairError: pair?.error ?? null,
    summary,
    pairOfEntry: (entry) => (pairEntries.has(entry) ? pairId : null),
    reload: () => {
      reloadOwn();
      setTick((n) => n + 1);
    },
  };
}
