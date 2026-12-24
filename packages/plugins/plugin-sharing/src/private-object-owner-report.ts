// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The load finding of a private object whose records have no owner the platform
 * can read (`isPrivateObjectWithoutReadableOwner`, `@objectstack/spec/data`).
 *
 * A save and a publish refuse such an object
 * (`security-private-no-readable-owner`, `@objectstack/lint`). One already
 * stored or installed is loaded (ADR-0087: writes stay gated; reads diagnose,
 * never drop), and this names it once per boot, at `warn`, with what to change.
 *
 * Judged at `kernel:bootstrapped`, where every boot-time registration is
 * final. An object installed later is named by the next boot. An instrument
 * only: it changes no answer and refuses nothing.
 */

import { isPrivateObjectWithoutReadableOwner, privateObjectOwnerWayOut } from '@objectstack/spec/data';

/** The engine slice the report reads. */
export interface PrivateObjectOwnerReportEngine {
  readonly registry?: { getAllObjects?(): readonly unknown[] } | undefined;
}

/** The report's log. */
export interface PrivateObjectOwnerReportLog {
  warn?: (message: string, meta?: Record<string, unknown>) => void;
}

/**
 * Name, once, every registered object the predicate answers for. Returns their
 * names, sorted.
 */
export function reportPrivateObjectsWithoutReadableOwner(
  engine: PrivateObjectOwnerReportEngine | undefined,
  log?: PrivateObjectOwnerReportLog,
): string[] {
  const wayOut = new Map<string, string>();
  for (const schema of engine?.registry?.getAllObjects?.() ?? []) {
    if (!isPrivateObjectWithoutReadableOwner(schema)) continue;
    const name = (schema as { name?: unknown }).name;
    if (typeof name === 'string' && name !== '') wayOut.set(name, privateObjectOwnerWayOut(schema));
  }
  const objects = [...wayOut.keys()].sort();
  if (objects.length > 0) {
    const quoted = (names: readonly string[]) => names.map((o) => `'${o}'`).join(', ');
    const fixes = [...new Set(objects.map((o) => wayOut.get(o)!))].map((fix) => ({
      fix,
      names: objects.filter((o) => wayOut.get(o) === fix),
    }));
    log?.warn?.(
      'SharingServicePlugin: loaded as stored although a save or publish refuses it ' +
        `(security-private-no-readable-owner): ${quoted(objects)}. A private object needs an owner the platform can ` +
        "read, and a record of these has none (the owning unit of a record, ownership: 'business_unit', is not one " +
        `yet). ${fixes.map(({ fix, names }) => (fixes.length > 1 ? `For ${quoted(names)}: ${fix}.` : `${fix}.`)).join(' ')} ` +
        'The next publish is refused until then.',
      { objects },
    );
  }
  return objects;
}
