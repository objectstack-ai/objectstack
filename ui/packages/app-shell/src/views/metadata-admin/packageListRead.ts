// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What Setup → Installed Apps reads of the installed packages, and when
 * (objectstack#44850).
 *
 *  - The LIST: `GET /api/v1/packages/summary`
 *    (`ListPackageSummariesResponseSchema`, `@objectstack/spec/api`). It carries
 *    every member the page's rows, Source filter, badges, module grouping and
 *    update marks draw, and no manifest whole: the full list
 *    (`GET /api/v1/packages`) is megabytes on an environment with a large app,
 *    and grows with every app installed. ⛔ This page never reads the full list.
 *  - ONE package's manifest whole: `GET /api/v1/packages/:id`, when its detail
 *    sheet opens. The sheet's Description and its View info form draw it, and
 *    a refused package's reason (`errorMessage`, objectstack#46686);
 *    everything else on the sheet is on the list's row.
 *
 * A member the list comes to need is added to the summary's declaration first.
 */

import * as React from 'react';
import { PACKAGES_API, packagesApiJson } from './packageActions.js';
import type { PackageManifestRow } from './PackagesPage.js';

export const PACKAGE_SUMMARY_API = `${PACKAGES_API}/summary`;

/**
 * The list's rows as served. `cache: 'no-cache'`: the browser confirms its
 * stored answer by the server's `ETag` on every read, so a reload whose list
 * has not changed moves no body, and a read after a write is never answered
 * with the list from before it. Rejects as {@link packagesApiJson} does.
 */
export async function readPackageListRows<Row>(): Promise<Row[]> {
  const data = await packagesApiJson<{ packages?: Row[] } | null>(PACKAGE_SUMMARY_API, { cache: 'no-cache' });
  return Array.isArray(data?.packages) ? data.packages : [];
}

/** One package's manifest as the detail sheet holds it: on the wire, read, or refused with the server's sentence. */
export type PackageManifestRead =
  | { state: 'reading'; manifest: null }
  | { state: 'read'; manifest: PackageManifestRow; errorMessage?: string }
  | { state: 'failed'; manifest: null; message: string | null };

const READING: PackageManifestRead = { state: 'reading', manifest: null };

/**
 * The manifest of package `id`, read when `open` turns true and again when the
 * list serves another `version` of it. `reread` asks once more, for a read that
 * failed. An answer that lands after the sheet moved on to another package, or
 * closed, is dropped.
 */
export function usePackageManifest(
  id: string | undefined,
  version: string | undefined,
  open: boolean,
): { read: PackageManifestRead; reread: () => void } {
  const [held, setHeld] = React.useState<{ id: string; read: PackageManifestRead } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!open || id === undefined) return;
    let current = true;
    setHeld({ id, read: READING });
    packagesApiJson<{ manifest?: PackageManifestRow; errorMessage?: string } | null>(`${PACKAGES_API}/${encodeURIComponent(id)}`).then(
      (row) => {
        if (!current) return;
        const manifest = row?.manifest;
        setHeld({
          id,
          read: manifest
            ? { state: 'read', manifest, errorMessage: row.errorMessage }
            : { state: 'failed', manifest: null, message: null },
        });
      },
      (err: unknown) => {
        if (!current) return;
        const message = err instanceof Error && err.message ? err.message : null;
        setHeld({ id, read: { state: 'failed', manifest: null, message } });
      },
    );
    return () => {
      current = false;
    };
  }, [open, id, version, attempt]);
  return {
    read: held !== null && held.id === id ? held.read : READING,
    reread: React.useCallback(() => setAttempt((n) => n + 1), []),
  };
}
