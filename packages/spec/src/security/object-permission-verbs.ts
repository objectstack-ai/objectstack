// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object-permission VERB vocabulary and the key-alias table it is seeded
 * from — the words a predicate may name when it asks whether the acting
 * subject holds a capability on an object.
 *
 * Zod-free on purpose (#40029): `@objectstack/formula`'s `current_user.can()`
 * reads the vocabulary on the console's first load, and a module that imported
 * the permission SCHEMAS would carry the whole schema graph onto that load.
 * `permission.zod.ts` reads the alias table from here for its unknown-key
 * guidance and re-exports the public names, so `@objectstack/spec/security`
 * serves the same objects as before; `@objectstack/spec/browser-safe` serves
 * them too.
 */

/**
 * Semantic near-misses for object-permission bits — mostly the bare CRUD verbs
 * (Salesforce object-permission vocabulary) an author reaches for before
 * learning the `allow*` prefix. Edit distance cannot bridge `read` →
 * `allowRead`, so they are named explicitly.
 */
export const OBJECT_PERMISSION_KEY_ALIASES: Readonly<Record<string, string>> = {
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
  // `allowPurge` are tombstones now. Both verbs moved to the `guidance` map
  // in `permission.zod.ts`, so an author reaching for them still gets the
  // retirement prescription.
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
 *
 * `allowDeleteOwn` (ADR-0090 D5, note of 2026-12-24) is a bit no verb and no
 * operation resolves to: "may delete" by it is a question about one record,
 * and a verb names none. `can(object, 'delete')` keeps asking `allowDelete`.
 */
export type ObjectPermissionVerbTarget =
  | 'allowRead'
  | 'allowCreate'
  | 'allowEdit'
  | 'allowDelete'
  | 'allowDeleteOwn'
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
