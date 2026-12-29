// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package closure the object picker offers inside (objectstack#28240).
 *
 * A package may reference only the objects inside its closure: its own, its
 * declared dependencies' (transitively) and the platform's. The publish gate
 * judges every write against that closure, so an object outside it is refused
 * only after the author has built on it. The picker therefore asks the SAME
 * functions the gate runs:
 *
 *  - `packageDependencyClosure` (`@objectstack/metadata-core`) — the dependency
 *    walk, here over the manifests `GET /api/v1/packages` serves (the server
 *    walks the registry that list is read from). An App's customization
 *    package also reaches the packages the App brings, as it does at the gate;
 *  - `narrowObjectsToPackageClosure` (`@objectstack/lint`) — which objects that closure admits, over
 *    the `_packageId` / `isSystem` the object list serves;
 *  - `fieldTargetsOutsideClosure` (same) — which of them a field may not
 *    point at.
 *
 * ⛔ No rule is restated here. If one disagrees with the gate, the fix is in
 * its own module, where both callers get it.
 *
 * ## The target of a field, in a package that can declare nothing
 *
 * objectstack#46631, #46731 — a package the platform keeps fixed (the served
 * verdicts, `isPlatformFixedPackage`) can never declare a dependency, so the
 * gate does not judge the target of its fields, and there a field may point at
 * every object. `fieldTargetsOutsideClosure` holds that exception; this module
 * only says which package it is. Any other name in that package, a view's
 * object say, is judged and stays narrowed.
 *
 * ## The package a field is written into
 *
 * objectstack#46731 — a field added on an installed app's object page is
 * written into that app's customization package, whose dependencies judge it.
 * The page names that package here ({@link FieldTargetPackageContext}); without
 * it the picker judged by the app, which can declare nothing.
 *
 * ## When nothing is narrowed
 *
 * No package is being edited, the package list cannot be read, or the walk
 * answers no closure (the package is not listed). Then every object is offered,
 * as before, and the server judges the pick — the gate's own failure
 * direction: an unreadable declaration narrows nothing.
 *
 * Both modules are imported lazily, as the other in-browser rule callers in
 * this package do, so the Console's first chunk does not carry them.
 */

import * as React from 'react';
import { isPlatformFixedPackage } from '../packageActions.js';
import {
  fetchListedPackageManifests,
  type ListedPackageManifest,
} from '../../studio-design/packages-io.js';

/** The closure, resolved, with the package row the picker names beside it. */
export interface PackageObjectClosure {
  /** The edited package's listed row: its name, writability and manifest. */
  pkg: ListedPackageManifest;
  /**
   * Every listed package by id, off the same read: the name and the installed
   * version of a package outside the closure, which the picker offers to
   * declare a dependency on (objectstack#44767).
   */
  listed: ReadonlyMap<string, ListedPackageManifest>;
  /** Whether the platform keeps the edited package's manifest fixed, so that it can declare no dependency. */
  fixed: boolean;
  /**
   * Which of `objects` (served list entries) the closure admits, by name.
   * `fieldTarget`: the name is the target of a field (see the module doc).
   */
  admittedNames: (
    objects: ReadonlyArray<{ name: string; isSystem: boolean; packageId?: string }>,
    fieldTarget?: boolean,
  ) => ReadonlySet<string>;
}

type LintClosureModule = Pick<
  typeof import('@objectstack/lint'),
  'narrowObjectsToPackageClosure' | 'fieldTargetsOutsideClosure'
>;
type ClosureWalkModule = Pick<typeof import('@objectstack/metadata-core'), 'packageDependencyClosure'>;

/** Resolve the closure of `packageId`, or `null` where nothing is narrowed (see the module doc). */
export async function loadPackageObjectClosure(
  packageId: string,
  deps: {
    fetchManifests?: () => Promise<ReadonlyMap<string, ListedPackageManifest>>;
    loadLint?: () => Promise<LintClosureModule>;
    loadWalk?: () => Promise<ClosureWalkModule>;
  } = {},
): Promise<PackageObjectClosure | null> {
  const fetchManifests = deps.fetchManifests ?? fetchListedPackageManifests;
  const loadLint = deps.loadLint ?? (() => import('@objectstack/lint'));
  const loadWalk = deps.loadWalk ?? (() => import('@objectstack/metadata-core'));
  let listed: ReadonlyMap<string, ListedPackageManifest>;
  let lint: LintClosureModule;
  let walk: ClosureWalkModule;
  try {
    [listed, lint, walk] = await Promise.all([fetchManifests(), loadLint(), loadWalk()]);
  } catch {
    return null;
  }
  const pkg = listed.get(packageId);
  const scope = walk.packageDependencyClosure(packageId, {
    getPackage: (id) => listed.get(id),
    getAllPackages: () => [...listed.values()],
  });
  if (!pkg || !scope) return null;
  const fixed = isPlatformFixedPackage(pkg);
  return {
    pkg,
    listed,
    fixed,
    admittedNames: (objects, fieldTarget = false) => {
      const served = objects.map((o) => ({
        name: o.name, isSystem: o.isSystem, ...(o.packageId ? { _packageId: o.packageId } : {}),
      }));
      if (fieldTarget) {
        const outside = lint.fieldTargetsOutsideClosure(served, { ...scope, dependenciesFixed: fixed });
        return new Set(served.map((o) => o.name).filter((name) => !outside.has(name)));
      }
      const kept = lint.narrowObjectsToPackageClosure(served, scope) as ReadonlyArray<{ name: string }>;
      return new Set(kept.map((o) => o.name));
    },
  };
}

/** The package the fields below are written into, where it is not the page's own (see the module doc). */
export const FieldTargetPackageContext = React.createContext<string | null>(null);

/** The window event the package dialogs announce a create or an edit on. */
const PACKAGES_CHANGED_EVENT = 'objectui:packages-changed';

/**
 * {@link loadPackageObjectClosure} for the package being edited, read again
 * whenever a package is created or edited (a dependency just declared), so an
 * object the new declaration admits becomes pickable without a reload.
 */
export function usePackageObjectClosure(packageId: string | undefined): PackageObjectClosure | null {
  const [closure, setClosure] = React.useState<PackageObjectClosure | null>(null);
  const [nonce, setNonce] = React.useState(0);
  React.useEffect(() => {
    const bump = () => setNonce((n) => n + 1);
    window.addEventListener(PACKAGES_CHANGED_EVENT, bump);
    return () => window.removeEventListener(PACKAGES_CHANGED_EVENT, bump);
  }, []);
  React.useEffect(() => {
    if (!packageId) {
      setClosure(null);
      return;
    }
    let cancelled = false;
    void loadPackageObjectClosure(packageId).then((next) => {
      if (!cancelled) setClosure(next);
    });
    return () => {
      cancelled = true;
    };
  }, [packageId, nonce]);
  return closure;
}
