// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where an item of a list comes from, in the words the App Studio list uses
 * (objectstack#37918, the maintainer's decision 7 on epic objectstack#37424):
 * 系统自带 / 已修改 / 新建 — system-shipped, modified, new.
 *
 * Read from three facts, and only those:
 *
 *  - the row's customization mark (`customizationMarks.ts`), from the base's
 *    served customization read: a served override is "customized", any other
 *    item of the base's `.custom` pair is "added" (ADR-0146 D3);
 *  - whether the row's package is one the author can write (objectstack#38150,
 *    the ruling on objectstack#38061): the listed package's `writable` verdict,
 *    the server's own ({@link useWritablePackageIds}). An item of such a
 *    package was made here, so it reads "new" whatever its provenance says;
 *  - the row's provenance (`classifyProvenance` in `ResourceListPage`): a row
 *    authored at runtime, or in a customization package, is `runtime`.
 *
 * A served override is served under the BASE's id, so its provenance reads
 * `artifact`; the mark is what says it was modified. An item of a package
 * authored in Studio is served under that package's id, so its provenance
 * reads `artifact` too; the package's verdict is what says it is new. That is
 * why the Studio list's source filter cannot read the provenance alone: its
 * two narrowings — "modified and new", "system-shipped" — are
 * {@link studioListSource}'s two values, written to the list's address as the
 * existing `source` values (`metadataListState.ts`, unchanged), and the
 * detail's ‹ › order reads the same function (`useListOrderedNames.ts`), so
 * the two cannot disagree.
 *
 * Setup's list is not this: it reads the provenance as served, and neither
 * the mark nor the package's verdict.
 */

import * as React from 'react';
import type { CustomizationMarkKind } from '../studio-design/customizationMarks.js';
import { fetchListedPackageSummaries } from '../studio-design/packageSummaryRead.js';

/** What the Studio list's Source column says of a row. */
export type StudioSourceKind = 'system' | 'modified' | 'new';

/**
 * The kind of a row: its mark first, then its package's verdict, then its
 * provenance. `inWritablePackage` is required, never defaulted: a caller that
 * left it out would read an authored package's item as system-shipped while
 * the caller beside it read "new".
 */
export function studioSourceKind(
  provenance: 'artifact' | 'runtime',
  mark: CustomizationMarkKind | null,
  inWritablePackage: boolean,
): StudioSourceKind {
  if (mark === 'customized') return 'modified';
  if (mark === 'added') return 'new';
  if (inWritablePackage) return 'new';
  return provenance === 'runtime' ? 'new' : 'system';
}

/**
 * The row's value for the list state's source filter in the Studio list:
 * `artifact` is "system-shipped", `runtime` is "modified and new".
 */
export function studioListSource(kind: StudioSourceKind): 'artifact' | 'runtime' {
  return kind === 'system' ? 'artifact' : 'runtime';
}

/** The i18n key each kind's badge is drawn with. */
export const STUDIO_SOURCE_KEY: Readonly<Record<StudioSourceKind, string>> = Object.freeze({
  system: 'engine.list.source.system',
  modified: 'engine.list.source.modified',
  new: 'engine.list.source.new',
});

/**
 * The packages the author can write, as the Studio list holds them:
 *
 *  - `off`: the list is not Studio's, and nothing was asked;
 *  - `loading`: the package list has not answered yet;
 *  - `read`: the ids whose listed verdict is `writable`;
 *  - `failed`: the package list could not be read.
 *
 * Only `read` names a package. In every other state no row is in a writable
 * package, and a row reads as its mark and its provenance say.
 */
export type WritablePackageIds =
  | { status: 'off' }
  | { status: 'loading' }
  | { status: 'read'; ids: ReadonlySet<string> }
  | { status: 'failed' };

const OFF: WritablePackageIds = Object.freeze({ status: 'off' });
const LOADING: WritablePackageIds = Object.freeze({ status: 'loading' });
const FAILED: WritablePackageIds = Object.freeze({ status: 'failed' });

/**
 * The ids of the listed packages the author can write, read once per mount
 * while `enabled`. The verdict is the package list's own `writable`, which
 * the server computes per read (`packages-io.ts`), and the request is the one
 * the other readers of that list share.
 *
 * A failed read is not reported here: the Studio surface reports its package
 * list once, and the list page still draws, each row read from its mark and
 * its provenance.
 */
export function useWritablePackageIds(enabled: boolean): WritablePackageIds {
  const [answer, setAnswer] = React.useState<WritablePackageIds | null>(null);
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchListedPackageSummaries().then(
      (manifests) => {
        if (cancelled) return;
        const ids = new Set<string>();
        for (const listed of manifests.values()) if (listed.writable) ids.add(listed.id);
        setAnswer({ status: 'read', ids });
      },
      () => {
        if (!cancelled) setAnswer(FAILED);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  if (!enabled) return OFF;
  return answer ?? LOADING;
}

/** Whether a served item belongs to a package the author can write. */
export function isWritablePackageItem(item: Record<string, unknown>, writable: WritablePackageIds): boolean {
  if (writable.status !== 'read') return false;
  const packageId = item._packageId;
  return typeof packageId === 'string' && writable.ids.has(packageId);
}
