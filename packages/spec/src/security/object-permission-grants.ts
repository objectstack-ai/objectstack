// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { EffectiveObjectPermission, ObjectPermissionVerbTarget } from './permission.zod';

/**
 * Whether one effective object-permission entry grants `target`.
 *
 * ## Why this is not `permission[target] === true`
 *
 * The super-user axes are grants, and a reader that only looks at the named
 * `allow*` bit answers `false` for a caller the enforcement door lets through —
 * the `declared ≠ enforced` gap, pointed the dangerous way round: a predicate
 * hiding an action from the one administrator who holds the power to use it.
 * The fold below is the SAME fold the runtime's own answer is built from
 * (`PermissionEvaluator.checkObjectPermission` in `@objectstack/plugin-security`
 * — the read bypass on `viewAllRecords || modifyAllRecords`, the write bypass on
 * `modifyAllRecords` alone, `export` as `grant ∧ read`), stated once here so
 * every reader of an `/auth/me/permissions` entry gives the caller the same
 * verdict the server's 403 would.
 *
 * Three cells are deliberate rather than incidental, and each is load-bearing:
 *
 * - **`allowCreate` has NO super-user bypass.** "Modify All Data" widens edit,
 *   delete and transfer; it does not manufacture a create grant, and the
 *   evaluator's bypass key set (edit/delete + the mapped destructive ops) is
 *   what says so.
 * - **`allowExport` is a CONJUNCTION, not a bit.** Export is `read ∧ grant`
 *   (`export ⊆ list`), so a set granting export on an object the caller cannot
 *   read grants nothing — and the super-user bits, which do not imply export,
 *   still satisfy the read half.
 * - **`allowEdit` and `allowDelete` are CONJUNCTIONS too: `read ∧ grant`.**
 *   An object permission that edits or deletes a record also reads it. The
 *   authoring schema refuses an entry that grants either without read
 *   (`checkWriteImpliesRead` in `permission.zod.ts`); this cell is the
 *   runtime half, so an entry stored or built before that refusal existed
 *   grants neither verb unread.
 *   `modifyAllRecords` satisfies both halves on its own, since it implies read.
 *   Applied to the MERGED entry (`/me/permissions`, and the evaluator, which
 *   merges the caller's resolved entries before it asks), the read half may
 *   come from a different set than the grant, exactly as export's does.
 * - **The recycle-bin grants fold the way ruling Q5 = A (ADR-0148 D5) states
 *   them.** `allowRead` bounds both: a grant on an object the caller cannot
 *   read grants nothing. `modifyAllRecords` implies both. `manageRecycleBin`
 *   implies `allowRestoreOwnDeleted`. `allowDelete` does NOT imply either: a
 *   person who may delete may not thereby restore or purge.
 * - **`allowDeleteOwn` is a separate cell, and it never answers
 *   `allowDelete`** (ADR-0090 D5, note of 2026-12-24). `allowDelete` and
 *   `modifyAllRecords` imply it, read bounds it, and the implication runs one
 *   way: `true` here means "a record this person owns", so a reader that holds
 *   no record must not offer or admit a delete on it.
 * - **An ABSENT entry is `false`, never an error.** An object no permission set
 *   mentions is an object with no grant; an effective map is allowed to omit it
 *   exactly as it is allowed to carry an all-`false` entry, and the two must
 *   read the same.
 *
 * Zod-free (only type imports), so a browser's first load reads it without
 * the permission schema (`@objectstack/spec/browser-safe`, #40029).
 */
export function objectPermissionGrants(
  permission: EffectiveObjectPermission | undefined,
  target: ObjectPermissionVerbTarget,
): boolean {
  if (!permission) return false;
  const modifyAll = permission.modifyAllRecords === true;
  const read = permission.allowRead === true || permission.viewAllRecords === true || modifyAll;
  switch (target) {
    case 'allowRead': return read;
    case 'allowCreate': return permission.allowCreate === true;
    case 'allowEdit': return read && (permission.allowEdit === true || modifyAll);
    case 'allowDelete': return read && (permission.allowDelete === true || modifyAll);
    case 'allowDeleteOwn':
      return read && (permission.allowDeleteOwn === true || permission.allowDelete === true || modifyAll);
    case 'allowTransfer': return permission.allowTransfer === true || modifyAll;
    case 'allowExport': return permission.allowExport === true && read;
    case 'manageRecycleBin': return read && (permission.manageRecycleBin === true || modifyAll);
    case 'allowRestoreOwnDeleted':
      return read && (permission.allowRestoreOwnDeleted === true || permission.manageRecycleBin === true || modifyAll);
  }
}

const OWN_DELETE_ON_WILDCARD_MESSAGE =
  "allowDeleteOwn: true is refused on the '*' entry (ADR-0090 D5): it is granted object by object, and a "
  + "stored '*' entry that carries it grants nothing. Name each object whose owner may delete their own records, "
  + 'e.g. objects: { crm_task: { allowRead: true, allowDeleteOwn: true } }.';

/**
 * [ADR-0090 D5, note of 2026-12-24] `allowDeleteOwn: true` on the `'*'` entry
 * is refused. The bit is granted object by object, because what it deletes
 * takes the record's own detail lines with it: an object an app adds later
 * must not take the grant from a wildcard nobody read again. The runtime half
 * is `PermissionEvaluator.grantsOwnDelete` (`@objectstack/plugin-security`)
 * and the effective map (`@objectstack/core`), which read no such bit off a
 * stored `'*'` entry.
 *
 * Asked by `PermissionSetSchema` and by the customer's difference on an
 * installed app's set (`PermissionExtensionSchema`), so the two save doors
 * refuse one spelling with one sentence.
 */
export function checkOwnDeleteNotOnWildcard(
  objects: Readonly<Record<string, { readonly allowDeleteOwn?: boolean } | undefined>>,
  ctx: { addIssue(issue: { code: 'custom'; path: PropertyKey[]; message: string }): void },
): void {
  if (objects['*']?.allowDeleteOwn !== true) return;
  ctx.addIssue({ code: 'custom', path: ['*', 'allowDeleteOwn'], message: OWN_DELETE_ON_WILDCARD_MESSAGE });
}
