// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which two metadata FILES are one item, by what is written inside them.
 *
 * The file loader's stem check judges file names. This module judges the other
 * way one item is declared twice: two files whose bodies carry one `name`. A
 * plural read keeps one body per name and the walk's order across folders is
 * not fixed, so such a pair was answered by one file on one start and by the
 * other on the next. It is refused, as two files with one stem are.
 *
 * ## What is NOT one item
 *
 * A name another rule lets repeat stays accepted:
 *
 *  - two packages' items, for a type stored per `(package, name)` (ADR-0150).
 *    For every other type a name is global, so two packages do not part it;
 *  - one bundle's members, for a bundled type (an email template's locales),
 *    and two bodies of any type that declare two different `locale`s;
 *  - one name on two owning objects: an `action`, a `field`, and a view
 *    container, which the stack check (`SAME_STACK_ENTRY_IDENTITY`) files
 *    under the object it binds to.
 *
 * A body with no `name` of its own claims no identity and is never compared.
 */

import { isAggregatedViewContainer } from '@objectstack/spec';
import {
  PACKAGE_SLOTTED_STORE_TYPES,
  boundObjectOf,
  isBundledStoreType,
  storedBundleMemberOf,
  storedItemPackageId,
} from '../package-slotted-store.js';
import { deriveViewContainerObject } from '../view-container.js';

/** Types whose name is unique per owning object, never across objects. */
const OBJECT_OWNED_TYPES: ReadonlySet<string> = new Set(['action', 'field']);

/** One file a walk read: `file` as the type directory spells it, `realPath` with links followed. */
export interface ReadMetadataFile {
  readonly file: string;
  readonly realPath: string;
  readonly data: unknown;
}

/** The identity `data` claims as an item of `type`; `undefined` for a body with no `name`. */
function bodyIdentity(type: string, data: unknown): { name: string; key: string } | undefined {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const body = data as { name?: unknown; locale?: unknown };
  if (typeof body.name !== 'string' || body.name === '') return undefined;

  const packageId = PACKAGE_SLOTTED_STORE_TYPES.has(type) ? storedItemPackageId(data) : undefined;
  const member = isBundledStoreType(type)
    ? storedBundleMemberOf(type, data)
    : typeof body.locale === 'string' ? body.locale.trim() : undefined;
  let owner: string | undefined;
  if (OBJECT_OWNED_TYPES.has(type)) owner = boundObjectOf(data);
  else if (type === 'view' && isAggregatedViewContainer(data)) owner = deriveViewContainerObject(data as Record<string, any>);

  return { name: body.name, key: JSON.stringify([body.name, packageId ?? null, member ?? null, owner ?? null]) };
}

/**
 * The first name, in sorted order, that two or more of `files` claim as one
 * item, with every file that claims it; `null` when there is none.
 *
 * Files are counted by real path: one file matched by two patterns, or
 * reached through a link as well, is one file and holds one body.
 */
export function findDuplicateName(
  type: string,
  files: readonly ReadMetadataFile[],
): { name: string; paths: string[] } | null {
  const claims = new Map<string, { name: string; byRealPath: Map<string, string> }>();
  for (const { file, realPath, data } of files) {
    const identity = bodyIdentity(type, data);
    if (identity === undefined) continue;
    let claim = claims.get(identity.key);
    if (!claim) claims.set(identity.key, (claim = { name: identity.name, byRealPath: new Map() }));
    if (!claim.byRealPath.has(realPath)) claim.byRealPath.set(realPath, file);
  }
  for (const key of [...claims.keys()].sort()) {
    const { name, byRealPath } = claims.get(key)!;
    if (byRealPath.size > 1) return { name, paths: [...byRealPath.values()] };
  }
  return null;
}
