// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up summary field a permission set can read, over child data the same
 * set cannot read.
 *
 * | Rule                                         | Severity | Arm                                   |
 * |----------------------------------------------|----------|---------------------------------------|
 * | security-rollup-source-unreadable            | warning  | the set cannot read the child object, the aggregated child field, or a child field the roll-up's `filter` tests |
 * | security-rollup-source-unreadable            | warning  | [#46116] the set is not served one of those child fields because of what the field is COMPUTED from: a field of its own record, or of the record it reads through a reference |
 * | security-rollup-source-unreadable            | warning  | the same, where the child field is a stored home amount or a stored base quantity: it is computed from the amount or quantity that declares it |
 * | security-rollup-source-unreadable            | info     | the same, acknowledged by the set's `rollupSourceUnreadableReason` on its entry for the summary column |
 * | security-rollup-source-row-scoped            | info     | the set reads all of those, but a row-level policy narrows WHICH child rows it reads |
 * | security-rollup-source-row-scoped            | info     | [#46116] the aggregated child field is computed from a linked object, and the set reads only some rows of that object |
 *
 * ## The rule it tells the author about
 *
 * A `summary` field is a stored column on the parent. The engine recomputes it
 * system-elevated, over the WHOLE child collection, after every child write
 * (`engine-summaries-and-expansion.ts`, "Why the recompute is system-elevated"),
 * and on read the column answers only to the PARENT field's own field-level
 * security (`content/docs/data-modeling/fields.mdx`, the roll-up section;
 * ADR-0035 "Server-side rollup"). That is the documented semantics, and they
 * stay: a roll-up is a property of the parent, never of one reader's view of
 * the children. So a set that cannot read `invoice_line.amount`, or cannot read
 * `invoice_line` at all, or reads only some of its rows, still reads
 * `invoice.total` — the sum over every line. Nothing in the set's declaration
 * says so, and the author who wrote the field mask is the one who expects it to
 * hold. This rule is where they are told, at the moment they configure it.
 *
 * Advisory on purpose: the pair is legal and is often meant (an order total
 * visible to staff who may not see line costs). The remedy, when it is not
 * meant, is the parent field's own mask — `fields["invoice.total"]:
 * { readable: false }` on the set — which is what the hint names, together with
 * its reach: the field merge (`getFieldPermissions`) lets only DECLARING sets
 * vote, so that entry hides the column from every holder of the set, and a
 * co-held set with no entry for it casts no vote that would restore it.
 *
 * ## Acknowledging a meant pair (#34664)
 *
 * When the pair IS meant, the set says so where the finding points: its entry
 * for the summary column carries `rollupSourceUnreadableReason`, a non-blank
 * reason (`fields["invoice.total"]: { readable: true,
 * rollupSourceUnreadableReason: '…' }`). That one finding — this set, this
 * column — is then reported at `info`, under the same id, with the reason
 * quoted, so `--strict` (which promotes warnings, never an `info`) passes and a
 * reviewer still reads the pair and why it stands. Nothing else moves: another
 * set reading the same column, another column of the same set, and the
 * `row-scoped` note are judged as before. The key is the spec's
 * (`FieldPermissionSchema`), which refuses a blank reason and a reason beside
 * `readable: false`; the runtime does not read it, but the entry carrying it
 * votes `readable: true` in the field merge like any declaring entry.
 *
 * ## "Can read", as the runtime decides it
 *
 * Three gates decide whether a set reads an object or a field, and the rule
 * folds all three, on both sides of the roll-up:
 *
 *  - the object grant: the set's own entry for the object, otherwise its `'*'`
 *    entry, which covers a `private` object only when it carries View All /
 *    Modify All ({@link grantFor}, `resolveObjectPermission`);
 *  - the field entry: `readable: false` hides the field, whatever
 *    object-wide bit the set holds (the field-axis split, ruling of record
 *    6912661484). No entry ⇒ readable, as the merge does with an absent key
 *    ({@link fieldHidden});
 *  - the capability gate (ADR-0066 D3): an object's `requiredPermissions` —
 *    the `string[]` form, or the `read` bucket of the per-operation map
 *    (`requiredCapsForOperation(…, 'find')`) — refuses the read
 *    (`objectReadAdmission`, step 4), and a field's `requiredPermissions` hides
 *    the field (`foldFieldRequiredPermissions`), unless the set's
 *    `systemPermissions` hold EVERY listed capability. View All / Modify All
 *    lifts neither: the object gate runs whatever the grants, and the field fold
 *    runs after the `viewAllFields` vote ({@link missingCapabilities}).
 *
 * ## What is judged, per (permission set × summary field)
 *
 * Judged only when the set can read the summary column at all: it reads the
 * parent object (grant and capability gate) and the summary field (entry and
 * capability gate). A set that cannot see the column learns nothing from it.
 *
 * Then, over the child object `summaryOperations.object` names, in order, one
 * finding per pair:
 *
 *  1. the set cannot read the child object ⇒ `security-rollup-source-unreadable`;
 *  2. it cannot read `summaryOperations.field` ⇒ the same id. A `count` reads no
 *     value, so its `field` is never judged (R13's reading);
 *  3. it cannot read a child field `summaryOperations.filter` tests ⇒ the same
 *     id: a filtered count or sum over a predicate on a field tells its reader
 *     something about that field. Each top-level field key of the filter is
 *     judged, in every authored shape ({@link walkFilterFieldKeys}); a dotted
 *     key reads through a lookup into another object and is not judged;
 *  4. otherwise, a row-level policy that scopes the set's reads of the child ⇒
 *     `security-rollup-source-row-scoped` (see below);
 *  5. otherwise, the aggregated child field is computed from a linked object
 *     whose rows the set reads only in part ⇒ the same note (see "A computed
 *     source" below).
 *
 * Steps 2 and 3 judge the field's own entry first, then what it is computed
 * from.
 *
 * ## A computed source (#46116; ADR-0079, addendum of 2026-12-27)
 *
 * A child field that declares an `expression` is computed. The runtime does
 * not serve a reader a computed field that reads a field they may not read:
 * on its own record, through another computed field, or on the record it
 * reads through a reference (`computedFieldsReadingWithheld` and
 * `resolveHopWithheldFields` in plugin-security). The value is still stored
 * with the platform's rights, whoever saves, so the roll-up over it sums every
 * row. A set in that position reads the total and not its source, exactly as a
 * set whose own entry hides the source does, and is reported the same way.
 *
 * {@link computedFieldsNotServed} mirrors that rule per set, over what an
 * expression NAMES (`analyzeRelationshipTraversals`, the reader the engine
 * plans a formula by): a field of the record, and a field one hop through a
 * reference to an object this stack defines. It grows from empty until
 * nothing is added, so a chain of computed fields is followed, and one that
 * returns to itself ends.
 *
 * A stored home amount (`currencyConfig.homeAmount.field`, ADR-0144 D5) and a
 * stored base quantity (`unitConfig.baseQuantity.field`, ADR-0158 U7 R2) are
 * computed fields in the same sense (the maintainer's ruling of 2026-12-29
 * for the home amount, and the same rule extended to the base quantity; the
 * runtime's reader is `readComputedFieldInputs` in plugin-security): each is
 * the engine's conversion of the amount or quantity that declares it, so it
 * reads that field ({@link convertedSourcesOf}). A roll-up over line home
 * amounts is the ordinary consolidated total, and a set that may not read the
 * line amount reads that total and not the lines' home amounts.
 *
 * Not judged, so silent: an expression in another dialect or one that does not
 * parse; a use of the record no member names (`record[record.k]`), which the
 * runtime withholds whenever any other field is; an input served partly
 * masked; a reference to an object this stack does not define.
 *
 * Step 5 is the other half of the addendum: a linked record that is not shared
 * with a reader does not withhold the stored field from them, because the
 * stored value is a copy the child row holds. So where the set reads every
 * field involved but only some ROWS of the linked object, the roll-up still
 * sums what every linked row gave. The rows are narrowed by the same two
 * row-policy sources as the child's below, read for the linked object, or by
 * its sharing model: `private` in effect (`effectiveSharingModelOf`, which
 * answers it for a read of the reader's own company too), without
 * View All / Modify All on it in the set and without `readScope: 'org'` in the
 * set's grant on it, which the sharing service serves unscoped (`buildReadFilter`
 * in plugin-sharing). A read of the reference's `id` alone copies nothing, so it
 * is not judged, and neither is a `formula` field, which is computed on each read
 * for its reader. Nor is a value the row copies from the very record that holds
 * the total, through the reference the roll-up reads its rows by: whoever reads
 * the total reads that record. The remedy is the same field entry.
 *
 * ## Row scoping — what is decidable statically, and what is not
 *
 * The `info` arm reads the two row-policy sources the security plugin
 * collects for a caller's read of the child:
 *
 *  - the set's own `rowLevelSecurity[]` entries that apply to a read of the
 *    child — not `enabled: false`, `object` the child or `'*'`, `operation`
 *    `select` or `all` (`RLSCompiler.getApplicablePolicies`) — with a
 *    non-blank `using`, the read predicate;
 *  - otherwise the child's own `defaultRowScope`, which the plugin applies when
 *    the caller's held sets carry no read-class policy for the object
 *    (`object-default-row-scope.ts`), judged here against this set alone.
 *
 * A set holding View All / Modify All on the child skips both only where the
 * child's posture lets the read filter short-circuit business row security
 * (`security-plugin-rls-filter.ts`, `posturePermits`): a `private` child, a
 * child with tenancy off (`tenancy.enabled: false` or
 * `systemFields.tenant: false`), or an auth-managed one
 * (`managedBy: 'better-auth'`). On any other child the bypass bit narrows
 * nothing away, so the set's policies still apply and are judged.
 *
 * Both are about the policy's PRESENCE, never its predicate: whether a given
 * `using` admits every row the roll-up reads is a question about data, so the
 * arm stays a note. A policy's `positions` domain narrows it to some holders,
 * which the message names. Record sharing is not read: an object's
 * `sharingModel` / `readScope` depth also narrows reads, but on almost every
 * `private` child it does, so a note there would fire on the ordinary shape.
 *
 * ## Silence, never a guess
 *
 * A child object this stack does not define (another package's, or one that
 * arrives later — R13's "The child object" section) is not judged: its posture
 * cannot be read. Each set is judged on its own — a holder of two sets reads
 * what their union grants, capabilities included — so a finding describes what
 * the set itself grants.
 *
 * Pure `(stack) => Finding[]`, registered `input: 'parsed'`; every key it
 * reads is one the spec declares, so the normalized stack `os lint` hands it
 * answers the same.
 */

import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { declaredSharingModel, isCompanySharingModel, summaryRelationOf } from '@objectstack/spec/data';
import { objectPermissionGrants, type EffectiveObjectPermission } from '@objectstack/spec/security';
import { walkFilterFieldKeys } from './filter-walk.js';
import { indexServedObjectGraph, objectsAsServed, recordsOf } from './object-graph.js';
import { holdsSuperuserBypass } from './validate-security-posture.js';
import { effectiveSharingModelOf } from './validate-sharing-rule-enforceability.js';

export const SECURITY_ROLLUP_SOURCE_UNREADABLE = 'security-rollup-source-unreadable';
export const SECURITY_ROLLUP_SOURCE_ROW_SCOPED = 'security-rollup-source-row-scoped';

export type RollupSourceVisibilitySeverity = 'warning' | 'info';

export interface RollupSourceVisibilityFinding {
  severity: RollupSourceVisibilitySeverity;
  /** `security-rollup-source-unreadable` or `security-rollup-source-row-scoped`. */
  rule: string;
  /** e.g. `permission set "warehouse_staff" · summary field "invoice.total"`. */
  where: string;
  /** The set's field entry for the summary column, where the remedy is written. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

const nonBlank = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter(nonBlank) : []);

/** The RLS operations a read is matched against (`RLSCompiler.getApplicablePolicies`). */
const READ_CLASS_RLS_OPERATIONS: ReadonlySet<string> = new Set(['select', 'all']);

/** One object as the rule reads it: its posture, and its fields by name. */
export interface ObjectView {
  name: string;
  def: AnyRec;
  isPrivate: boolean;
  fields: Map<string, AnyRec>;
}

/** One `summary` field whose child object this stack defines. */
interface SummaryDescriptor {
  parent: ObjectView;
  field: string;
  child: ObjectView;
  /** The aggregated child field; absent on a `count`, which reads no value. */
  childField?: string;
  /** The child fields `summaryOperations.filter` tests, top-level keys only, without `childField`. */
  filterFields: string[];
  /** `summaryOperations.relationshipField`, when written. */
  relationshipField?: string;
}

/** `access.default: 'private'` — the posture the `'*'` wildcard does not cover (ADR-0066 D2). */
function isPrivatePosture(obj: AnyRec): boolean {
  const access = obj.access;
  return isRec(access) && access.default === 'private';
}

/**
 * The posture on which a super-user's read skips business row security
 * (`posturePermits` in plugin-security's `security-plugin-rls-filter.ts`):
 * private access, tenancy off, or an auth-managed table.
 */
function postureSkipsRowSecurityForSuperuser(obj: ObjectView): boolean {
  const { def } = obj;
  return (
    obj.isPrivate ||
    (isRec(def.tenancy) && def.tenancy.enabled === false) ||
    (isRec(def.systemFields) && def.systemFields.tenant === false) ||
    def.managedBy === 'better-auth'
  );
}

/**
 * The set's own object permission for `objectName`, the way the runtime
 * resolves it (`resolveObjectPermission` in plugin-security's
 * `permission-evaluator.ts`): the explicit entry when the set has one,
 * otherwise its `'*'` entry — which covers a `private` object only when it
 * carries the super-user bypass. A lookup, never a merge.
 */
export function grantFor(set: AnyRec, objectName: string, isPrivate: boolean): EffectiveObjectPermission | undefined {
  const objects = isRec(set.objects) ? set.objects : undefined;
  if (!objects) return undefined;
  const explicit = objects[objectName];
  if (isRec(explicit)) return explicit as EffectiveObjectPermission;
  const wild = objects['*'];
  if (!isRec(wild)) return undefined;
  if (!isPrivate) return wild as EffectiveObjectPermission;
  // Record scope, not a field vote: `viewAllFields` does not make a wildcard
  // cover a private object, exactly as `resolveObjectPermission` reads it.
  return wild.viewAllRecords === true || wild.modifyAllRecords === true ? (wild as EffectiveObjectPermission) : undefined;
}

/**
 * Does the set's own field entry hide `objectName.fieldName`? `readable: false`
 * hides it whatever object-wide bit the set holds (the field-axis split,
 * ruling of record 6912661484): View All and Modify All cast no field vote,
 * and inside one set the specific row beats the general `viewAllFields` bit.
 * No entry ⇒ not hidden.
 */
function fieldHidden(set: AnyRec, objectName: string, fieldName: string): boolean {
  const fields = isRec(set.fields) ? set.fields : undefined;
  const entry = fields?.[`${objectName}.${fieldName}`];
  return isRec(entry) && entry.readable === false;
}

/**
 * [ADR-0066 D3] The capabilities in `required` the set's own
 * `systemPermissions` do not hold — empty when the gate passes. An AND-gate:
 * every listed capability must be held (`getSystemPermissions`, then
 * `caps.every(held.has)`). The super-user bits do not enter it.
 */
export function missingCapabilities(set: AnyRec, required: readonly string[]): string[] {
  if (required.length === 0) return [];
  const held = new Set(strings(set.systemPermissions));
  return [...new Set(required)].filter((c) => !held.has(c));
}

/**
 * The capabilities an object read requires: the `string[]` form gates every
 * operation; the per-operation map gates a read through its `read` bucket
 * (`normalizeRequiredPermissions` + `requiredCapsForOperation(…, 'find')`).
 */
function objectReadCapabilities(obj: ObjectView): string[] {
  const rp = obj.def.requiredPermissions;
  if (Array.isArray(rp)) return strings(rp);
  if (isRec(rp)) return strings(rp.read);
  return [];
}

/** A field's `requiredPermissions` (`fieldRequiredPermissions` in the object's security meta). */
function fieldCapabilities(obj: ObjectView, fieldName: string): string[] {
  return strings(obj.fields.get(fieldName)?.requiredPermissions);
}

/** Why the set cannot read something, or `undefined` when it can. */
export type Unreadable = { cause: 'grant' } | { cause: 'hidden' } | { cause: 'capability'; missing: string[] };

export function objectUnreadable(set: AnyRec, obj: ObjectView): Unreadable | undefined {
  if (!objectPermissionGrants(grantFor(set, obj.name, obj.isPrivate), 'allowRead')) return { cause: 'grant' };
  const missing = missingCapabilities(set, objectReadCapabilities(obj));
  return missing.length > 0 ? { cause: 'capability', missing } : undefined;
}

export function fieldUnreadable(set: AnyRec, obj: ObjectView, fieldName: string): Unreadable | undefined {
  if (fieldHidden(set, obj.name, fieldName)) return { cause: 'hidden' };
  const missing = missingCapabilities(set, fieldCapabilities(obj, fieldName));
  return missing.length > 0 ? { cause: 'capability', missing } : undefined;
}

/** `` without capability "a"`` / `` without capabilities "a" and "b"``, or `''`. */
function withoutPhrase(u: Unreadable): string {
  if (u.cause !== 'capability') return '';
  const quoted = u.missing.map((c) => `"${c}"`);
  if (quoted.length === 1) return ` without capability ${quoted[0]}`;
  return ` without capabilities ${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

/** The read-class row policy the set's reads of `obj` meet, if any (see the docblock's "Row scoping"). */
function readScopingPolicy(
  set: AnyRec,
  obj: ObjectView,
): { kind: 'policy' | 'default'; name: string; positions: string[] } | undefined {
  const applicable = recordsOf(set.rowLevelSecurity).filter(
    (p) =>
      p.enabled !== false &&
      (p.object === obj.name || p.object === '*') &&
      READ_CLASS_RLS_OPERATIONS.has(String(p.operation ?? '')),
  );
  const positionsOf = (p: AnyRec) =>
    Array.isArray(p.positions) ? p.positions.filter((x): x is string => typeof x === 'string' && x !== '') : [];
  const scoping = applicable.find((p) => nonBlank(p.using));
  if (scoping) {
    return { kind: 'policy', name: nonBlank(scoping.name) ? scoping.name : '(unnamed)', positions: positionsOf(scoping) };
  }
  if (applicable.length > 0) return undefined; // a held read-class policy displaces the object's default
  const scope = obj.def.defaultRowScope;
  if (
    isRec(scope) &&
    scope.enabled !== false &&
    READ_CLASS_RLS_OPERATIONS.has(String(scope.operation ?? '')) &&
    nonBlank(scope.using)
  ) {
    return { kind: 'default', name: nonBlank(scope.name) ? scope.name : '', positions: positionsOf(scope) };
  }
  return undefined;
}

export function objectView(obj: AnyRec & { name: string }): ObjectView {
  const fields = new Map<string, AnyRec>();
  for (const f of recordsOf(obj.fields)) {
    if (nonBlank(f.name) && !fields.has(f.name)) fields.set(f.name, f);
  }
  return { name: obj.name, def: obj, isPrivate: isPrivatePosture(obj), fields };
}

/** The top-level child field keys a roll-up's `filter` tests, in authored order, de-duplicated. */
function filterFieldKeys(filter: unknown): string[] {
  const out = new Set<string>();
  if (filter === undefined || filter === null) return [];
  walkFilterFieldKeys(filter, 'filter', ({ field }) => {
    if (nonBlank(field) && !field.includes('.')) out.add(field);
  });
  return [...out];
}

/** Every object the registry serves this stack with, by name. */
function objectViews(stack: AnyRec): Map<string, ObjectView> {
  const byName = new Map<string, ObjectView>();
  for (const o of objectsAsServed(stack).objects) {
    if (nonBlank(o.name) && !byName.has(o.name)) byName.set(o.name, objectView(o as AnyRec & { name: string }));
  }
  return byName;
}

/** [#46116] What a computed field's `expression` names: fields of its own record, and fields one hop through a reference. */
interface ComputedReads {
  /** Fields of the record itself; a reference read through is one of them. */
  own: string[];
  /** Reference field → the fields read on the record it points at. */
  hops: Array<{ ref: string; leaves: string[] }>;
}

/**
 * [#46116] The named reads of a field that declares an `expression`, or
 * `undefined`: no expression, another dialect, or a source that does not
 * parse. Silence, never a guess.
 */
function computedReadsOf(def: AnyRec): ComputedReads | undefined {
  const raw = def.expression;
  const source =
    typeof raw === 'string'
      ? raw
      : isRec(raw) && (raw.dialect === undefined || raw.dialect === 'cel') && typeof raw.source === 'string'
        ? raw.source
        : undefined;
  if (!nonBlank(source)) return undefined;
  let analysis: ReturnType<typeof analyzeRelationshipTraversals>;
  try {
    analysis = analyzeRelationshipTraversals(source, 'record');
  } catch {
    return undefined;
  }
  if (!analysis) return undefined;
  const own = new Set<string>([...analysis.bareFields, ...analysis.traversals.keys(), ...analysis.multiHopFields]);
  const hops = [...analysis.traversals].map(([ref, leaves]) => ({ ref, leaves: [...leaves].sort() }));
  return { own: [...own].sort(), hops };
}

/**
 * [ADR-0144 D5, ADR-0158 U7 R2] The field a declaring field's converted value
 * is stored in, or `undefined`: `currencyConfig.homeAmount.field` of a
 * `record`-mode `currency` amount, `unitConfig.baseQuantity.field` of a
 * `record`-mode `number` quantity. The same reading the runtime makes
 * (`convertedResultFieldOf` in plugin-security's `field-masker.ts`): the
 * engine converts under `record` mode alone.
 */
function convertedResultFieldOf(def: AnyRec): string | undefined {
  const pointerOf = (config: unknown, mode: string, key: string): string | undefined => {
    if (!isRec(config) || config[mode] !== 'record') return undefined;
    const declared = config[key];
    const field = isRec(declared) ? declared.field : undefined;
    return typeof field === 'string' && field !== '' ? field : undefined;
  };
  if (def.type === 'currency') return pointerOf(def.currencyConfig, 'currencyMode', 'homeAmount');
  if (def.type === 'number') return pointerOf(def.unitConfig, 'unitMode', 'baseQuantity');
  return undefined;
}

/**
 * The stored home amounts and base quantities of one object: result field →
 * the amounts or quantities that declare it, in declaration order. A pointer
 * that names no field of the object, or the declaring field itself, adds
 * nothing.
 */
export function convertedSourcesOf(fields: ReadonlyMap<string, AnyRec>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [source, def] of fields) {
    const result = convertedResultFieldOf(def);
    if (result === undefined || result === source || !fields.has(result)) continue;
    const sources = out.get(result);
    if (sources) sources.push(source);
    else out.set(result, [source]);
  }
  return out;
}

/** Object name → computed field name → what it is computed from. */
type ComputedIndex = Map<string, Map<string, ComputedReads>>;

function computedIndexOf(byName: Map<string, ObjectView>): ComputedIndex {
  const index: ComputedIndex = new Map();
  for (const obj of byName.values()) {
    const put = (name: string, reads: ComputedReads): void => {
      let fields = index.get(obj.name);
      if (!fields) index.set(obj.name, (fields = new Map()));
      fields.set(name, reads);
    };
    for (const [name, def] of obj.fields) {
      const reads = computedReadsOf(def);
      if (reads) put(name, reads);
    }
    // A stored home amount or base quantity reads the field that declares it,
    // beside whatever an `expression` of its own names.
    for (const [result, sources] of convertedSourcesOf(obj.fields)) {
      const own = index.get(obj.name)?.get(result);
      put(result, { own: [...new Set([...(own?.own ?? []), ...sources])].sort(), hops: own?.hops ?? [] });
    }
  }
  return index;
}

/** Object name → computed field name → why the set is not served it. */
type NotServed = Map<string, Map<string, string>>;

/**
 * [#46116] The object a reference field of `object` points at, read from the
 * served object graph (`indexServedObjectGraph`), the package's one reader of
 * a field's target: a declared field, or a reference column the registry
 * injects (`owner_id`, `created_by`).
 */
type TargetOf = (object: string, ref: string) => string | undefined;

function targetReader(stack: AnyRec): TargetOf {
  const graph = indexServedObjectGraph(stack);
  return (object, ref) => {
    const node = graph.get(object);
    return node?.fields.get(ref)?.reference ?? node?.injected.get(ref)?.reference;
  };
}

/**
 * [#46116] The computed fields a set is not served because of what they are
 * computed from, each with its reason. The runtime's rule, read off the
 * metadata (see the docblock's "A computed source").
 */
function computedFieldsNotServed(
  set: AnyRec,
  byName: Map<string, ObjectView>,
  index: ComputedIndex,
  targetOf: TargetOf,
): NotServed {
  const out: NotServed = new Map();
  const reasonOf = (object: string, field: string) => out.get(object)?.get(field);
  const why = (obj: ObjectView, reads: ComputedReads): string | undefined => {
    for (const g of reads.own) {
      if (!obj.fields.has(g)) continue; // not a field this object is served with: not judged
      const gate = fieldUnreadable(set, obj, g);
      if (gate) return `it is computed from "${obj.name}.${g}", which the set cannot read${withoutPhrase(gate)}`;
      if (reasonOf(obj.name, g) !== undefined) {
        return `it is computed from "${obj.name}.${g}", which the set is not served for what that field is computed from`;
      }
    }
    for (const { ref, leaves } of reads.hops) {
      const target = targetOf(obj.name, ref);
      const linked = target ? byName.get(target) : undefined;
      if (!linked) continue; // not this stack's object: not judged
      const through = `read through "${obj.name}.${ref}"`;
      const objectGate = objectUnreadable(set, linked);
      if (objectGate) {
        return `it is computed from object "${linked.name}", ${through}, which the set cannot read${withoutPhrase(objectGate)}`;
      }
      for (const leaf of leaves) {
        if (!linked.fields.has(leaf)) continue; // a field the linked object does not declare is no field to withhold
        const gate = fieldUnreadable(set, linked, leaf);
        if (gate) {
          return `it is computed from "${linked.name}.${leaf}", ${through}, which the set cannot read${withoutPhrase(gate)}`;
        }
        if (reasonOf(linked.name, leaf) !== undefined) {
          return `it is computed from "${linked.name}.${leaf}", ${through}, which the set is not served for what that field is computed from`;
        }
      }
    }
    return undefined;
  };
  // A withheld field withholds every computed field that reads it: grow from
  // empty until nothing is added. Each pass only adds, so it ends.
  for (let grew = true; grew; ) {
    grew = false;
    for (const [objectName, fields] of index) {
      const obj = byName.get(objectName);
      if (!obj) continue;
      for (const [field, reads] of fields) {
        if (reasonOf(objectName, field) !== undefined) continue;
        const because = why(obj, reads);
        if (because === undefined) continue;
        let held = out.get(objectName);
        if (!held) out.set(objectName, (held = new Map()));
        held.set(field, because);
        grew = true;
      }
    }
  }
  return out;
}

/** [#46116] What narrows the rows of `obj` the set reads, in words, or `undefined` when it reads them all. */
function rowsNarrowedBy(set: AnyRec, obj: ObjectView): string | undefined {
  const viewAll = holdsSuperuserBypass(set as { objects?: Record<string, unknown> }, obj.name, 'view');
  // A super-user read skips business row security only where the object's posture permits it.
  if (!(viewAll && postureSkipsRowSecurityForSuperuser(obj))) {
    const scoping = readScopingPolicy(set, obj);
    if (scoping) {
      return scoping.kind === 'policy'
        ? `row-level policy "${scoping.name}"`
        : `the default row scope${scoping.name ? ` "${scoping.name}"` : ''} of object "${obj.name}"`;
    }
  }
  // `readScope: 'org'` lifts the sharing model, as View All does; every other depth narrows within it.
  const readsEveryOwner = viewAll || grantFor(set, obj.name, obj.isPrivate)?.readScope === 'org';
  if (!readsEveryOwner && effectiveSharingModelOf(obj.def) === 'private') {
    const model = isCompanySharingModel(declaredSharingModel(obj.def)) ? 'own-company' : 'private';
    return `the ${model} sharing model of object "${obj.name}", without View All on it,`;
  }
  return undefined;
}

/**
 * The child's reference that ties a row to the record holding this roll-up, as
 * the engine resolves it (`buildSummaryIndex`): the one the roll-up names, else
 * {@link summaryRelationOf}'s. `undefined` where that field does not point at
 * the parent, or none does.
 */
function rollupReference(d: SummaryDescriptor, targetOf: TargetOf): string | undefined {
  const ref = d.relationshipField ?? summaryRelationOf(d.child.def, d.parent.name)?.field;
  return ref !== undefined && targetOf(d.child.name, ref) === d.parent.name ? ref : undefined;
}

/**
 * [#46116] The first linked object the STORED computed child field copies a
 * value from whose rows the set reads only in part. The field's own hops, then
 * those of the stored computed fields of its record it is computed from. A
 * `formula` field is computed on each read, for its reader, and holds no copy:
 * it is not followed. What a row reads through `rollupRef` comes from the record
 * that holds the total, which a reader of the total reads: it is passed over.
 * Any other reference to the same object may point at another record.
 */
function partlyReadLinkedSource(
  set: AnyRec,
  child: ObjectView,
  field: string,
  byName: Map<string, ObjectView>,
  index: ComputedIndex,
  targetOf: TargetOf,
  rollupRef: string | undefined,
): { linked: ObjectView; ref: string; leaf: string; by: string } | undefined {
  const computed = index.get(child.name);
  const seen = new Set<string>();
  const queue = [field];
  while (queue.length > 0) {
    const name = queue.shift()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const reads = computed?.get(name);
    if (!reads || child.fields.get(name)?.type === 'formula') continue;
    for (const { ref, leaves } of reads.hops) {
      // The reference's own `id` is what this row stores: no value of the linked record is copied.
      const copied = leaves.filter((leaf) => leaf !== 'id');
      if (copied.length === 0 || ref === rollupRef) continue;
      const target = targetOf(child.name, ref);
      const linked = target ? byName.get(target) : undefined;
      if (!linked) continue; // not this stack's object: not judged
      const by = rowsNarrowedBy(set, linked);
      if (by) return { linked, ref, leaf: copied[0]!, by };
    }
    queue.push(...reads.own);
  }
  return undefined;
}

function summaryDescriptors(byName: Map<string, ObjectView>): SummaryDescriptor[] {
  const out: SummaryDescriptor[] = [];
  for (const parent of byName.values()) {
    for (const [name, def] of parent.fields) {
      if (def.type !== 'summary') continue;
      const ops = isRec(def.summaryOperations) ? def.summaryOperations : undefined;
      const childName = ops?.object;
      if (!nonBlank(childName)) continue;
      const child = byName.get(childName);
      if (!child) continue; // not this stack's object — not judged
      const fn = String(ops?.function ?? '');
      const childField = fn !== 'count' && nonBlank(ops?.field) ? ops.field : undefined;
      out.push({
        parent,
        field: name,
        child,
        childField,
        filterFields: filterFieldKeys(ops?.filter).filter((f) => f !== childField),
        relationshipField: nonBlank(ops?.relationshipField) ? ops.relationshipField : undefined,
      });
    }
  }
  return out;
}

const ROLLUP_SEMANTICS =
  'a roll-up aggregates the whole child collection and follows only the parent field\'s own permissions';

/**
 * `"invoice.total" summarizes "invoice_line.amount"` / `"invoice.line_count" counts "invoice_line" records`;
 * with `everyRow`, `… over every "invoice_line" row` / `… counts every "invoice_line" row`;
 * with `filteredOn`, `… over rows filtered on "invoice_line.band"` / `… records filtered on "invoice_line.band"`.
 */
function rollupPhrase(d: SummaryDescriptor, opts: { everyRow?: boolean; filteredOn?: string } = {}): string {
  const column = `"${d.parent.name}.${d.field}"`;
  const child = d.child.name;
  const filtered = opts.filteredOn ? ` filtered on "${child}.${opts.filteredOn}"` : '';
  if (d.childField) {
    const rows = opts.everyRow ? ` over every "${child}" row` : opts.filteredOn ? ` over rows${filtered}` : '';
    return `${column} summarizes "${child}.${d.childField}"${rows}`;
  }
  return opts.everyRow ? `${column} counts every "${child}" row` : `${column} counts "${child}" records${filtered}`;
}

/**
 * [#34664] The reason the set's own entry for `column` declares for reading it
 * over unreadable child data, or `undefined`. Read from the set's entry only: a
 * co-held set's acknowledgement does not speak for this one.
 */
function acknowledgedReason(set: AnyRec, column: string): string | undefined {
  const fields = isRec(set.fields) ? set.fields : undefined;
  const entry = fields?.[column];
  if (!isRec(entry)) return undefined;
  const reason = entry.rollupSourceUnreadableReason;
  return nonBlank(reason) ? reason.trim() : undefined;
}

/**
 * The remedy, with its reach: in the field merge only DECLARING sets vote, so
 * `readable: false` on this set hides the column from every holder of the set,
 * and only an entry with `readable: true` (or `viewAllFields` on the parent)
 * in a co-held set restores it.
 */
function hintFor(d: SummaryDescriptor): string {
  const column = `${d.parent.name}.${d.field}`;
  const entry = `fields["${column}"]: { readable: false }`;
  const reach =
    `That hides "${column}" from every holder of the set, and a co-held set with no entry for it does not ` +
    `restore it (viewAllFields on "${d.parent.name}" does); to keep it for some holders, declare ` +
    `fields["${column}"]: { readable: true } in the sets they hold`;
  return `If its value should not be visible to this set, set ${entry} on it. ${reach}`;
}

export function validateRollupSourceVisibility(stack: AnyRec): RollupSourceVisibilityFinding[] {
  const findings: RollupSourceVisibilityFinding[] = [];
  if (!isRec(stack)) return findings;
  const byName = objectViews(stack);
  const summaries = summaryDescriptors(byName);
  if (summaries.length === 0) return findings;
  // [#46116] Built only where a roll-up's source is a computed field.
  const computed = computedIndexOf(byName);
  const sourceIsComputed = (d: SummaryDescriptor): boolean => {
    const fields = computed.get(d.child.name);
    if (!fields) return false;
    return (d.childField !== undefined && fields.has(d.childField)) || d.filterFields.some((f) => fields.has(f));
  };
  const anyComputedSource = summaries.some(sourceIsComputed);
  const targetOf: TargetOf = anyComputedSource ? targetReader(stack) : () => undefined;

  recordsOf(stack.permissions).forEach((set, i) => {
    const setName = nonBlank(set.name) ? set.name : `(permission set ${i})`;
    let notServed: NotServed | undefined;
    /** [#46116] Why the set is not served the child field for what it is computed from, if so. */
    const notServedBecause = (d: SummaryDescriptor, field: string): string | undefined => {
      if (!anyComputedSource || !computed.get(d.child.name)?.has(field)) return undefined;
      notServed ??= computedFieldsNotServed(set, byName, computed, targetOf);
      return notServed.get(d.child.name)?.get(field);
    };
    for (const d of summaries) {
      // Can the set see the summary column at all? If not, it learns nothing from it.
      if (objectUnreadable(set, d.parent) || fieldUnreadable(set, d.parent, d.field)) continue;

      const column = `${d.parent.name}.${d.field}`;
      const acknowledged = acknowledgedReason(set, column);
      const unreadable = (message: string): RollupSourceVisibilityFinding =>
        acknowledged === undefined
          ? {
              severity: 'warning',
              rule: SECURITY_ROLLUP_SOURCE_UNREADABLE,
              where: `permission set "${setName}" · summary field "${column}"`,
              path: `permissions[${i}].fields["${column}"]`,
              message: `${message}; ${ROLLUP_SEMANTICS}`,
              hint: hintFor(d),
            }
          : {
              severity: 'info',
              rule: SECURITY_ROLLUP_SOURCE_UNREADABLE,
              where: `permission set "${setName}" · summary field "${column}"`,
              path: `permissions[${i}].fields["${column}"].rollupSourceUnreadableReason`,
              message: `${message}; ${ROLLUP_SEMANTICS}. Acknowledged on the set: ${JSON.stringify(acknowledged)}`,
              hint:
                `Nothing to change while the reason holds. If holders of permission set "${setName}" should no ` +
                `longer read "${column}", remove rollupSourceUnreadableReason and the warning returns with its remedy`,
            };

      const objectGate = objectUnreadable(set, d.child);
      if (objectGate) {
        findings.push(
          unreadable(
            `${rollupPhrase(d)}, and permission set "${setName}" cannot read object "${d.child.name}"` +
              withoutPhrase(objectGate),
          ),
        );
        continue;
      }

      const valueGate = d.childField ? fieldUnreadable(set, d.child, d.childField) : undefined;
      if (valueGate) {
        findings.push(
          unreadable(`${rollupPhrase(d)}, which permission set "${setName}" cannot read${withoutPhrase(valueGate)}`),
        );
        continue;
      }
      // [#46116] Readable by its own entry, and not served for what it is computed from.
      const valueNotServed = d.childField ? notServedBecause(d, d.childField) : undefined;
      if (valueNotServed) {
        findings.push(
          unreadable(`${rollupPhrase(d)}, which permission set "${setName}" is not served: ${valueNotServed}`),
        );
        continue;
      }

      let filterFinding: RollupSourceVisibilityFinding | undefined;
      for (const f of d.filterFields) {
        const gate = fieldUnreadable(set, d.child, f);
        if (gate) {
          filterFinding = unreadable(
            `${rollupPhrase(d, { filteredOn: f })}, which permission set "${setName}" cannot read${withoutPhrase(gate)}`,
          );
          break;
        }
        const because = notServedBecause(d, f);
        if (because) {
          filterFinding = unreadable(
            `${rollupPhrase(d, { filteredOn: f })}, which permission set "${setName}" is not served: ${because}`,
          );
          break;
        }
      }
      if (filterFinding) {
        findings.push(filterFinding);
        continue;
      }

      const rowScoped = (message: string): RollupSourceVisibilityFinding => ({
        severity: 'info',
        rule: SECURITY_ROLLUP_SOURCE_ROW_SCOPED,
        where: `permission set "${setName}" · summary field "${column}"`,
        path: `permissions[${i}].fields["${column}"]`,
        message,
        hint: hintFor(d),
      });

      // A super-user read skips business row security only where the child's posture permits it.
      const childBypass =
        postureSkipsRowSecurityForSuperuser(d.child) &&
        holdsSuperuserBypass(set as { objects?: Record<string, unknown> }, d.child.name, 'view');
      const scoping = childBypass ? undefined : readScopingPolicy(set, d.child);
      if (scoping) {
        const by =
          scoping.kind === 'policy'
            ? `row-level policy "${scoping.name}"`
            : `the default row scope${scoping.name ? ` "${scoping.name}"` : ''} of object "${d.child.name}"`;
        const forHolders = scoping.positions.length > 0 ? ` (for holders of ${scoping.positions.join(', ')})` : '';
        findings.push(
          rowScoped(
            `${rollupPhrase(d, { everyRow: true })}, while ${by} narrows the rows permission set ` +
              `"${setName}" reads${forHolders}; ${ROLLUP_SEMANTICS}`,
          ),
        );
        continue;
      }

      // [#46116] The aggregated field copies a value of a linked object the set reads only some rows of.
      if (!d.childField || !anyComputedSource) continue;
      const linked = partlyReadLinkedSource(set, d.child, d.childField, byName, computed, targetOf, rollupReference(d, targetOf));
      if (!linked) continue;
      findings.push(
        rowScoped(
          `${rollupPhrase(d, { everyRow: true })}, and "${d.child.name}.${d.childField}" is computed from ` +
            `"${linked.linked.name}.${linked.leaf}", read through "${d.child.name}.${linked.ref}", while ${linked.by} ` +
            `narrows the "${linked.linked.name}" rows permission set "${setName}" reads; a stored computed field ` +
            `holds a copy of what it read, for every reader of it, and ${ROLLUP_SEMANTICS}`,
        ),
      );
    }
  });
  return findings;
}
