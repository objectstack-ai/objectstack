// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45730] THE METADATA SERVICE FOLLOWS THE PACKAGE REGISTRY'S UNINSTALL.
 *
 * An app the server booted with reaches two holders: the package registry
 * (`SchemaRegistry`, through the engine's `registerApp`) and this service,
 * which `MetadataPlugin` registers the artifact's items into, each stamped
 * with its package (`_packageId`). An app installed on the running server
 * reaches the registry alone. Every uninstall door (the protocol's
 * `deletePackage`, the packages domain's own fallback, the install-local
 * door) withdraws the app from the registry (`uninstallPackage`), and the
 * registry tells each holder of state keyed by package id outside it through
 * `onPackageUninstalled`, so all doors are covered at once and none per door.
 * This service was not one of those holders: after the uninstall it kept the
 * booted app's registrations, and the read by name and the list served the
 * app's own items until a restart, where the installed app answered 404.
 *
 * So the manager subscribes to that notice, and the notice withdraws the
 * package's items from the manager's in-memory registry, for every type, by
 * the membership the package-wide verbs use
 * (`MetadataManager.unregisterPackage`). In memory only, on this node only:
 *
 *  - ⛔ No loader is asked to delete. A stored row is the uninstall door's to
 *    remove (`deletePackage` deletes the package's rows before it withdraws the
 *    package), and a stored row bound to no package is never the package's:
 *    it keeps its slot and answers again once the package's item is gone.
 *    `unregisterPackage` is not used for that reason: for a type not stored
 *    per `(package, name)` its storage half deletes every row of the name.
 *  - The registry announces the uninstall on the node it ran on, so each node
 *    withdraws its own copy when its own registry is told, and no removal is
 *    fanned out to peers.
 *
 * Synchronous, inside the registry verb that announced it, so every door
 * answers after the withdrawal.
 *
 * The subscription is made at the first registration of an item that names a
 * package (resolved where it is used, AGENTS.md "Startup registry reads",
 * cure 1): the package registry is handed to the manager as a reader
 * (`handOverEndpointPackageRegistry`), and may not be up when the manager is
 * built. A registry not up yet is asked again at the next such registration.
 */

/** The package registry's uninstall notice, as this module reads it. Structural, so this package needs no engine. */
export interface PackageUninstallNotices {
  onPackageUninstalled(listener: (packageId: string) => void): () => void;
}

/** `registry` when it offers the uninstall notice, else `undefined`. */
export function packageUninstallNoticesOf(registry: unknown): PackageUninstallNotices | undefined {
  return typeof (registry as Partial<PackageUninstallNotices> | null | undefined)?.onPackageUninstalled === 'function'
    ? (registry as PackageUninstallNotices)
    : undefined;
}

/** One item of the package a withdrawal takes: the store keys of `name` in `type`'s store. */
export interface PackageWithdrawal {
  type: string;
  name: string;
  keys: string[];
}

/**
 * The items of `packageId` in `registry` (type → key → item): each key
 * `isMember` accepts, grouped by type and stored name, in store order. Read
 * whole before the caller removes anything, so no store is changed while it
 * is walked.
 */
export function packageWithdrawals(
  registry: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
  isMember: (type: string, key: string, item: unknown) => boolean,
  nameOf: (key: string) => string,
): PackageWithdrawal[] {
  const out = new Map<string, PackageWithdrawal>();
  for (const [type, store] of registry) {
    for (const [key, item] of store) {
      if (!isMember(type, key, item)) continue;
      const name = nameOf(key);
      const at = `${type}\u0000${name}`;
      const entry = out.get(at);
      if (entry) entry.keys.push(key);
      else out.set(at, { type, name, keys: [key] });
    }
  }
  return [...out.values()];
}
