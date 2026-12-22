// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `fetchPackageSummaries()`: the package list for a surface that shows a
 * package's name or its read-only posture and reads nothing else of it
 * (objectstack#42688). It asks `GET /api/v1/packages/summary`
 * (`ListPackageSummariesResponseSchema`), whose rows carry
 * `manifest.{id,name,scope,namespace}` and `writable`, instead of the full
 * list, which carries every manifest whole.
 *
 * The rows are read by {@link parsePackages}, so an entry is the one
 * `fetchPackages` answers for the same package, with one member left out:
 * `admittedTypes` is served by the full list alone. A surface that offers a
 * package for a create by type reads `fetchPackages`.
 *
 * ## Never the list from before a write
 *
 * Every call sends its own request, and nothing is held or shared here: a
 * read asked after a package write is a request sent after it, so no write
 * has to forget anything. `cache: 'no-cache'` makes the browser confirm its
 * stored answer on every request, by the server's `ETag`: an unchanged list
 * is answered `304` with no body. The validator is the hash of the answer the
 * server would send now, so a package written elsewhere moves it too.
 * ⛔ Do not share a pending request between callers without also dropping it in
 * `forgetPackageListReads` (`packages-io.ts`), which every package write calls.
 */

import { createAuthenticatedFetch } from '@object-ui/auth';
import { readEnvelopeFailureText } from '../../utils/apiErrorEnvelope.js';
import { parsePackages, type PkgEntry } from './packages-io.js';

/** Rejects with the server's sentence, or `HTTP <status>` when the answer carries none. */
export async function fetchPackageSummaries(): Promise<PkgEntry[]> {
  const res = await createAuthenticatedFetch()('/api/v1/packages/summary', {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    cache: 'no-cache',
  });
  if (!res.ok) {
    const payload: unknown = await res.json().catch(() => null);
    throw new Error(readEnvelopeFailureText(payload) ?? `HTTP ${res.status}`);
  }
  return parsePackages(await res.json());
}
