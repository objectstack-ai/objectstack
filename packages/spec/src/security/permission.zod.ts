// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
import { RowLevelSecurityPolicySchema } from './rls.zod';
import { ApiOperationSchema } from '../data/object.zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { lazySchema } from '../shared/lazy-schema';
import { NON_BLANK_STRING } from '../shared/refinement-projection';
import { acceptRetiredDefaultResidue, retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';

/**
 * [ADR-0057 D1] Object access DEPTH — the Dataverse "access level" axis,
 * layered on top of OWD. Widens the owner-match for owner-scoped objects.
 */
export const ObjectAccessScopeSchema = z.enum(['own', 'own_and_reports', 'unit', 'unit_and_below', 'org']);
export type ObjectAccessScope = z.input<typeof ObjectAccessScopeSchema>;

/**
 * [ADR-0057] Every grant in `permissionSets` whose `readScope` or `writeScope`
 * is a HIERARCHY depth (`own_and_reports` / `unit` / `unit_and_below`) — the
 * three only the enterprise hierarchy resolver (`hierarchy-security`) enforces;
 * without it the open edition fails closed to owner-only.
 *
 * The ONE list of those three and the ONE sentence that names such a grant,
 * read by both doors that judge it: `defineStack` refuses the stack unless it
 * declares `requires: ['hierarchy-security']`, and the runtime metadata
 * save/publish gate (`@objectstack/metadata-protocol`) refuses the publish, and
 * warns on a draft save, when no resolver is mounted. Each door appends its own
 * remedy to `finding`.
 *
 * Tolerant of any input shape: a value that is not an array of permission sets,
 * or a set without an `objects` map, contributes nothing.
 */
export function findHierarchyScopeGrants(permissionSets: unknown): Array<{
  permissionSet: string;
  object: string;
  key: 'readScope' | 'writeScope';
  scope: 'own_and_reports' | 'unit' | 'unit_and_below';
  /** `permission set 'NAME' grant on 'OBJECT' uses KEY='SCOPE', a HIERARCHY scope` — no closing period. */
  finding: string;
}> {
  const hierarchy = new Set(['unit', 'unit_and_below', 'own_and_reports']);
  const grants: ReturnType<typeof findHierarchyScopeGrants> = [];
  const sets = Array.isArray(permissionSets) ? permissionSets : [];
  for (const ps of sets) {
    const objs = ps?.objects && typeof ps.objects === 'object' ? ps.objects : {};
    for (const [object, grant] of Object.entries(objs)) {
      const g = grant as Record<string, unknown> | null | undefined;
      for (const key of ['readScope', 'writeScope'] as const) {
        const scope = g?.[key];
        if (typeof scope !== 'string' || !hierarchy.has(scope)) continue;
        const permissionSet = String(ps?.name ?? '?');
        grants.push({
          permissionSet,
          object,
          key,
          scope: scope as 'own_and_reports' | 'unit' | 'unit_and_below',
          finding: `permission set '${permissionSet}' grant on '${object}' uses ${key}='${scope}', a HIERARCHY scope`,
        });
      }
    }
  }
  return grants;
}

/*
 * ── Unknown-key strictness (#4001, ADR-0078) ────────────────────────────────
 *
 * Every AUTHORING schema in this module is `.strict()`: a key it does not
 * declare is a loud, fixable parse error, not a silent strip. A permission
 * set is the worst possible place for zod's default `.strip` — a mis-spelled
 * or wrong-layer key here means the author believes a grant or restriction is
 * in place that the runtime never saw (the ADR-0049 asymmetry, at the
 * capability container itself). The RESPONSE-side extension
 * (`EffectiveObjectPermissionSchema`) deliberately stays tolerant — see below.
 *
 * Key lists are kept beside the schemas rather than derived from `.shape`
 * (the bodies are allocated lazily; `permission.test.ts` drift-guards every
 * entry), and each error map names the canonical key when the authored one is
 * a recognisable spelling of it.
 */

/**
 * Entity (Object) Level Permissions
 * Defines CRUD + VAMA (View All / Modify All) + Lifecycle access.
 *
 * Refined with enterprise data lifecycle controls:
 * - Transfer (Ownership change)
 * - Restore (Soft delete recovery)
 * - Purge (Hard delete / Compliance)
 */

/**
 * Semantic near-misses for object-permission bits — mostly the bare CRUD verbs
 * (Salesforce object-permission vocabulary) an author reaches for before
 * learning the `allow*` prefix. Edit distance cannot bridge `read` →
 * `allowRead`, so they are named explicitly.
 */
const OBJECT_PERMISSION_KEY_ALIASES: Readonly<Record<string, string>> = {
  read: 'allowRead',
  create: 'allowCreate',
  edit: 'allowEdit',
  update: 'allowEdit',
  write: 'allowEdit',
  delete: 'allowDelete',
  remove: 'allowDelete',
  export: 'allowExport',
  transfer: 'allowTransfer',
  // `restore` / `purge` left this table with the #12497 retirement: an alias
  // may only prescribe a key the shape ACCEPTS (#5013), and `allowRestore` /
  // `allowPurge` are tombstones now. Both verbs moved to `guidance` below so
  // an author reaching for them still gets the retirement prescription.
  canread: 'allowRead',
  cancreate: 'allowCreate',
  canedit: 'allowEdit',
  candelete: 'allowDelete',
  viewall: 'viewAllRecords',
  viewalldata: 'viewAllRecords',
  modifyall: 'modifyAllRecords',
  modifyalldata: 'modifyAllRecords',
};

/**
 * The object-permission bit a grant question names: the bits
 * {@link objectPermissionGrants} folds. The super-user axes
 * (`viewAllRecords` / `modifyAllRecords`) are grants a question never names,
 * and the depth axes (`readScope` / `writeScope`) are not booleans at all.
 *
 * Every `allow*` capability bit a permission VERB resolves to
 * ({@link OBJECT_PERMISSION_VERBS}) is one, and so are the two recycle-bin
 * grants (`allowRestoreOwnDeleted`, `manageRecycleBin`, ADR-0148 D5), which the
 * permission evaluator reads for the engine's `restore` / `purge` operations.
 * No verb resolves to those two: `restore` and `purge` stay outside the verb
 * vocabulary (they carry the #12497 retirement guidance).
 */
export type ObjectPermissionVerbTarget =
  | 'allowRead'
  | 'allowCreate'
  | 'allowEdit'
  | 'allowDelete'
  | 'allowExport'
  | 'allowTransfer'
  | 'allowRestoreOwnDeleted'
  | 'manageRecycleBin';

/**
 * A `can`-prefixed spelling of a bare verb already in
 * {@link OBJECT_PERMISSION_KEY_ALIASES} — `canread` beside `read`, both landing
 * on `allowRead`. Detected structurally (the `can`-stripped remainder is itself
 * an alias onto the SAME target) rather than by a hand-kept list, so a future
 * verb that merely begins with those three letters is not swallowed.
 */
function isCanPrefixedSpelling(key: string): boolean {
  if (!key.startsWith('can')) return false;
  const bare = key.slice(3);
  return bare.length > 0 && OBJECT_PERMISSION_KEY_ALIASES[bare] === OBJECT_PERMISSION_KEY_ALIASES[key];
}

/**
 * The permission VERB vocabulary — the closed set of verbs a predicate may name
 * when it asks whether the acting subject holds a capability on an object, and
 * the `allow*` bit each verb resolves to.
 *
 * ## Seeded, never transcribed
 *
 * The rows are DERIVED from {@link OBJECT_PERMISSION_KEY_ALIASES}' bare verbs —
 * every alias key that lands on an `allow*` bit and is not a `can`-prefixed
 * spelling of another one. Deriving rather than copying is the whole point: the
 * alias table is what an author's mis-spelled permission KEY is corrected
 * against, so a verb accepted here is a verb that table already recognises, and
 * a row retired there (`restore` / `purge` left with the #12497 tombstones)
 * leaves here in the same edit with no second place to forget. The derived set
 * is pinned exactly in `permission.test.ts`; a change to the alias table that
 * moves it is a decision to take, not drift to absorb.
 *
 * ## The one row that is NOT derived
 *
 * `import` → `allowCreate`. `ObjectPermission` has no `allowImport` bit and the
 * alias table has no `import` row, so nothing to derive it from exists: it is
 * the MAINTAINER'S OWN CHOICE, recorded in director batch #13 — importing rows
 * is creating rows, and the create grant is what gates it. ⛔ It is not derived
 * from ADR-0068, which contains no verb table at all and whose D4 defers
 * capability-gating; citing that ADR for this row would attribute a decision to
 * a document that does not carry it.
 *
 * ## Closed, and loudly so
 *
 * A verb outside this table is REFUSED by its consumer, never mapped to a
 * nearest neighbour and never answered `false`: a predicate asking about a
 * capability this platform does not model is an authoring mistake whose silent
 * answer would be indistinguishable from a real denial.
 *
 * ⚠️ Read it through {@link resolveObjectPermissionVerb}, never by indexing it
 * directly with author-supplied text — a plain record inherits `Object`'s own
 * properties, so `OBJECT_PERMISSION_VERBS['toString']` answers with a function
 * and a truthiness test on it says "granted".
 */
export const OBJECT_PERMISSION_VERBS: Readonly<Record<string, ObjectPermissionVerbTarget>> =
  Object.freeze({
    ...(Object.fromEntries(
      Object.entries(OBJECT_PERMISSION_KEY_ALIASES).filter(
        ([key, target]) => target.startsWith('allow') && !isCanPrefixedSpelling(key),
      ),
    ) as Record<string, ObjectPermissionVerbTarget>),
    // Maintainer's own choice, director batch #13 — see the block above.
    import: 'allowCreate',
  });

/**
 * Every verb {@link OBJECT_PERMISSION_VERBS} accepts, sorted — the list a
 * consumer prints when it refuses one, so the author is told the whole
 * vocabulary instead of being asked to guess again.
 */
export const OBJECT_PERMISSION_VERB_NAMES: readonly string[] = Object.freeze(
  Object.keys(OBJECT_PERMISSION_VERBS).sort(),
);

/**
 * The `allow*` bit `verb` resolves to, or `undefined` when the verb is outside
 * the vocabulary.
 *
 * The ONLY supported read of {@link OBJECT_PERMISSION_VERBS}: the own-property
 * check is what keeps `toString`, `constructor` and `__proto__` from resolving
 * to something truthy when the verb arrives from an authored expression.
 */
export function resolveObjectPermissionVerb(verb: string): ObjectPermissionVerbTarget | undefined {
  return Object.prototype.hasOwnProperty.call(OBJECT_PERMISSION_VERBS, verb)
    ? OBJECT_PERMISSION_VERBS[verb]
    : undefined;
}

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
 *   ({@link checkWriteImpliesRead}); this cell is the runtime half, so an entry
 *   stored or built before that refusal existed grants neither verb unread.
 *   `modifyAllRecords` satisfies both halves on its own, since it implies read.
 *   Applied to the MERGED entry (`/me/permissions`, and the evaluator, which
 *   merges the caller's resolved entries before it asks), the read half may
 *   come from a different set than the grant, exactly as export's does.
 * - **The recycle-bin grants fold the way ruling Q5 = A (ADR-0148 D5) states
 *   them.** `allowRead` bounds both: a grant on an object the caller cannot
 *   read grants nothing. `modifyAllRecords` implies both. `manageRecycleBin`
 *   implies `allowRestoreOwnDeleted`. `allowDelete` does NOT imply either: a
 *   person who may delete may not thereby restore or purge.
 * - **An ABSENT entry is `false`, never an error.** An object no permission set
 *   mentions is an object with no grant; an effective map is allowed to omit it
 *   exactly as it is allowed to carry an all-`false` entry, and the two must
 *   read the same.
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
    case 'allowTransfer': return permission.allowTransfer === true || modifyAll;
    case 'allowExport': return permission.allowExport === true && read;
    case 'manageRecycleBin': return read && (permission.manageRecycleBin === true || modifyAll);
    case 'allowRestoreOwnDeleted':
      return read && (permission.allowRestoreOwnDeleted === true || permission.manageRecycleBin === true || modifyAll);
  }
}

/**
 * [#12840] The inert residue the #12497 retirement left in BUILT artifacts:
 * every `@objectstack/spec` 17.x the released toolchain shipped still carried
 * `z.boolean().default(false)` for both keys, so every artifact it built has
 * them MATERIALIZED as `false` in every permission entry (75 occurrences in
 * the measured HotCRM artifact; its sources declare neither). Captured here as
 * literals at retirement time — never re-read from anywhere live (the schema
 * no longer has the defaults; the tombstones replaced them). See
 * {@link acceptRetiredDefaultResidue} for the class rule.
 */
const OBJECT_PERMISSION_RETIRED_KEY_RESIDUE = {
  allowRestore: false,
  allowPurge: false,
} as const;

/**
 * [#16870] A depth axis declared beside the super-user bit that short-circuits
 * it — refused, because nothing ever reads it.
 *
 * `PermissionEvaluator.getEffectiveScope` answers `org` on the super-user bit
 * BEFORE it consults the depth key, and `getDeclaredScope` (the ADR-0090 D10
 * delegated-path input) carries the identical short-circuit ahead of the
 * identical read — so the declared narrowing is dropped on the direct read
 * path AND from the delegation fold. Which pairs are unreadable is read off
 * those two short-circuits exactly, and is asymmetric:
 *
 * - `readScope` beside `viewAllRecords: true` — unread (`opClass === 'read' &&
 *   (op.viewAllRecords || op.modifyAllRecords)`).
 * - `readScope` beside `modifyAllRecords: true` — unread, same disjunct.
 * - `writeScope` beside `modifyAllRecords: true` — unread (`opClass ===
 *   'write' && op.modifyAllRecords`).
 * - `writeScope` beside `viewAllRecords: true` — READ AND HONOURED. The write
 *   short-circuit does not name `viewAllRecords`, so this pair stays accepted;
 *   refusing it would delete a legitimate grant.
 *
 * ## Why the accept set and not a warning
 *
 * Accepting-and-ignoring is the whole defect: the declaration materialises
 * into `sys_permission_set.object_permissions` and a capability census reading
 * the deployed shape counts it as coverage — the author declares a narrowing,
 * the platform stores it, the audit reports the capability as exercised, and
 * the read is still org-wide. A diagnostic raised after the shape is stored
 * leaves that headline harm intact, so the refusal has to happen at the door
 * (ADR-0049 `declared ≠ enforced`). ⛔ It does NOT change what
 * `viewAllRecords: true` grants — the contradictory declaration is refused,
 * the super-user semantics are untouched.
 *
 * The scope is ONE object-permission entry, which is exactly the resolver's
 * input: `resolveObjectPermission` returns a single entry (explicit, else the
 * `'*'` wildcard) and never merges two. A super-user bit in one set widening
 * past another set's `readScope` is the documented additive "widest wins"
 * semantics of ADR-0090, not a contradictory declaration, and is not judged
 * here.
 *
 * [#25575] It also refuses an explicit `allowDelete: false` beside
 * `modifyAllRecords: true`, for the same reason: the evaluator grants delete
 * on the bypass bit and never reads the `false`. See the arm at the end.
 *
 * Module-private on purpose: it has exactly one consumer, the schema below.
 * Exporting it would put a refinement helper on the published API surface (the
 * `security` barrel re-exports this module with `export *`) for no caller.
 */
function checkScopeAgainstSuperUserBits(
  value: {
    allowDelete?: boolean;
    viewAllRecords?: boolean;
    modifyAllRecords?: boolean;
    readScope?: string;
    writeScope?: string;
  },
  ctx: z.RefinementCtx,
): void {
  const bypassesRead = value.viewAllRecords === true || value.modifyAllRecords === true;
  if (value.readScope !== undefined && bypassesRead) {
    const bit = value.viewAllRecords === true ? 'viewAllRecords' : 'modifyAllRecords';
    ctx.addIssue({
      code: 'custom',
      path: ['readScope'],
      message:
        `readScope: '${value.readScope}' is declared beside ${bit}: true, which already grants ` +
        'org-wide read. The read-scope resolver answers `org` on the super-user bit before it ' +
        'consults readScope, so this depth is never enforced on any read path — and the ' +
        'delegated (ADR-0090 D10) fold drops it too. Accepting it would store a narrowing ' +
        'that changes nothing and let a capability census count it as coverage. Delete ' +
        `readScope if the org-wide read is intended, or set ${bit}: false if the narrowing is.`,
    });
  }
  if (value.writeScope !== undefined && value.modifyAllRecords === true) {
    ctx.addIssue({
      code: 'custom',
      path: ['writeScope'],
      message:
        `writeScope: '${value.writeScope}' is declared beside modifyAllRecords: true, which ` +
        'already grants org-wide write. The write-scope resolver answers `org` on ' +
        'modifyAllRecords before it consults writeScope, so this depth is never enforced on ' +
        'any write path. Delete writeScope if the org-wide write is intended, or set ' +
        'modifyAllRecords: false if the narrowing is. (writeScope beside viewAllRecords: true ' +
        'is a DIFFERENT shape and stays accepted — viewAllRecords does not bypass write.)',
    });
  }
  // [#25575] An explicit `allowDelete: false` beside `modifyAllRecords: true`.
  // Only an AUTHORED false reaches here: the stage in front of this schema
  // ({@link materializeModifyAllDelete}) writes `allowDelete: true` into an
  // entry that sets `modifyAllRecords: true` and omits the key, before the
  // `.default(false)` could fill it.
  if (value.modifyAllRecords === true && value.allowDelete === false) {
    ctx.addIssue({
      code: 'custom',
      path: ['allowDelete'],
      message: MODIFY_ALL_ALLOW_DELETE_FALSE_MESSAGE,
    });
  }
}

/**
 * An object permission that edits or deletes a record also reads it: an entry
 * granting `allowEdit` or `allowDelete` with no read on the same entry is
 * refused, one issue per bit, at that bit's own path.
 *
 * Read is any of the three bits {@link objectPermissionGrants} reads it from:
 * `allowRead`, `viewAllRecords` or `modifyAllRecords`. So
 * `{ modifyAllRecords: true }` (which parses to `allowDelete: true`) and
 * `{ viewAllRecords: true, allowEdit: true }` stay accepted.
 *
 * The runtime half is the conjunction in {@link objectPermissionGrants}: an
 * entry stored or built before this refusal existed grants neither verb
 * unread, so refusing it here declares exactly what the evaluator enforces
 * (ADR-0049 `declared ≠ enforced`). Only the AUTHORING schema carries it:
 * {@link EffectiveObjectPermissionSchema} extends the unrefined base, so the
 * wire surface stays tolerant of a row an older server still serves.
 *
 * Module-private for the reason {@link checkScopeAgainstSuperUserBits} is.
 */
function checkWriteImpliesRead(
  value: {
    allowRead?: boolean;
    allowEdit?: boolean;
    allowDelete?: boolean;
    viewAllRecords?: boolean;
    modifyAllRecords?: boolean;
  },
  ctx: z.RefinementCtx,
): void {
  const read = value.allowRead === true || value.viewAllRecords === true || value.modifyAllRecords === true;
  if (read) return;
  for (const bit of ['allowEdit', 'allowDelete'] as const) {
    if (value[bit] !== true) continue;
    ctx.addIssue({ code: 'custom', path: [bit], message: writeWithoutReadMessage(bit) });
  }
}

/**
 * The refusal of `allowEdit` / `allowDelete` without read. It names both
 * routes, because only the author knows whether the set should read the
 * object or should not write it.
 */
function writeWithoutReadMessage(bit: 'allowEdit' | 'allowDelete'): string {
  const verb = bit === 'allowEdit' ? 'edit' : 'delete';
  return (
    `${bit}: true is refused without read on the same object (ADR-0049): an object permission that ` +
    `${verb}s a record also reads it, and the permission evaluator grants ${verb} only together with ` +
    'read (allowRead, viewAllRecords or modifyAllRecords), so this grant is never enforced. Add ' +
    `allowRead: true to this entry if the set should ${verb} the object, or delete ${bit} if it should not.`
  );
}

/**
 * The refusal of `allowDelete: false` beside `modifyAllRecords: true`
 * (#25575). The text names the route the author is looking for, because the
 * author who writes this pair wants "edit every record, delete none", and
 * Modify All cannot say that.
 */
const MODIFY_ALL_ALLOW_DELETE_FALSE_MESSAGE =
  'allowDelete: false is refused beside modifyAllRecords: true since @objectstack/spec 18 (ADR-0049): ' +
  'Modify All Records is the write bypass for edit, delete and transfer, and the permission evaluator ' +
  'grants delete on the bypass bit before it reads allowDelete, so this false is never enforced. If the set should delete every record, delete allowDelete (or set it to true). If it ' +
  'should edit records it does not own but delete none, remove modifyAllRecords, keep allowEdit: true ' +
  "and allowDelete: false, and grant the edit with a sharing rule: a `criteria` rule with accessLevel: 'edit', " +
  "a condition every row satisfies (record.id != ''), shared with the position that holds this set. An edit " +
  'share opens update and never delete; delete stays ' +
  'with the record owner. The object needs an owner field and an owner-write default (`private` or ' +
  '`public_read`).';

/**
 * [#25575] The stage in front of the object-permission schema that writes
 * `allowDelete: true` into an entry that sets `modifyAllRecords: true` and
 * omits `allowDelete`.
 *
 * `allowDelete` carries `.default(false)`, and a refinement only sees the
 * parsed value, so without this stage `{ modifyAllRecords: true }` would parse
 * to `{ allowDelete: false, modifyAllRecords: true }`. That output is the
 * refused pair: parsing it again (the `definePermissionSet` result passed to
 * `defineStack`, a built artifact read at boot, a stored row saved again)
 * would refuse a set its author wrote correctly. Writing `true` makes the
 * parsed entry say what the evaluator grants (`objectPermissionGrants` folds
 * delete into Modify All), and makes the parse idempotent.
 *
 * Only an ABSENT key is written. An explicit `false` passes through and is
 * refused by the refinement; an explicit `true` is already the answer. The
 * input type is unchanged, so `allowDelete` stays optional to author.
 */
function materializeModifyAllDelete(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const entry = body as Record<string, unknown>;
  if (entry.modifyAllRecords !== true || Object.prototype.hasOwnProperty.call(entry, 'allowDelete')) return body;
  return { ...entry, allowDelete: true };
}

/**
 * The closed authoring shape, module-private: {@link ObjectPermissionSchema}
 * is this shape behind the #12840 residue-tolerance stage, and
 * {@link EffectiveObjectPermissionSchema} extends this (an `.extend()` needs
 * the real `ZodObject`, and the wrapper is a preprocess pipe).
 */
const ObjectPermissionBaseSchema = lazySchema(() => strictObject(
  {
    surface: 'this object permission',
    aliases: OBJECT_PERMISSION_KEY_ALIASES,
    guidance: {
      apiOperations:
        '`apiOperations` is the server-resolved effective operation set — it exists ' +
        'only on the RESPONSE surface (`/me/permissions`) and is never authored. Grant ' +
        'capability with the `allow*` bits here; tighten an object\'s exposure with ' +
        '`apiMethods` on the object schema.',
      // ── Former aliases of the #12497 tombstones. The bare verbs were never
      //    accepted keys, but until the retirement they were aliased to
      //    `allowRestore` / `allowPurge`; pointing them at a tombstone would
      //    send the author into a second rejection (#5013), so they carry the
      //    prescription directly.
      restore:
        '`restore` was the alias of `objects.<object>.allowRestore`, which was removed in ' +
        '@objectstack/spec 17 (ADR-0049). Delete the key. The `restore` operation now exists ' +
        'with the recycle bin (ADR-0148), and its grants are spelled `allowRestoreOwnDeleted` ' +
        '(restore the entries you deleted) and `manageRecycleBin` (restore any entry).',
      purge:
        '`purge` was the alias of `objects.<object>.allowPurge`, which was removed in ' +
        '@objectstack/spec 17 (ADR-0049). Delete the key. The `purge` operation now exists ' +
        'with the recycle bin (ADR-0148), and its grant is spelled `manageRecycleBin` (purge an ' +
        'entry, empty an object\'s entries, and the permanent delete).',
    },
    history:
      'Until this shape was closed, these were dropped silently — the permission set still parsed, so the ' +
      'author believed a grant or restriction was in place that the runtime never saw.',
  },
  {
  /** C: Create */
  allowCreate: z.boolean().default(false).describe('Create permission'),
  /** R: Read (Owned records or Shared records) */
  allowRead: z.boolean().default(false).describe('Read permission'),
  /**
   * U: Edit (Owned records or Shared records). Requires read on the same
   * entry: an object permission that edits a record also reads it.
   */
  allowEdit: z.boolean().default(false).describe('Edit permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that edits a record also reads it.'),
  /**
   * D: Delete (Owned records or Shared records). Requires read on the same
   * entry: an object permission that deletes a record also reads it.
   */
  allowDelete: z.boolean().default(false).describe('Delete permission. Requires read on the same entry (allowRead, viewAllRecords or modifyAllRecords): an object permission that deletes a record also reads it.'),

  /**
   * Export (data portability) — the user-level export axis (#3391 / #3544).
   *
   * `export` derives from `list` AND this bit
   * (`@objectstack/spec/data` `resolveEffectiveApiMethods` →
   * `ResolveApiOptions.userExportAllowed`). It is an **OPT-IN GRANT**, like
   * every other `allow*` bit:
   *   - `true` → export granted (still bounded by read: `export ⊆ list`).
   *   - UNSET or `false` → NO export. Reading a record on screen and pulling
   *     the whole table down as a CSV are different privileges (Salesforce
   *     "Export Reports", Dynamics "Export to Excel", NetSuite "Export Lists",
   *     SAP S_GUI 61 all separate them), so read alone never implies export.
   *
   * Merged most-permissively across a caller's permission sets, exactly like
   * the CRUD bits: ANY set granting `true` grants export. `false` is therefore
   * documentation of intent rather than a veto — permission sets are additive
   * capability containers (ADR-0090), and no bit in them is a deny.
   *
   * NOT implied by the `viewAllRecords` / `modifyAllRecords` super-user bits.
   * That is deliberate: separating "may see all data" from "may take a bulk
   * copy of it" is the segregation-of-duties case the axis exists for. The
   * built-in admin sets (`admin_full_access`, `organization_admin`) do NOT
   * carry it either, so an admin holding only those sets is refused export.
   * Grant it by binding the admin to an app or environment permission set
   * that names each object to export with `allowRead: true, allowExport: true`.
   *
   * Deliberately OPTIONAL (no Zod default) so the resolved value stays
   * three-valued at the AUTHORING layer — a set that says nothing about export
   * is distinguishable from one that says `false`, which is what lets Setup
   * render "inherited / explicitly off" instead of collapsing both to a blank
   * checkbox. Enforcement collapses them: only `true` grants.
   *
   * The server resolves this into the per-object effective operation set
   * (`apiOperations` on `/me/permissions`) and enforces it at the export door
   * (`GET /data/:object/export` → 403 `EXPORT_NOT_PERMITTED`); the frontend
   * renders that set and never reads this bit directly.
   */
  allowExport: z.boolean().optional().describe('User-level export axis over read (opt-in grant). true = export granted (still bounded by read); unset/false = no export. Merged most-permissively like the CRUD bits; NOT implied by viewAllRecords/modifyAllRecords.'),

  /**
   * Lifecycle Operations.
   *
   * `allowTransfer` is the one lifecycle bit that stays: ENFORCED (#3004). Its
   * former siblings `allowRestore` / `allowPurge` are tombstones below.
   *
   * EXCEPTION (#3004): `allowTransfer` is ALREADY ENFORCED today through the
   * ordinary `insert`/`update` door, not only the future `transfer` op. The
   * ownership anchor `owner_id` is system-managed for non-privileged writers —
   * a write that plants a record under another user (insert) or reassigns /
   * disowns one (update) is DENIED unless the caller holds `allowTransfer`
   * (or `modifyAllRecords`, which implies it). So granting `allowTransfer`
   * grants the ownership-write capability now; the dedicated M2 `transfer`
   * operation will reuse the same bit.
   */
  allowTransfer: z.boolean().default(false).describe('[RBAC-gated; ENFORCED via the insert/update owner_id guard] Change record ownership (assign/reassign/disown owner_id)'),

  /**
   * REMOVED — `allowRestore` / `allowPurge` claimed to gate `restore` /
   * `purge` ObjectQL operations that did not exist when they were retired (no
   * destructive lifecycle verb was then in the engine's dispatch vocabulary,
   * #8106). The operations now exist with the recycle bin (ADR-0148), and their
   * grants are NEW spellings, `allowRestoreOwnDeleted` and `manageRecycleBin`
   * (below, #30235 / #30237); these two keys stay tombstones and their
   * prescriptions name the new spellings (consent 6720657486).
   *
   * ADR-0049 enforce-or-remove, maintainer ruling 2026-08-26 accepting
   * #1883's recommendation B (#12497): an AI author who declared
   * `allowPurge: false` believed a lock existed; the failure was silent.
   * Tombstoned so the removal is audible (tsc `never` + the parse-time
   * prescription) instead of a silent strip. The former evaluator pre-mapping
   * (`OPERATION_TO_PERMISSION` restore/purge rows) retired in the same batch —
   * with the bits unwritable, a mapping onto them was a claim about a surface
   * that rejects authoring. The rows came back with the recycle bin, mapped
   * onto the new spellings (`restore` → `allowRestoreOwnDeleted`, `purge` →
   * `manageRecycleBin`, #30237), so these keys did not return.
   *
   * [#12840] Both keys carried `.default(false)` before the retirement, so
   * every artifact the published 17.x toolchain built has them materialized
   * as `false` in every entry. That emitted default parses as inert residue
   * and is STRIPPED by the residue stage on {@link ObjectPermissionSchema}
   * (`OBJECT_PERMISSION_RETIRED_KEY_RESIDUE`); the tombstones below never see
   * it. Every other value still lands here, prescription intact.
   *
   * [#17425] The accept set that leaves behind, stated exactly — the residue
   * stage tolerates ONE value, the boolean literal `false`, compared by
   * identity against the captured literal. **This is not a truthy/falsy
   * split**: `"false"`, `0`, `''` and `null` are refused exactly like `true`
   * is, with the same `code: 'invalid_type'` / `expected: 'never'` issue at
   * the key's own path and the same guidance string. Anything that is not the
   * captured literal is an authored claim, and authored claims are what the
   * tombstone exists to refuse. The matrix is pinned in `permission.test.ts`.
   */
  allowRestore: retiredKey(
    '`objects.<object>.allowRestore` was removed in @objectstack/spec 17 (ADR-0049): the ' +
    '`restore` ObjectQL operation it claimed to gate did not exist then, so granting the bit ' +
    'delivered nothing. Delete the key. The operation now exists with the recycle bin ' +
    '(ADR-0148), and its grants are spelled `allowRestoreOwnDeleted` (restore the entries you ' +
    'deleted) and `manageRecycleBin` (restore any entry). ' +
    'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),
  allowPurge: retiredKey(
    '`objects.<object>.allowPurge` was removed in @objectstack/spec 17 (ADR-0049): the ' +
    '`purge` ObjectQL operation it claimed to gate did not exist then, so granting the bit ' +
    'delivered nothing (a compliance/GDPR erase the author believed was permission-locked ' +
    'was not). Delete the key. The operation now exists with the recycle bin (ADR-0148), and ' +
    'its grant is spelled `manageRecycleBin` (purge an entry, empty an object\'s entries, and ' +
    'the permanent delete). ' +
    'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  // [#30235] declared; [#30237] the evaluator mapping and the engine's
  // restore, purge and empty read them; [#30239] the Console shows them.
  /**
   * [ADR-0148 D2/D5] The recycle bin's two grants. NEW spellings, on purpose:
   * the retired `allowRestore` / `allowPurge` above stay tombstoned, so a key
   * that once meant "nothing happens" never comes to mean "a snapshot is kept".
   *
   * Deliberately OPTIONAL (no Zod default), like `allowExport`: a default would
   * materialize the key into every parsed entry, and a runtime built before
   * these keys existed refuses a key it does not know.
   *
   * READ by the permission evaluator, which maps the engine's `restore`
   * operation onto `allowRestoreOwnDeleted` and its `purge` operation (the
   * permanent delete, `purge(entryId)`, `empty(object)`) onto
   * `manageRecycleBin`, and by the engine's restore, which lets a caller
   * without `manageRecycleBin` restore only the entries it deleted. Folded per
   * ruling Q5 = A ({@link objectPermissionGrants}): `allowRead` bounds both,
   * `modifyAllRecords` implies both, `manageRecycleBin` implies
   * `allowRestoreOwnDeleted`, and `allowDelete` implies neither.
   */
  allowRestoreOwnDeleted: z.boolean().optional().describe('Recycle bin: restore the entries of this object the caller deleted. Bounded by read; implied by manageRecycleBin and modifyAllRecords, not by allowDelete.'),
  manageRecycleBin: z.boolean().optional().describe('Recycle bin administration on this object: restore any entry, not only your own, and purge (the permanent delete, purging one entry, emptying the object\'s entries). Bounded by read; implied by modifyAllRecords.'),

  /** 
   * View All Records: Super-user read access. 
   * Bypasses Sharing Rules and Ownership checks.
   * Equivalent to Microsoft Dataverse "Organization" level read access.
   *
   * [The field-axis split, ruling of record 6912661484, step 3] It widens
   * which RECORDS the caller reads and nothing else: it casts no field vote,
   * so a field another set hides with `readable: false` stays hidden from its
   * holders. Reading every field is `viewAllFields`. Until protocol 19 it
   * voted `readable: true` on every field of the object; `os migrate meta
   * --from 18` writes `viewAllFields: true` beside it in an older source.
   */
  viewAllRecords: z.boolean().default(false).describe('View All Data (Bypass Sharing): reads every record of the object. Casts no field vote: a field another permission set hides stays hidden; reading every field is viewAllFields.'),
  
  /**
   * Modify All Records: Super-user write access.
   * Bypasses Sharing Rules and Ownership checks — as RECORD SHARING computes
   * them, i.e. on every object `ISharingService` enforces on, which is any
   * object carrying an owner field (the common case, and the one this bit is
   * granted for). On a `public_read_write` object sharing enforces nothing on
   * EDIT (everyone edits), and its DELETE is answered by ownership like any
   * owned object's, so this bit deletes there too (ruling of record
   * 7288570890).
   * Equivalent to Microsoft Dataverse "Organization" level write access.
   *
   * [#6698] It is NOT a bypass of every ownership check the platform runs. On
   * an object with NO owner field record sharing does not enforce at all —
   * `checkEdit` / `checkDelete` answer `abstain` before the bypass is ever
   * probed (#6428's tri-state) — so the platform's own row-level WRITE floor
   * (`created_by == current_user.id`, shipped as the wildcard
   * `owner_only_writes` / `owner_only_deletes` policies that answer #1985)
   * stays in force, and a by-id write to another user's row is still refused.
   * Measured and pinned in plugin-security's
   * `row-write-widener-composition.test.ts`. Widening that cell would be a
   * RUNTIME change in `plugin-sharing` (option B on #6698) and is deliberately
   * not taken — what moved here is only the declaration, so that it stops
   * over-claiming (ADR-0049 `declared ≠ enforced`).
   *
   * [#25575] It includes DELETE (and transfer), as Salesforce's "Modify All"
   * does. An entry that omits `allowDelete` parses to `allowDelete: true`, and
   * an explicit `allowDelete: false` beside it is refused, because the
   * evaluator never reads it. "Edit every record, delete none" is a `criteria`
   * sharing rule with `accessLevel: 'edit'`, not this bit.
   *
   * [The field-axis split, ruling of record 6912661484, step 3] Like View All
   * it casts no field vote: a field another set hides or locks stays hidden
   * or locked, and so does a field this set's own row hides or locks. Until
   * protocol 19 it voted `readable: true` and `editable: true` on every field
   * of the object, its own rows included.
   */
  modifyAllRecords: z.boolean().default(false).describe('Modify All Data (Bypass Sharing) — bypasses sharing rules and ownership on the objects record sharing enforces on; on an object with NO owner field sharing abstains, so the platform created_by write floor still applies. Includes delete: an omitted allowDelete parses to true, and an explicit allowDelete: false beside it is refused. Casts no field vote: field rows (this set\'s and others\') still hide or lock their fields; reading every field is viewAllFields.'),

  /**
   * View All Fields: a READ vote on every field of the object, fields added
   * later included (ADR-0066 D2 ⑧; the field-axis split ruled on the
   * decision card, ruling of record 6912661484, letter A).
   *
   * - It casts NO edit vote (ruled: read-only). An edit comes from the
   *   default (a field no set names follows the object grant) or from an
   *   explicit `editable: true` field row.
   * - Inside one set, specific beats general: the set's own field row on the
   *   same object is its whole say on that field, so an own
   *   `readable: false` row means this set casts no read vote there.
   * - It is a FIELD vote only: it grants no object access (pair it with
   *   `allowRead`), widens no record (that is `viewAllRecords`), and plays no
   *   part in the private-posture wildcard rule or in any admin posture.
   * - Allowed on the `'*'` wildcard entry, where it votes on every object the
   *   set does not name explicitly (the same lookup the super-user bits take).
   *
   * It is the ONLY object-wide bit that votes on fields: since protocol 19
   * `viewAllRecords` / `modifyAllRecords` cast no field vote (step 3 of the
   * split). The built-in admin sets carry it on `'*'`, and `os migrate meta
   * --from 18` writes it beside either bit in an older source, so a migrated
   * set keeps every read those bits voted.
   *
   * Deliberately OPTIONAL (no Zod default), like `allowExport`: a default
   * would materialize the key into every parsed entry, and a runtime built
   * before the key existed refuses a key it does not know.
   */
  viewAllFields: z.boolean().optional().describe('View All Fields: a read vote on every field of this object, including fields added later. Casts no edit vote: edits come from the default or from explicit editable: true field rows. A field row of the same set beats it, so an own readable: false row keeps the field hidden for this set. Grants no object access and widens no record. Allowed on the \'*\' entry.'),

  /**
   * [ADR-0057 D1] Read access DEPTH (Dataverse-style access level), layered on
   * top of OWD. For owner-scoped (`private`) objects it widens the owner-match:
   * `own` (owner only) | `own_and_reports` (me + my sys_user.manager_id
   * report chain) | `unit` (my business unit) | `unit_and_below` (my BU +
   * descendants) | `org` (whole tenant). Unset = `own` baseline. Resolved into
   * an `owner_id IN (…)` set at request time; sharing rules still widen on top.
   */
  readScope: ObjectAccessScopeSchema.optional().describe('[ADR-0057 D1] Read depth: own|unit|unit_and_below|org'),
  /** [ADR-0057 D1] Write (edit/delete) access DEPTH — same enum as readScope. */
  writeScope: ObjectAccessScopeSchema.optional().describe('[ADR-0057 D1] Write depth: own|unit|unit_and_below|org'),
}));

/**
 * Object-level permission entry — {@link ObjectPermissionBaseSchema} behind
 * the [#12840] retired-default residue stage.
 *
 * The published 17.x toolchain materialized `allowRestore: false` /
 * `allowPurge: false` into every permission entry of every artifact it built
 * (the keys carried Zod defaults before #12497 retired them), so the parse
 * accepts exactly that emitted default as inert residue and STRIPS it — the
 * parsed output carries neither key, and a round-trip converges to the clean
 * shape. Any NON-default value (`true`) still lands on the untouched #12497
 * tombstone with its prescription. Maintainer ruling 2026-08-28 (recorded on
 * objectstack-ai/cloud#1685): a retired key that had a schema default is
 * refused only when it carries a non-default value.
 *
 * ## [#17425] What a consumer of PARSED output can observe: effectively nothing
 *
 * Every spelling reachable from JSON is gone by the time you hold parsed data:
 * `false` is stripped, and every other JSON-expressible value (`true`,
 * `"true"`, `"false"`, `0`, `1`, `null`) throws before a parsed object exists.
 * So on validated data `permissions.allowRestore` is always `undefined`, which
 * makes `if (permissions.allowRestore)` and `permissions.allowRestore === true`
 * dead code — a post-parse guard against either bit can never fire, and
 * `=== true` is no fix for a truthiness check because a raw `true` never
 * survives the parse either.
 *
 * ONE observation survives, and it is not reachable from JSON: an in-memory
 * TS/JS input carrying an EXPLICIT `undefined` (`{ allowRestore: undefined }`
 * — the shape a spread of an object that once carried the key produces) parses,
 * and the key survives as an OWN property whose value is `undefined`. So
 * `'allowRestore' in parsed` can be `true` while the value is still undefined;
 * `JSON.parse(JSON.stringify(parsed))` drops it again. Measured and pinned in
 * `permission.test.ts`.
 *
 * ⇒ A `false`-versus-other distinction has a live consumer only in PRE-PARSE /
 * raw-source tooling — a linter or migration tool reading `objectstack.json`
 * (or a `.ts` source) before validation, where `false` is inert legacy residue
 * and any other value is a hard ADR-0049 violation. Those two facts deserve
 * different messages; a presence or truthiness check on raw input conflates
 * them, and the same check on parsed output measures nothing at all.
 */
export const ObjectPermissionSchema = lazySchema(() =>
  // [#25575] The outermost stage sees the RAW entry, so it is the one place an
  // omitted `allowDelete` is still distinguishable from an authored `false`.
  withModifyAllDeleteMaterialized(acceptRetiredDefaultResidue(
    // [#16870] The contradictory-pair refusal rides on the BASE, inside the
    // residue stage, for two measured reasons. (1) In zod 4 `.superRefine()`
    // on a `ZodObject` returns a `ZodObject` that keeps `.shape`, while the
    // same call on the residue PIPE returns a schema with no `.shape` — and
    // the pipe's read-through `shape` is what shape-reading consumers and the
    // schema walkers duck-test. (2) `EffectiveObjectPermissionSchema` below
    // extends `ObjectPermissionBaseSchema` — the UNREFINED base — so the WIRE
    // surface stays tolerant, which is the #4001 authorable/wire split: a
    // server still running an older toolchain may emit a stored pair in an
    // effective-permission response, and an older client must not crash on it.
    ObjectPermissionBaseSchema.superRefine((value, ctx) => {
      checkScopeAgainstSuperUserBits(value, ctx);
      checkWriteImpliesRead(value, ctx);
    }),
    OBJECT_PERMISSION_RETIRED_KEY_RESIDUE,
  )),
);

/**
 * [#25575] Put {@link materializeModifyAllDelete} in front of the authoring
 * schema, keeping the read-through `shape` the residue stage gives it (the
 * schema walkers duck-test `shape`, and a `z.preprocess` pipe has none of its
 * own). Only the authoring schema takes this stage:
 * {@link EffectiveObjectPermissionSchema} is the tolerant wire surface and
 * extends the unrefined base.
 */
function withModifyAllDeleteMaterialized<S extends z.ZodType & { readonly shape: z.ZodRawShape }>(
  schema: S,
): z.ZodType<z.output<S>, z.input<S>> & { readonly shape: S['shape'] } {
  const pipe = z.preprocess(materializeModifyAllDelete, schema);
  Object.defineProperty(pipe, 'shape', {
    configurable: true,
    get: () => schema.shape,
  });
  return pipe as unknown as z.ZodType<z.output<S>, z.input<S>> & { readonly shape: S['shape'] };
}

/**
 * RESPONSE-side extension of {@link ObjectPermissionSchema} carrying the
 * server-resolved effective API operation set for one object (#3391).
 *
 * This lives on the *response* surface only (e.g. `/me/permissions`,
 * `GetEffectivePermissionsResponse`) — the authoring `ObjectPermissionSchema`
 * is deliberately NOT extended, so a permission-set author can never declare a
 * meaningless `apiOperations` key (the server is the only adjudicator; the
 * frontend consumes the effective set it hands down, never a raw whitelist).
 *
 * The field is named `apiOperations` (not `operations`) to avoid colliding with
 * the view schema's `operations`. It is the enum-ordered closure produced by
 * `@objectstack/spec/data` `effectiveOperationsArray`, present only for objects
 * whose `apiMethods` whitelist actually tightens exposure; absent = the client
 * falls back to its default-allow behavior (old backend / unrestricted object).
 */
export const EffectiveObjectPermissionSchema = lazySchema(() =>
  // [#12840] The same retired-default residue stage as the authoring schema:
  // a server still running the published 17.x toolchain emits
  // `allowRestore: false` / `allowPurge: false` in its effective-permission
  // responses (the defaults were materialized server-side), so the wire parse
  // accepts-and-strips exactly that residue too; `true` keeps the tombstone
  // refusal. Extends the BASE object — the tolerance wrapper is a pipe, not a
  // `ZodObject`.
  acceptRetiredDefaultResidue(
    (ObjectPermissionBaseSchema as unknown as z.ZodObject<z.ZodRawShape>).extend({
      apiOperations: z.array(ApiOperationSchema).optional().describe(
        'Server-resolved effective API operations for this object. Present only when the object tightens exposure via apiMethods; absent = default-allow. The frontend renders this effective set, never the raw whitelist. Vocabulary is the EFFECTIVE ApiOperation set (six primitives + eight derived verbs), not the authored six-value ApiMethod enum.',
      ),
      // WIRE shape: `.extend()` inherits the authoring schema's `.strict()`, and a
      // strict response parser is forward-incompatible — a newer server adding a
      // response key would crash an older client. `.strip()` restores zod-default
      // tolerance here; strictness is an AUTHORING-side contract only (#4001's
      // authorable/wire split).
    }).strip(),
    OBJECT_PERMISSION_RETIRED_KEY_RESIDUE,
  ),
);
export type EffectiveObjectPermission = z.input<typeof EffectiveObjectPermissionSchema>;

/**
 * [#19461] The one sentence a blank {@link AdminScopeSchema} `businessUnit`
 * is refused with. It names what a valid anchor IS, because the author most
 * likely to write a blank one is an agent that knew the key was required and
 * did not yet know the unit.
 *
 * Module-private, like {@link checkScopeAgainstSuperUserBits}: its one
 * consumer is the refinement below, and exporting it would add a constant to
 * the published API surface for no caller.
 */
const ADMIN_SCOPE_BUSINESS_UNIT_BLANK =
  'A blank businessUnit is not a delegation boundary: businessUnit is the sys_business_unit.name '
  + '(machine name) of the business unit at the root of the subtree this scope delegates, and an '
  + 'empty or whitespace-only value names no unit, so the scope anchors no subtree. Write the root '
  + 'unit\'s machine name, e.g. businessUnit: \'north_america\', or remove adminScope if this '
  + 'permission set should not delegate administration.';

/**
 * [#23488] The prescriptions the two retired delegation rights are refused
 * with — `manageBindings` and `authorEnvironmentSets` (ADR-0049
 * enforce-or-remove; ruling of record 6181988435, letter A).
 *
 * Both named a door that no longer exists. `manageBindings` gated the
 * `sys_position_permission_set` binding rows and `authorEnvironmentSets` the
 * `sys_permission_set` rows; ADR-0131 D3 retired both objects. A position's
 * sets are part of its definition and a permission set is a definition, and
 * both are written through the metadata door, which admits a
 * `manage_metadata` holder (the platform operator under a wall) and reads no
 * `adminScope`. So a delegate who "may bind" or "may author" was granted
 * nothing — while the flag still counted in the delegated-admin gate's
 * strict-containment comparison, where an inert `true` on the delegate's
 * side let an otherwise EQUAL scope through the equal-scope refusal.
 *
 * Module-private for the reason {@link ADMIN_SCOPE_BUSINESS_UNIT_BLANK} gives.
 */
const ADMIN_SCOPE_MANAGE_BINDINGS_REMOVED =
  '`permission.adminScope.manageBindings` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove, ADR-0090 D12) — '
  + 'nothing honoured it once the position-to-permission-set binding rows it gated were retired: a position\'s sets are '
  + 'part of its definition (ADR-0131 D3), and that definition is written through the metadata door, which admits a '
  + '`manage_metadata` holder and reads no adminScope. Delete the key; a delegate\'s scope is placement, assignment and '
  + 'the allowlist — `businessUnit` with `includeSubtree`, `manageAssignments`, and `assignablePermissionSets`. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const ADMIN_SCOPE_AUTHOR_ENVIRONMENT_SETS_REMOVED =
  '`permission.adminScope.authorEnvironmentSets` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove, ADR-0090 D12) — '
  + 'nothing honoured it once permission sets stopped being rows: a permission set is an environment metadata '
  + 'definition (ADR-0131 D3), written through the metadata door, which admits a `manage_metadata` holder and reads no '
  + 'adminScope. Delete the key; a delegate\'s scope is placement, assignment and the allowlist — `businessUnit` with '
  + '`includeSubtree`, `manageAssignments`, and `assignablePermissionSets`. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * [#23891] The prescription for the retired authored key
 * `PermissionSetSchema.managedBy` — see the tombstone on that schema.
 */
const PERMISSION_SET_MANAGED_BY_REMOVED =
  '`permission.managedBy` was removed in @objectstack/spec 18 (ADR-0049 enforce-or-remove, ADR-0086 D3) — '
  + 'nothing ever read the authored key: no seeder, package upgrade or lock consulted it, so `package` never made '
  + 'a set upgrade-owned and `platform` or `user` never shielded one from an upgrade. Delete the key; a set\'s '
  + 'provenance is the package that ships it, decided from that package\'s artifact and recorded as `packageId`, '
  + 'and a set authored in this system carries neither. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * [ADR-0090 D12] Delegated-administration scope.
 *
 * Attaches to a permission set (and is therefore distributed via positions,
 * audited in the same tables, and explained by the same engine as every other
 * grant). Declares WHERE a delegate may administer (a business-unit subtree),
 * WHAT they may do there (manage user↔position assignments, and direct
 * user↔set grants), and WHICH permission sets they may hand out (the
 * anti-self-escalation allowlist — a delegate can never assign, to others or
 * themselves, a set outside it).
 *
 * Runtime enforcement lives in `@objectstack/plugin-security`'s delegated-admin
 * write gate on `sys_user_position` / `sys_user_permission_set`. Tenant-level
 * admins (ADR-0066 superuser wildcard) are exempt; the `everyone`/`guest`
 * audience anchors stay tenant-level only — no delegated scope can touch them.
 *
 * [#23488] It no longer declares position↔set bindings or the authoring of
 * environment sets: `manageBindings` and `authorEnvironmentSets` are
 * `retiredKey()` tombstones below. A position's sets and a permission set's
 * body are environment definitions (ADR-0131 D3), written through the
 * metadata door under `manage_metadata`, so neither right had a door to
 * honour it. The ADR-0087 D2 conversion
 * `permission-admin-scope-binding-authoring-removed` strips both from stored
 * rows and built artifacts; the D3 record is the semantic entry
 * `permission-admin-scope-binding-authoring-retired`.
 */
export const AdminScopeSchema = lazySchema(() => strictObject(
  {
    surface: 'this admin scope',
    history:
      'Until this shape was closed, these were dropped silently — the scope still parsed, so a delegation ' +
      'boundary the author intended was never enforced.',
  },
  {
  /**
   * Root of the delegated subtree — `sys_business_unit.name` (machine name,
   * portable across environments). Required, and required NON-BLANK.
   *
   * [#19461] The key is the scope's only required one, and every other key is
   * scoped TO it, so an empty or whitespace-only value satisfied the
   * requirement while naming no subtree. Refused here with a NON-TRANSFORMING
   * refinement, deliberately never `.trim()`: `saveMetaItem` persists the
   * submitted body verbatim rather than the parsed value, so a transform would
   * validate one string and store another — and the delegated-admin gate looks
   * the anchor up by exact name. A real name therefore parses byte-identical,
   * padding included. The absent key keeps its own `invalid_type` refusal: the
   * refinement never runs on a non-string.
   *
   * Stored scopes are not rewritten (no lossless rewrite exists — the root
   * cannot be inferred): a stored blank anchor is refused on its next write,
   * and the ADR-0087 semantic entry `admin-scope-business-unit-blank-refused`
   * records it.
   */
  businessUnit: z.string()
    .refine(NON_BLANK_STRING, { message: ADMIN_SCOPE_BUSINESS_UNIT_BLANK })
    .describe(
      '[ADR-0090 D12] Delegation boundary: sys_business_unit.name of the subtree root. Required and '
      + 'non-blank: an empty or whitespace-only value names no business unit and is refused.',
    ),
  /** Whether the scope covers the whole subtree under `businessUnit` (default) or that single unit only. */
  includeSubtree: z.boolean().default(true).describe('Cover descendant business units too (default true)'),
  /** May create/update/delete `sys_user_position` assignments (and direct `sys_user_permission_set` grants) within the boundary. */
  manageAssignments: z.boolean().default(false).describe('Manage user↔position assignments within the subtree'),
  /**
   * REMOVED (#23488): the binding rows it gated are retired, and a position's
   * sets are written through the metadata door, which reads no adminScope.
   * The key was DEFAULTED (`false`), so a 17.x parse wrote it into every scope
   * it emitted; the `acceptRetiredDefaultResidue` stage is NOT adopted (the
   * `email_template.isSystem` precedent): stored rows and built artifacts are
   * healed by the replayed D2 conversion, and an authored source meets the
   * prescription.
   */
  manageBindings: retiredKey(ADMIN_SCOPE_MANAGE_BINDINGS_REMOVED),
  /**
   * REMOVED (#23488): a permission set is an environment definition written
   * through the metadata door, which reads no adminScope. Defaulted like
   * `manageBindings`, and healed the same way.
   */
  authorEnvironmentSets: retiredKey(ADMIN_SCOPE_AUTHOR_ENVIRONMENT_SETS_REMOVED),
  /**
   * The anti-self-escalation core: permission-set NAMES the delegate may
   * assign. Every set reached by a delegated write must be in this list;
   * granting a set that itself carries an adminScope additionally requires the
   * grantor's scope to STRICTLY contain the granted one.
   */
  assignablePermissionSets: z.array(z.string()).default([]).describe('Allowlist of permission-set names the delegate may hand out'),
}));

export type AdminScope = z.input<typeof AdminScopeSchema>;
/** Post-parse shape of {@link AdminScope} — defaults applied, transforms run (ADR-0122). */
export type AdminScopeParsed = z.infer<typeof AdminScopeSchema>;

/**
 * [Ruling of record 6408558941, letter A] The two sentences a field
 * permission's row condition is refused with. Module-private for the reason
 * {@link ADMIN_SCOPE_BUSINESS_UNIT_BLANK} gives.
 */
const FIELD_PERMISSION_WHEN_BLANK =
  'A blank `when` is not a row condition: write the rows this entry votes on as a predicate in the '
  + 'language `rowLevelSecurity[].using` is written in (e.g. when: \'status in ["approved", "active"]\'), '
  + 'or remove the key so the entry votes on every row.';

const FIELD_PERMISSION_WHEN_ON_READABLE =
  'A `when` reaches the EDIT vote only: reads are judged row-blind, so `readable: false` beside a `when` '
  + 'would declare a per-row read lock the runtime does not deliver (the field would be hidden on every '
  + 'row, or on none). Keep `readable: true` (the default) on a row-conditioned entry; to hide the field '
  + 'on every row, declare `readable: false` on an entry without `when`.';

/**
 * [#34664] The two sentences an acknowledged roll-up read is refused with.
 * Module-private for the reason {@link ADMIN_SCOPE_BUSINESS_UNIT_BLANK} gives.
 */
const FIELD_PERMISSION_ROLLUP_REASON_BLANK =
  'A blank `rollupSourceUnreadableReason` acknowledges nothing: write why holders of this set may read the '
  + 'roll-up summary although they cannot read the child data it aggregates, or remove the key so `os lint` '
  + 'keeps reporting the `security-rollup-source-unreadable` warning.';

const FIELD_PERMISSION_ROLLUP_REASON_ON_HIDDEN =
  'A `rollupSourceUnreadableReason` acknowledges that holders of this set READ a roll-up summary over child data '
  + 'they cannot read, so it is refused beside `readable: false`: that entry declares no read of the column, so there '
  + 'is nothing to acknowledge. Keep `readable: true` (the default) to acknowledge the read, or remove the reason to keep the '
  + 'column hidden.';

/**
 * Field Level Security (FLS)
 *
 * [Ruling of record 6408558941, letter A — ADR-0066 ⑧ note of 2026-10-26] An
 * entry may carry a row condition, `when`, in the language the RLS `using`
 * predicate is written in. It narrows WHERE the entry votes: on a row the
 * condition matches, the entry votes as declared; on any other row the entry
 * is absent, so the most-permissive merge
 * (`PermissionEvaluator.getFieldPermissions`) is unchanged. Beside the
 * declaring sets, a set carrying `viewAllFields` on the object votes
 * `readable: true` on every field of it, on every row, and never an edit
 * (the field-axis split, ruling of record 6912661484), except a field its OWN
 * entry declares `readable: false`: that row binds the set's own holders.
 * `viewAllRecords` and `modifyAllRecords` cast no field vote since protocol
 * 19 (until then they voted on every field, ruling of record 6573563853).
 * Otherwise union without deny is unchanged. The write gate
 * judges it on the stored row before an update and on the incoming row of an
 * insert. It reaches the EDIT vote only: reads are row-blind (per-row masking
 * waits for a measured need), so `readable: false` beside a `when` is refused
 * at parse time — a per-row read lock the runtime would not deliver. The
 * cross-key rule is a refinement, declared as a dropped-refinement site; the
 * published JSON Schema states it in `when`'s description.
 *
 * [#34664] `rollupSourceUnreadableReason` is read at AUTHORING time only, by
 * `os lint`'s `security-rollup-source-unreadable` rule: on the set's entry for
 * a `summary` column it acknowledges a meant pair — this set reads the roll-up
 * although it cannot read the child data the roll-up aggregates — and turns
 * that one finding (this set × this column) into an `info` note quoting the
 * reason. The runtime reads no part of the KEY, and the server never sends it
 * on the permission responses that reuse this shape. The ENTRY that carries it
 * is an ordinary declaring entry, though: it votes `readable: true` (its
 * default) in the field merge, where only declaring sets vote and the most
 * permissive vote wins, so on a set that had no entry for the column, adding
 * one to carry the reason restores the column for holders whose other sets mask
 * it. A blank reason, and a reason beside `readable: false` (the entry declares
 * no read, so there is nothing to acknowledge), are refused at parse time.
 */
export const FieldPermissionSchema = lazySchema(() => strictObject(
  {
    surface: 'this field permission',
    aliases: {
      read: 'readable',
      visible: 'readable',
      write: 'editable',
      edit: 'editable',
      update: 'editable',
      condition: 'when',
      where: 'when',
      filter: 'when',
    },
    guidance: {
      hidden:
        '`hidden` is not a FieldPermission key — FLS is declared positively: set ' +
        '`readable: false` to hide the field.',
    },
    history:
      'Until this shape was closed, these were dropped silently — the entry still parsed, so field-level ' +
      'security the author intended was never applied.',
  },
  {
  /** Can see this field */
  readable: z.boolean().default(true).describe('Field read access'),
  /** Can edit this field */
  editable: z.boolean().default(false).describe('Field edit access'),
  /**
   * The rows this entry votes on. Absent, the entry votes on every row.
   * Present, the entry votes only on rows the predicate matches and is absent
   * on the rest — for the EDIT vote; the read vote is row-blind.
   */
  when: z.string()
    .refine(NON_BLANK_STRING, { message: FIELD_PERMISSION_WHEN_BLANK })
    .optional()
    .describe(
      'Row condition narrowing where this entry votes, authored in canonical CEL like `rowLevelSecurity[].using` '
      + '(a field of this object compared with a literal or a `current_user.*` value using `==`, `!=`, `<`, `<=`, `>`, '
      + '`>=` or `in`, combined with `&&` / `||`; e.g. status in ["approved", "signing", "active"]). Absent, the entry '
      + 'votes on every row. Present, the entry votes as declared on the rows the condition matches and is ABSENT on '
      + 'every other row, so the most-permissive merge across the caller\'s sets is unchanged: a set that locks a '
      + 'field only from a stage onward does not lock the rows before it, and a co-held set that says nothing about '
      + 'the field still lifts nothing. A set carrying `viewAllFields` on the object (its own entry for the object, '
      + 'otherwise its `\'*\'` wildcard) votes `readable: true` on every field, on every row, and never an edit, so a '
      + 'row-conditioned lock binds its holders; `viewAllRecords` and `modifyAllRecords` cast no field vote. '
      + 'Otherwise union without deny is unchanged. The write gate judges the condition '
      + 'on the stored row BEFORE an update (so a lock on `status in [...]` holds on an approved row even when the '
      + 'write changes `status`) and on the incoming row of an insert, as the caller sent it. It reaches the EDIT vote '
      + 'only — reads are judged row-blind — so `readable: false` beside a `when` is refused at parse time: keep '
      + '`readable: true` (the default) on a row-conditioned entry. Where no row can be judged (a predicate update '
      + 'with no row address, a stored row the caller cannot read, a condition that does not resolve for the '
      + 'request) the entry is judged as its lock: it contributes no edit grant on that write. Validated like an RLS '
      + 'predicate at authoring and publish time: the fields it names must exist on the entry\'s object and it may '
      + 'not reach across a relation; a condition that cannot be lowered is refused there, never dropped at runtime. '
      + 'Readers that hold no row (`/auth/me/permissions`, the object-wide field projections, the write preview on an '
      + 'update) report a row-conditioned entry as its lock, so a client never advertises an edit the gate refuses. '
      + 'The record-scoped field projection (`GET /data/{object}/{id}/field-access`, the answer a record\'s edit form '
      + 'reads) holds the row: it judges the condition on the stored row exactly as the write gate does on an update '
      + 'of that row, so a lock that applies only from a stage onward disables the field only on the rows it names.',
    ),
  /**
   * [#34664] Why this set is MEANT to read a roll-up summary over child data it
   * cannot read. Authoring-time only: `os lint` reads it on the set's entry for
   * a `summary` column and reports `security-rollup-source-unreadable` for that
   * set and column as an `info` note quoting the reason, instead of a warning
   * `--strict` fails on. The runtime does not read the key; the entry carrying
   * it votes `readable: true` in the field merge like any declaring entry.
   */
  rollupSourceUnreadableReason: z.string()
    .refine(NON_BLANK_STRING, { message: FIELD_PERMISSION_ROLLUP_REASON_BLANK })
    .optional()
    .describe(
      'Authoring-time acknowledgement, read only by `os lint` (the runtime does not read it): why holders of this '
      + 'set are meant to read this roll-up `summary` column although the set cannot read the child object, the '
      + 'aggregated child field or a child field the roll-up\'s `filter` tests (e.g. \'Service staff read account '
      + 'totals but not invoice rows\'). Declared on the set\'s entry for the summary column, it turns that set\'s '
      + '`security-rollup-source-unreadable` warning for the column into an `info` note quoting the reason, so '
      + '`os lint --strict` passes; every other finding is unchanged. The runtime does not read the key, but the entry '
      + 'that carries it is an ordinary declaring entry: it votes `readable: true` in the field merge (only declaring '
      + 'sets vote, and the most permissive vote wins), so on a set that had no entry for the column, adding one to '
      + 'carry the reason restores the column for holders whose other sets mask it. A blank reason is refused, and so '
      + 'is a reason beside `readable: false`, an entry that declares no read to acknowledge.',
    ),
}).refine(
  // The cross-key rule: a condition reaches the edit vote only, so an entry
  // that conditions a read lock is refused rather than enforced row-blind
  // (hidden on every row) or dropped (hidden on none) — either would be a
  // declaration the runtime does not deliver (ADR-0049). A refinement because
  // no projectable arm states "when `when` is present, `readable` is `true`";
  // the JSON Schema says it in `when`'s description and the site is on the
  // dropped-refinements ledger.
  (p) => p.when === undefined || p.readable !== false,
  { message: FIELD_PERMISSION_WHEN_ON_READABLE, path: ['when'] },
).refine(
  // [#34664] The acknowledgement names a READ of the roll-up; beside a mask
  // there is no read, so the declaration would promise nothing. Refused
  // rather than ignored, the same shape as the `when` rule above.
  (p) => p.rollupSourceUnreadableReason === undefined || p.readable !== false,
  { message: FIELD_PERMISSION_ROLLUP_REASON_ON_HIDDEN, path: ['rollupSourceUnreadableReason'] },
));

/**
 * Permission Set Schema
 * Defines a collection of permissions that can be assigned to users.
 * 
 * DIFFERENTIATION (ADR-0090):
 * - Permission Set: the ONLY capability container — union-merged, additive.
 * - Position (src/identity/position.zod.ts): flat distribution group that
 *   binds sets to people. There is no Profile concept (ADR-0090 D2).
 * - Business Unit: the visibility hierarchy (ADR-0057).
 * 
 * **NAMING CONVENTION:**
 * Permission set names MUST be lowercase snake_case to prevent security issues.
 * 
 * @example Good permission set names
 * - 'read_only'
 * - 'system_admin'
 * - 'standard_user'
 * - 'api_access'
 * 
 * @example Bad permission set names (will be rejected)
 * - 'ReadOnly' (camelCase)
 * - 'SystemAdmin' (mixed case)
 * - 'Read Only' (spaces)
 */
/** Semantic near-misses borrowed from neighbouring schemas / products. */
const PERMISSION_SET_KEY_ALIASES: Readonly<Record<string, string>> = {
  objectpermissions: 'objects',
  entities: 'objects',
  entitypermissions: 'objects',
  fieldpermissions: 'fields',
  fls: 'fields',
  fieldlevelsecurity: 'fields',
  tabs: 'tabPermissions',
  tabvisibility: 'tabPermissions',
  rls: 'rowLevelSecurity',
  rowlevelsecurityrules: 'rowLevelSecurity',
  policies: 'rowLevelSecurity',
};

export const PermissionSetSchema = lazySchema(() => strictObject(
  {
    surface: 'this permission set',
    aliases: PERMISSION_SET_KEY_ALIASES,
    guidance: {
      // ── Tombstones for RETIRED keys (upgrade prescriptions; they age out ~two
      //    majors after removal — pattern of data/object.zod.ts UNKNOWN_KEY_GUIDANCE).
      contextVariables:
        '`contextVariables` was removed by ADR-0105 D11 (enforce-or-remove, ADR-0049): it ' +
        'was authorable but had zero runtime consumers. A custom membership set a policy ' +
        'needs as `field IN (current_user.<key>)` is staged by a registered rlsMembership ' +
        'resolver; a constant belongs inline in the policy\'s `using` expression.',
      isProfile:
        '`isProfile` was removed by ADR-0090 D2 — there is no Profile concept. Permission ' +
        'sets are the only capability container; use `isDefault` to mark the app baseline ' +
        'bound to the built-in `everyone` position.',
      // ── Wrong-layer pointers for keys that are never authored on a set.
      profiles:
        '`profiles` is not a PermissionSet field (ADR-0090 D2: no Profile concept). ' +
        'Distribution is a position\'s job — a position names the sets it distributes ' +
        'in its own `permissionSets`, never the set itself.',
      roles:
        '`roles` is not a PermissionSet field — ObjectStack has no role hierarchy: ' +
        'capability = permission sets (union-merged), distribution = positions, ' +
        'visibility depth = business units (ADR-0057 / ADR-0090).',
      users:
        '`users` is not a PermissionSet field — assignment is a runtime binding ' +
        '(`sys_user_permission_set` / positions), never authored on the set (ADR-0090).',
    },
    history:
      'Until this shape was closed, these were dropped silently — the set still parsed, so the author ' +
      'believed a capability boundary was declared that the runtime never saw.',
  },
  {
  // [ADR-0131 D3] The catalog is environment-level: there is no
  // organization-level catalog, so a name is one item in the security catalog
  // the environment serves. This `describe()` is the SOURCE of the generated
  // reference page (`content/docs/references/security/permission.mdx`); its
  // earlier "unique per organization" (#8554) read the retired
  // `sys_permission_set` row's index. [ADR-0150 D2/D9] A set is identified by
  // its package and name, so a name has one holder per namespace (the one
  // predicate is `permissionSetHoldersMeet`, `@objectstack/core`); positions
  // and capabilities keep one name per deployment.
  /** Permission set name; a set is identified by its package and name, one holder of a name per namespace */
  name: SnakeCaseIdentifierSchema.describe('Permission set name (lowercase snake_case). A set is identified by its package and name: a name has one holder per namespace, so packages of two namespaces may each hold a set of one name, while two packages of one namespace, a package with no namespace, a platform package (base, system, sys), the environment and the platform-requested guest_portal share one set of it'),
  
  /** Display label */
  label: z.string().optional().describe('Display label'),

  /**
   * Human-readable description of the set. The built-in default sets have always authored it —
   * but until #4001 the schema could not represent it, so it was silently
   * stripped at parse (the ADR-0078 §3 inverse-drift class); the `.strict()`
   * gate surfaced the gap and it is now declared.
   */
  description: z.string().optional().describe('Human-readable description shown in Setup'),

  /**
   * [ADR-0086 D3] Owning package for a package-shipped permission set
   * (absent ⇒ environment-authored). Persisted on `sys_permission_set`
   * records, this is what makes the metadata↔config boundary machine-checkable and package
   * uninstall well-defined (remove the package's own sets).
   *
   * The owner is the package that ships the set or that it is saved into:
   * every reader of a set's owner reads that binding. So every door that files
   * a set under a package refuses a body `packageId` that disagrees with it —
   * another package's id, or any value on a set no package ships or saves —
   * rather than accept it and override it silently; a value equal to the
   * binding is accepted. The doors: the stack schema (`defineStack`,
   * `os validate`, `os build`, the artifact load), the package registration
   * (`ObjectQL.registerApp`), and the metadata save, restore and publish doors.
   * One judge serves them all: `judgePermissionSetOwnerBinding`
   * (`permission-set-owner-binding.ts`).
   */
  packageId: z.string().optional().describe('[ADR-0086 D3] Owning package id for a package-shipped set (absent = env-authored); a value that disagrees with the package that ships the set, or that it is saved into, is refused by the stack schema (defineStack, os validate, os build), the package registration, and the metadata save, restore and publish doors'),

  /**
   * REMOVED (#23891, ADR-0049 enforce-or-remove): the authored per-record
   * provenance `package | platform | user` (ADR-0086 D3). No code ever read
   * the AUTHORED key — the retired `bootstrapDeclaredPermissions` seeder
   * stamped the `sys_permission_set.managed_by` COLUMN and never read
   * `ps.managedBy`, and the packaged-set lock decides provenance from the
   * package's artifact — so the key promised upgrade behaviour nothing kept.
   * The column is a different surface and is untouched, as is the
   * `sys_permission_set` TABLE's object-affordance `managedBy: 'config'`.
   * The ADR-0087 D2 conversion `permission-set-managed-by-removed` strips the
   * key from stored rows and built artifacts; the D3 record is the semantic
   * entry `permission-set-managed-by-retired`.
   */
  managedBy: retiredKey(PERMISSION_SET_MANAGED_BY_REMOVED),

  /**
   * [ADR-0090 D5] Marks this set as the app's baseline for the built-in
   * `everyone` position (default grants for authenticated users). Two tracks
   * consume it (#2926 ②):
   *
   *  - **App-level** (the set is declared by the served app itself): the CLI
   *    resolves the first `isDefault` set as the SecurityPlugin's
   *    `fallbackPermissionSet`, and the plugin IDEMPOTENTLY AUTO-BINDS it to
   *    `everyone` at boot — after a high-privilege-bits check refuses
   *    dangerous sets. Without this a fresh deploy boots with zero bindings
   *    and every persona silently degrades.
   *  - **Package-level** (the set ships in an installed package with a
   *    `packageId`): never auto-bound — it materializes a pending
   *    `sys_audience_binding_suggestion` row that an admin confirms in Setup:
   *    one caller holding `manage_metadata` accepts it once for the whole
   *    deployment, and the `everyone` definition is then derived to carry it.
   *
   * Carries no runtime semantics of its own beyond these boot-time effects.
   * (The former `isProfile` flag was removed by ADR-0090 D2.)
   */
  isDefault: z.boolean().default(false).describe('[ADR-0090 D5] App baseline for the everyone position: app-level sets are auto-bound at boot (guarded, idempotent); package-level sets become install-time suggestions an admin confirms'),
  
  /** Object Permissions Map: <entity_name> -> permissions */
  objects: z.record(z.string(), ObjectPermissionSchema).describe('Entity permissions'),
  
  /** Field Permissions Map: <entity_name>.<field_name> -> permissions */
  fields: z.record(z.string(), FieldPermissionSchema).optional().describe('Field level security'),
  
  /** System permissions (e.g., "manage_users") */
  systemPermissions: z.array(z.string()).optional().describe('System level capabilities'),
  
  /**
   * Tab/App Visibility Permissions (Salesforce Pattern)
   * Controls which app tabs are visible, hidden, or set as default for this permission set.
   *
   * `default_on` is the holders' first-landing app (the maintainer's ruling on
   * #39408 item 2, option D): a holder with no
   * last-used app opens it on a desktop sign-in, ahead of the app declaring
   * `isDefault`. A user's held sets merge one app's values by rank, highest
   * wins: `hidden` < `default_off` < `visible` < `default_on`. `default_off`
   * behaves like `visible`.
   * 
   * @example
   * ```typescript
   * tabPermissions: {
   *   'app_crm': 'visible',
   *   'app_admin': 'hidden',
   *   'app_sales': 'default_on'
   * }
   * ```
   */
  tabPermissions: z.record(z.string(), z.enum(['visible', 'hidden', 'default_on', 'default_off'])).optional()
    .describe('App/tab visibility: visible (shown), hidden (removed from the holder\'s app list), default_on (shown, and the holder\'s first-landing app when they have no last-used app), default_off (shown, like visible). Held sets merge by rank, highest wins: hidden < default_off < visible < default_on'),
  
  /** 
   * Row-Level Security Rules
   * 
   * Row-level security policies that filter records based on user context.
   * These rules are applied in addition to object-level permissions.
   * 
   * Uses the canonical RLS protocol from rls.zod.ts for comprehensive
   * row-level security features including PostgreSQL-style USING and CHECK clauses.
   * 
   * @see {@link RowLevelSecurityPolicySchema} for full RLS specification
   * @see {@link file://./rls.zod.ts} for comprehensive RLS documentation
   * 
   * @example Multi-tenant isolation
   * ```typescript
   * rls: [{
   *   name: 'tenant_filter',
   *   object: 'account',
   *   operation: 'select',
   *   using: 'organization_id == current_user.organization_id'
   * }]
   * ```
   */
  rowLevelSecurity: z.array(RowLevelSecurityPolicySchema).optional()
    .describe('Row-level security policies (see rls.zod.ts for full spec)'),
  
  /**
   * [ADR-0105 D11] `contextVariables` was REMOVED (enforce-or-remove, ADR-0049):
   * it was authorable but had zero runtime consumers — the RLS compiler resolves
   * only the `current_user.*` built-ins plus the runtime-staged
   * `ExecutionContext.rlsMembership` sets, never a value declared here.
   *
   * Migration: a custom set that a policy needs as `field IN (current_user.<key>)`
   * is staged by a registered membership resolver (see
   * {@link ExecutionContextSchema.rlsMembership}); a constant is written as a
   * literal in the policy's `using` (`status = 'published'`).
   */

  /**
   * [ADR-0090 D12] Delegated-administration scope carried by this set.
   * Holding the set makes the user a SCOPED administrator: they may manage
   * assignments (user↔position, and direct user↔set grants) within the
   * declared business-unit subtree, handing out ONLY the allowlisted sets.
   * See {@link AdminScopeSchema} for the full contract.
   */
  adminScope: AdminScopeSchema.optional()
    .describe('[ADR-0090 D12] Scoped delegated-administration grant (BU subtree + assignable-set allowlist)'),

  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this permission set.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  //
  // Declared in #4001 alongside every sibling registered metadata type
  // (object / view / app / dashboard / report / dataset / flow / agent / tool /
  // skill / email_template). `MetadataPlugin`'s artifact loader calls
  // `applyProtection` on EVERY type, so a permission set has always carried
  // these keys at runtime — and `getMetaItemLayered` → `saveMetaItem`
  // round-trips a body that includes them. The schema simply could not
  // represent them, so they were silently stripped at every parse (the same
  // ADR-0078 §3 inverse-drift class as `description`); the `.strict()` gate
  // turned that into a visible 422 and surfaced the gap.
  ...MetadataProtectionFields,
}));

export type PermissionSet = z.input<typeof PermissionSetSchema>;
/** Post-parse shape of {@link PermissionSet} — defaults applied, transforms run (ADR-0122). */
export type PermissionSetParsed = z.infer<typeof PermissionSetSchema>;
export type ObjectPermission = z.input<typeof ObjectPermissionSchema>;
/** Post-parse shape of {@link ObjectPermission} — defaults applied, transforms run (ADR-0122). */
export type ObjectPermissionParsed = z.infer<typeof ObjectPermissionSchema>;
export type FieldPermission = z.input<typeof FieldPermissionSchema>;
/** Post-parse shape of {@link FieldPermission} — defaults applied, transforms run (ADR-0122). */
export type FieldPermissionParsed = z.infer<typeof FieldPermissionSchema>;

/**
 * Type-safe factory for a permission set. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: PermissionSet` literal.
 */
export function definePermissionSet(config: z.input<typeof PermissionSetSchema>): PermissionSetParsed {
  return PermissionSetSchema.parse(config);
}
