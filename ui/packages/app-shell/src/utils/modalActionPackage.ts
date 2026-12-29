/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { servedPackageId } from '@object-ui/core';

/** What the runtime that dispatches a modal action holds about where it was written. */
export interface ModalActionScope {
  /** The object definitions the caller holds, as served. */
  objects?: readonly unknown[];
  /** The caller's own object, for an action that names none. */
  objectName?: string;
  /** The package of the page the buttons stand on, for a button written on that page. */
  hostPackageId?: string;
}

/**
 * The package a `type: 'modal'` action belongs to (objectstack#43601): the one
 * whose page its `target` names, when two installed packages ship a page of
 * one name. In order:
 *
 *  1. the action's own `_packageId`, which a served action bound to another
 *     package's object carries;
 *  2. the declaration of that name and target in the object's `actions`: its
 *     `_packageId`, else the object's, since an action written inside an object
 *     carries none. The renderers that forward an action key by key
 *     (`action:button` and its siblings) drop the action's own id, so this
 *     answers for them too. Without an object to ask, every held object is
 *     asked; where their packages disagree, the page's package is the answer
 *     when it is one of them, and otherwise there is none;
 *  3. the page the button is written on.
 *
 * What the second step cannot see: a button written on a page of one package,
 * with the name and target of an action that only another package's object
 * declares, is taken for that object's action.
 *
 * `undefined` when none of them says: the target is then read by its bare name.
 */
export function modalActionPackageId(action: unknown, scope: ModalActionScope): string | undefined {
  const own = servedPackageId(action);
  if (own) return own;
  const { name, target, objectName: declaredObject } = (action ?? {}) as Record<string, unknown>;
  const objectName = (typeof declaredObject === 'string' && declaredObject) || scope.objectName;
  if (typeof name === 'string' && name) {
    const packages = new Set<string | undefined>();
    for (const object of (scope.objects ?? []) as Array<{ name?: unknown; actions?: unknown } | null | undefined>) {
      if (!object || (objectName && object.name !== objectName) || !Array.isArray(object.actions)) continue;
      const declaration = object.actions.find((entry) => entry?.name === name && entry?.target === target);
      if (declaration) packages.add(servedPackageId(declaration) ?? servedPackageId(object));
    }
    if (packages.size === 1) return [...packages][0];
    if (packages.size > 1) return packages.has(scope.hostPackageId) ? scope.hostPackageId : undefined;
  }
  return scope.hostPackageId;
}
