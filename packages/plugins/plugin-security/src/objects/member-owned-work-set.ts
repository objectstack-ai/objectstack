// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40893 — maintainer answer 2026-12-11 「能」, narrowing ruling 7131539862 for
 * delete by owner] A member deletes the built-in tasks and notes they OWN
 * (`sys_task`, `sys_note`, `@objectstack/platform-objects` `work/`).
 *
 * ## Why a set of its own, and not a bit on `member_default`
 *
 * `member_default` is bound to the `everyone` audience anchor, and delete is
 * an anchor-forbidden bit (ADR-0090 D5, `describeHighPrivilegeBits`): a
 * `member_default` carrying `allowDelete` is refused by the anchor, so every
 * member would lose the whole baseline, not gain a delete. That set's own
 * header names the route: "grant it per object via an ordinary
 * (position-distributed) set where the domain calls for it". This is that
 * set, and the built-in `org_member` identity position names it
 * (`builtin-positions.ts`), so every rank-and-file member of an organization
 * holds it, whichever application is installed. An external member
 * (`org_external`) does not; an organization owner or administrator deletes
 * through `organization_admin`'s wildcard.
 *
 * ## Which rows: the owner's, and nobody else's
 *
 * Both objects are `private` over `owner_id` (the creator, unless the record
 * was transferred). The owner-only rule is stated here as a delete policy on
 * `owner_id`, so it holds whatever the object's sharing says: a task's
 * assignee reads and edits it through the `sys_task_assignee` share and is
 * still refused its delete; a member who reads a task or note by any other
 * share is refused too. A member who cannot read the row is answered as if it
 * did not exist. Pinned by `task-note-objects-36942.test.ts`.
 *
 * ## Permanent, not the recycle bin
 *
 * Platform objects (`sys_`) never enter the recycle bin
 * (`recycleBinTakesObject`, `@objectstack/objectql`), and these two are not
 * made an exception: the console's delete confirmation already tells the
 * person a platform object's delete cannot be undone (`recordDelete`,
 * `@object-ui/core`).
 *
 * ⛔ No other object and no other bit here: read, create and edit stay
 * `member_default`'s (ruling 7131539862), and this set is not anchor-safe by
 * design, so it must never be bound to `everyone`.
 */

import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';

/** The set's name, which the `org_member` built-in position binds. */
export const MEMBER_OWNED_WORK_PERMISSION_SET = 'member_owned_work';

/** The two objects whose owned rows a member deletes. */
export const MEMBER_OWNED_WORK_OBJECTS = ['sys_task', 'sys_note'] as const;

export const memberOwnedWorkPermissionSet: PermissionSet = PermissionSetSchema.parse({
  name: MEMBER_OWNED_WORK_PERMISSION_SET,
  label: 'Member — Delete Own Tasks and Notes',
  description: 'Organization members: delete the tasks and notes they own, which cannot be restored afterwards.',
  objects: Object.fromEntries(
    MEMBER_OWNED_WORK_OBJECTS.map((object) => [
      object,
      { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: true },
    ]),
  ),
  rowLevelSecurity: MEMBER_OWNED_WORK_OBJECTS.map((object) => ({
    name: `${object}_owner_deletes`,
    object,
    operation: 'delete',
    using: 'owner_id == current_user.id',
  })),
});
