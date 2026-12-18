// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3, design §6.2 row 8] The bodies the `everyone` anchor's
 * baseline judgment reads for a set a customer ADJUSTED.
 *
 * `SecurityPlugin#everyoneBaseline` judges each baseline set's high-privilege
 * bits on the body it ships: the bootstrap catalog or a platform baseline
 * contribution. A platform set is never adjustable (ADR-0168 D5 row 2). The
 * one app set that reaches the baseline — the stack's `isDefault` set handed
 * to the plugin as `fallbackPermissionSet` — ships no body there, so its
 * judgment would never see a cell its app pair's `permission_extension`
 * added. This reads, from the security catalog (the one composition point),
 * the composed body of every baseline name the catalog answers with an
 * adjustment, and only those: an unadjusted set is judged exactly as before.
 *
 * `null` for a name means its adjustment could not be read; the baseline then
 * withholds the set (fail closed), never judges the app's body in its place.
 *
 * Also here, beside it: the catalog's composed entries by name that Setup's
 * permission-set list describes ({@link permissionSetHoldersByName}).
 */

import { securityCatalogReaderOf, type SecurityCatalogEntry } from '@objectstack/core';

/** Composed body by baseline name; `null` when the catalog could not answer for it. */
export type AdjustedBaselineBodies = ReadonlyMap<string, Readonly<Record<string, unknown>> | null>;

export async function readAdjustedBaselineBodies(ql: unknown, names: readonly string[]): Promise<AdjustedBaselineBodies> {
  const out = new Map<string, Readonly<Record<string, unknown>> | null>();
  const reader = securityCatalogReaderOf(ql);
  if (!reader) return out;
  for (const name of names) {
    try {
      const entry = await reader.resolve('permission', name);
      if (entry?.adjustment) out.set(name, entry.definition as Readonly<Record<string, unknown>>);
    } catch {
      out.set(name, null);
    }
  }
  return out;
}

/**
 * [ADR-0168 D3.3 scope 5] The catalog's composed entries of each name, every
 * holder of it — what Setup's permission-set list describes beside the app's
 * original. Read through the catalog's `list`, the composition point.
 */
export async function permissionSetHoldersByName(ql: unknown, names: readonly string[]): Promise<Map<string, SecurityCatalogEntry[]>> {
  const out = new Map<string, SecurityCatalogEntry[]>();
  const reader = securityCatalogReaderOf(ql);
  if (!reader || names.length === 0) return out;
  const wanted = new Set(names);
  for (const entry of await reader.list('permission')) {
    if (!entry || !wanted.has(entry.name)) continue;
    out.set(entry.name, [...(out.get(entry.name) ?? []), entry]);
  }
  return out;
}
