// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The CRUD affordance matrix an object's `managedBy` bucket and `userActions`
 * resolve to (ADR-0103), and the buckets `userActions` may not open a write on
 * (ADR-0153 D4).
 *
 * Zod-free on purpose (#40029): `./object.zod` re-exports every name here, and
 * `@objectstack/spec/browser-safe` serves them, so a browser's first load can
 * resolve a toolbar's affordances without the object schema graph. The type
 * imports below are erased from the JS.
 */
import type { EvaluatedExpression, EvaluatedExpressionInput } from '../shared/expression.zod';
import type { ServiceObject } from './object.zod';

/**
 * Resolved CRUD affordance matrix for an object — what generic
 * lifecycle actions UI clients should expose in their toolbars.
 *
 * Use {@link resolveCrudAffordances} to compute this from a schema; the
 * `managedBy` flag drives the defaults, and the optional `userActions`
 * block per-flag-overrides them. UI clients (`ObjectView`,
 * `RecordDetailView`, `RecordFormPage`, …) gate their buttons on this
 * matrix in combination with the user's permissions.
 *
 * The presence of an affordance here means "the *object* permits this
 * action conceptually"; the user still needs the matching permission
 * grant to execute it.
 */
export interface CrudAffordances {
  /** Generic "New" button (single record creation form). */
  create: boolean;
  /**
   * CSV bulk-import wizard. `platform` is the only bucket that grants it by
   * default; every other bucket — `config`, `system-data`, `engine-owned`,
   * `append-only`, `better-auth` — makes it opt-in via
   * `userActions: { import: true }`.
   */
  import: boolean;
  /** Inline + form editing of existing rows. */
  edit: boolean;
  /** Row-level + bulk delete. */
  delete: boolean;
  /**
   * The console's data Export entry: a CSV, XLSX or JSON download of the
   * object's data (not a view's picture export). On by default in every
   * bucket, append-only audit tables included.
   */
  exportCsv: boolean;
  /**
   * Per-record CEL predicates for the built-in row Edit action, present only
   * when `userActions.edit` used the object form (objectui#2614). Evaluate
   * per row against `record.*`; see `RowCrudActionOverrideSchema` (`./object.zod`).
   */
  editPredicates?: RowCrudPredicates;
  /** Per-record CEL predicates for the built-in row Delete action. */
  deletePredicates?: RowCrudPredicates;
  /**
   * CEL predicates for the generic New button, present only when
   * `userActions.create` used the object form (#7692). Unlike the row
   * predicates above these evaluate **once per toolbar**, against the record
   * in scope where the toolbar renders — the host record on a related list,
   * and nothing at all on a standalone object list. See
   * `RowCrudActionOverrideSchema` (`./object.zod`).
   */
  createPredicates?: RowCrudPredicates;
  /** Toolbar-scope CEL predicates for the CSV import entry; same binding as {@link createPredicates}. */
  importPredicates?: RowCrudPredicates;
}

/**
 * Per-record gating predicates carried through {@link resolveCrudAffordances}.
 * Kept as authored (`string` shorthand or `{ dialect, source }` envelope) —
 * consumers hand them to the canonical CEL row-predicate evaluator untouched.
 */
export interface RowCrudPredicates {
  visibleWhen?: EvaluatedExpression | EvaluatedExpressionInput;
  disabledWhen?: EvaluatedExpression | EvaluatedExpressionInput;
}

/**
 * Default affordance matrix per `ObjectSchemaBase.managedBy` (`./object.zod`) bucket.
 * Mirrors how Salesforce / ServiceNow / Workday / Notion expose CRUD on
 * different categories of system tables.
 *
 *   platform     — full CRUD (user-owned business data)
 *   config       — admin authored: New/Edit/Delete OK, no CSV import
 *                  (definitions have nested envelopes; admins should use
 *                  a purpose-built "Import definition" action instead)
 *   system-data  — platform-defined schema holding admin/user-writable data
 *                  (RBAC link tables, prefs, messaging config). DEFAULT is
 *                  WRITABLE — the bucket exists to say "the data is yours" —
 *                  and an object that takes less NARROWS via `userActions`.
 *                  The ONE exception is CSV import, which is opt-IN here:
 *                  the bucket's charter members are the RBAC link tables, and
 *                  a bulk-import entry point on a grant table is a lever a
 *                  bucket default should not hand out by inheritance (#4671).
 *                  An object that genuinely wants the wizard writes
 *                  `userActions: { import: true }`.
 *                  Affordance declaration only; authz stays the delegated-admin
 *                  gate / RLS / permission sets (ADR-0103, renamed from the
 *                  locked-default `system` in v17 — #3355)
 *   engine-owned — runtime rows the engine owns end to end; no user writes.
 *                  The explicit, self-documenting successor to the old
 *                  engine-owned DEFAULT of `system`
 *   append-only  — audit log: View + Export only
 *   synced       — rows copied by a pull (ADR-0153 D4): the engine-owned
 *                  row, and `userActions` cannot open a write on it
 *                  ({@link MANAGED_BY_WRITE_LOCKED_BUCKETS})
 *   better-auth  — identity tables owned by better-auth driver; CRUD
 *                  routed through purpose-built actions (Invite, Reset
 *                  PW, Revoke, …)
 */
const CRUD_AFFORDANCE_DEFAULTS: Record<NonNullable<ServiceObject['managedBy']> | 'platform', CrudAffordances> = {
  platform:       { create: true,  import: true,  edit: true,  delete: true,  exportCsv: true },
  config:         { create: true,  import: false, edit: true,  delete: true,  exportCsv: true },
  'system-data':  { create: true,  import: false, edit: true,  delete: true,  exportCsv: true },
  'engine-owned': { create: false, import: false, edit: false, delete: false, exportCsv: true },
  'append-only':  { create: false, import: false, edit: false, delete: false, exportCsv: true },
  synced:         { create: false, import: false, edit: false, delete: false, exportCsv: true },
  'better-auth':  { create: false, import: false, edit: false, delete: false, exportCsv: true },
};

/**
 * [ADR-0153 D4] The buckets on which `userActions` may not open a write verb —
 * a named exception to ADR-0103 D1 ("the resolved affordance is the policy"),
 * where on every other bucket `userActions` overrides the default row.
 *
 * `synced` alone: no member writer is the point of the bucket, since a member's
 * edit to a pulled row is kept or overwritten by the next pull with no word.
 * Read by {@link resolveCrudAffordances}, which keeps `create` / `import` /
 * `edit` / `delete` at the bucket's closed default whatever `userActions` says;
 * by `ObjectSchema`, which refuses a `userActions` that opens one at parse;
 * and by the `/me/permissions` clamp (`@objectstack/core`), which reads
 * `userActions` directly. `exportCsv` is not a write and is not locked.
 */
export const MANAGED_BY_WRITE_LOCKED_BUCKETS: ReadonlySet<string> = new Set(['synced']);

/**
 * Resolve the effective CRUD affordance matrix for an object schema.
 *
 * Starts from the bucket default keyed off `managedBy` (defaulting to
 * `'platform'` if unset) and applies the per-flag overrides in
 * `userActions`. Returns a fresh object so callers can mutate safely.
 *
 * @example
 * ```ts
 * const aff = resolveCrudAffordances(sysApprovalRequestSchema);
 * // → { create:false, import:false, edit:false, delete:false, exportCsv:true }
 * ```
 */
export function resolveCrudAffordances(
  obj: Pick<ServiceObject, 'managedBy' | 'userActions'> | { managedBy?: string; userActions?: ServiceObject['userActions'] },
): CrudAffordances {
  const bucket = (obj?.managedBy ?? 'platform') as keyof typeof CRUD_AFFORDANCE_DEFAULTS;
  const base = CRUD_AFFORDANCE_DEFAULTS[bucket] ?? CRUD_AFFORDANCE_DEFAULTS.platform;
  const authored = obj?.userActions ?? {};
  // [ADR-0153 D4] On a write-locked bucket the four write verbs stay at the
  // bucket's closed default whatever `userActions` says; only `exportCsv`,
  // which is not a write, is still the author's.
  const overrides = MANAGED_BY_WRITE_LOCKED_BUCKETS.has(bucket)
    ? { exportCsv: authored.exportCsv }
    : authored;
  const create = normalizeRowCrudOverride(overrides.create, base.create);
  const imp = normalizeRowCrudOverride(overrides.import, base.import);
  const edit = normalizeRowCrudOverride(overrides.edit, base.edit);
  const del = normalizeRowCrudOverride(overrides.delete, base.delete);
  const out: CrudAffordances = {
    create:    create.enabled,
    import:    imp.enabled,
    edit:      edit.enabled,
    delete:    del.enabled,
    exportCsv: overrides.exportCsv ?? base.exportCsv,
  };
  if (create.predicates) out.createPredicates = create.predicates;
  if (imp.predicates) out.importPredicates = imp.predicates;
  if (edit.predicates) out.editPredicates = edit.predicates;
  if (del.predicates) out.deletePredicates = del.predicates;
  return out;
}

/**
 * Collapse a `userActions` CRUD override — bare boolean or
 * `{ enabled, visibleWhen, disabledWhen }` object — onto the bucket default.
 * The predicates pass through as authored; `predicates` is only set when at
 * least one predicate is present, so the boolean-only path stays
 * byte-identical to the pre-#2614 result. Shared by all four predicate-
 * carrying flags: `edit`/`delete` (per row) and `create`/`import` (per
 * toolbar, #7692) — the collapse is the same, only the binding differs.
 */
function normalizeRowCrudOverride(
  override: boolean | { enabled?: boolean; visibleWhen?: unknown; disabledWhen?: unknown } | null | undefined,
  base: boolean,
): { enabled: boolean; predicates?: RowCrudPredicates } {
  if (override == null) return { enabled: base };
  if (typeof override === 'boolean') return { enabled: override };
  const enabled = override.enabled ?? base;
  const visibleWhen = override.visibleWhen as RowCrudPredicates['visibleWhen'];
  const disabledWhen = override.disabledWhen as RowCrudPredicates['disabledWhen'];
  if (visibleWhen == null && disabledWhen == null) return { enabled };
  const predicates: RowCrudPredicates = {};
  if (visibleWhen != null) predicates.visibleWhen = visibleWhen;
  if (disabledWhen != null) predicates.disabledWhen = disabledWhen;
  return { enabled, predicates };
}
