// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which objects record sharing does not scope: the bypass entries.
 *
 * - **The platform's own entries** ({@link DEFAULT_BYPASS_OBJECTS}) always
 *   bypass: record sharing does not enforce on them, and whatever else guards
 *   those tables (RLS, the platform ownership floor) still decides.
 * - **An author's entry** (`SharingPluginOptions.bypassObjects`) bypasses
 *   only an object that has no owner: its registered schema resolves and
 *   carries no `owner_id` field. On an object that has an owner, whatever its
 *   sharing model (private or not), the entry removes nothing: the read
 *   filter, the external and guest floors and the by-id write gate answer as
 *   if the entry were absent. An entry naming an object whose schema does not
 *   resolve bypasses nothing either. The entry is the operator's explicit
 *   switch for everyone: it opens the object to external members too, with no
 *   row rule asked.
 * - **Judged on every call**, against the schema registered at that moment
 *   (`SharingService.bypasses`), so an object registered after the boot (a
 *   package install, a manifest registered on a later request) is judged
 *   exactly like one registered before it. When an author entry is
 *   disregarded on an owned object, that is said once per object, at `warn`.
 * - **Refused at boot.** At `kernel:bootstrapped`, once every boot-time
 *   registration is final, a kernel whose author entries name an owned object
 *   is refused ({@link OwnedObjectBypassError}), naming the objects and the
 *   fix. An owned object registered later meets the per-call judgement above.
 *
 * There is no switch that lets an author entry bypass an owned object.
 */

/** The platform's own bypass entries: record sharing never scopes these. */
export const DEFAULT_BYPASS_OBJECTS: readonly string[] = Object.freeze([
  'sys_record_share',
  'sys_user',
  'sys_organization',
  'sys_member',
  'sys_user_permission_set',
]);

/**
 * The boot refusal for a sharing service whose author bypass entries name an
 * object that has an owner.
 */
export class OwnedObjectBypassError extends Error {
  /** The owned objects the author entries name, sorted. */
  readonly objects: readonly string[];

  constructor(objects: readonly string[]) {
    const names = objects.map((o) => `'${o}'`).join(', ');
    super(
      `SharingServicePlugin cannot boot: bypassObjects names ${names}, which ${objects.length === 1 ? 'has' : 'have'} an `
        + "owner ('owner_id'). A bypassObjects entry never removes record-sharing scoping from an object that has an "
        + 'owner, whatever its sharing model. Remove '
        + (objects.length === 1 ? 'it' : 'them')
        + ' from bypassObjects; to change who reads its rows, use its sharing model, sharing rules or record shares.',
    );
    this.name = 'OwnedObjectBypassError';
    this.objects = objects;
  }
}

/** The line said once per object when an author entry is disregarded at a call. */
export function ownedObjectBypassDisregardedNotice(object: string): string {
  return `[sharing] bypassObjects names '${object}', which has an owner ('owner_id'): the entry is disregarded and `
    + 'its rows stay scoped by record sharing. Remove it from bypassObjects.';
}
