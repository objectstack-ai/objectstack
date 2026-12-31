// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A package the server stores and has not loaded (objectstack#46686).
 * `POST /packages/publish` stores a package and the server loads it at its
 * next start, so until then both package lists serve it with the status
 * `installing`; one the server refused to load at its last start is served as
 * `error`. Neither is in use: no object, page or draft of it can be read.
 *
 * One place reads the two statuses, for Setup's Installed Apps page and for
 * Studio.
 */

/** `waiting`: loaded at the next start. `refused`: the server refused it at its last start. */
export type PackageNotLoaded = 'waiting' | 'refused';

/** Whether a row of either package list is of a package the server has not loaded, and why; `null` for a loaded one. */
export function packageNotLoaded(row: { status?: unknown }): PackageNotLoaded | null {
  if (row.status === 'installing') return 'waiting';
  return row.status === 'error' ? 'refused' : null;
}

/** One package the server stores and has not loaded, as a page that cannot open it names it. */
export interface UnloadedPackage {
  id: string;
  name: string;
  notLoaded: PackageNotLoaded;
}

/** The not loaded packages of a package-list answer by id: the rows the loaded readers of `packages-io.ts` leave out. */
export function parseUnloadedPackages(payload: unknown): ReadonlyMap<string, UnloadedPackage> {
  const root = (payload as { data?: unknown })?.data ?? payload;
  const raw = Array.isArray(root) ? root : ((root as { packages?: unknown[] })?.packages ?? []);
  const out = new Map<string, UnloadedPackage>();
  for (const row of raw as Array<{ status?: unknown; manifest?: { id?: unknown; name?: unknown } } | null>) {
    const notLoaded = row && packageNotLoaded(row);
    const { id, name } = row?.manifest ?? {};
    if (!notLoaded || typeof id !== 'string' || !id) continue;
    out.set(id, { id, name: typeof name === 'string' && name.trim() ? name : id, notLoaded });
  }
  return out;
}
