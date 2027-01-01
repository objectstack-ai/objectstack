/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** What the rule reads of the target object's definition: where its codes are declared. */
export interface SoleFitTarget {
  fields?: Record<string, { type?: string; unique?: unknown }>;
  indexes?: unknown;
}

/** How a picker's own candidate is read: the name it is shown under, and the row it stands for. */
export interface SoleFitReader<T> {
  name: (candidate: T) => unknown;
  row: (candidate: T) => Record<string, unknown> | undefined;
}

/**
 * The target's codes, each with the scope it is unique in: a field declared
 * `unique`, an autonumber, or the one field of a unique index (how `sys_user`
 * declares its `email`).
 */
function codeScopes(target: SoleFitTarget): Map<string, unknown> {
  const codes = new Map<string, unknown>();
  for (const [name, f] of Object.entries(target.fields ?? {})) {
    if (f?.type === 'autonumber' ? f.unique !== false : !!f?.unique) codes.set(name, f.unique);
  }
  const indexes = Array.isArray(target.indexes) ? target.indexes : [];
  for (const index of indexes as Array<{ fields?: unknown; unique?: unknown } | null>) {
    if (!index?.unique || !Array.isArray(index.fields) || index.fields.length !== 1) continue;
    const name = String(index.fields[0]);
    if (!codes.has(name) || codes.get(name) === 'company') codes.set(name, index.unique);
  }
  return codes;
}

/**
 * The one candidate an Enter may take without an arrow key, or `undefined`
 * where the user has to look (objectstack#46778). The lookup's list and the
 * people picker both ask it.
 *
 * That is the only record the answer holds, or the only one that has the typed
 * text as its whole name or code, whatever its case. An answer that says there
 * are more records than it holds settles neither, since a second fit can be on
 * the next page: there only a code spelled exactly as typed takes a record, and
 * not one that is unique within a company only. Where the target's definition
 * could not be read, its codes are unknown, so only a single record is taken.
 */
export function soleFit<T>(
  text: string,
  candidates: readonly T[],
  read: SoleFitReader<T>,
  target: SoleFitTarget | null | undefined,
  wholeAnswer: boolean,
): T | undefined {
  if (wholeAnswer && candidates.length === 1) return candidates[0];
  if (!target?.fields) return undefined;
  const typed = text.trim();
  const codes = codeScopes(target);
  const reads = (v: unknown) => v != null && String(v).trim().toLowerCase() === typed.toLowerCase();
  const fits = candidates.filter(
    (c) => reads(read.name(c)) || [...codes.keys()].some((code) => reads(read.row(c)?.[code])),
  );
  if (fits.length !== 1 || wholeAnswer) return fits.length === 1 ? fits[0] : undefined;
  return [...codes].some(([code, scope]) => scope !== 'company' && String(read.row(fits[0])?.[code] ?? '') === typed)
    ? fits[0]
    : undefined;
}
