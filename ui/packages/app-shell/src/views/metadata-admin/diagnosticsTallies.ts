// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataDiagnosticsSummary } from '@object-ui/data-objectstack';

/** What the pages read off one diagnostics answer, by metadata type. */
export interface DiagnosticsTallies {
  /** Items with at least one error. */
  byType: Record<string, number>;
  /** Items with warnings and no error: an item with an error is in `byType` only. */
  warnByType: Record<string, number>;
  /** Items counted (`stats.count`). Empty on older servers. */
  countsByType: Record<string, number>;
  /** Locked items (`stats.locked`), types with none left out. */
  lockedByType: Record<string, number>;
  /** The packages that contribute to the type. */
  packagesByType: Record<string, string[]>;
  /** Every package seen across the types, sorted. */
  allPackages: string[];
}

export function diagnosticsTallies(summary: MetadataDiagnosticsSummary): DiagnosticsTallies {
  const byType: Record<string, number> = {};
  const warnByType: Record<string, number> = {};
  for (const e of summary.entries) {
    // With severity `warning` the server answers the error rows and the
    // warning-only rows in one list; the error count stays strict.
    const errors = e.diagnostics?.errors?.length ?? 0;
    const warnings = e.diagnostics?.warnings?.length ?? 0;
    if (errors > 0) byType[e.type] = (byType[e.type] ?? 0) + 1;
    else if (warnings > 0) warnByType[e.type] = (warnByType[e.type] ?? 0) + 1;
  }
  const countsByType: Record<string, number> = {};
  const lockedByType: Record<string, number> = {};
  const packagesByType: Record<string, string[]> = {};
  const all = new Set<string>();
  for (const [type, s] of Object.entries(summary.stats ?? {})) {
    countsByType[type] = s.count;
    if (typeof s.locked === 'number' && s.locked > 0) lockedByType[type] = s.locked;
    packagesByType[type] = s.packages ?? [];
    for (const p of packagesByType[type]) all.add(p);
  }
  return { byType, warnByType, countsByType, lockedByType, packagesByType, allPackages: [...all].sort() };
}
