// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45058, ADR-0150 D1/D2/D4, ADR-0146 D2] Which runtime-authored hooks the
 * engine plugin's re-sync binds (`ObjectQLPlugin.resyncAuthoredHooks`: at
 * `kernel:ready`, on a hook's save or delete, and on `metadata:reloaded`).
 *
 * A hook is `(package, name)`: two packages with no claim on each other each
 * keep their hook of one name, and each runs on its own. The plugin used to
 * key the set by the bare name, so of two saved hooks one was left, and a
 * saved hook whose name another package ships was dropped as if it changed
 * that one. The rule here is the one the metadata reads serve by, so a hook
 * that is served is a hook that runs:
 *
 *  - one entry per `(package, name)`; the stored row over the metadata
 *    service's copy of it;
 *  - under a name a code package ships, a saved hook is bound only when it is
 *    its package's OWN item (`isOwnPackageItem`, the verdict the save door,
 *    the reads and the registry slot ask). The shipping package's own row, its
 *    customization pair's, a co-owner's of its namespace, one of a package that
 *    declares no namespace and one with no package are not: AppPlugin binds the
 *    shipped hook, and a second bind would run it twice per event;
 *  - a hook with no package runs only where no package's hook of the name was
 *    read: the reads serve the packages' and not it (ADR-0150 D4).
 */

import { appAutomationOwnerOf } from '@objectstack/core';
import { isOwnPackageItem } from '@objectstack/metadata-protocol';

/** The provenance sentinel of a rehydrated row no package holds. */
const NO_PACKAGE_SENTINEL = 'sys_metadata';

/** The hooks each source answered; `null` for a source that could not be read. */
export interface AuthoredHookSources {
  /** `metadataService.loadMany('hook')`. */
  service: readonly any[] | null;
  /** The active `sys_metadata` rows, each stamped with the owner read off its row. */
  stored: readonly any[] | null;
}

export interface AuthoredHookSelection {
  /** The hooks to bind: the service's in the order read, then the stored ones. */
  bindable: any[];
  /** The hooks dropped because a code package's hook of the name runs in their place. */
  artifactSkipped: number;
}

/**
 * The package a hook belongs to: the owner stamped off its row, where it has
 * one (never the body's `_packageId`, a value its author wrote); else the
 * stamp the metadata service's loader put on it. `undefined` for none.
 */
function hookPackageOf(hook: any): string | undefined {
  const owner = appAutomationOwnerOf(hook);
  const packageId = owner === undefined ? hook._packageId : owner.packageId;
  return typeof packageId === 'string' && packageId !== '' && packageId !== NO_PACKAGE_SENTINEL ? packageId : undefined;
}

/**
 * The runtime-authored hooks to bind, of what the sources answered.
 * `isShipped` answers whether an installed code package ships a hook of a name.
 */
export function selectAuthoredHooks(
  engine: unknown,
  sources: AuthoredHookSources,
  isShipped: (name: string) => boolean,
): AuthoredHookSelection {
  const byIdentity = new Map<string, { hook: any; name: string; packageId: string | undefined }>();
  const heldByPackage = new Set<string>();
  for (const hook of [...(sources.service ?? []), ...(sources.stored ?? [])]) {
    if (!hook || typeof hook.name !== 'string') continue;
    const packageId = hookPackageOf(hook);
    if (packageId !== undefined) heldByPackage.add(hook.name);
    byIdentity.set(JSON.stringify([packageId ?? null, hook.name]), { hook, name: hook.name, packageId });
  }
  const bindable: any[] = [];
  let artifactSkipped = 0;
  for (const { hook, name, packageId } of byIdentity.values()) {
    if (isShipped(name)) {
      if (!isOwnPackageItem(engine, 'hook', name, packageId, hook)) {
        artifactSkipped += 1;
        continue;
      }
    } else if (packageId === undefined && heldByPackage.has(name)) {
      continue;
    }
    bindable.push(hook);
  }
  return { bindable, artifactSkipped };
}
