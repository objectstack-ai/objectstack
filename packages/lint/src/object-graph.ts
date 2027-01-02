// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared resolution: what does a `relationship[.relationship].field` path
 * address in this stack's object graph? (issue #14105)
 *
 * Three rules in this package need the same answer to the same question — "does
 * this dotted field path resolve to a real column, through real joins?" — and
 * they ask it at different positions: a dataset's `dimensions[].field` /
 * `measures[].field` / filter keys (#14105), a widget's filter keys and
 * `sortBy` (#14148), and a list view's field positions (#14107). The
 * subtree-finding half of the same family already lives in `filter-walk.ts`
 * (#3574/#5330); this file is the RESOLUTION half, written from that file's
 * argument: with N copies of a hop-walker the next author fixes one of N and
 * the survivors keep the old verdict.
 *
 * ## What is shared, and what deliberately is NOT
 *
 * The MECHANISM is shared: index the objects once, walk a dotted path hop by
 * hop through the declared relationship fields, and return a VERDICT. The
 * JUDGEMENT is the caller's — this module emits no findings, holds no rule ids
 * and decides no severities, because the same verdict means different things at
 * different positions (a dataset dimension's dangling path renders an empty
 * chart; a list view's renders a blank column). {@link FieldPathVerdict} is
 * deliberately a discriminated union rather than a boolean for exactly that
 * reason: a caller that cannot distinguish "the head hop is not a
 * relationship" from "the leaf field does not exist" cannot write the
 * prescription an author needs.
 *
 * ## The three skips, matching every field-existence rule in this package
 *
 * Verdicts are `unknowable` — never a miss — when the graph cannot answer
 * (ADR-0072 D1: one dead finding and authors stop trusting the linter):
 *
 *   1. An object this stack does not define. It may come from another package
 *      — the shipped `system.datasets.ts` is five datasets over `sys_*`
 *      objects that live in `plugin-audit` and the cloud runtime, so a stack
 *      compiling plugin-auth alone genuinely cannot see them.
 *   2. An object that declares no readable field map — ADR-0015 `external` and
 *      datasource-introspected schemas whose columns resolve at runtime.
 *   3. A relationship HOP through a registry-injected system column. The
 *      columns themselves are not a skip — they exist at runtime, never
 *      appear in authored `fields`, and resolve per object through
 *      {@link injectedColumnsFor}, never the object-independent
 *      `SYSTEM_FIELDS` union (the two differ exactly where it matters: on
 *      `ownership: 'none'` the platform injects no `owner_id`, so a reference
 *      to it there is a real defect). The shipped
 *      `showcase_task_metrics.created_at` dimension is that live case.
 *
 * ## An injected leaf carries its type (#16340)
 *
 * Skip 3 used to be wider: an injected leaf resolved by NAME alone, with no
 * `meta`, so every caller asking a second question about it — is it temporal?
 * is it a relationship? — had to treat it as unanswerable. That silence was
 * invisible to authors and it landed on the two most-filtered columns in the
 * platform: `filter-preset-comparand`'s field-typed arm refused
 * `close_date: 'last_30_days'` on an authored `date` column while
 * `created_at: 'last_30_days'` on the same widget passed the linter and the
 * runtime publish gate, only to be refused by the engine with a 400 on first
 * render.
 *
 * {@link GraphObject.injected} therefore carries each injected column's own
 * definition, DERIVED from `injectedColumnDefsFor` — the spec tables
 * `applySystemFields` spreads at registration — so lint never hand-copies
 * "`created_at` is a datetime" and cannot drift from the registry that
 * provisions it. The one column with no definition behind it is `id`: the
 * DRIVER provisions the primary key, so its `GraphField` is empty and a
 * second question about it is still unanswered — truthfully, and only there.
 */

import { referenceTargetOf, relatedListEntryName } from '@objectstack/spec/data';

import { injectedColumnDefsFor, injectedColumnsFor } from './system-fields.js';

/** Any plain metadata record. */
type AnyRec = Record<string, unknown>;

/**
 * Field types that address ANOTHER object, so a `.<hop>` through one is a join
 * the query compiler derives rather than a column read.
 *
 * `user` and `tree` are members alongside the two obvious ones for the reason
 * `validate-flow-template-paths.ts` lists them: both store a foreign key and
 * both are traversed the same way. A dataset `include` naming one is joinable
 * exactly as a `lookup` is.
 */
export const RELATIONSHIP_FIELD_TYPES: ReadonlySet<string> = new Set([
  'lookup',
  'master_detail',
  'user',
  'tree',
]);

/** The slice of one field this module reads. */
export interface GraphField {
  /** Declared `type`, when the author wrote one. */
  type?: string;
  /**
   * The object a relationship field addresses.
   *
   * `reference` is the ONLY spelling `FieldSchema` declares — `referenceTo` /
   * `relatedTo` / `target` / `targetObject` / `lookupObject` are REJECTED
   * aliases the strict error map maps back to it (#5017), so a field spelling
   * one of them does not parse at all. Re-admitting an alias here would be the
   * tolerant consumer Prime Directive #12 refuses, so only `reference` is read.
   */
  reference?: string;
  /**
   * The declared `multiple: true` flag, when the author wrote one.
   *
   * Read here because the dotted-path verdict a caller may reach for
   * ({@link classifyDottedFilterHead} in `@objectstack/spec/data`) is a
   * function of BOTH `type` and `multiple`: an array-valued head is
   * deliberately unjudged there, since a numeric-index dotted path genuinely
   * reaches into it on two of three backends. A caller handed only `type`
   * would have to re-derive the flag from the raw stack, which is the second
   * copy this module exists to prevent. Additive (#14282): every existing
   * consumer that ignores the key keeps its verdicts byte-for-byte.
   */
  multiple?: boolean;
  /**
   * [#45477] What the field's number is counted in, when it declares one: the
   * currency of an amount, the unit of a quantity. Absent on every other field,
   * a plain number included. Read by `filter-field-comparison.ts`.
   */
  measure?: FieldMeasure;
}

/** [#45477] The currency or the unit a field's number is in. */
export interface FieldMeasure {
  kind: 'currency' | 'unit';
  /** `dynamic` is the organization's own currency, the default of an amount; a unit has no such mode. */
  mode: 'dynamic' | 'fixed' | 'record';
  /** The fixed code, or the name of the field that holds each record's code. Absent on `dynamic`. */
  by?: string;
}

/**
 * One object's resolvable surface. `null` in the index marks an object that
 * declares no readable field map, keeping "declared nothing" distinguishable
 * from "not in this stack" — the same distinction
 * {@link indexObjectSearchTargets} draws for the search axis.
 */
export interface GraphObject {
  /** Authored field names. */
  names: ReadonlySet<string>;
  /** name → the slice above. */
  fields: ReadonlyMap<string, GraphField>;
  /**
   * Registry-injected columns addressable on THIS object, each mapped to the
   * registry's own definition of it (#16340).
   *
   * A MAP rather than a name set because a caller that resolves a reference
   * asks two questions, not one: does the column exist, and what is it? Both
   * halves are derived — membership from `injectedColumnsFor`, the slice from
   * `injectedColumnDefsFor` — so neither can drift from `applySystemFields`.
   * `.has(name)` answers the first question exactly as the old set did; `id`
   * maps to an empty slice because the driver, not the injection pass,
   * provisions the primary key and no definition table describes it.
   */
  injected: ReadonlyMap<string, GraphField>;
}

/** object name → its resolvable surface, or `null` (skip 2). */
export type ObjectGraph = ReadonlyMap<string, GraphObject | null>;

/** A plain record — not `null`, not an array. */
function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Coerce a collection (array or name-keyed map) to an array of records,
 * DROPPING every member that is not one.
 *
 * The drop is the whole point, and it is a SKIP rather than a finding.
 *
 * This is the package's ONE collection reader. It began as this module's
 * private `asArray`, guarding the seam every field-path rule opens with, and
 * is exported because the identical statement stands in front of thirteen more
 * rules — see "Why it is exported" below. An entry it cannot read decides the
 * fate of a whole rule family: an unguarded read here threw
 * `TypeError: Cannot read properties of null` before any member's own
 * per-object guard could run, which on the runtime publish door is an exception
 * on a WRITE path rather than the silent miss this family exists to end. These
 * rules are pure `(stack) => Finding[]` (ADR-0019) and run on the RAW `lint`
 * path as well as the parsed one, so `objects` here is whatever the author's
 * files deserialised to — a YAML list item left empty is `null`, and nothing
 * upstream of the raw path has judged the shape.
 *
 * Skipping, not reporting, for three reasons that all point the same way:
 *
 *  1. It is what the rest of the family already does. Every sibling `asArray`
 *     in this package that spells the defensive read at all drops the member
 *     silently (`validate-nav-target-refs.ts`, `validate-flow-node-writes.ts`,
 *     `validate-hook-body-writes.ts`, `validate-page-visualization-bindings.ts`
 *     and the rest); not one of them emits a finding about it. Driving the
 *     whole `AUTHORING_RULES` table over `{ objects: [null, validObject] }`
 *     measured 28 rules judging it in silence and none reporting the junk
 *     entry — the seam was the outlier, not the reporters.
 *  2. Each member of this family ALREADY answers the question three lines
 *     below the call, with `if (!isRec(obj)) continue` in its own per-object
 *     loop. A report from here would contradict the guard the same rule is
 *     about to run.
 *  3. This module decides no severities and holds no rule ids by contract (see
 *     the module note). A junk `objects` member is a SHAPE defect — the
 *     schema's subject, not reference integrity's — and reporting it here
 *     would emit the same finding once per member for one bad entry.
 *
 * ## Why it is exported
 *
 * Guarding this seam alone left the crash standing at thirteen more readers of
 * `stack.objects`, each a hand-copied `asArray` that spelled the array branch
 * as an unchecked `v as AnyRec[]`. Re-measuring the whole `AUTHORING_RULES`
 * table over `{ objects: [null, validObject] }` after the first repair still
 * counted 13 of 42 rules throwing, through eleven distinct reader sites plus
 * two shared indexers inside the reference-integrity suite
 * (`indexObjectSearchTargets`, `indexObjectFields`). Thirteen copies of one
 * predicate is thirteen chances to fix one and leave twelve, which is the
 * mechanism that produced this defect in the first place — so the copies were
 * deleted and their call sites re-pointed here rather than each being taught
 * the same `filter`.
 *
 * The map branch keeps a member whose VALUE is not a record, because on that
 * shape the key is the author's own name for the entry and dropping it would
 * lose a real declaration; only its unreadable body is dropped (`{ name }`).
 * The array shape carries no such key, so a non-record member there is nothing
 * at all and is dropped whole.
 */
export function recordsOf(v: unknown): AnyRec[] {
  if (Array.isArray(v)) return v.filter(isRec);
  if (isRec(v)) {
    return Object.entries(v).map(([name, def]) => ({ name, ...(isRec(def) ? def : {}) }));
  }
  return [];
}

/** The shape a thrown {@link packagesOf} refusal carries (ADR-0112 envelope). */
export type StackPackagesError = Error & { code: string; status: number };

/**
 * Every entry of `stack.packages` — the release artifact's package list
 * (ADR-0130 D4) — read on `packages/lint`'s own terms, ⛔ NOT the way
 * {@link recordsOf} reads `objects` / `sections` / `tabs`.
 *
 * `packages` is declared `z.array(ArtifactPackageSchema).optional()`
 * (`ObjectStackDefinitionSchema`, `@objectstack/spec`) — array-or-absent,
 * never map-or-array. Ruling A on #15293 (`5634034754`): a `packages` that is
 * PRESENT but not an array (`{}`, `0`, `'x'`, or a keyed object) is
 * **malformed, not absent**, and every reader refuses it — `recordsOf` cannot
 * be that reader, because for its OTHER callers a plain object legitimately
 * IS the map form (see the note above this function). `packages` has no map
 * form at all, so this is a second, narrower reader rather than a branch on
 * the first one.
 *
 * - **Absent** (`undefined` ONLY) → `[]`. A single-package artifact
 *   contributes nothing here — this answers "what does `packages[]` add",
 *   never "what does this stack provide". `null` is malformed, per ruling
 *   `5805260775` on #19926 — `null` is refused here exactly as
 *   {@link resolveArtifactPackageOrder} (`@objectstack/core`) refuses it,
 *   same code and status, since #19926 (PR #20228, `a9fb83ef06`).
 * - **An array** → iterated, non-record members dropped — unchanged from
 *   what every one of these five call sites did through `recordsOf` before
 *   this function existed.
 * - **Anything else present, `null` included** → refused, once, here —
 *   replacing five copies of the same read across
 *   `validate-object-references.ts`, `validate-translation-references.ts`
 *   and `validate-mapping-target-fields.ts` (#20206).
 *
 * ⛔ Do not fold this into `recordsOf` itself (#20206's card): that reader
 * stays the shared map-or-array reader its other callers need.
 *
 * @throws A {@link StackPackagesError} — `code: 'INVALID_ARTIFACT_PACKAGES'`,
 *   `status: 422` — for a present non-array `packages` OTHER than `null`,
 *   the SAME registered code {@link resolveArtifactPackageOrder} already
 *   raises for the identical defect on the assembled artifact; core raises
 *   the same code for `null` too (#19926). Never a new code, either way.
 */
export function packagesOf(stack: unknown): AnyRec[] {
  const declared = (stack as { packages?: unknown } | null | undefined)?.packages;
  // ⛔ `undefined` ONLY. `null` is present, not absent — ruling `5805260775`
  // on #19926 — so it falls to the refusal below with every other non-array
  // value.
  if (declared === undefined) return [];
  if (Array.isArray(declared)) return declared.filter(isRec);
  const err = new Error(
    'A stack\'s `packages` must be an array of package entries (ADR-0130 D4, '
    + '`ArtifactPackageSchema`), but this stack carries `packages` of type '
    // `typeof null` is `'object'`, which would name a `{}` the author never
    // wrote; `null` is named as itself here — the same naming
    // `resolveArtifactPackageOrder` uses (`null` named as `null`).
    + `${declared === null ? 'null' : typeof declared}. Omit the key entirely for a `
    + 'single-package stack — `manifest` is retained, not replaced.',
  ) as StackPackagesError;
  err.code = 'INVALID_ARTIFACT_PACKAGES';
  err.status = 422;
  throw err;
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** [#45477] The currency or unit a field definition declares its number in; see {@link FieldMeasure}. */
function fieldMeasureOf(def: AnyRec): FieldMeasure | undefined {
  const { currencyConfig: currency, unitConfig: unit } = def;
  if (def.type === 'currency' || isRec(currency)) {
    const mode = isRec(currency) ? currency.currencyMode : undefined;
    if (mode === 'record') return { kind: 'currency', mode, by: strName((currency as AnyRec).currencyField) };
    if (mode === 'fixed') return { kind: 'currency', mode, by: strName((currency as AnyRec).defaultCurrency) };
    return { kind: 'currency', mode: 'dynamic' };
  }
  if (!isRec(unit)) return undefined;
  if (unit.unitMode === 'record') return { kind: 'unit', mode: 'record', by: strName(unit.unitField) };
  if (unit.unitMode === 'fixed') return { kind: 'unit', mode: 'fixed', by: strName(unit.unit) };
  return undefined; // `code`: a text field that holds a unit, not a quantity in one.
}

/**
 * Read one field DEFINITION — authored or registry-injected — into the slice
 * this module exposes.
 *
 * One reader for both sources on purpose: an injected `created_at` and an
 * authored `close_date` are the same kind of answer to the same question, and
 * a second reader here would be free to disagree with this one about what
 * `type` means.
 */
function graphFieldOf(def: AnyRec): GraphField {
  const measure = fieldMeasureOf(def);
  return {
    type: typeof def.type === 'string' ? def.type : undefined,
    // ⛔ NOT `strName` here. A carrier in a shape no reader can read is refused
    // rather than narrowed to `undefined` (#13053): every rule downstream reads
    // this slice, so a silent narrowing here is that blindness wholesaled.
    // `referenceTargetOf` reads the carrier through `referenceCarrierOf` before
    // it judges anything, so that refusal is unchanged.
    //
    // [#19289] The whole DEFINITION is passed through, and the arbiter is
    // `referenceTargetOf` — the question this slice answers is "what does this
    // field point at", ⛔ not "what does its carrier say", and for `user` the
    // two differ. `RELATIONSHIP_FIELD_TYPES` above admits `user`, so
    // {@link resolveFieldPath} traverses one — and a spec-complete
    // `{ type: 'user' }` field (`IMPLICIT_REFERENCE_TARGETS` declares its target
    // a CONSTANT OF THE TYPE, such metadata "fully specified, not
    // under-specified") read as `hop-untargeted`, which
    // {@link isUnjudgeable} treats as "the graph could not answer". Every rule
    // that resolves a path through an author's "responsible person" column
    // therefore STOPPED JUDGING IT, silently, across this package — the failure
    // mode the verdict union's own docblock says this family exists to end.
    //
    // Reading `def` whole rather than `{ reference: def.reference }` is what
    // makes the target question askable at all: the synthesized literal threw
    // `type` away before the arbiter could see it.
    reference: referenceTargetOf(def),
    multiple: def.multiple === true ? true : undefined,
    ...(measure ? { measure } : {}),
  };
}

/** Read one object's declared field map into the graph slice, or `null`. */
function graphObjectOf(obj: AnyRec): GraphObject | null {
  const declared = obj.fields;
  if (!declared || typeof declared !== 'object') return null;
  const names = new Set<string>();
  const fields = new Map<string, GraphField>();
  for (const f of recordsOf(declared)) {
    const n = strName(f.name);
    if (!n) continue;
    names.add(n);
    fields.set(n, graphFieldOf(f));
  }
  if (names.size === 0) return null;

  // WHICH columns are injected and WHAT each one is are two derivations over
  // one plan (`resolveInjectedSystemColumns`), so they cannot disagree about
  // membership. `id` is in the first and not the second — the driver's primary
  // key has no definition table — and lands on an empty slice.
  const defs = injectedColumnDefsFor(obj);
  const injected = new Map<string, GraphField>();
  for (const name of injectedColumnsFor(obj)) {
    injected.set(name, graphFieldOf(defs.get(name) ?? {}));
  }
  return { names, fields, injected };
}

/**
 * Index a stack's objects once. Callers that resolve many paths build this a
 * single time and hand it to every {@link resolveFieldPath} call.
 */
export function indexObjectGraph(stack: unknown): ObjectGraph {
  const graph = new Map<string, GraphObject | null>();
  if (!stack || typeof stack !== 'object') return graph;
  for (const obj of recordsOf((stack as AnyRec).objects)) {
    const name = strName(obj.name);
    if (name) graph.set(name, graphObjectOf(obj));
  }
  return graph;
}

/**
 * One `objectExtensions` entry as the registry registers it — see
 * {@link objectExtensionsByTarget}.
 */
export interface VisibleObjectExtension {
  /** The position of the package that ships it: registration order across packages. */
  carrier: number;
  /** The entry's path, e.g. `objectExtensions[0]` or `packages[1].manifest.objectExtensions[0]`. */
  path: string;
  /** `ext.priority ?? 200`, the registry's default. */
  priority: number;
  /** Its field records, name folded in ({@link recordsOf}). */
  fields: AnyRec[];
  /**
   * [#30471] Its validation rule records ({@link recordsOf}), carried for the
   * one reader that addresses an object's rules by name
   * (`validate-translation-references.ts`, `_validations.RULE`). Carrying them
   * changes nothing about which entries survive: a replaced entry's rules go
   * with it, as its fields do.
   */
  validations: AnyRec[];
  /**
   * [#31998] Its `label`, as written (the engine merges it over the target's),
   * and its `fieldPatches` record, keyed by the base field each patch
   * relabels (`{}` when absent or not a record; a patch that is not a record
   * is dropped). Carried for the one reader
   * that judges labels, `security-role-word`; like `validations`, carrying
   * them changes nothing about which entries survive.
   */
  label: unknown;
  fieldPatches: Record<string, AnyRec>;
  /**
   * [ADR-0146 D10] Its `fieldGroups` records (`[]` when absent): the whole
   * field arrangement the base's paired `.custom` package declares for the
   * target. Carried for the one reader that addresses an object's groups by
   * key (`validate-translation-references.ts`, `_sections.KEY`); like
   * `validations`, carrying them changes nothing about which entries survive.
   * Which package may write the key is the arrangement judge's question
   * (`os validate` refuses any other writer), not this fold's.
   */
  fieldGroups: AnyRec[];
  /**
   * [#41714] Its `fieldGroups` records when it WRITES the key (an empty array
   * included: an arrangement with nothing in it), `undefined` when it writes
   * none. Written, it replaces the target's whole served field arrangement
   * ({@link servedFieldGroupsByObject}).
   */
  fieldGroupArrangement?: AnyRec[];
  /**
   * [#41714] The `group` records of its `place` entries (`[]` when none): the
   * field groups the extension adds to the target ({@link servedFieldGroupsByObject}).
   */
  placedGroups: AnyRec[];
  /**
   * [#42283] The field placements of its `place` entries (`[]` when none):
   * each `{ field, group }` pair as written, applied or not. Whether the
   * registry applies one (`applyExtensionPlacements`, step 2) is the reader's
   * question: a field the extension owns, into a served group with no list.
   */
  placedFields: Array<{ field: string; group: string }>;
  /**
   * The record entries of its `relatedLists` (the `.custom` arrangement,
   * ADR-0146 D10; a bare name carries no title and is left out) and of its
   * `place` (`[]` when none). The ones naming a `list` are the child-list
   * entries the extension brings onto the target's record-page tabs, each with
   * its optional `label`; a field or group placement names none and is
   * skipped by the reader. Carried for the
   * one reader that addresses a tab title by list name
   * (`validate-translation-references.ts`, `_relatedLists.LIST`); like
   * `validations`, carrying them changes nothing about which entries survive.
   */
  relatedListEntries: AnyRec[];
  /**
   * [#36595] Its `relatedLists` as written, bare names included (`undefined`
   * when it writes none): the `.custom` arrangement (ADR-0146 D10). Where the
   * key is written, each entry REPLACES every entry of the owner and of the
   * placements that it covers (`relatedListNameCovers`), so a bare name or an
   * unlabelled entry takes a title away and `{ list, hidden: true }` takes the
   * tab away (`registry-custom-arrangement.ts`, `@objectstack/objectql`). The
   * one reader that needs the bare names is the `_relatedLists.LIST` check of
   * `validate-translation-references.ts`.
   */
  relatedListArrangement?: unknown[];
  /**
   * [#33494] Set on an entry the host's registry already holds
   * ({@link StoredObjectExtension}), folded in at its priority but never
   * located: its fields are no field of the stack, so no walk names one.
   */
  stored?: true;
}

/**
 * [#33494] Another package's published extension of an object, as the host's
 * registry holds it (each `extend` contribution of the object: its package,
 * its merge priority, its fields). The `object_extension` publish door states
 * them for the written entry's target, so {@link objectExtensionsByTarget}
 * folds the written entry among them by priority, as the build folds every
 * package's entry, instead of over their fields carried as plain fields with
 * no priority. Never stated by the build, whose stack carries every entry.
 */
export interface StoredObjectExtension {
  /** The object it extends. */
  extend: string;
  /** Its merge priority; absent reads as the registry's default, 200. */
  priority?: number;
  /** Its field records (a record keyed by name, or an array). */
  fields?: unknown;
  /**
   * [#44107] Its `fieldPatches` as written. The target the door states already
   * serves the labels they won, so {@link objectsWithPatchedLabels} reads them
   * for one question: at which priority each was decided.
   */
  fieldPatches?: unknown;
  /** The package it belongs to, for the record; the fold reads only the order. */
  packageId?: string;
}

/**
 * [#30303] Every `objectExtensions` entry of a stack, by the object it
 * `extend`s, as the registry registers and folds them. This is the ONE place
 * this package reads extensions for an object's merged field set: the
 * `controlled_by_parent` merge of `validate-security-posture.ts` (#23210),
 * the membership-key columns of `validate-membership-key-declarations.ts`,
 * and the served field set {@link objectsAsServed} hands the FLS-key check.
 *
 * Read as the registry reads a manifest, since `@objectstack/lint` imports no
 * runtime (`ObjectQL.registerApp`'s `objectExtensions` loop,
 * `SchemaRegistry.registerObject`'s `extend` arm and `foldExtenders`, in
 * `@objectstack/objectql`):
 *
 * - Source: with `packages[]`, every body's `objectExtensions`
 *   (`packages[j].manifest`, `carrier` = `j`, the artifact's registration
 *   order); without it, the stack's own (`carrier` 0). An artifact's top level
 *   repeats its bodies' collections, so it is not read beside them.
 * - `extend` names its target verbatim. ⚠️ The registry does one more thing
 *   this fold does not mirror (#28858, `SchemaRegistry.extensionTargetKey`):
 *   a short name that nothing is registered under but that `getObject` folds
 *   to a legacy `<ns>__<name>` key is filed under that key, with a warning.
 *   Lint reads the stack's own object names and knows no namespace, so such
 *   an entry folds onto nothing here: a key naming its field reads as
 *   unknown, the refusing direction, and the warning's remedy (write the key
 *   the object is registered under) is also what makes the fold see it.
 * - ONE entry per package per target: registering an extension removes that
 *   package's earlier one, so a later entry of the same package replaces an
 *   earlier one whole, its fields included.
 * - Fold order: ascending `priority` (default 200), equal priorities in
 *   package order. Each list is returned in that order.
 * - [#33494] `stored`: the entries the host's registry already holds for
 *   another package (the `object_extension` door states them, the build never
 *   does), each its own package, registered before every entry of the stack
 *   and marked `stored`. They fold as any entry does, so the stack's entry
 *   that one outranks is not the one served and a tie between them is a tie.
 *
 * Which targets to judge is the caller's question: an entry is listed here
 * whether or not the stack declares its target.
 */
export function objectExtensionsByTarget(
  stack: unknown,
  stored: readonly StoredObjectExtension[] = [],
): Map<string, VisibleObjectExtension[]> {
  const byTarget = new Map<string, VisibleObjectExtension[]>();
  if (!isRec(stack)) return byTarget;
  // The receivers are named as `validate-security-posture.test.ts`'s key-read
  // meta-test tables them (`stack`, `entry`, `body`, `ext`, `obj`, `f`): that
  // scan reads this fold as part of the rules that read through it.
  const collect = (entries: unknown, carrier: number, at: string, held = false) => {
    if (!Array.isArray(entries)) return;
    entries.forEach((ext: unknown, i: number) => {
      if (!isRec(ext) || typeof ext.extend !== 'string') return;
      const kept = (byTarget.get(ext.extend) ?? []).filter((other) => other.carrier !== carrier);
      kept.push({
        carrier,
        path: `${at}objectExtensions[${i}]`,
        priority: typeof ext.priority === 'number' ? ext.priority : 200,
        fields: recordsOf(ext.fields),
        validations: recordsOf(ext.validations),
        fieldGroups: Array.isArray(ext.fieldGroups) ? ext.fieldGroups.filter(isRec) : [],
        ...(Array.isArray(ext.fieldGroups) ? { fieldGroupArrangement: ext.fieldGroups.filter(isRec) } : {}),
        placedGroups: groupsPlacedBy(ext.place),
        placedFields: fieldsPlacedBy(ext.place),
        relatedListEntries: [
          ...(Array.isArray(ext.relatedLists) ? ext.relatedLists : []),
          ...(Array.isArray(ext.place) ? ext.place : []),
        ].filter(isRec),
        ...(Array.isArray(ext.relatedLists) ? { relatedListArrangement: ext.relatedLists } : {}),
        label: ext.label,
        fieldPatches: isRec(ext.fieldPatches)
          ? Object.fromEntries(
            Object.entries(ext.fieldPatches).filter((pair): pair is [string, AnyRec] => isRec(pair[1])),
          )
          : {},
        ...(held ? { stored: true as const } : {}),
      });
      byTarget.set(ext.extend, kept);
    });
  };
  // [#33494] Registered before the stack's own entries: carriers below 0, one
  // per stored entry, in the order the host states them.
  stored.forEach((entry, k) => collect([entry], k - stored.length, `stored[${k}].`, true));
  if (Array.isArray(stack.packages)) {
    stack.packages.forEach((entry: unknown, j: number) => {
      const body = isRec(entry) ? entry.manifest : undefined;
      if (isRec(body)) collect(body.objectExtensions, j, `packages[${j}].manifest.`);
    });
  } else {
    collect(stack.objectExtensions, 0, '');
  }
  for (const list of byTarget.values()) {
    list.sort((left, right) => left.priority - right.priority || left.carrier - right.carrier);
  }
  return byTarget;
}

/**
 * [#30303] A stack's `objects` as the registry SERVES them: each with every
 * {@link objectExtensionsByTarget} entry that extends it folded in, the way
 * `mergeObjectDefinitions` merges `fields` (by name, additively, a later
 * writer replacing the whole field). An object nothing extends is returned as
 * it is.
 *
 * Only the fields move. The registry plans an object's injected system
 * columns over its base layer (`foldExtenders` reads
 * `resolveInjectedSystemColumns(baseDefinition)`), and that plan reads no
 * field, so {@link indexObjectGraph} over these objects injects what it
 * injects over the declared ones. `fieldPatches` add no field (they patch the
 * owner's own), so they are not read here; a caller that compares the labels
 * the object is drawn with asks {@link objectsWithPatchedLabels}.
 *
 * A field two packages write at the priority that decides it is merged (its
 * name is served whichever wins) and named in `tied`, for a caller whose
 * verdict depends on which definition wins: registration order decides that,
 * and a stack does not state it.
 *
 * [#33494] `stored` ({@link objectExtensionsByTarget}): the host's registered
 * entries of other packages, folded in among the stack's own by priority.
 *
 * Contract, which `indexObjectFields` (validate-hook-body-writes.ts) joins on
 * by position: `objects` is one to one and in order with
 * `recordsOf(stack.objects)`. `objectsAsServed(stack).objects[i]` is the
 * served form of `recordsOf(stack.objects)[i]`, on the early return (nothing
 * extends anything: the declared array itself) as on the fold. No object is
 * dropped, added or reordered.
 */
export function objectsAsServed(
  stack: unknown,
  stored: readonly StoredObjectExtension[] = [],
): { objects: AnyRec[]; tied: Map<string, Set<string>> } {
  const objects = isRec(stack) ? recordsOf(stack.objects) : [];
  const tied = new Map<string, Set<string>>();
  const extensions = objectExtensionsByTarget(stack, stored);
  if (extensions.size === 0) return { objects, tied };

  const served = objects.map((obj) => {
    const name = strName(obj.name);
    const exts = name ? extensions.get(name) : undefined;
    if (!name || !exts) return obj;
    const fields = new Map<string, AnyRec>();
    for (const f of recordsOf(obj.fields)) {
      const key = strName(f.name);
      if (key) fields.set(key, f);
    }
    const lastWriter = new Map<string, VisibleObjectExtension>();
    const tiedKeys = new Set<string>();
    for (const ext of exts) {
      for (const f of ext.fields) {
        const key = strName(f.name);
        if (!key) continue;
        if (lastWriter.get(key)?.priority === ext.priority) tiedKeys.add(key);
        else tiedKeys.delete(key);
        lastWriter.set(key, ext);
        fields.set(key, f);
      }
    }
    if (tiedKeys.size > 0) tied.set(name, tiedKeys);
    return { ...obj, fields: [...fields.values()] };
  });
  return { objects: served, tied };
}

/** What a path resolved to, or precisely how it failed. */
export type FieldPathVerdict =
  /**
   * Every hop and the leaf resolved. `object` is the object the LEAF lives on.
   * `injected` marks a leaf the object does not author — a registry-injected
   * column, real at runtime.
   *
   * `meta` is populated for BOTH kinds (#16340): an injected leaf carries the
   * registry's own definition, so a caller asking a second question about it
   * ("is it temporal?") reads `meta.type` exactly as it does on an authored
   * field. The marker remains because "authored" and "injected" are still
   * different facts — the #8116 provenance question is asked only of injected
   * leaves, and an author-DECLARED column of the same name is one the author
   * vouches for.
   *
   * The one leaf with an EMPTY `meta` is `id`: the driver provisions the
   * primary key, so no definition describes it and a second question about it
   * genuinely has no answer here. ⛔ Do not read an absent `meta.type` as the
   * absence of the property — read it as "not answerable for this column".
   */
  | { kind: 'ok'; object: string; field: string; meta?: GraphField; injected?: true }
  /**
   * The graph cannot answer — one of the three skips. Never report this: it is
   * the absence of a judgement, not a passing one.
   */
  | { kind: 'unknowable'; reason: 'object-not-in-stack' | 'no-field-map' | 'injected-hop'; object: string }
  /**
   * A hop names nothing on the object it was written against. `at` is the
   * 0-based segment index, `object` the object the hop was resolved against.
   */
  | { kind: 'hop-unknown'; at: number; segment: string; object: string; candidates: ReadonlySet<string> }
  /**
   * A hop resolves to a real field that is NOT a relationship, so there is
   * nothing to traverse through — the author wrote `amount.total` where
   * `amount` is a number.
   */
  | { kind: 'hop-not-relationship'; at: number; segment: string; object: string; type?: string }
  /**
   * A relationship hop resolves but declares no `reference`, so the target
   * object is unknown and the rest of the path cannot be judged. Treated as a
   * SKIP by callers for the same reason as `unknowable`.
   */
  | { kind: 'hop-untargeted'; at: number; segment: string; object: string }
  /** Every hop resolved; the LEAF names nothing on the object it landed on. */
  | { kind: 'field-unknown'; object: string; field: string; candidates: ReadonlySet<string> };

/**
 * Resolve `path` against `objectName` in `graph`.
 *
 * A bare `field` is the one-segment case and resolves against the root object
 * directly. A dotted `a.b.field` walks `a`, then `b`, as to-one relationship
 * hops, and resolves the leaf on whatever object the last hop landed on.
 *
 * ⛔ This function answers EXISTENCE only. Whether a hop was DECLARED joinable
 * — an ADR-0021 dataset joins only what `Dataset.include` names — is a second
 * question the caller owns, because only the caller knows which declaration
 * governs the position. Conflating them here would make the seam unusable at
 * the positions that have no `include` (a list view's field path, #14107).
 */
export function resolveFieldPath(
  graph: ObjectGraph,
  objectName: string | undefined,
  path: string,
): FieldPathVerdict | undefined {
  const root = strName(objectName);
  const raw = strName(path);
  if (!root || !raw) return undefined; // nothing to resolve

  const segments = raw.split('.');
  let current = root;

  // Every segment but the last is a relationship hop.
  for (let i = 0; i < segments.length - 1; i++) {
    if (!graph.has(current)) return { kind: 'unknowable', reason: 'object-not-in-stack', object: current };
    const obj = graph.get(current);
    if (!obj) return { kind: 'unknowable', reason: 'no-field-map', object: current };

    const segment = segments[i];
    const meta = obj.fields.get(segment);
    if (!meta) {
      // An injected system column is REAL and some of them are relationships
      // (`owner_id` is a `lookup` to `sys_user` at the registry). Reporting the
      // hop would be the false positive skip 3 exists to avoid, so it stays a
      // SKIP — deliberately, not for want of a target: since #16340 the slice
      // carries `reference`, and traversing it would newly JUDGE every path
      // through a platform anchor (`owner_id.name` and its siblings) wherever
      // `sys_user` is compiled into the stack. That is a widening with its own
      // findings to measure, and it is not this seam's to make silently.
      if (obj.injected.has(segment)) {
        return { kind: 'unknowable', reason: 'injected-hop', object: current };
      }
      return { kind: 'hop-unknown', at: i, segment, object: current, candidates: obj.names };
    }
    if (!meta.type || !RELATIONSHIP_FIELD_TYPES.has(meta.type)) {
      return { kind: 'hop-not-relationship', at: i, segment, object: current, type: meta.type };
    }
    if (!meta.reference) {
      return { kind: 'hop-untargeted', at: i, segment, object: current };
    }
    current = meta.reference;
  }

  if (!graph.has(current)) return { kind: 'unknowable', reason: 'object-not-in-stack', object: current };
  const obj = graph.get(current);
  if (!obj) return { kind: 'unknowable', reason: 'no-field-map', object: current };

  const leaf = segments[segments.length - 1];
  if (obj.names.has(leaf)) return { kind: 'ok', object: current, field: leaf, meta: obj.fields.get(leaf) };
  const injectedMeta = obj.injected.get(leaf);
  if (injectedMeta) return { kind: 'ok', object: current, field: leaf, meta: injectedMeta, injected: true };
  return { kind: 'field-unknown', object: current, field: leaf, candidates: obj.names };
}

/**
 * The relationship prefixes a document declared as joinable.
 *
 * ADR-0021: *"Declaring `a.b` implicitly includes the intermediate `a`."* So
 * every PREFIX of every declared path is joinable, not only the paths as
 * written — which is why this expands rather than reading `include` verbatim.
 *
 * Here rather than in a rule because the SAME `include` governs positions two
 * different rules judge: a dataset's own `dimensions[].field` / `measures[].field`
 * / filter keys (#14105), and a dashboard widget's `filter` keys (#14148), whose
 * condition is ANDed into that same dataset's compiled query as `runtimeFilter`.
 * Two copies of the prefix expansion would let the two positions drift apart on
 * a clause that is one sentence of one ADR.
 */
export function joinablePrefixes(include: unknown): ReadonlySet<string> {
  const prefixes = new Set<string>();
  if (!Array.isArray(include)) return prefixes;
  for (const entry of include) {
    if (typeof entry !== 'string' || !entry) continue;
    const segments = entry.split('.');
    for (let i = 1; i <= segments.length; i++) {
      prefixes.add(segments.slice(0, i).join('.'));
    }
  }
  return prefixes;
}

/** The two halves of a rendered verdict: the finding's message, and its detail. */
export interface FieldPathAccount {
  /** What is wrong, in prose, carrying the "did you mean" when there is one. */
  message: string;
  /** The supporting field list, for the finding's hint. */
  detail: string;
}

/**
 * Turn a resolution verdict into the message half of an existence finding, or
 * `undefined` when the verdict is one no rule may report.
 *
 * Shared by every position that resolves a field PATH — a dataset dimension, a
 * measure, a dataset filter key (#14105), a widget filter key (#14148) — so
 * they cannot drift into N different accounts of the same miss. The caller
 * supplies `subject` (how the position is named in prose) and owns the rule id,
 * the severity, the path and the hint's prescription; this function holds none
 * of them, matching the rest of this module.
 */
export function describeFieldPathVerdict(
  verdict: FieldPathVerdict,
  path: string,
  subject: string,
): FieldPathAccount | undefined {
  switch (verdict.kind) {
    case 'ok':
    case 'unknowable':
    case 'hop-untargeted':
      return undefined;
    case 'hop-unknown':
      return {
        message:
          `${subject} "${path}" traverses "${verdict.segment}", which is not a field on object ` +
          `"${verdict.object}".${suggestName(verdict.segment, verdict.candidates)}`,
        detail: `Fields on "${verdict.object}": ${listNames(verdict.candidates)}.`,
      };
    case 'hop-not-relationship':
      return {
        message:
          `${subject} "${path}" traverses "${verdict.segment}", which is a` +
          `${verdict.type ? ` \`${verdict.type}\`` : 'n ordinary'} field on object ` +
          `"${verdict.object}" and not a relationship — there is nothing to join through.`,
        detail:
          `Only ${[...RELATIONSHIP_FIELD_TYPES].sort().join(' / ')} fields are traversable ` +
          `(ADR-0021 derives every join from the object graph; you never write an ON clause).`,
      };
    case 'field-unknown':
      return {
        message:
          `${subject} "${path}" is not a field on object "${verdict.object}".` +
          `${suggestName(verdict.field, verdict.candidates)}`,
        detail: `Fields on "${verdict.object}": ${listNames(verdict.candidates)}.`,
      };
  }
}

/**
 * True when the verdict is one no rule may report — the graph could not answer.
 * Callers spell the skip through this predicate rather than re-listing the
 * kinds, so a future verdict added to the union defaults to being reported
 * loudly (a missed skip is a visible false positive; a missed report is
 * silence, which is the failure mode this whole family exists to end).
 */
export function isUnjudgeable(verdict: FieldPathVerdict | undefined): boolean {
  return !verdict || verdict.kind === 'unknowable' || verdict.kind === 'hop-untargeted';
}

/**
 * Nearest declared name for a typo'd reference, or `undefined` when nothing is
 * close enough. The sole shared helper behind every "Did you mean?" hint in
 * this package (issue #14268 consolidated the four hand-copied instances that
 * had drifted apart into this one).
 *
 * Containment is checked first, ahead of edit distance: the ADR-0021 cutover's
 * canonical drift is base column → prefixed measure name (`amount` →
 * `sum_amount`), which is far in edit distance but obvious to a human. A
 * candidate that contains the target (or vice versa, when both are at least 3
 * characters) scores on the length delta instead and always wins over an
 * edit-distance match; otherwise the target must be within budget —
 * `max(2, floor(len/3))` — of a candidate to be offered at all.
 */
export function nearestName(target: string, known: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestScore = Infinity;
  for (const candidate of known) {
    let score: number;
    if (target.length >= 3 && (candidate.includes(target) || target.includes(candidate))) {
      score = Math.abs(candidate.length - target.length);
    } else {
      const d = distance(target, candidate);
      if (d > Math.max(2, Math.floor(target.length / 3))) continue;
      score = 100 + d;
    }
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

/** ` Did you mean "x"?`, or the empty string — the platform's message shape. */
export function suggestName(target: string, known: Iterable<string>): string {
  const best = nearestName(target, known);
  return best ? ` Did you mean "${best}"?` : '';
}

/**
 * The fix line for an object reference outside a package closure — ONE
 * prescription, printed by every save-door rule that judges an object name
 * under a stated `packageScope` (#27827): the flow trigger door
 * (`flow-trigger-unknown-object`), the list view door
 * (`list-view-object-outside-closure`) and the dataset base-object door
 * (`object-reference-unknown`). The closure is the written package's own
 * objects, the objects of the packages its manifest declares in
 * `dependencies`, and platform objects, so the declaration is the fix that
 * puts another package's object in reach (ADR-0141 D1). Three hand-written
 * copies are how one door came to print a remedy pointing away from it.
 *
 * `alternative` is the door's own second remedy — the key it re-points, as a
 * lower-case verb phrase with no trailing period. Like {@link suggestName},
 * this decides no severity and holds no rule id; the caller's verdict does.
 */
export function closureDependencyRemedy(object: string, packageId: string, alternative: string): string {
  return (
    `Declare a dependency on the package that defines "${object}" in the \`dependencies\` of ` +
    `"${packageId}"'s manifest, or ${alternative}`
  );
}

/**
 * [#47982] What a package-closure refusal says when the object is the written
 * package's own draft (`RuntimePackageScope.ownDraftObjects`): it is not
 * published, and publishing it is the fix. Declaring a dependency on the
 * package being written is no fix. `undefined` for any other object, which
 * keeps the closure sentence and {@link closureDependencyRemedy}.
 *
 * `subject` is what the author publishes: `view`, `form`, `page`, `flow`, `dataset`, `action`.
 */
export function ownDraftObjectWords(
  object: string,
  scope: { readonly packageId: string; readonly ownDraftObjects?: readonly string[] },
  subject: string,
): { readonly is: string; readonly hint: string } | undefined {
  if (scope.ownDraftObjects?.includes(object) !== true) return undefined;
  return {
    is: `which is not published yet: it is a draft of package "${scope.packageId}", and a draft does not count`,
    hint: `Publish the object "${object}" before the ${subject} or together with it.`,
  };
}

function distance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i, ...new Array<number>(n).fill(0)];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
}

/** A readable field list for a hint, or `(none)`. */
export function listNames(names: Iterable<string>): string {
  const arr = [...names].sort();
  return arr.length > 0 ? arr.join(', ') : '(none)';
}

// [#30383] Kept below the fold's section on purpose: `foldCode()` in
// `validate-security-posture.test.ts` appends this file's text from
// `export interface VisibleObjectExtension` to `/** What a path resolved to` to
// the posture rule's code and holds every receiver read there to its tables;
// these two read only the fold's output.

/**
 * [#30383] The served objects with every `tied` field taken out: what a rule
 * may judge a field's DEFINITION on. A field two packages write at the
 * priority that decides it is served, but which definition wins is the
 * registration order, and the registry registers an artifact's packages in
 * dependency-topological order (`resolveArtifactPackageOrder`), not in the
 * `packages[]` order the fold breaks ties by. So a type arm leaves a tied field
 * unjudged, as the membership-key rule does, and a rule that only asks whether
 * the name is served keeps it ({@link indexServedObjectGraph}'s default).
 */
export function objectsWithoutTiedFields(served: { objects: AnyRec[]; tied: Map<string, Set<string>> }): AnyRec[] {
  if (served.tied.size === 0) return served.objects;
  return served.objects.map((obj) => {
    const name = strName(obj.name);
    const tiedKeys = name ? served.tied.get(name) : undefined;
    if (!tiedKeys) return obj;
    return { ...obj, fields: recordsOf(obj.fields).filter((f) => !tiedKeys.has(strName(f.name) ?? '')) };
  });
}

/**
 * [#30383] {@link indexObjectGraph} over {@link objectsAsServed}: the graph of
 * the objects the registry serves, every `objectExtensions` field folded in.
 * The field-path rules of this package resolve through it, so a path naming a
 * field a sibling package adds resolves as it does at runtime, and a field no
 * body declares or extends is still a miss. `{ tied: 'drop' }` is the graph a
 * type arm judges on ({@link objectsWithoutTiedFields}). `stored` is
 * {@link objectsAsServed}'s: other packages' registered extensions, by priority.
 */
export function indexServedObjectGraph(
  stack: unknown,
  options: { tied?: 'keep' | 'drop'; stored?: readonly StoredObjectExtension[] } = {},
): ObjectGraph {
  const served = objectsAsServed(stack, options.stored);
  return indexObjectGraph({ objects: options.tied === 'drop' ? objectsWithoutTiedFields(served) : served.objects });
}

/** [#41714] The `group` records an extension's `place` entries add ({@link VisibleObjectExtension.placedGroups}). */
function groupsPlacedBy(place: unknown): AnyRec[] {
  if (!Array.isArray(place)) return [];
  return place.filter(isRec).map((entry) => entry.group).filter(isRec);
}

/** [#42283] The `{ field, group }` pairs an extension's `place` entries file ({@link VisibleObjectExtension.placedFields}). */
function fieldsPlacedBy(place: unknown): Array<{ field: string; group: string }> {
  if (!Array.isArray(place)) return [];
  return place.filter(isRec).flatMap((entry) =>
    typeof entry.field === 'string' && typeof entry.group === 'string' ? [{ field: entry.field, group: entry.group }] : []);
}

/** [#41714] The child object a group's `relatedList` names (`child` or `child.field`), or `undefined`. */
function placedListChild(relatedList: unknown): string | undefined {
  const list = relatedListEntryName(relatedList);
  if (list === undefined) return undefined;
  const dot = list.indexOf('.');
  return dot === -1 ? list : list.slice(0, dot);
}

/**
 * [#41714] Object name → the field groups the registry SERVES it with: the
 * arrangement the record page, the entry form and the inline grids read
 * (`attachInlineSubforms` names a child's grid from the served parent's
 * `fieldGroups`). The ONE reader for every rule here that asks "does a group
 * of the parent place this child list" (`fieldGroupsPlaceRelationship` over
 * its answer), so a group an extension places, or a `.custom` arrangement,
 * is seen as the runtime sees it. Read as the registry fold applies the
 * layers (`foldExtendersOntoDefinition` in `@objectstack/objectql`):
 *
 *  1. the owner's own `fieldGroups`;
 *  2. each extension's `place` groups ({@link objectExtensionsByTarget} order),
 *     as `applyExtensionPlacements` adds them: only where the owner declares a
 *     non-empty `fieldGroups` (`PLACEMENT_ARRANGES_DECLARED_ONLY`), never a
 *     key the owner declares or an earlier extension added, and never a group
 *     whose `relatedList` names a child object another package of the stack
 *     declares (a child the stack does not declare is no verdict, as at boot);
 *  3. an extension that writes `fieldGroups` (the base's paired `.custom`
 *     package, ADR-0146 D10; `os validate` refuses any other writer) replaces
 *     the result of 1–2 whole (`registry-custom-arrangement.ts`). The registry
 *     serves the object's own pair, chosen by role; lint knows no App, so of
 *     two writers the last in fold order is read.
 *
 * Positions are not computed: an answer lists the served groups, the placed
 * ones after the owner's. Each declared object appears once, its first
 * declaration read; an object with no groups at any layer maps to `[]`.
 *
 * [#42283] `{ arrangement: false }` answers layers 1–2 only: the groups the
 * registry places fields against before a `.custom` arrangement replaces them.
 */
export function servedFieldGroupsByObject(
  stack: unknown,
  options: { arrangement?: boolean } = {},
): Map<string, AnyRec[]> {
  const out = new Map<string, AnyRec[]>();
  if (!isRec(stack)) return out;
  const extensions = objectExtensionsByTarget(stack);
  // With `packages[]`, the carrier (package position) that declares each object.
  const declaredBy = new Map<string, number>();
  if (Array.isArray(stack.packages)) {
    stack.packages.forEach((entry: unknown, j: number) => {
      const body = isRec(entry) ? entry.manifest : undefined;
      if (!isRec(body)) return;
      for (const obj of recordsOf(body.objects)) {
        const name = strName(obj.name);
        if (name && !declaredBy.has(name)) declaredBy.set(name, j);
      }
    });
  }
  for (const obj of recordsOf(stack.objects)) {
    const name = strName(obj.name);
    if (!name || out.has(name)) continue;
    const own = Array.isArray(obj.fieldGroups) ? obj.fieldGroups.filter(isRec) : [];
    const exts = extensions.get(name) ?? [];
    const served = [...own];
    if (own.length > 0) {
      const taken = new Set(own.map((group) => strName(group.key)).filter((key): key is string => key !== undefined));
      for (const ext of exts) {
        for (const group of ext.placedGroups) {
          const key = strName(group.key);
          if (key === undefined || taken.has(key)) continue;
          const child = placedListChild(group.relatedList);
          const owner = child === undefined ? undefined : declaredBy.get(child);
          if (owner !== undefined && owner !== ext.carrier) continue;
          taken.add(key);
          served.push(group);
        }
      }
    }
    let arrangement: AnyRec[] | undefined;
    for (const ext of exts) if (ext.fieldGroupArrangement !== undefined) arrangement = ext.fieldGroupArrangement;
    out.set(name, options.arrangement === false ? served : arrangement ?? served);
  }
  return out;
}

/** [#44107] One field whose served `label` an extension's `fieldPatches` wrote. */
export interface PatchedLabel {
  /** The field as it stands without the patch: the owner's, or an extension's whole redeclaration. */
  base: AnyRec;
  /** The extension whose patch decides the label. */
  by: VisibleObjectExtension;
}

/**
 * [#44107] {@link objectsAsServed} with the labels the registry serves once
 * every extension's `fieldPatches` are applied, for the one rule that compares
 * the labels of an object's fields (`field-label-duplicate`). A separate
 * function: every caller that asks for the field set reads
 * {@link objectsAsServed}, which this leaves as it is.
 *
 * Applied as the registry applies them (`mergeObjectDefinitions` and
 * `applyFieldPatches`, `@objectstack/objectql`), over the one order
 * {@link objectExtensionsByTarget} states: each entry's `fields` replace a
 * field whole, then its patches write over what stands, so the last writer in
 * fold order decides. A patch reaches the owner's own fields only, never one an
 * extension adds.
 *
 * `label` is the only key read. A patch may carry the
 * `BASE_FIELD_DISPLAY_WHITELIST` keys: `description`, `inlineHelpText`,
 * `placeholder` and the option labels change neither whether a field is drawn
 * nor the label it is drawn under, and `hidden` is not patchable.
 *
 * `tied` is {@link objectsAsServed}'s plus every field whose label two packages
 * write at the priority that decides it, by a patch or by a redeclaration:
 * registration order decides that one, and a stack does not state it.
 *
 * `stored` entries ({@link StoredObjectExtension}) are the exception to "apply":
 * the target beside them is the registry's served definition, which already
 * carries the label that won and may carry the tenant's own over it. So a
 * stored patch is read as the priority of the label the target serves, and one
 * whose label the target does not serve decided nothing. A field a stored entry
 * adds is one of the target's plain fields there and is not the owner's.
 */
export function objectsWithPatchedLabels(
  stack: unknown,
  stored: readonly StoredObjectExtension[] = [],
): { objects: AnyRec[]; tied: Map<string, Set<string>>; patched: Map<string, Map<string, PatchedLabel>> } {
  const served = objectsAsServed(stack, stored);
  const patched = new Map<string, Map<string, PatchedLabel>>();
  const extensions = objectExtensionsByTarget(stack, stored);
  if (extensions.size === 0) return { ...served, patched };

  const declared = isRec(stack) ? recordsOf(stack.objects) : [];
  const tied = new Map(served.tied);
  const objects = served.objects.map((obj, i) => {
    const name = strName(obj.name);
    const exts = name ? extensions.get(name) : undefined;
    if (!name || !exts) return obj;

    const own = new Map<string, AnyRec>();
    for (const f of recordsOf(declared[i].fields)) {
      const key = strName(f.name);
      if (key) own.set(key, f);
    }
    for (const ext of exts) if (ext.stored) for (const f of ext.fields) own.delete(strName(f.name) ?? '');

    // The last writer of each own field's label, and the label a patch wrote.
    const lastWriter = new Map<string, VisibleObjectExtension>();
    const labels = new Map<string, { label: string; by: VisibleObjectExtension }>();
    const tiedKeys = new Set<string>();
    const wrote = (key: string, ext: VisibleObjectExtension): void => {
      const last = lastWriter.get(key);
      if (last === ext) return;
      if (last?.priority === ext.priority) tiedKeys.add(key);
      else tiedKeys.delete(key);
      lastWriter.set(key, ext);
    };
    for (const ext of exts) {
      for (const f of ext.fields) {
        const key = strName(f.name);
        if (!key || !own.has(key)) continue;
        wrote(key, ext);
        labels.delete(key);
      }
      for (const [key, patch] of Object.entries(ext.fieldPatches)) {
        if (typeof patch.label !== 'string' || !own.has(key)) continue;
        if (ext.stored && patch.label !== own.get(key)?.label) continue;
        wrote(key, ext);
        labels.set(key, { label: patch.label, by: ext });
      }
    }
    if (tiedKeys.size > 0) tied.set(name, new Set([...(served.tied.get(name) ?? []), ...tiedKeys]));
    if (labels.size === 0) return obj;

    const marks = new Map<string, PatchedLabel>();
    const fields = recordsOf(obj.fields).map((f) => {
      const key = strName(f.name);
      const mark = key ? labels.get(key) : undefined;
      if (!key || !mark) return f;
      marks.set(key, { base: f, by: mark.by });
      return { ...f, label: mark.label };
    });
    patched.set(name, marks);
    return { ...obj, fields };
  });
  return { objects, tied, patched };
}
