// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#15922] A declared field with ZERO consumers across the registered
 * metadata roots — the field-level remainder of the #4698 "declared but never
 * read" class, landed in the platform under the hotcrm#1543 ruling (F).
 *
 * ## The gap
 *
 * An authored field that nothing in the app consumes — no view column, no form
 * section, no page block, no flow node, no dataset dimension, no formula, no
 * validation, no hook or action — is schema-valid and passes `os validate`,
 * `os lint`, `tsc` and the app's test suite. The declaration is inert and
 * nothing in the toolchain says so. HotCRM carried its own scanner to answer
 * exactly this question; its ledger read fields that had passed every platform
 * check. That scanner is retired (lint belongs to the platform, uniformly), and
 * this rule is where the capability lives instead.
 *
 * ## Object-aware, by construction
 *
 * The same field name on two objects gets two verdicts. HotCRM measured why: a
 * name-only grep read `crm_product.tax_rate` as consumed because
 * `crm_quote_line_item.tax_rate` — a different object's field, read by its own
 * formula — spells the same token, so the product's rate reached no sweep. A
 * reference is therefore credited to the object whose declaration ENCLOSES it
 * (`object` / `objectName` / `targetObject` / `data.object` / `config.objectName`
 * / `list.data.object` / a `dataset` resolved through the dataset's object / a
 * map keyed by object name / a flow's trigger object / the child object an
 * object-form `relatedLists` entry names in `list` — {@link relatedListChildOf}),
 * and only when that object actually declares the token. Inside a text blob (a hook handler, an
 * action body, a CEL source) the nearest preceding mention of a declared object
 * is a second candidate — a handler that loads one object and reads its own
 * genuinely reads both, and under-crediting is the noisy direction.
 *
 * ## Consumption is not one thing — what counts, what does not
 *
 * Every site is bucketed, and the verdict reads off the buckets:
 *
 *   - **behaviour** — the field makes something happen: a formula or roll-up,
 *     a validation predicate, a view FILTER / sort / grouping, a flow node, a
 *     hook or action body, a dataset or cube dimension or measure (every
 *     field its column path reads — {@link creditAnalyticsColumns}), a widget
 *     filter, a sharing-rule condition, a row-level security predicate
 *     ({@link isRlsPredicateSite} — `rowLevelSecurity[].using` / `.check`,
 *     and an object's `defaultRowScope`), a field permission's row condition
 *     ({@link isFieldPermissionConditionSite} — `fields[...].when`).
 *   - **display** — the field is drawn: a view column, a form section, a page
 *     binding, an inline grid column ({@link creditInlineGridColumns}),
 *     `highlightFields`, `searchableFields`, an index.
 *   - **carrier** — the field is merely carried along: a translation label, a
 *     seed value, an import-mapping column, a field-level permission grant
 *     (the `"<object>.<field>"` key of a permission set's `fields` —
 *     {@link fieldPermissionGrantOf} — and every other path under
 *     `permissions` but an RLS predicate and a field permission's row
 *     condition), a flow's WRITE of
 *     the field, prose that names it. These are what a REMOVAL
 *     must clean up; none of them is evidence that anything reads the field.
 *     A seeded value nothing reads is precisely the shape being hunted.
 *
 * ## Consumers that name the field nowhere
 *
 * A metadata reference is not the only way a field is read, and the first real
 * app to take this rule reported 12 fields that were all on screen or
 * load-bearing. Each path below is read off the SPEC, not off a hand-kept list:
 *
 *   - **The synthesized layout** ({@link deriveFieldGroupLayout}, ADR-0085 §5).
 *     An object's `fieldGroups` plus a field's `group` membership are what the
 *     form, detail, drawer and designer surfaces all render when no `*.page.ts`
 *     names the field. The author DID place the field; the placement is spelled
 *     as a group key, so no `fields: [...]` array anywhere mentions it. The
 *     derivation is the platform's own, so this rule credits exactly what a
 *     renderer draws — including the hidden-field exclusion, which is why a
 *     `hidden` field earns nothing here. Only a KEYED section counts: the
 *     derivation's trailing untitled bucket is the flat fallback that collects
 *     everything the author did NOT place, so crediting it would credit every
 *     visible field on every object and leave the rule judging nothing.
 *   - **A seed's or an import mapping's upsert identity**
 *     ({@link CARRIER_IDENTITY_SEGMENTS}). A carrier root is where written and
 *     carried values live, but `externalId` / `upsertKey` names the column the
 *     loader MATCHES ON — it reads every row's value to decide insert from
 *     update (`SeedSchema.externalId`: "Field (or composite list of fields)
 *     matched for the uniqueness check"). A seeder-only identity column is
 *     therefore consumed BY BEING an identity: it is `hidden` and `readonly`
 *     precisely so no real row can acquire one, and a consumer anywhere else
 *     would defeat it. Nothing here exempts `hidden` as such — a `hidden` field
 *     that no upsert matches on and nothing reads is still reported.
 *   - **A row-level security predicate** ({@link isRlsPredicateSite}). A
 *     permission set is a carrier root — a field-level grant names a field it
 *     never reads — but its `rowLevelSecurity[].using` is compiled into the
 *     row filter of every query the policy governs (ADR-0056 D4), and its
 *     `check` is matched against every row a write produces (ADR-0058 D4).
 *     Both READ the fields they name on every request, as a sharing-rule
 *     `condition` does, so both are behaviour sites; and since the policy's
 *     fields are bare CEL identifiers (`owner == current_user.email`), both
 *     are read as expressions, every identifier a candidate. An object's
 *     `defaultRowScope` is the same policy shape with the object implied
 *     (`DefaultRowScopeSchema`), already a behaviour site under `objects`,
 *     and its two clauses are read as expressions the same way. A field
 *     permission's `when` ({@link isFieldPermissionConditionSite}) is a row
 *     condition in the same language, judged on the row a write touches, so
 *     it is read the same way, against the object its `"<object>.<field>"`
 *     key names ({@link fieldPermissionObjectOf}). The key itself, which
 *     names the field the entry grants on, is not a read: it is a carrier
 *     ({@link fieldPermissionGrantOf}).
 *   - **A derived inline grid** ({@link creditDerivedInlineGrid},
 *     `deriveInlineGridColumns`). A relationship field a parent field group places (objectstack#35889)
 *     with no `formColumns` on that group, and a `subforms` entry with no `columns`, both
 *     draw a grid of the child object whose columns are derived from the
 *     child's fields. The derivation is the spec's, and it is the renderer's
 *     rule reproduced exactly, so the rule credits exactly the columns it
 *     returns — the hidden, readonly, system and non-editable fields it leaves
 *     out stay uncredited.
 *   - **That grid's per-row expand form** ({@link creditDerivedRowForm},
 *     `deriveInlineRowFormFields` and `isInlineRowFormOffered`). Each row of
 *     a derived grid can open a full form whose fields are derived by a
 *     broader rule: it keeps the `readonly`, `richtext` and `json` fields the
 *     grid leaves out. Both the fields and the condition the form is offered
 *     under are the spec's; the hidden, system and computed fields stay
 *     uncredited. An authored `formFields` list is read against the child
 *     under the same condition ({@link creditAuthoredRowForm}). [#41581] A
 *     placed relationship's AUTHORED `formColumns` in the `grid` factor
 *     (declared, or the default for anything but `form`) is offered the same
 *     derived form, decided against the authored columns by name.
 *
 *     NOT credited: a row form opened with NO field list — an authored grid
 *     (a placing group's `formColumns`, or an entry's authored `columns` and
 *     `relationshipField`) in the `form` factor, with no `formFields`. The
 *     renderer then opens the child's default object form, which draws every
 *     visible field the way the child's own create and edit forms do. No
 *     spec derivation states that form's field set, and this rule counts the
 *     default layout nowhere else (only a KEYED section of
 *     {@link creditFieldGroupLayout} is a site), so whether it counts here is
 *     not decided by this rule.
 *
 * One consumer is the relationship itself: a `lookup` or `master_detail`
 * field a parent field group places is the inline grid's join key — the renderer
 * loads the child rows filtered on it and stamps it on every row it saves —
 * so it is read whatever columns the grid draws.
 *
 * Another is the grid's line-position field ({@link creditInlineGridSortField},
 * `deriveInlineGridSortField`): the child field the grid stamps each line's
 * position into on drag-reorder and loads the child rows ordered by. No
 * column draws it — both derivations above skip it — so no column credits
 * it, but every inline grid resolves one, with authored columns or derived
 * ones: a relationship field a parent field group places and every `subforms` /
 * `details` entry. The field is the spec's derivation, never a copy of its
 * name list; the child's other sort-named fields, and a `record:line_items`
 * panel (which draws no grid of its own), stay uncredited.
 *
 * A field with at least one behaviour OR display site is consumed and gets no
 * finding — a field that is only drawn is the ordinary state of most fields
 * (`phone` on a contact), not a defect; HotCRM's ledger listed `display-only`
 * rows only under `--all`. The finding carries the two remaining verdicts as
 * data rather than as two rule ids: `carrier-only` (carriers exist, and the
 * finding lists them so the author knows what a removal cleans) and `inert`
 * (no site of any kind). One id, one fix sentence — an author acts the same
 * way on both, and a split would invite reading `carrier-only` as fine.
 *
 * ## An analytics member's column path reads every field on it
 *
 * [#21439] A dataset dimension's or measure's `field` and a cube dimension's or
 * measure's `sql` name a COLUMN, and a column path names more than one field:
 * `account.region.code` reads the `account` lookup on the base object, the
 * `region` lookup on the object it reaches, and `code` on the object the last
 * hop reaches — the field-level read gate in `service-analytics`
 * (`fieldsOfColumnSql`) names exactly those. A text scan sees one dotted
 * token and credits none of them — and on a cube not even a bare column, since
 * a cube names its object in its own `sql`, which {@link contextOf} does not
 * read as an object context. So {@link creditAnalyticsColumns} owns these four
 * slots, bare names included, and the general walk skips them. Each hop is
 * resolved the way the analytics door resolves it, by the resolvers this
 * package already shares: a cube's by `resolveCubeColumn` (its declared join
 * for the hop, else the lookup's `reference`), a dataset's by
 * `resolveFieldPath` (the `reference` its compiler joins through). A path the
 * door reads credits every field on it; a path the door refuses is a carrier
 * for each field it names, and one the graph cannot judge credits the fields
 * it can resolve — {@link creditColumnPath} says which is which.
 *
 * ## A list column may show one field of the related record
 *
 * [#44475] A list column written `<lookup>.<field>` (`account.industry`,
 * #43828) reads the lookup on the listed object, which the console selects and
 * expands, and the field on the object it points at. A text scan credits
 * neither: it takes `industry` for a field of the LISTED object. So the
 * column slots of a list ({@link isListColumnSlot}) are read whole by
 * {@link creditRelatedColumn}, whose judge of the form is the one
 * `list-view-field-dotted` asks (`relatedColumnRefusal`). A dotted column of
 * any other form (two hops, a person, a list of records) is requested by no
 * surface, so the fields it names are carriers.
 *
 * Not covered: a `<ListView columns={[…]}>` in a React page's `source`, which
 * is program text here and is scanned as text.
 *
 * ## Advisory, deliberately — and the boundaries, stated
 *
 * A consumer can legitimately live outside this stack: an API client, a hook
 * body shipped by another package, a Studio-authored view the config never
 * carried. So a zero-consumer field is *suspicious*, never *wrong*, and the
 * ceiling for a static check is a warning (the `validate-nav-access` posture).
 *
 *   - **Roots scanned** are the ones {@link CONSUMER_ROOTS} and
 *     {@link CARRIER_ROOTS} name, on the stack handed to the rule. `test/`
 *     fixtures are NEVER scanned — the rule reads metadata, not a repository —
 *     and a field only a test reads is reported. That boundary is what made
 *     hotcrm#1543 a decision, so it is written here rather than left as lore.
 *   - **A stack that declares no consumer root at all** (objects only, or
 *     objects plus carriers) is skipped entirely: its consumers are declared
 *     elsewhere (a multi-package app's object library), and flagging every
 *     field there says nothing useful — the "empty collection ⇒ don't judge"
 *     gate `validate-nav-access` applies to permissions.
 *   - **Exempt** are fields the platform itself reads without any authored
 *     consumer, each derived from the spec rather than listed by hand: the
 *     registry-injected system columns an author re-declared
 *     ({@link injectedColumnsFor} — `resolveInjectedSystemColumns` in
 *     `@objectstack/spec/data`), the record's title field
 *     ({@link resolveDisplayField} — ADR-0079's `nameField` ladder, read for
 *     every record's display name), and a `master_detail` field (ADR-0035 —
 *     `packages/objectql/src/master-detail.ts` names cascade delete,
 *     `controlled_by_parent` sharing, roll-ups and inline grids as its
 *     readers; the relationship is consumed by being declared).
 *   - **Object extensions** (`objectExtensions`) are not judged: the fields
 *     they add belong to objects this stack does not own. They are still
 *     READ (#30383): a dataset or cube path is resolved over the objects as
 *     served, so a hop through an extension-added relationship credits the
 *     declared field it reaches.
 *
 * Severity is `warning` and stays so: a refusal would narrow the authorable
 * surface (today-valid metadata would start being refused), which is the
 * maintainer's call, not this rule's.
 */

import {
  deriveFieldGroupLayout,
  deriveInlineGridColumns,
  deriveInlineGridSortField,
  deriveInlineRowFormFields,
  isInlineRowFormOffered,
  resolveDisplayField,
} from '@objectstack/spec/data';
import type { DisplayNameObjectMeta, ServiceObject } from '@objectstack/spec/data';
import {
  fieldGroupsPlaceRelationship,
  isGroupPlaceableRelationship,
  referenceTargetOf,
  relatedListEntryName,
} from '@objectstack/spec/data';
import type {
  DefaultRowScope,
  FieldPermission,
  PermissionSet,
  RowLevelSecurityPolicy,
} from '@objectstack/spec/security';
import { collectionEntries } from './collection-entries.js';
import {
  indexServedObjectGraph,
  isUnjudgeable,
  joinablePrefixes,
  recordsOf,
  resolveFieldPath,
  servedFieldGroupsByObject,
  type FieldPathVerdict,
  type ObjectGraph,
} from './object-graph.js';
import { injectedColumnsFor } from './system-fields.js';
import { resolveCubeColumn } from './validate-dataset-measure-aggregates.js';
import { relatedColumnRefusal } from './validate-list-view-field-refs.js';

export const FIELD_NO_CONSUMERS = 'field-no-consumers';

export type FieldConsumerSeverity = 'warning';

/** Why the field is reported: carriers only, or nothing at all. */
export type FieldConsumerVerdict = 'inert' | 'carrier-only';

export interface FieldConsumerFinding {
  /** Always `warning` — a consumer may live outside the stack (see module note). */
  severity: FieldConsumerSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `object "crm_product" · field "tax_rate"`. */
  where: string;
  /** Config path of the DECLARATION, e.g. `objects[3].fields.tax_rate` (map shape) or `objects[3].fields[2]` (array shape). */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /** The declaring object. */
  object: string;
  /** The field name. */
  field: string;
  /** `carrier-only` when carrier sites exist, `inert` when no site of any kind names the field. */
  verdict: FieldConsumerVerdict;
  /** Config paths of the carrier sites a removal must clean (empty for `inert`). */
  carriers: string[];
  /** The stack roots this verdict was measured over — consumer roots then carrier roots. */
  rootsScanned: readonly string[];
}

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Roots whose contents can CONSUME a field, walked with an object context.
 * `objects` is here for what an object carries besides its field map —
 * formulas, roll-ups, validations, built-in list views, hooks, actions,
 * indexes, `highlightFields`, `searchableFields`. Order is report order.
 */
export const CONSUMER_ROOTS: readonly string[] = [
  'objects',
  'views',
  // [ADR-0159] An authored `form` item: its sections draw the fields of the
  // object it binds (`object`), the way a form view's sections do.
  'forms',
  'pages',
  'apps',
  'flows',
  'dashboards',
  'reports',
  'datasets',
  'actions',
  'hooks',
  'jobs',
  'emailTemplates',
  'agents',
  'tools',
  'skills',
  'apis',
  'webhooks',
  'sharingRules',
  'analyticsCubes',
];

/**
 * Roots whose contents carry a field without reading it. A locale row is a
 * label for a field, not a consumer of one; a seed VALUE nothing reads is the
 * shape being hunted; an import column and a field-level permission grant are
 * customer-facing surfaces a removal must clean, not evidence of a reader.
 */
export const CARRIER_ROOTS: readonly string[] = ['translations', 'data', 'mappings', 'permissions'];

/**
 * The one thing inside a carrier root that is a READ: the column an upsert
 * MATCHES ON. `externalId` is the canonical spelling on a seed
 * (`SeedSchema.externalId`, "Field (or composite list of fields) matched for
 * the uniqueness check") and `upsertKey` the canonical spelling on an import
 * mapping (`MappingSchema`, which aliases `externalId`/`matchOn`/`key` onto
 * it). Both are already in {@link BEHAVIOUR_SEGMENTS}; a carrier root just
 * never got to ask, because the root decided the bucket first.
 *
 * A seeded VALUE is still a carrier — the loader writes it and nothing reads
 * it back. The identity is the opposite: every replay reads the column on
 * every row to decide insert from update. That is what makes a seeder-only
 * identity column consumed while being invisible: it has exactly one reader,
 * and the reader is the loader.
 */
const CARRIER_IDENTITY_SEGMENTS: ReadonlySet<string> = new Set(['externalId', 'upsertKey']);

/**
 * The permission-set key that holds its row-level security policies
 * (`PermissionSetSchema.rowLevelSecurity`). Typed against the spec, so a
 * rename there fails this package's typecheck instead of silently turning the
 * credit below off.
 */
const RLS_POLICIES_KEY = 'rowLevelSecurity' satisfies keyof PermissionSet;

/**
 * The object key that holds its implied-object row policy
 * (`ObjectSchema.defaultRowScope`, `DefaultRowScopeSchema`), enforced by
 * `plugin-security`'s `object-default-row-scope.ts`. Typed against the spec
 * for the reason {@link RLS_POLICIES_KEY} gives.
 */
const DEFAULT_ROW_SCOPE_KEY = 'defaultRowScope' satisfies keyof ServiceObject;

/**
 * The two predicate clauses of a row-level security policy
 * (`RowLevelSecurityPolicySchema`): `using`, the row filter compiled onto
 * every read, update and delete the policy governs (ADR-0056 D4), and
 * `check`, matched against the row every insert and update writes
 * (ADR-0058 D4). Every other member of a policy — `name`, `object`,
 * `operation`, `positions`, `enabled` — names no field.
 *
 * A literal, typed against the spec's policy type: the spec exports no list
 * of a policy's predicate clauses (its own cross-field refinement names the
 * same two members by hand), and `satisfies` makes a renamed clause a type
 * error here rather than a credit that quietly stops matching.
 */
const RLS_PREDICATE_KEYS: ReadonlySet<string> = new Set(
  ['using', 'check'] as const satisfies readonly (keyof RowLevelSecurityPolicy & keyof DefaultRowScope)[],
);

/**
 * [#32256] Whether a site is a row-level security predicate: a permission
 * set's `permissions[].rowLevelSecurity[].using` / `.check`, or an object's
 * `objects[].defaultRowScope.using` / `.check`. The walk does not put array
 * indices in `segments`, so the policy key and the clause are the last two
 * segments whatever shape (array or name-keyed map) the root was authored in.
 *
 * A permission-set policy is one of the two READS under the `permissions`
 * carrier root; the other is a field permission's row condition
 * ({@link isFieldPermissionConditionSite}). A field-level grant itself, an
 * object grant and every other key of a permission set stay carriers. A
 * policy's `object` is the enclosing
 * declaration {@link contextOf} already resolves, and a `defaultRowScope`'s
 * object is the one that declares it, so the predicate's identifiers are
 * credited to the object the policy filters.
 */
function isRlsPredicateSite(root: string, segments: readonly string[]): boolean {
  const n = segments.length;
  if (n < 2 || !RLS_PREDICATE_KEYS.has(segments[n - 1])) return false;
  const carrier = segments[n - 2];
  return (
    (root === 'permissions' && carrier === RLS_POLICIES_KEY) ||
    (root === 'objects' && carrier === DEFAULT_ROW_SCOPE_KEY)
  );
}

/**
 * The permission-set key that holds its field permissions
 * (`PermissionSetSchema.fields`), a map keyed `"<object>.<field>"`. Typed
 * against the spec for the reason {@link RLS_POLICIES_KEY} gives.
 */
const FIELD_PERMISSIONS_KEY = 'fields' satisfies keyof PermissionSet;

/**
 * A field permission's row condition (`FieldPermissionSchema.when`). Typed
 * against the spec for the reason {@link RLS_POLICIES_KEY} gives.
 */
const FIELD_PERMISSION_CONDITION_KEY = 'when' satisfies keyof FieldPermission;

/**
 * Whether a site is a field permission's row condition:
 * `permissions[].fields["<object>.<field>"].when`. The condition is CEL in the
 * language an RLS `using` is written in, and the write gate judges it on the
 * stored row before an update and on the incoming row of an insert
 * (`PermissionEvaluator.getFieldPermissions`), so it READS every field it
 * names, the way an RLS predicate does. The walk does not put array indices
 * in `segments`, so the map key, the entry key and the condition are the last
 * three segments whatever shape (array or name-keyed map) the root was
 * authored in.
 *
 * Only the condition is credited. The entry's key names the field the
 * permission grants on, and a grant is a carrier
 * ({@link fieldPermissionGrantOf}), so nothing here credits it.
 */
function isFieldPermissionConditionSite(root: string, segments: readonly string[]): boolean {
  const n = segments.length;
  return (
    root === 'permissions' &&
    n >= 3 &&
    segments[n - 1] === FIELD_PERMISSION_CONDITION_KEY &&
    segments[n - 3] === FIELD_PERMISSIONS_KEY
  );
}

/**
 * The object a field permission entry is on: the head of its
 * `"<object>.<field>"` key before the first `.`, the reading
 * `PermissionEvaluator.getFieldPermissions` (`key.startsWith(objectName + '.')`)
 * and `validate-rls-predicate-enforceability`'s judge of the same condition
 * both make. A permission set names no object of its own, so without this the
 * condition's identifiers reach the walk with no object to credit them to.
 * `undefined` for any other map, for an unqualified key, and for an object
 * this stack does not declare.
 */
function fieldPermissionObjectOf(
  ledger: ConsumerLedger,
  root: string,
  segments: readonly string[],
  key: string,
): string | undefined {
  if (root !== 'permissions' || segments[segments.length - 1] !== FIELD_PERMISSIONS_KEY) return undefined;
  const dot = key.indexOf('.');
  const head = dot > 0 ? key.slice(0, dot) : undefined;
  return ledger.isObject(head) ? head : undefined;
}

/**
 * [#32628] The field a field permission entry grants on, when its key names
 * one this stack declares: the head of `"<object>.<field>"` is the object
 * ({@link fieldPermissionObjectOf}), and the remainder is the column
 * `PermissionEvaluator.getFieldPermissions` looks up
 * (`key.substring(objectName.length + 1)`), dots and all — FLS keys address
 * columns, never joins, so a remainder with a dot names no declared field.
 *
 * The grant is a CARRIER: it reads nothing, but it names the field, so a
 * removal must clean it or leave a key that masks a column that no longer
 * exists. The walk reads a map key as a reference only where the key is a
 * bare field name, so without this the spec's own shape (a composite key)
 * was recorded as no site at all, and the `fix:` line named no grant.
 * `undefined` for any other map and for a key that names no declared field.
 */
function fieldPermissionGrantOf(
  ledger: ConsumerLedger,
  root: string,
  segments: readonly string[],
  key: string,
): { object: string; field: string } | undefined {
  const object = fieldPermissionObjectOf(ledger, root, segments, key);
  if (object === undefined) return undefined;
  const field = key.slice(object.length + 1);
  return ledger.declares(object, field) ? { object, field } : undefined;
}

/** Roots whose sites are display by default; `BEHAVIOUR_SEGMENTS` earn behaviour back. */
const DISPLAY_ROOTS: ReadonlySet<string> = new Set(['views', 'pages', 'apps']);

/**
 * Leaf keys whose value is prose for a human, not a reference. A field name
 * inside a sentence is not a read; it is recorded as a carrier so the finding
 * can list the sentence a removal has to rewrite.
 */
const PROSE_KEYS: ReadonlySet<string> = new Set([
  'label', 'pluralLabel', 'description', 'message', 'successMessage', 'errorMessage',
  'title', 'placeholder', 'helpText', 'emptyText', 'tooltip', 'subtitle',
]);

/** Inside a display root (and everywhere else), these path segments make a site behavioural. */
const BEHAVIOUR_SEGMENTS: ReadonlySet<string> = new Set([
  'filter', 'filters', 'runtimeFilter', 'relatedListFilter', 'where', 'criteria', 'conditions',
  // `filterableFields` is not here: @objectstack/spec 18 retired the key and no
  // list view reads it, so a field it names is not read by it either.
  'condition', 'defaultFilter', 'userFilters', 'quickFilters',
  'sort', 'sortBy', 'defaultSort', 'grouping', 'groupBy', 'groupByField', 'groupField',
  'startField', 'endField', 'dateField', 'startDateField', 'endDateField', 'coverField',
  'titleField', 'colorField', 'latitudeField', 'longitudeField', 'locationField',
  'addressField', 'parentField', 'statusField', 'kanban', 'calendar', 'gantt', 'timeline',
  'map', 'tree', 'timesheet', 'rowColor', 'rowTint', 'conditionalFormatting',
  // `settledWhen` (#22227) is the fourth field-rule predicate slot, a deadline's
  // settle condition — a read of the fields it names, like its three siblings.
  'expression', 'formula', 'visibleWhen', 'readonlyWhen', 'requiredWhen', 'settledWhen', 'validations',
  'rules', 'summaryOperations', 'dimensions', 'measures', 'handler', 'body', 'script',
  'nameField', 'displayNameField', 'externalId', 'upsertKey',
]);

/** Path segments that make a site presentational when the root is not already a display root. */
const DISPLAY_SEGMENTS: ReadonlySet<string> = new Set([
  'highlightFields', 'searchableFields', 'indexes', 'columns', 'sections', 'groups',
  'hideFields', 'hiddenFields', 'fieldOrder', 'visibleFields', 'labelField', 'displayField',
  'descriptionField', 'tooltipFields', 'fieldGroups', 'recordTypes', 'listViews',
]);

/** Keys whose object VALUE is a predicate map — `{ is_active: true }` spells the field as a KEY. */
const PREDICATE_KEYS: ReadonlySet<string> = new Set([
  'filter', 'filters', 'runtimeFilter', 'relatedListFilter', 'where', 'criteria',
  'defaultFilter', 'conditions',
]);

/**
 * Keys whose object VALUE spells fields as keys it WRITES or CARRIES — a flow's
 * `fields: { added_date: '{NOW()}' }`, a seed row, a permission set's
 * field-level grants. Recorded as carriers, never as reads: a value that
 * automation stamps and nothing ever reads is exactly the inert shape.
 */
const WRITE_KEYS: ReadonlySet<string> = new Set([
  'fields', 'values', 'set', 'record', 'data', 'input', 'defaults', 'records',
]);

/**
 * [#20929] Keys whose array entries are INLINE CHILD COLLECTIONS: each entry
 * names its child object in `childObject` and the child's grid in `columns`.
 * That is a form's `subforms` (`FormViewSchema.subforms`, on a `forms:`
 * item) and, since #20928, an
 * `object-master-detail-form` page block's `details`
 * (`ComponentPropsMap['object-master-detail-form']`). On both, `columns` is the
 * same `InlineGridColumnSchema` a placing field group's `formColumns` takes,
 * and `amountField` / `relationshipField` / `totalField` mean the same thing.
 *
 * A page's slot map also has a `details` key, whose value is one page
 * component or an array of them. A component carries none of a child entry's
 * keys at its own level (they sit under its `properties`), so reading it as an
 * entry credits nothing and skips nothing.
 *
 * One page block is a single entry rather than a list of them:
 * {@link CHILD_ENTRY_COMPONENT_TYPES}.
 */
const CHILD_COLLECTION_KEYS: ReadonlySet<string> = new Set(['subforms', 'details']);

/**
 * [#20951] Keys of a child collection entry whose value names a field of the
 * CHILD object, read per key against the entry's `childObject`. On a
 * `subforms` entry, `amountField` is "Numeric child column summed for the
 * running total" and `relationshipField` is "FK on the child pointing back to
 * the parent" (`FormViewSchema.subforms`). `totalField` is deliberately absent:
 * it is "Parent field to receive the rolled-up sum", so it stays on the object
 * the enclosing view is bound to, which is the context the walk already
 * carries. The read is per key, never a context switch for the whole entry.
 */
const CHILD_ENTRY_FIELD_KEYS: ReadonlySet<string> = new Set(['amountField', 'relationshipField']);

/**
 * [#21091] The key of a child collection entry whose value LISTS fields of the
 * CHILD object: an `object-master-detail-form` detail entry's `formFields`,
 * "Child field names for the per-row expand form". Read against the entry's
 * `childObject` by {@link creditAuthoredRowForm}, and skipped by the general
 * walk, which would read it against the parent.
 */
const CHILD_ENTRY_FORM_FIELDS_KEY = 'formFields';

/**
 * [#21091] Page component types whose `properties` IS one child collection
 * entry. `record:line_items` (objectui `plugin-form/src/LineItemsPanel.tsx`,
 * read at the `.objectui-sha` pin `31971ff1e28f`) lists the rows of
 * `childObject` whose `relationshipField` holds the record the page is on,
 * draws its authored `columns` over them, sums `amountField` across them and
 * writes the sum to the parent's `totalField` — the keys and meanings of a
 * `subforms` entry, read off the block's raw props.
 *
 * Unlike a `subforms` or `details` entry it derives nothing: with no authored
 * `columns` it draws no column, and it offers no per-row expand form. So it is
 * read as a {@link ChildEntryKind} `panel`: the authored columns and the
 * {@link CHILD_ENTRY_FIELD_KEYS} against the child, nothing derived — and
 * the two keys of {@link PANEL_CHILD_QUERY_KEYS}, walked in the child's
 * context.
 */
const CHILD_ENTRY_COMPONENT_TYPES: ReadonlySet<string> = new Set(['record:line_items']);

/**
 * [#21091] Keys of a `panel` entry that shape the CHILD query, so every field
 * they name is a field of `childObject`. `LineItemsPanel` (at the same pin)
 * converts `sort` (`SortConfig[]`) to the child fetch's order and merges
 * `filter` into its `$filter`, beside the relationship condition. The
 * contract declares `filter` as the ViewFilterRule array
 * (`RecordLineItemsProps`); the panel's lowering also takes the field-keyed
 * map and AST forms, and this rule reads whichever is authored. The general
 * walk reads them as it reads any sort or filter — behaviour sites, a
 * predicate map's keys included — but with `childObject` as the context
 * instead of the page's object, which is the parent here.
 */
const PANEL_CHILD_QUERY_KEYS: ReadonlySet<string> = new Set(['sort', 'filter']);

/**
 * How a child collection entry draws its child: a `collection` (a `subforms`
 * or `details` entry) derives its grid and row form when they are not
 * authored; a `panel` ({@link CHILD_ENTRY_COMPONENT_TYPES}) draws only what
 * is authored.
 */
type ChildEntryKind = 'collection' | 'panel';

/**
 * Keys whose value is a literal from some other vocabulary, never a field
 * name. Without this list `type: 'summary'` on a roll-up reads as a reference
 * to a field named `summary`, and `accept: ['image/png']` as one to `image`.
 * `source` is deliberately ABSENT: it is the text of a CEL envelope
 * (`{ language: 'cel', source: 'record.quantity * record.unit_price' }`), and
 * skipping it read every tagged-template formula as reading nothing.
 *
 * `name` is a literal here and stays one: it is the identity of nearly every
 * record in a stack. The one position where it names a field is an inline
 * grid column, and that position is read on its own, against the child object,
 * by {@link creditInlineGridColumns}, never by dropping `name` from this set.
 */
const LITERAL_KEYS: ReadonlySet<string> = new Set([
  'type', 'reference', 'accept', 'provider', 'dialect', 'operator', 'aggregate', 'mode',
  'severity', 'language', 'surface', 'format', 'icon', 'variant', 'colorVariant', 'align',
  'order', 'defaultValue', 'value', 'sourceFormat', 'transform', 'name', 'id', 'events',
  'locations', 'version', 'width', 'cardSize', 'coverFit', 'env', 'pinned', 'summary',
  'chartType', 'dateGranularity', 'kind', 'template', 'status', 'runAs', 'sharingModel',
  'objectName', 'object', 'targetObject', 'dataset', 'outputVariable', 'triggerType',
  'event', 'currency', 'color', 'size', 'layout', 'function', 'direction', 'model', 'role',
  'method', 'path', 'url', 'key', 'locale', 'namespace', 'engine', 'driver',
]);

/**
 * The shapes a field name takes when it is actually being REFERENCED inside a
 * text blob: `record.x` / `input.x`, a quoted `'x'`, a `{x}` template token, an
 * object-literal key `x:`. A bare word inside a sentence is none of these.
 */
const REFERENCE_SHAPES: readonly RegExp[] = [
  /\.([A-Za-z_][A-Za-z0-9_]*)\b/g,
  /['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g,
  /\{([A-Za-z_][A-Za-z0-9_]*)\}/g,
  /\b([A-Za-z_][A-Za-z0-9_]*)\s*:/g,
];

/**
 * Keys whose string value is an EXPRESSION — a CEL envelope's `source`, a
 * trigger `condition`, a formula — where a bare identifier IS a read
 * (`total_amount >= 5000` in a flow trigger names the field with no `record.`
 * prefix). Under these keys every identifier is a candidate; everywhere else a
 * bare word is prose and only the reference shapes above count.
 */
const EXPRESSION_KEYS: ReadonlySet<string> = new Set([
  'source', 'expression', 'formula', 'condition', 'criteria', 'when', 'visibleWhen',
  'readonlyWhen', 'requiredWhen', 'where', 'predicate', 'script', 'body', 'handler', 'code',
]);

const IDENTIFIER_SHAPE = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

/** Text blobs above this size are not scanned (a bundled source, not metadata). */
const MAX_TEXT_LENGTH = 200_000;

type SiteKind = 'behaviour' | 'display' | 'carrier';

interface Site {
  root: string;
  path: string;
  kind: SiteKind;
}

/** One declared field, with everything the report needs. */
interface Declared {
  object: string;
  field: string;
  /** Config path of the declaration. */
  path: string;
  exempt: boolean;
}

/** The walk's shared state — built per stack, consulted by every site. */
class ConsumerLedger {
  /** object → declared field names */
  readonly fieldsByObject = new Map<string, Set<string>>();
  /** field name → objects declaring it */
  readonly objectsByField = new Map<string, Set<string>>();
  /** dataset name → the object it reads */
  readonly datasetObject = new Map<string, string>();
  /** object → its declared field map, the shape the spec's derivations read */
  readonly fieldMapByObject = new Map<string, Record<string, AnyRec>>();
  /**
   * object → its served `fieldGroups`: a parent's group naming a child list
   * is what inlines that child's grid in the parent's form (objectstack#35889).
   * [#41714] Served, not declared: the groups an extension places and a
   * `.custom` arrangement count ({@link servedFieldGroupsByObject}).
   */
  fieldGroupsByObject: ReadonlyMap<string, unknown> = new Map();
  /**
   * [#41414] object → its own entry (record and config path), so a child's
   * relationship can name the site of the parent group that places it.
   */
  readonly objectEntryByName = new Map<string, { rec: AnyRec; path: string }>();
  /** `object.field` → sites */
  readonly sites = new Map<string, Site[]>();
  /**
   * [#21439] Config paths of the analytics column slots
   * {@link creditAnalyticsColumns} read. The general walk skips them: one
   * account of a slot, the one that resolves its path.
   */
  readonly analyticsColumns = new Set<string>();
  /** [#44475] The objects as served, the graph every column path is resolved on. */
  graph: ObjectGraph = new Map();
  /** Tokens that looked like a field but resolved to no object — counted, never dropped. */
  unresolved = 0;
  private mentionRe: RegExp | undefined;

  declare(object: string, field: string): void {
    let fields = this.fieldsByObject.get(object);
    if (!fields) this.fieldsByObject.set(object, (fields = new Set()));
    fields.add(field);
    let owners = this.objectsByField.get(field);
    if (!owners) this.objectsByField.set(field, (owners = new Set()));
    owners.add(object);
  }

  declares(object: string | undefined, field: string): object is string {
    return object !== undefined && (this.fieldsByObject.get(object)?.has(field) ?? false);
  }

  isObject(v: unknown): v is string {
    return typeof v === 'string' && this.fieldsByObject.has(v);
  }

  record(object: string, field: string, site: Site): void {
    const key = `${object}.${field}`;
    const list = this.sites.get(key);
    if (list) list.push(site);
    else this.sites.set(key, [site]);
  }

  /** Every mention of a declared object in a blob, with the index the mention ENDS at. */
  mentionsIn(text: string): { end: number; object: string }[] {
    if (!this.mentionRe) {
      const names = [...this.fieldsByObject.keys()]
        .sort((a, b) => b.length - a.length)
        .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      this.mentionRe = names.length > 0 ? new RegExp(`\\b(?:${names.join('|')})\\b`, 'g') : /(?!)/g;
    }
    const out: { end: number; object: string }[] = [];
    for (const m of text.matchAll(this.mentionRe)) {
      out.push({ end: (m.index ?? 0) + m[0].length, object: m[0] });
    }
    return out;
  }
}

function bucketFor(root: string, segments: readonly string[], leafKey: string): SiteKind {
  // An upsert identity inside a carrier root is a read there: the loader
  // matches rows on that column. So is a row-level security predicate: the
  // policy filters, or checks, rows by the fields it names on every request,
  // and so is a field permission's row condition, judged on the row a write
  // touches. Everything else a carrier root holds is a value it writes or a
  // label it carries.
  if (CARRIER_ROOTS.includes(root)) {
    if (isRlsPredicateSite(root, segments) || isFieldPermissionConditionSite(root, segments)) return 'behaviour';
    return segments.some((s) => CARRIER_IDENTITY_SEGMENTS.has(s)) ? 'behaviour' : 'carrier';
  }
  if (PROSE_KEYS.has(leafKey)) return 'carrier';
  if (segments.some((s) => BEHAVIOUR_SEGMENTS.has(s))) return 'behaviour';
  if (DISPLAY_ROOTS.has(root)) return 'display';
  if (segments.some((s) => DISPLAY_SEGMENTS.has(s))) return 'display';
  return 'behaviour';
}

/**
 * Scan one text blob for field references. The nearest preceding mention of a
 * declared object and the enclosing declaration's object are both candidates;
 * a token is credited to each candidate that DECLARES it.
 */
function scanText(
  ledger: ConsumerLedger,
  text: string,
  ctx: string | undefined,
  root: string,
  path: string,
  segments: readonly string[],
  leafKey: string,
): void {
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) return;
  if (LITERAL_KEYS.has(leafKey)) return;
  const hits: { token: string; at: number }[] = [];
  const trimmed = text.trim();
  if (ledger.objectsByField.has(trimmed)) hits.push({ token: trimmed, at: 0 });
  // [#32256] An RLS predicate is CEL whose row fields are bare identifiers, but
  // `using` and `check` are too generic to be expression keys everywhere.
  const expression = EXPRESSION_KEYS.has(leafKey) || isRlsPredicateSite(root, segments);
  const shapes = expression ? [...REFERENCE_SHAPES, IDENTIFIER_SHAPE] : REFERENCE_SHAPES;
  for (const shape of shapes) {
    for (const m of text.matchAll(shape)) {
      if (ledger.objectsByField.has(m[1])) {
        hits.push({ token: m[1], at: (m.index ?? 0) + m[0].indexOf(m[1]) });
      }
    }
  }
  if (hits.length === 0) return;
  const mentions = ledger.mentionsIn(text);
  // Prose carries a bare word; an interpolation token inside it (`{record.x}`
  // in a notify message) is read at run time and is a consumer like any other.
  const templateRanges = [...text.matchAll(/\{[^{}]*\}/g)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const prose = PROSE_KEYS.has(leafKey);
  for (const { token, at } of hits) {
    const templated = templateRanges.some(([from, to]) => at >= from && at < to);
    const kind: SiteKind = prose && !templated ? 'carrier' : bucketFor(root, segments, templated ? '' : leafKey);
    let nearest: string | undefined;
    for (const mention of mentions) {
      if (mention.end <= at) nearest = mention.object;
      else break;
    }
    const candidates = nearest !== undefined && nearest !== ctx ? [nearest, ctx] : [ctx];
    let credited = false;
    for (const candidate of candidates) {
      if (ledger.declares(candidate, token)) {
        ledger.record(candidate, token, { root, path, kind });
        credited = true;
      }
    }
    if (!credited) ledger.unresolved += 1;
  }
}

/**
 * [#20929] Credit the fields an inline grid's columns name, on the CHILD object.
 *
 * A column's `name` is the child field the grid reads and writes on every row
 * (`InlineGridColumnSchema.name`), and the recommended entry is identity-only
 * (`{ name: 'quantity' }`), so the name is often all a column says. The
 * general walk skips `name` as a {@link LITERAL_KEYS} literal, which made every
 * field a grid draws read as inert. This is the one position where `name` is
 * read as a reference, and only against the child object its carrier resolves:
 *
 *   - a placing field group's `formColumns` (#41414; the child FK's
 *     `inlineColumns` until spec 19.1.0): the group sits on the PARENT, whose
 *     form draws the grid, and names the child relationship. So the child is
 *     the object that declares the relationship the group places. objectui's
 *     `attachInlineSubforms` builds `{ childObject: <that object>, columns:
 *     formColumns }`, and `collectHydratedInlineColumnErrors` in
 *     `stack.zod.ts` resolves the carrier the same way.
 *   - a child collection's `columns` ({@link CHILD_COLLECTION_KEYS}): the child
 *     is the entry's `childObject`. The object the enclosing view is bound to
 *     is the parent, so the context the walk carries is the wrong one here.
 *
 * A name the child does not declare is counted unresolved, like every other
 * token that looks like a field and lands on no object.
 */
function creditInlineGridColumns(
  ledger: ConsumerLedger,
  columns: unknown,
  childObject: string | undefined,
  kind: SiteKind,
  root: string,
  columnsPath: string,
): void {
  if (!Array.isArray(columns)) return;
  columns.forEach((column: unknown, i: number) => {
    const field = isRec(column) ? strName(column.name) : undefined;
    if (field === undefined || !ledger.objectsByField.has(field)) return;
    if (ledger.declares(childObject, field)) {
      ledger.record(childObject, field, { root, path: `${columnsPath}[${i}].name`, kind });
    } else {
      ledger.unresolved += 1;
    }
  });
}

/**
 * Whether a carrier's authored columns are the grid's columns. The renderer
 * draws an authored list only when it has at least one entry; an absent or
 * empty list is derived from the child object instead.
 */
function hasAuthoredColumns(columns: unknown): boolean {
  return Array.isArray(columns) && columns.length > 0;
}

/**
 * [#20951] Credit the fields a DERIVED inline grid draws, on the child object.
 *
 * An inline grid with no authored columns still draws columns: the ones
 * `deriveInlineGridColumns` (`@objectstack/spec/data`) derives from the child
 * object's declared fields. That function is the platform's own rule — the
 * renderer's column derivation, reproduced exactly — so this credits exactly
 * what it returns, the way
 * {@link creditFieldGroupLayout} credits `deriveFieldGroupLayout`. A column the
 * budget marks `defaultHidden` is credited too: it is collapsed into the
 * grid's column chooser, never dropped.
 *
 * `relationshipField` is the child's field back to the parent, which the grid
 * fills in and does not draw. A `subforms` entry that names none leaves the
 * renderer to detect it; this rule does not carry a second copy of that
 * detection, so the derived list it credits includes the relationship field.
 * That relationship is read either way: it is the key the child rows are
 * loaded and saved by.
 *
 * [#21091] The same grid offers each row a full expand form, credited here
 * too when `rowForm` is set — see {@link creditDerivedRowForm}.
 */
function creditDerivedInlineGrid(
  ledger: ConsumerLedger,
  childObject: string | undefined,
  relationshipField: string | undefined,
  rowForm: { inlineMode: 'grid' | 'form' | undefined } | undefined,
  root: string,
  path: string,
): void {
  const fields = childObject === undefined ? undefined : ledger.fieldMapByObject.get(childObject);
  if (childObject === undefined || fields === undefined) return;
  const columns = deriveInlineGridColumns({ fields }, { relationshipField });
  for (const { name } of columns) {
    if (ledger.declares(childObject, name)) ledger.record(childObject, name, { root, path, kind: 'display' });
  }
  if (rowForm === undefined) return;
  creditDerivedRowForm(ledger, childObject, fields, relationshipField, rowForm.inlineMode, columns, root, path);
}

/**
 * [#32256] Credit an inline grid's line-position field, on the child object.
 *
 * `deriveInlineGridSortField` (`@objectstack/spec/data`) is the renderer's
 * rule: the first `number` child field, in field-map order, whose name is a
 * sort-position name. The grid writes each line's position into it on
 * drag-reorder and orders the child rows by it when it loads them, so the
 * field is read wherever the grid is drawn — a behaviour site, as a view's
 * sort is. The renderer resolves it on every grid, authored columns or
 * derived, so the callers credit it on each carrier that draws a grid.
 */
function creditInlineGridSortField(
  ledger: ConsumerLedger,
  childObject: string | undefined,
  root: string,
  path: string,
): void {
  const fields = childObject === undefined ? undefined : ledger.fieldMapByObject.get(childObject);
  if (childObject === undefined || fields === undefined) return;
  const sortField = deriveInlineGridSortField({ fields });
  if (sortField !== undefined && ledger.declares(childObject, sortField)) {
    ledger.record(childObject, sortField, { root, path, kind: 'behaviour' });
  }
}

/**
 * [#21091] An inline collection's form factor when it is DECLARED — `grid` or
 * `form`, the values a placing group's `inlineEdit` and a detail entry's `inlineMode`
 * both name.
 * Anything else (absent; a boolean, which the spec refuses since #35926 and
 * the renderer reads as absent) is the renderer's default, `'grid'` (#41410);
 * this rule still answers `undefined` for it, which credits conservatively.
 */
function formFactorOf(v: unknown): 'grid' | 'form' | undefined {
  return v === 'grid' || v === 'form' ? v : undefined;
}

/**
 * [#21091] Credit the fields a DERIVED per-row expand form draws, on the child.
 *
 * Each row of an inline grid can open a full form whose fields, when nobody
 * listed them, are `deriveInlineRowFormFields` (`@objectstack/spec/data`) —
 * broader than the grid: a `richtext`, `json` or `readonly` field the grid
 * leaves out is drawn there. The renderer offers that form only when
 * `isInlineRowFormOffered` says so, and this rule credits it under the same
 * condition, both read off the spec rather than restated here.
 *
 * The predicate compares the two lists by field name: the form is offered
 * when some form field is missing from the columns. The derived grid's columns
 * are a subset of the derived form's fields, so the condition decides nothing
 * the columns had not already credited: a form that is not offered has no
 * field the grid does not draw. That is why an
 * undeclared `inlineMode` (the renderer's `'grid'` default for a placing
 * group with no `inlineEdit`) is passed as `undefined` without changing the verdict.
 *
 * [#41581] The columns may also be AUTHORED: a placed relationship's
 * `formColumns` in the `'grid'` factor, which objectui's
 * `attachInlineSubforms` pairs with this same derived form list. There the
 * predicate does decide — the form is offered exactly when a derived form
 * field is missing from the authored columns by name — so that caller passes
 * the resolved `'grid'` mode and the authored list, as the renderer does.
 */
function creditDerivedRowForm(
  ledger: ConsumerLedger,
  childObject: string,
  fields: Record<string, AnyRec>,
  relationshipField: string | undefined,
  inlineMode: 'grid' | 'form' | undefined,
  columns: readonly unknown[],
  root: string,
  path: string,
): void {
  const formFields = deriveInlineRowFormFields({ fields }, { relationshipField });
  if (!isInlineRowFormOffered({ inlineMode, formFields, columns })) return;
  for (const name of formFields) {
    if (ledger.declares(childObject, name)) ledger.record(childObject, name, { root, path, kind: 'display' });
  }
}

/**
 * [#21091] Credit an AUTHORED `formFields` list of a child collection entry,
 * against the entry's `childObject`.
 *
 * Each name is a child field the per-row expand form draws — when the form is
 * offered, which `isInlineRowFormOffered` decides from the entry's form
 * factor, its form fields and its grid's columns, compared by field name: the
 * form is offered when some listed field is missing from the grid's columns
 * (a column is read by its `name`). The renderer resolves an
 * entry one of two ways (objectui `MasterDetailForm.tsx` at the `.objectui-sha`
 * pin `31971ff1e28f`), and the lint feeds the predicate what each one feeds the
 * expand control:
 *
 *   - **Kept as authored** — the entry names BOTH its `relationshipField` and
 *     at least one column. Nothing is derived: the form factor is the
 *     declared `inlineMode`, or none at all, and the grid is the authored
 *     columns. So the predicate decides exactly, and an omitted mode offers
 *     the form only when the list names a field the grid does not draw.
 *   - **Derived** — anything else. A declared `inlineMode` is kept, and an
 *     omitted one is resolved from the placing group's `inlineEdit`, else
 *     `'grid'` (#41410) — this rule does not follow that resolution, so
 *     with an omitted mode the list is credited as drawn. With a declared
 *     mode the predicate decides whenever the grid's columns are known: authored
 *     columns, or the derived grid when the entry names its
 *     `relationshipField` (without one the renderer detects the relationship
 *     and leaves it out of the grid, and this rule keeps no copy of that
 *     detection, so the list is credited as drawn).
 *
 * A list the form is never offered for names only fields the grid already
 * draws, and draws none of them itself: a carrier a removal must clean, as
 * a placing group's `formColumns` is where no group may place the child. A name the child does not declare is counted
 * unresolved.
 */
function creditAuthoredRowForm(
  ledger: ConsumerLedger,
  entry: AnyRec,
  childObject: string | undefined,
  root: string,
  path: string,
): void {
  const formFields = entry[CHILD_ENTRY_FORM_FIELDS_KEY];
  if (!Array.isArray(formFields)) return;
  const inlineMode = formFactorOf(entry.inlineMode);
  const relationshipField = strName(entry.relationshipField);
  const authoredColumns = hasAuthoredColumns(entry.columns);
  const keptAsAuthored = relationshipField !== undefined && authoredColumns;
  const childFields = childObject === undefined ? undefined : ledger.fieldMapByObject.get(childObject);
  const columns = authoredColumns
    ? (entry.columns as unknown[])
    : relationshipField !== undefined && childFields !== undefined
      ? deriveInlineGridColumns({ fields: childFields }, { relationshipField })
      : undefined;
  const decidable = columns !== undefined && (keptAsAuthored || inlineMode !== undefined);
  const offered = !decidable || isInlineRowFormOffered({ inlineMode, formFields, columns });
  formFields.forEach((value: unknown, i: number) => {
    const field = strName(value);
    if (field === undefined || !ledger.objectsByField.has(field)) return;
    if (ledger.declares(childObject, field)) {
      ledger.record(childObject, field, { root, path: `${path}[${i}]`, kind: offered ? 'display' : 'carrier' });
    } else {
      ledger.unresolved += 1;
    }
  });
}

/**
 * [#20951] Credit one {@link CHILD_ENTRY_FIELD_KEYS} value of a child
 * collection entry, against the entry's `childObject`. A name the child does
 * not declare is counted unresolved, like every other field-shaped token that
 * lands on no object.
 */
function creditChildEntryField(
  ledger: ConsumerLedger,
  value: unknown,
  childObject: string | undefined,
  root: string,
  path: string,
  segments: readonly string[],
  key: string,
): void {
  const field = strName(value);
  if (field === undefined || !ledger.objectsByField.has(field)) return;
  if (ledger.declares(childObject, field)) {
    ledger.record(childObject, field, { root, path, kind: bucketFor(root, segments, key) });
  } else {
    ledger.unresolved += 1;
  }
}

/**
 * The object key whose entries are the record page's related lists
 * (`ObjectSchema.relatedLists`). Typed against the spec, so a rename there
 * fails this package's typecheck instead of silently turning the crediting
 * below off.
 */
const RELATED_LISTS_KEY = 'relatedLists' satisfies keyof ServiceObject;

/**
 * Is `rec` an entry of an object's own `relatedLists`, in its object form
 * (`RelatedListEntryObjectSchema`: `{ list, label?, columns? }`)? Only the
 * object root's top-level key qualifies; a bare-string entry is no record and
 * never reaches here.
 */
function isRelatedListEntry(rec: AnyRec, root: string, segments: readonly string[]): boolean {
  return (
    root === 'objects' &&
    segments.length === 1 &&
    segments[0] === RELATED_LISTS_KEY &&
    relatedListEntryName(rec) !== undefined
  );
}

/**
 * [#37502] The object an object-form `relatedLists` entry's subtree is read
 * against: the CHILD its `list` names (`child`, or `child.field` for one FK of
 * a child with several), never the parent that declares the list.
 *
 * The entry's `columns` are child FIELD NAMES (`RelatedListEntryObjectSchema`:
 * "as field names of the child object"), drawn in the list's tab and in the
 * body table a field group places, so each is a display site of the child.
 * Read against the declaring parent, a column credited the parent's field of
 * the same name and left the child's own column uncredited: the blank
 * starter's company lists its contacts with a `phone` column, which kept an
 * undisplayed `company.phone` silent. The `list` itself, `child.field`, names
 * the child's relationship the list joins on, and is read against the child
 * the same way.
 *
 * A child this stack does not declare (a platform object, another package's
 * object) answers `undefined`, so its columns resolve to no object and are
 * counted unresolved, like every other field-shaped token that lands nowhere:
 * they are never the parent's.
 */
function relatedListChildOf(ledger: ConsumerLedger, rec: AnyRec): string | undefined {
  const name = relatedListEntryName(rec);
  if (name === undefined) return undefined;
  const child = name.includes('.') ? name.slice(0, name.indexOf('.')) : name;
  return ledger.isObject(child) ? child : undefined;
}

/** The object context a record establishes for its own subtree, if any. */
function contextOf(ledger: ConsumerLedger, rec: AnyRec, ctx: string | undefined): string | undefined {
  const named = (v: unknown): string | undefined => (ledger.isObject(v) ? v : undefined);
  const nested = (v: unknown, key: string): string | undefined => (isRec(v) ? named(v[key]) : undefined);
  const list = isRec(rec.list) ? rec.list : undefined;
  const dataset = typeof rec.dataset === 'string' ? ledger.datasetObject.get(rec.dataset) : undefined;
  return (
    named(rec.object) ??
    named(rec.objectName) ??
    named(rec.targetObject) ??
    nested(rec.data, 'object') ??
    nested(rec.config, 'objectName') ??
    nested(rec.config, 'object') ??
    // A `views[]` container names its object only inside `list.data` — without
    // this hoist the FORM section's fields would resolve to nothing.
    (list ? nested(list.data, 'object') : undefined) ??
    named(rec.name) ??
    dataset ??
    // A flow names its object on the TRIGGER node, and its later nodes read
    // `{record.x}` with no object of their own. Per-node `objectName` still
    // wins inside its own subtree.
    (Array.isArray(rec.nodes)
      ? (rec.nodes as unknown[])
          .map((n) => (isRec(n) ? (nested(n.config, 'objectName') ?? nested(n.config, 'object')) : undefined))
          .find((o) => o !== undefined)
      : undefined) ??
    ctx
  );
}

/** A list page's own configuration (`InterfacePageConfigSchema`), which carries its columns. */
const INTERFACE_CONFIG_KEY = 'interfaceConfig';

/**
 * [#44475] The object a list page's `interfaceConfig` lists: its `source`,
 * which `validate-page-field-bindings` reads its columns against too, before
 * the page's own `object`. `undefined` for an object this stack does not
 * declare, whose columns are never another object's.
 */
function listPageSourceOf(ledger: ConsumerLedger, config: AnyRec): string | undefined {
  return ledger.isObject(config.source) ? config.source : undefined;
}

/** The roots a list's columns are authored under: a view, an object's `listViews` / `relatedLists`, a page. */
const LIST_COLUMN_ROOTS: ReadonlySet<string> = new Set(['objects', 'views', 'pages']);

/** The keys that list a list's columns: `columns`, and a gallery card's `visibleFields`. */
const LIST_COLUMN_KEYS: ReadonlySet<string> = new Set(['columns', 'visibleFields']);

/**
 * [#44475] Whether a string sits in a list's column slot: an entry of a
 * {@link LIST_COLUMN_KEYS} list (the plain spelling), or the `field` of one
 * (`ListColumnSchema.field`). A report's or a dataset's `columns` name
 * dimensions, and are under no root of {@link LIST_COLUMN_ROOTS}.
 */
function isListColumnSlot(root: string, segments: readonly string[]): boolean {
  if (!LIST_COLUMN_ROOTS.has(root)) return false;
  const n = segments.length;
  return LIST_COLUMN_KEYS.has(segments[n - 1]) || (segments[n - 1] === 'field' && LIST_COLUMN_KEYS.has(segments[n - 2]));
}

/**
 * [#44475] Credit both fields a RELATED COLUMN reads: the lookup on the listed
 * object and the field on the object it points at, through
 * {@link creditColumnPath}. `relatedColumnRefusal` decides whether the column
 * is one; a column it refuses reads nothing, and the fields it names are
 * carriers. Answers `false`, leaving the string to the general scan, for a
 * name with no dot and for a list over an object whose fields this stack does
 * not know.
 */
function creditRelatedColumn(
  ledger: ConsumerLedger,
  column: string,
  listed: string | undefined,
  root: string,
  path: string,
  segments: readonly string[],
  leafKey: string,
): boolean {
  const { graph } = ledger;
  if (!column.includes('.') || listed === undefined || !graph.get(listed)) return false;
  const resolve = (prefix: string) => resolveFieldPath(graph, listed, prefix);
  const head = resolve(column.split('.')[0]);
  const read = head?.kind !== 'ok' || relatedColumnRefusal(graph, listed, column, head.meta, 'field') === undefined;
  creditColumnPath(ledger, column, resolve, read, root, path, segments, leafKey);
  return true;
}

/** Walk any value under a root, carrying the object context down the tree. */
function walk(
  ledger: ConsumerLedger,
  node: unknown,
  ctx: string | undefined,
  root: string,
  path: string,
  segments: readonly string[],
  leafKey: string,
  entryKind?: ChildEntryKind,
): void {
  if (node === null || node === undefined) return;
  if (typeof node === 'function') {
    scanText(ledger, Function.prototype.toString.call(node), ctx, root, path, segments, leafKey);
    return;
  }
  if (typeof node === 'string') {
    // [#21439] An analytics column slot was read whole, path and all.
    if (ledger.analyticsColumns.has(path)) return;
    // [#44475] So is a list column of the related record.
    if (isListColumnSlot(root, segments) && creditRelatedColumn(ledger, node, ctx, root, path, segments, leafKey)) return;
    scanText(ledger, node, ctx, root, path, segments, leafKey);
    return;
  }
  if (typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) walk(ledger, node[i], ctx, root, `${path}[${i}]`, segments, leafKey);
    return;
  }
  const rec = node as AnyRec;
  // [#37502] A related list's entry is read against the child it lists.
  const inner = isRelatedListEntry(rec, root, segments)
    ? relatedListChildOf(ledger, rec)
    : root === 'pages' && leafKey === INTERFACE_CONFIG_KEY && strName(rec.source) !== undefined
      ? listPageSourceOf(ledger, rec)
      : contextOf(ledger, rec, ctx);
  // [#20929] An entry of a child collection: its grid draws `childObject`'s
  // fields, whatever object the enclosing view is bound to.
  const childEntry: ChildEntryKind | undefined = CHILD_COLLECTION_KEYS.has(leafKey) ? 'collection' : entryKind;
  if (childEntry !== undefined) {
    const childObject = strName(rec.childObject);
    creditInlineGridColumns(ledger, rec.columns, childObject, 'display', root, `${path}.columns`);
    // [#20951] With no authored columns, the grid draws the derived ones.
    // [#21091] With no authored `formFields` either, its per-row expand form
    // draws the derived fields; an authored list replaces them. A `panel`
    // derives neither.
    if (childEntry === 'collection' && !hasAuthoredColumns(rec.columns)) {
      const authoredRowForm = Array.isArray(rec[CHILD_ENTRY_FORM_FIELDS_KEY]);
      const rowForm = authoredRowForm ? undefined : { inlineMode: formFactorOf(rec.inlineMode) };
      const relationshipField = strName(rec.relationshipField);
      creditDerivedInlineGrid(ledger, childObject, relationshipField, rowForm, root, `${path}.childObject`);
    }
    // [#21091] An authored row form, read against the child.
    // [#32256] And the grid's line-position field, whatever columns it draws.
    if (childEntry === 'collection') {
      creditAuthoredRowForm(ledger, rec, childObject, root, `${path}.${CHILD_ENTRY_FORM_FIELDS_KEY}`);
      creditInlineGridSortField(ledger, childObject, root, `${path}.childObject`);
    }
    // [#20951] The child-field keys, each read against the child — and only
    // there, which is why the loop below skips them.
    for (const key of CHILD_ENTRY_FIELD_KEYS) {
      creditChildEntryField(ledger, rec[key], childObject, root, `${path}.${key}`, [...segments, key], key);
    }
  }
  for (const [key, value] of Object.entries(rec)) {
    if (childEntry !== undefined && CHILD_ENTRY_FIELD_KEYS.has(key)) continue;
    if (childEntry === 'collection' && key === CHILD_ENTRY_FORM_FIELDS_KEY) continue;
    const childPath = `${path}.${key}`;
    const childSegments = [...segments, key];
    // A predicate map spells the field as its KEY (`{ is_active: true }`); a
    // write/carrier map does too (`fields: { added_date: … }`). Nowhere else is
    // a key a reference — `type`, `name` and `label` are ubiquitous schema
    // keys AND plausible field names.
    if (ledger.objectsByField.has(key) && (PREDICATE_KEYS.has(leafKey) || WRITE_KEYS.has(leafKey))) {
      if (ledger.declares(inner, key)) {
        const kind: SiteKind = WRITE_KEYS.has(leafKey) ? 'carrier' : bucketFor(root, childSegments, leafKey);
        ledger.record(inner, key, { root, path: childPath, kind });
      } else {
        ledger.unresolved += 1;
      }
    }
    // [#32628] A field permission's composite key names the field it grants
    // on. Spelled as a quoted key, the way `validate-security-posture` locates
    // the same entry, because the key itself holds a `.`.
    const granted = fieldPermissionGrantOf(ledger, root, segments, key);
    if (granted) {
      ledger.record(granted.object, granted.field, { root, path: `${path}[${JSON.stringify(key)}]`, kind: 'carrier' });
    }
    // [#21091] A `record:line_items` block's `properties` is a child entry,
    // and that entry's child-query keys name fields of its `childObject`.
    const panel = key === 'properties' && typeof rec.type === 'string' && CHILD_ENTRY_COMPONENT_TYPES.has(rec.type);
    if (childEntry === 'panel' && PANEL_CHILD_QUERY_KEYS.has(key)) {
      walk(ledger, value, strName(rec.childObject), root, childPath, childSegments, key);
      continue;
    }
    // A map KEYED by object name — `translations[].en.objects.crm_x`,
    // `permissions[].objects.crm_x` — names its object in a position no
    // `object:` lookup reaches. A field permission's key names its object as
    // the head of `"<object>.<field>"`, which is what its `when` reads.
    const keyed = ledger.isObject(key) ? key : fieldPermissionObjectOf(ledger, root, segments, key);
    walk(ledger, value, keyed ?? inner, root, childPath, childSegments, key, panel ? 'panel' : undefined);
  }
}

/** The keys of a FIELD declaration that describe the field itself, never a reference to another. */
const FIELD_SELF_KEYS: ReadonlySet<string> = new Set(['name', 'label', 'type', 'reference']);

/** [#44475] The columns of the table a placing group draws on the record page: fields of the child. */
const TABLE_COLUMNS_KEY = 'tableColumns';

/** [#41414] The keys of a placing group that name fields of the child it places. */
const PLACED_GRID_CHILD_KEYS = ['formColumns', 'amountField', TABLE_COLUMNS_KEY] as const;

/** [#41414] A field group with its child-naming grid keys left out (see {@link walkObject}). */
function withoutPlacedGridKeys(group: unknown): unknown {
  if (!isRec(group) || typeof group.relatedList !== 'string') return group;
  const rest: AnyRec = { ...group };
  for (const key of PLACED_GRID_CHILD_KEYS) delete rest[key];
  return rest;
}

/** The config path of one of `parent`'s served field groups: see {@link placingGroupSite}. */
function servedGroupPath(ledger: ConsumerLedger, parent: string, group: AnyRec): string {
  const owner = ledger.objectEntryByName.get(parent);
  const own = owner && Array.isArray(owner.rec.fieldGroups) ? owner.rec.fieldGroups.indexOf(group) : -1;
  const key = strName(group.key) ?? '?';
  return owner && own !== -1
    ? `${owner.path}.fieldGroups[${own}]`
    : `objectExtensions(${parent}).fieldGroups(${key})`;
}

/**
 * [#41414] The first of `parent`'s served field groups that names the
 * relationship `child.field` (a bare child name names every FK of that child,
 * `object.field` one), with its config path: the parent's own group at its
 * index, else a group an extension places, addressed by its key.
 */
function placingGroupSite(
  ledger: ConsumerLedger,
  parent: string,
  child: string,
  field: string,
): { group: AnyRec; path: string } | undefined {
  const served = ledger.fieldGroupsByObject.get(parent);
  if (!Array.isArray(served)) return undefined;
  const group = served.find((g) => isRec(g) && fieldGroupsPlaceRelationship([g], child, field));
  return isRec(group) ? { group, path: servedGroupPath(ledger, parent, group) } : undefined;
}

/**
 * Walk one object's declaration with the object as context: everything it
 * carries besides its field map, then each field's own body (a formula reads
 * OTHER fields; a roll-up reads the CHILD object's; a lookup's `displayField`
 * names a field on the REFERENCED object).
 */
function walkObject(ledger: ConsumerLedger, obj: AnyRec, objectName: string, objPath: string, fieldsPath: string): void {
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'fields' || key === 'name') continue;
    // [#41414] A placing group's `formColumns` and `amountField` name fields
    // of the CHILD, not of this object: the child's relationship credits them
    // (below), so the general walk of this object leaves them out.
    const read = key === 'fieldGroups' && Array.isArray(value) ? value.map(withoutPlacedGridKeys) : value;
    walk(ledger, read, objectName, 'objects', `${objPath}.${key}`, [key], key);
  }
  // [#41414] An own placing group the served arrangement leaves out (a
  // `.custom` extension's `fieldGroups` replaces the parent's) draws no grid:
  // its child-naming keys are a carrier a removal must clean.
  const served = ledger.fieldGroupsByObject.get(objectName);
  // [#44475] The table a served group places lists the CHILD's rows, so its
  // `tableColumns` are read as a `relatedLists` entry's `columns` are.
  for (const group of Array.isArray(served) ? served : []) {
    if (!isRec(group) || typeof group.relatedList !== 'string') continue;
    const child = group.relatedList.split('.')[0];
    const at = `${servedGroupPath(ledger, objectName, group)}.${TABLE_COLUMNS_KEY}`;
    walk(ledger, group[TABLE_COLUMNS_KEY], ledger.isObject(child) ? child : undefined, 'objects', at, ['fieldGroups', 'columns'], 'columns');
  }
  if (Array.isArray(obj.fieldGroups)) {
    obj.fieldGroups.forEach((group: unknown, i: number) => {
      if (!isRec(group) || typeof group.relatedList !== 'string') return;
      if (Array.isArray(served) && served.includes(group)) return;
      const child = group.relatedList.split('.')[0];
      const at = `${objPath}.fieldGroups[${i}]`;
      creditInlineGridColumns(ledger, group.formColumns, child, 'carrier', 'objects', `${at}.formColumns`);
      const amountField = strName(group.amountField);
      if (amountField && ledger.declares(child, amountField)) {
        ledger.record(child, amountField, { root: 'objects', path: `${at}.amountField`, kind: 'carrier' });
      }
      const tableColumns = group[TABLE_COLUMNS_KEY];
      (Array.isArray(tableColumns) ? tableColumns : []).forEach((column: unknown, c: number) => {
        if (typeof column !== 'string' || !ledger.declares(child, column)) return;
        ledger.record(child, column, { root: 'objects', path: `${at}.${TABLE_COLUMNS_KEY}[${c}]`, kind: 'carrier' });
      });
    });
  }
  for (const { rec: field, path: fieldPath } of collectionEntries(obj.fields, fieldsPath)) {
    // [#18550] The target through the ONE arbiter: `strName` answered
    // `undefined` for an unreadable one exactly as it does for an absent one,
    // so the `displayField` consumer edge below was never recorded and the
    // ledger under-reported — a field a lookup DOES display read as unused.
    // Absence still answers `undefined` and records nothing, and an unreadable
    // carrier still REFUSES (`referenceTargetOf` reads it through
    // `referenceCarrierOf` before it judges anything).
    //
    // [#19289] The whole FIELD is passed through and the arbiter is
    // `referenceTargetOf`, ⛔ not `referenceCarrierOf`. There is no type gate
    // here, so a `{ type: 'user', displayField: … }` field reaches this line —
    // and for `user` the carrier is not the target
    // (`IMPLICIT_REFERENCE_TARGETS`: a CONSTANT OF THE TYPE, such metadata
    // "fully specified, not under-specified"). Reading the carrier dropped the
    // edge to `sys_user.<displayField>` wherever `sys_user` is compiled into
    // the linted stack, so a field that column DOES display was reported unused
    // — the same silent under-record #19198 and #19264 repaired elsewhere.
    // The synthesized `{ reference: field.reference }` literal is what made the
    // target question unaskable: it threw `type` away before the arbiter saw it.
    const reference = referenceTargetOf(field);
    const displayField = strName(field.displayField);
    if (reference && displayField && ledger.declares(reference, displayField)) {
      ledger.record(reference, displayField, { root: 'objects', path: `${fieldPath}.displayField`, kind: 'display' });
    }
    // [#20929] The grid's columns name fields of THIS object, the child. The
    // grid exists only where a field group of the PARENT places this
    // relationship (objectstack#35889: `fieldGroups[].relatedList`, no longer
    // the FK's retired `inlineEdit`), which is what objectui's
    // `attachInlineSubforms` reads. Without it the columns name the field and
    // draw nothing, so they are a carrier a removal must clean, not a consumer.
    const fieldName = strName(field.name);
    const formInlined =
      fieldName !== undefined &&
      (field.type === 'master_detail' || field.type === 'lookup') &&
      !!reference &&
      isGroupPlaceableRelationship(field) &&
      fieldGroupsPlaceRelationship(ledger.fieldGroupsByObject.get(reference), objectName, fieldName);
    // [#41414] The grid's layout is the placing group's: `formColumns`,
    // `inlineEdit` and `amountField` on the PARENT's group that names this
    // relationship (the FK's `inlineColumns` / `inlineEdit` /
    // `inlineAmountField` were retired in spec 19.1.0). A group that names a
    // relationship no group may place draws nothing, so its columns are a
    // carrier.
    const placing = fieldName !== undefined && reference
      ? placingGroupSite(ledger, reference, objectName, fieldName)
      : undefined;
    const formColumns = placing?.group.formColumns;
    const formFactor = formFactorOf(placing?.group.inlineEdit);
    if (placing) {
      creditInlineGridColumns(
        ledger,
        formColumns,
        objectName,
        formInlined ? 'display' : 'carrier',
        'objects',
        `${placing.path}.formColumns`,
      );
      const amountField = strName(placing.group.amountField);
      if (amountField && ledger.declares(objectName, amountField)) {
        ledger.record(objectName, amountField, {
          root: 'objects',
          path: `${placing.path}.amountField`,
          kind: formInlined ? 'display' : 'carrier',
        });
      }
    }
    // [#20951] With no authored `formColumns`, the parent's form still draws
    // a grid of THIS object: the derived columns.
    if (formInlined) {
      // [#21091] The relationship itself is the grid's join key: the renderer
      // loads the child rows filtered on it and stamps it on every row it
      // saves. That holds whether the columns are authored or derived, and
      // for a `lookup` as for a `master_detail` — which is exempt anyway.
      ledger.record(objectName, fieldName, { root: 'objects', path: fieldPath, kind: 'behaviour' });
      // [#32256] So is the grid's line-position field on THIS object, authored
      // columns or derived.
      creditInlineGridSortField(ledger, objectName, 'objects', fieldPath);
      if (!hasAuthoredColumns(formColumns)) {
        // [#21091] The derived grid's per-row expand form draws more of THIS
        // object. An explicit `grid` / `form` is the form factor; anything
        // else is the renderer's `'grid'` default, passed here as undefined.
        const rowForm = { inlineMode: formFactor };
        creditDerivedInlineGrid(ledger, objectName, fieldName, rowForm, 'objects', fieldPath);
      } else if (formFactor !== 'form') {
        // [#41581] An authored grid in the `'grid'` factor (declared, or the
        // renderer's default for anything but `'form'`) still offers each row
        // the DERIVED row form: objectui's `attachInlineSubforms` attaches
        // `deriveInlineRowFormFields` to its entry as `formFields`, and the
        // renderer asks `isInlineRowFormOffered` against the authored columns.
        // So the same predicate decides here, fed the same two lists. A
        // declared `'form'` gets no derived list from the provider: its row
        // form opens with no field list, the boundary this rule leaves open.
        const childFields = ledger.fieldMapByObject.get(objectName);
        if (childFields !== undefined) {
          const columns = formColumns as unknown[];
          creditDerivedRowForm(ledger, objectName, childFields, fieldName, 'grid', columns, 'objects', fieldPath);
        }
      }
    }
    for (const [key, value] of Object.entries(field)) {
      if (FIELD_SELF_KEYS.has(key) || key === 'displayField') continue;
      walk(ledger, value, objectName, 'objects', `${fieldPath}.${key}`, [key], key);
    }
  }
}

/** The field map the spec helpers read, whatever shape `fields` was authored in. */
function fieldMapOf(fields: readonly { rec: AnyRec; path: string }[]): Record<string, AnyRec> {
  const map: Record<string, AnyRec> = {};
  for (const { rec } of fields) {
    const n = strName(rec.name);
    if (n) map[n] = rec;
  }
  return map;
}

/** Build the display-name meta the spec's ladder reads, whatever shape `fields` was authored in. */
function displayMetaOf(obj: AnyRec, fields: { rec: AnyRec; path: string }[]): DisplayNameObjectMeta {
  return {
    nameField: strName(obj.nameField),
    displayNameField: strName(obj.displayNameField),
    fields: fieldMapOf(fields),
  };
}

/**
 * Credit every field the SYNTHESIZED layout places in a declared group.
 *
 * `deriveFieldGroupLayout` is the platform's own derivation (ADR-0085 §5) — the
 * one implementation every renderer applies — so what it returns is what a form
 * or detail surface draws when no authored page names the field. Running it
 * here rather than re-reading `fieldGroups` by hand is the same discipline the
 * other two exemptions follow: the verdict moves when the renderer moves.
 *
 * Only a KEYED section is a site. The derivation's trailing untitled bucket
 * collects what the author did NOT place — every visible field that named no
 * group, plus, on an object declaring no groups at all, every field there is.
 * Crediting it would hand the display verdict to every visible field in every
 * app and leave this rule able to report `hidden` fields only.
 */
function creditFieldGroupLayout(
  ledger: ConsumerLedger,
  obj: AnyRec,
  objectName: string,
  fields: readonly { rec: AnyRec; path: string }[],
): void {
  const sections = deriveFieldGroupLayout({ fieldGroups: obj.fieldGroups, fields: fieldMapOf(fields) });
  if (sections === null) return;
  const pathOf = new Map<string, string>();
  for (const { rec, path } of fields) {
    const n = strName(rec.name);
    if (n !== undefined) pathOf.set(n, path);
  }
  for (const section of sections) {
    if (section.key === undefined) continue;
    for (const field of section.fields) {
      const path = pathOf.get(field);
      if (path === undefined) continue;
      ledger.record(objectName, field, { root: 'objects', path: `${path}.group`, kind: 'display' });
    }
  }
}

/**
 * [#21439] The two analytics member kinds, on a dataset and on a cube alike.
 * Each names its column in one slot: a dataset member's `field`, a cube
 * member's `sql` — the same value at two depths, since the dataset compiler
 * copies `field` into the `sql` of the cube member it compiles to.
 */
const ANALYTICS_MEMBER_KINDS = ['dimensions', 'measures'] as const;

/** The row wildcard a `count` measure aggregates: it reads no field value. */
const ROW_WILDCARD = '*';

/**
 * [#21439] Credit every field one analytics column path reads.
 *
 * The fields a path reads are the ones the analytics door's field-level read
 * gate names for it (`fieldsOfColumnSql`, `service-analytics`): each hop's
 * relationship field on the object before it, and the column on the object
 * the last hop reaches. Each is the LEAF of one prefix of the path, so
 * `resolve` — the door's own resolution, see {@link creditAnalyticsColumns} —
 * is asked about every prefix: `account`, `account.region`,
 * `account.region.code`. No hop is walked here.
 *
 * How the fields are recorded depends on whether the door reads the path:
 *
 *   - **Read** — every prefix resolves, and on a dataset the relationship
 *     prefix is declared in `include`: each field is a consumer, bucketed as
 *     any dimension or measure is.
 *   - **Refused** — a prefix resolves to nothing the graph declares (a hop
 *     that names no field or a field that is not a relationship, a column
 *     that does not exist), or the dataset's `include` does not declare the
 *     join (`compileDataset` refuses the dataset, `dataset-field-not-included`
 *     reports it). The door reads nothing, so each field the path does name
 *     is a carrier a removal must clean — the rule's word for a site that
 *     names a field and reads it nowhere, as a `formColumns` entry of a group
 *     that may not place its child is — and none is credited as read.
 *   - **Not judgeable** — the graph cannot answer for some prefix (an object
 *     this stack does not define, a hop through an injected column, a
 *     relationship with no target), and none is refused. The fields it does
 *     resolve are credited as read: the door joins through them before it
 *     reaches the part the graph cannot see, and "cannot answer" is never
 *     evidence that nothing reads them.
 *
 * Only fields this stack declares are recorded; an injected column it does
 * not declare is no declaration to judge.
 *
 * [#44475] A list column of the related record is read here too
 * ({@link creditRelatedColumn}), with `joinDeclared` answering whether its
 * form is one the list requests.
 */
function creditColumnPath(
  ledger: ConsumerLedger,
  column: string,
  resolve: (prefix: string) => FieldPathVerdict | undefined,
  joinDeclared: boolean,
  root: string,
  path: string,
  segments: readonly string[],
  leafKey: string,
): void {
  ledger.analyticsColumns.add(path);
  if (column === ROW_WILDCARD) return;
  const hops = column.split('.');
  const named: { object: string; field: string }[] = [];
  let refused = !joinDeclared;
  for (let i = 1; i <= hops.length; i++) {
    const verdict = resolve(hops.slice(0, i).join('.'));
    if (verdict?.kind === 'ok') named.push({ object: verdict.object, field: verdict.field });
    else if (!isUnjudgeable(verdict)) refused = true;
  }
  const kind: SiteKind = refused ? 'carrier' : bucketFor(root, segments, leafKey);
  for (const { object, field } of named) {
    if (ledger.declares(object, field)) ledger.record(object, field, { root, path, kind });
  }
}

/**
 * [#21439] Credit every field the analytics members of this stack read
 * through their column slots — a dataset dimension's and measure's `field`, a
 * cube dimension's and measure's `sql` — bare names and relationship paths
 * alike, through {@link creditColumnPath}. Each door is read the way it reads
 * the path, with the resolver `validate-dataset-measure-aggregates.ts` already
 * judges the same slots with:
 *
 *   - a **dataset** joins only what its `include` declares (ADR-0021 D-C,
 *     prefixes included — {@link joinablePrefixes}), and its compiler reaches
 *     each hop through the relationship's `reference`: `resolveFieldPath` on
 *     the dataset's `object`;
 *   - a **cube** joins every hop of a member's path, through the join it
 *     declares for that hop, else the relationship's `reference`:
 *     `resolveCubeColumn` on the object its `sql` names.
 *
 * A dataset or cube whose base object this stack does not define with a field
 * map is skipped, as that rule skips it, and its slots stay with the general
 * walk.
 */
function creditAnalyticsColumns(ledger: ConsumerLedger, stack: AnyRec): void {
  const graph = ledger.graph;
  for (const { rec: ds, path: dsPath } of collectionEntries(stack.datasets, 'datasets')) {
    const object = strName(ds.object);
    if (!object || !graph.get(object)) continue;
    const joinable = joinablePrefixes(ds.include);
    for (const kind of ANALYTICS_MEMBER_KINDS) {
      for (const { rec: member, path } of collectionEntries(ds[kind], `${dsPath}.${kind}`)) {
        const column = strName(member.field);
        if (column === undefined) continue;
        const cut = column.lastIndexOf('.');
        const joinDeclared = cut < 0 || joinable.has(column.slice(0, cut));
        const resolve = (prefix: string) => resolveFieldPath(graph, object, prefix);
        creditColumnPath(ledger, column, resolve, joinDeclared, 'datasets', `${path}.field`, [kind, 'field'], 'field');
      }
    }
  }
  for (const { rec: cube, path: cubePath } of collectionEntries(stack.analyticsCubes, 'analyticsCubes')) {
    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !graph.get(object)) continue;
    for (const kind of ANALYTICS_MEMBER_KINDS) {
      for (const { rec: member, path } of collectionEntries(cube[kind], `${cubePath}.${kind}`)) {
        const column = strName(member.sql);
        if (column === undefined) continue;
        const resolve = (prefix: string) => resolveCubeColumn(graph, cube, object, prefix);
        creditColumnPath(ledger, column, resolve, true, 'analyticsCubes', `${path}.sql`, [kind, 'sql'], 'sql');
      }
    }
  }
}

/**
 * [ADR-0172] The field a sharing rule names as its recipient (`sharedWith.type: 'field'`):
 * the rule reads it on every record it matches, for the user it holds or, with `expandAs`,
 * the business unit. It stands under `value`, which everywhere else is a literal
 * ({@link LITERAL_KEYS}).
 */
function creditSharingRecipients(ledger: ConsumerLedger, stack: AnyRec): void {
  for (const { rec: rule, path } of collectionEntries(stack.sharingRules, 'sharingRules')) {
    const { object, sharedWith } = rule;
    if (typeof object !== 'string' || !isRec(sharedWith) || sharedWith.type !== 'field') continue;
    const field = strName(sharedWith.value);
    if (field && ledger.declares(object, field)) {
      ledger.record(object, field, { root: 'sharingRules', path: `${path}.sharedWith.value`, kind: 'behaviour' });
    }
  }
}

/**
 * [#22161] The carrier sites as the `fix:` line names them: the first, then a
 * count of the rest — the shape the verdict's `sharedClause` already uses for
 * the other objects. A field named in every translation, seed and grant used
 * to list them all on one line (16 sites, 629 characters, on the showcase).
 * The finding's `carriers` list still holds every site for a caller of this
 * function.
 */
function firstPathAndCount(paths: readonly string[]): string {
  return `${paths[0]}${paths.length > 1 ? ` (and ${paths.length - 1} more)` : ''}`;
}

/**
 * Report every declared field that nothing in the stack reads or displays.
 * Returns findings (empty = clean). Pure; safe on pre- or post-parse stacks.
 */
export function validateFieldConsumers(stack: AnyRec): FieldConsumerFinding[] {
  const findings: FieldConsumerFinding[] = [];
  if (!isRec(stack)) return findings;

  // Consumers declared elsewhere ⇒ nothing to judge here.
  const hasConsumerRoot = CONSUMER_ROOTS.some((root) => root !== 'objects' && recordsOf(stack[root]).length > 0);
  if (!hasConsumerRoot) return findings;

  const ledger = new ConsumerLedger();
  ledger.fieldGroupsByObject = servedFieldGroupsByObject(stack);
  ledger.graph = indexServedObjectGraph(stack);
  const declared: Declared[] = [];

  const objectEntries = collectionEntries(stack.objects, 'objects');
  for (const entry of objectEntries) {
    const name = strName(entry.rec.name);
    if (name && !ledger.objectEntryByName.has(name)) ledger.objectEntryByName.set(name, entry);
  }
  for (const { rec: obj, path: objPath } of objectEntries) {
    const objectName = strName(obj.name);
    if (!objectName || !obj.fields || typeof obj.fields !== 'object') continue;
    const fields = collectionEntries(obj.fields, `${objPath}.fields`);
    const injected = injectedColumnsFor(obj);
    const titleField = resolveDisplayField(displayMetaOf(obj, fields));
    creditFieldGroupLayout(ledger, obj, objectName, fields);
    for (const { rec: field, path: fieldPath } of fields) {
      const fieldName = strName(field.name);
      if (!fieldName) continue;
      ledger.declare(objectName, fieldName);
      let fieldMap = ledger.fieldMapByObject.get(objectName);
      if (!fieldMap) ledger.fieldMapByObject.set(objectName, (fieldMap = {}));
      fieldMap[fieldName] = field;
      const exempt = injected.has(fieldName) || fieldName === titleField || field.type === 'master_detail';
      declared.push({ object: objectName, field: fieldName, path: fieldPath, exempt });
    }
  }
  if (declared.length === 0) return findings;

  for (const ds of recordsOf(stack.datasets)) {
    const name = strName(ds.name);
    const object = strName(ds.object);
    if (name && object) ledger.datasetObject.set(name, object);
  }

  // [#21439] Before the general walk, which skips the slots this reads.
  creditAnalyticsColumns(ledger, stack);
  creditSharingRecipients(ledger, stack);

  for (const { rec: obj, path: objPath } of objectEntries) {
    const objectName = strName(obj.name);
    if (!objectName || !ledger.fieldsByObject.has(objectName)) continue;
    walkObject(ledger, obj, objectName, objPath, `${objPath}.fields`);
  }
  for (const root of [...CONSUMER_ROOTS, ...CARRIER_ROOTS]) {
    if (root === 'objects') continue;
    walk(ledger, stack[root], undefined, root, root, [], root);
  }

  const rootsScanned: readonly string[] = [...CONSUMER_ROOTS, ...CARRIER_ROOTS];

  for (const { object, field, path, exempt } of declared) {
    if (exempt) continue;
    const sites = ledger.sites.get(`${object}.${field}`) ?? [];
    if (sites.some((s) => s.kind !== 'carrier')) continue;

    const carriers = sites.map((s) => s.path);
    const verdict: FieldConsumerVerdict = carriers.length > 0 ? 'carrier-only' : 'inert';
    const sharedWith = [...(ledger.objectsByField.get(field) ?? [])].filter((o) => o !== object);

    // [#22161] One verdict sentence and one fix — the finding is printed on
    // every `os validate` / `os build` / `os dev` run. What counts as a
    // consumer, what is only a carrier, the exemptions and the roots scanned
    // are the rule's long-form explanation (`rule-explanations.ts`), which
    // `os explain field-no-consumers` prints and the CLI's `rule:` line names.
    // Only what is specific to THIS field stays here: the verdict, the carrier
    // sites a removal must clean, and the other objects whose consumers of the
    // same name do not count — the first one named and the rest counted, since
    // a field name common to every object (`description`, `name`) would
    // otherwise list them all on one line. The `fix:` line names the carrier
    // sites the same way (#22161, slice 11).
    const verdictTag =
      verdict === 'carrier-only'
        ? `carrier-only: ${carriers.length} site(s) name it without reading it`
        : 'inert';
    const sharedClause =
      sharedWith.length > 0
        ? `; a consumer of the same name on "${sharedWith[0]}"` +
          `${sharedWith.length > 1 ? ` (and ${sharedWith.length - 1} more)` : ''} does not count`
        : '';

    findings.push({
      severity: 'warning',
      rule: FIELD_NO_CONSUMERS,
      where: `object "${object}" · field "${field}"`,
      path,
      message: `declared, but nothing in this stack displays or reads it (${verdictTag}${sharedClause})`,
      hint:
        `add it to a view column or a form section, or remove the declaration` +
        (carriers.length > 0
          ? ` together with its ${carriers.length} carrier site(s): ${firstPathAndCount(carriers)}`
          : ''),
      object,
      field,
      verdict,
      carriers,
      rootsScanned,
    });
  }

  return findings;
}
