// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package list for a page that needs no manifest whole (objectstack#42688,
 * #43261). It asks `GET /api/v1/packages/summary`
 * (`ListPackageSummariesResponseSchema`), whose rows carry
 * `manifest.{id,name,scope,namespace,version,type,dependencies}`, the row's
 * `source`, `status` and `enabled`, the server's `writable`, `disableable` and
 * `uninstallable` and, on a package that restricts its types,
 * `admittedTypes`, or on a syncable one `syncedTypes`, instead of the full list, which carries every manifest
 * whole. Three shapes of one read:
 *
 *  - {@link fetchPackageSummaries}: the packages offered to an author, the
 *    kernel ones left out, as `fetchPackages` answers them;
 *  - {@link fetchListedPackageSummaries}: every listed package by id, the
 *    kernel ones included. Whether an id is installed, what an open package
 *    is, and what a base's pair or version is are asked of it;
 *  - {@link fetchUnloadedPackageSummaries}: the packages the server stores and
 *    has not loaded, which the other two leave out (objectstack#46686).
 *
 * A page that needs a `description` or a manifest whole reads
 * `fetchListedPackageManifests` (`packages-io.ts`), whose docblock names each.
 * Setup → Installed Apps draws its list from the same door
 * (`metadata-admin/packageListRead.ts`, objectstack#44850).
 *
 * ## Never the list from before a write
 *
 * Nothing is held here. Callers that ask while a request is on the wire share
 * it (`readPackageSummaryPayload`), so a Studio page's several readers send
 * one. A read asked after an answer is a new request, and one asked after a
 * package write is too: every package write drops the pending request
 * (`forgetPackageListReads`, `packages-io.ts`). `cache: 'no-cache'` makes the
 * browser confirm its stored answer on every request, by the server's `ETag`:
 * an unchanged list is answered `304` with no body. The validator is the hash
 * of the answer the server would send now, so a package written elsewhere
 * moves it too.
 */

import {
  parseListedPackageManifests,
  parsePackages,
  readPackageSummaryPayload,
  type ListedPackageSummary,
  type PkgEntry,
} from './packages-io.js';
import { parseUnloadedPackages, type UnloadedPackage } from './packageNotLoaded.js';

/** Rejects with the server's sentence, or `HTTP <status>` when the answer carries none. */
export async function fetchPackageSummaries(): Promise<PkgEntry[]> {
  return parsePackages(await readPackageSummaryPayload());
}

/** Every listed package by id, off the request {@link fetchPackageSummaries} shares; rejects as it does. */
export async function fetchListedPackageSummaries(): Promise<ReadonlyMap<string, ListedPackageSummary>> {
  return parseListedPackageManifests(await readPackageSummaryPayload());
}

/** The packages that wait for a restart, or were refused, by id, off the same request; rejects as the two above. */
export async function fetchUnloadedPackageSummaries(): Promise<ReadonlyMap<string, UnloadedPackage>> {
  return parseUnloadedPackages(await readPackageSummaryPayload());
}
