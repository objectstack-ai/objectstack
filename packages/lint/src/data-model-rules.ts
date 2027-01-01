// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Data-model best-practice lint rules.
 *
 * These rules encode the relationship / master-detail / roll-up conventions the
 * platform ships (see the objectstack-data and objectstack-ui skills, ADR-0035).
 * They run over the normalized object set and flag anti-patterns that an
 * author — human OR an AI generator — commonly produces. They are intentionally
 * heuristic: structural problems are `error`, likely-wrong choices are
 * `warning`, and "you probably want this" nudges are `suggestion`. None of them
 * block on a judgement call.
 *
 * The same rules double as the automated rubric for the metadata-generation
 * eval (see `score.ts`): a generated stack scores well exactly when it is
 * schema-valid AND lint-clean here.
 */

import {
  AGGREGATE_FIELD_TYPE_COMPATIBILITY,
  BOOLEAN_VALUE_TYPES,
  NUMERIC_VALUE_TYPES,
  REFERENCE_VALUE_TYPES,
  isAggregateCompatibleWithFieldType,
  isApiOperationAllowed,
  isUniqueDeclared,
  companyUniqueWithoutCompany,
  FIELD_GROUP_SYSTEM_FIELDS,
  fieldGroupsPlaceRelationship,
  readFieldGroupMembership,
  isGroupPlaceableRelationship,
  deriveInlineRowFormFields,
  masterDetailRequiredOmitted,
  referenceCarrierOf,
  resolveEffectiveApiMethods,
  summaryRelationOf,
  type AggregationFunction,
} from '@objectstack/spec/data';
import { VALUE_DOMAIN_FIELD_NAMES, type ValueDomain } from '@objectstack/spec/shared';
import { SystemObjectName } from '@objectstack/spec/system';
import { injectedColumnDefsFor } from './system-fields.js';
import { objectsAsServed, servedFieldGroupsByObject } from './object-graph.js';
import { placedGridSave } from './placed-grid-never-saves.js';

export type Severity = 'error' | 'warning' | 'suggestion';

export interface LintIssue {
  severity: Severity;
  rule: string;
  message: string;
  path: string;
  fix?: string;
}

/**
 * A {@link LintIssue} that also states the HUMAN-READABLE location, for rules
 * that are adapted into `AuthoringFinding` (`packages/lint/src/authoring-rules.ts`).
 *
 * `AuthoringFinding` declares two location slots with different jobs — `where`
 * ("human-readable location", e.g. `object "leave_request"`) and `path` ("config
 * path", e.g. `objects[3].sharingModel`) — and every CLI command renders the
 * first as the line's prefix: `os validate` prints
 * `• ${where}: ${message}` and then `rule: ${rule}  at ${path}`.
 *
 * `LintIssue` carries only the positional `path`, so the three ADR-0120
 * uniqueness rules' registry adapters had nothing else to map and set
 * `where: f.path`. Measured on `origin/main`: an author saw
 * `• objects[44].indexes[1]: "sys_account" declares index …  at objects[44].indexes[1]`
 * — the same positional string twice, and an index into the MERGED object array
 * that appears in no file the author wrote (44 objects from
 * `@objectstack/platform-objects` plus one from `@objectstack/metadata-core`).
 * No information was lost — the object's name is in the message — but the
 * location slot said nothing the `at` clause did not already say, and every
 * other rule in the table spells it `object "sys_account"`.
 *
 * Stating `where` at the PRODUCER rather than reconstructing it in the adapter
 * is deliberate: only the rule still holds the object it walked. Making it
 * REQUIRED here (rather than adding `where?` to `LintIssue` and writing
 * `f.where ?? f.path` at the adapter) is the same discipline — a consumer-side
 * fallback would let the next rule ship the positional spelling again, silently.
 *
 * `path` is unchanged and stays positional AT THE RULE LEVEL: it is the slot
 * that is SUPPOSED to be a config path, `os validate` prints it after `at`
 * (where the index resolves against the author's own config file), and the
 * runtime gate's `fingerprint` reads `where` and `path` together (making
 * `where` more specific cannot merge two findings that were distinct).
 *
 * [commit def0d3e63] On the runtime gate's WIRE surface (`RuntimeAuthoringIssue.path`,
 * the 422 `issues[]` / 2xx `advisories`), the top-level collection index of a
 * collection-resident finding is rewritten to the entry's NAME
 * (`objects[417].sharingModel` → `objects.acme_invoice.sharingModel`) after
 * the differential — a runtime caller has no array to resolve `417` against;
 * that index numbers the gate's private per-write snapshot. The rewrite lives
 * in `runtime-gate.ts` (`nameKeyFindingPath`); rules keep emitting positional
 * paths and need no awareness of it.
 */
export interface LocatedLintIssue extends LintIssue {
  /** Human-readable location, e.g. `object "sys_account" · index 'uniq_org_email'`. */
  where: string;
}

/** `object "sys_account"` — the spelling the rest of the authoring table uses. */
function objectWhere(obj: any): string {
  return `object "${obj?.name}"`;
}

/**
 * `object "sys_account" · index 'uniq_org_email'`.
 *
 * A declared index's `name` is optional, so an unnamed one is identified by the
 * columns the author actually wrote (`· index [provider_id, account_id]`) — searchable
 * in their source, which a bare ordinal is not. The ordinal is the last resort
 * for an index that has neither, and is scoped to the named object rather than
 * to the merged stack array.
 */
function indexWhere(obj: any, idx: any, j: number, cols: readonly string[]): string {
  const named = typeof idx?.name === 'string' && idx.name.trim() ? `'${idx.name.trim()}'` : '';
  const label = named || (cols.length > 0 ? `[${cols.join(', ')}]` : `#${j}`);
  return `${objectWhere(obj)} · index ${label}`;
}

/** `object "sys_account" · field 'email'` — the field-scoped form of the above. */
function fieldWhere(obj: any, fieldName: string): string {
  return `${objectWhere(obj)} · field '${fieldName}'`;
}

// ─── Heuristics ─────────────────────────────────────────────────────

const RELATIONSHIP_TYPES = new Set(['lookup', 'master_detail']);
const NUMERIC_TYPES = new Set([
  'number', 'currency', 'integer', 'decimal', 'percent', 'float', 'double',
]);
const OPTION_FIELD_TYPES = new Set(['select', 'multiselect', 'radio', 'enum']);

/**
 * Does a `min` / `max` roll-up over a child field of `childFieldType` produce
 * an answer that fits the column a `summary` field is stored in?
 *
 * This is the roll-up door's OWN predicate, and it is deliberately NOT
 * `isAggregateCompatibleWithFieldType`
 * (`packages/spec/src/data/aggregate-field-type-compatibility.ts`). The two
 * answer different questions about the same pair:
 *
 *   - That table asks **"can every backend give one answer"** — and for
 *     `min` / `max` it ACCEPTS the temporal class on purpose, because there
 *     they "return a value of the field's OWN type (#15768)". A `DatasetMeasure`
 *     hands that answer straight to the caller, so a temporal answer is fine.
 *   - This rule asks **"does that answer fit the column this roll-up is
 *     STORED into"**. A roll-up's answer is not returned, it is persisted in
 *     the `summary` field, whose value contract is `z.number().finite()`
 *     (`valueSchemaFor`, ADR-0104 D1) because `summary` is a member of
 *     `NUMERIC_VALUE_TYPES`.
 *
 * So this predicate is the analytics table's `min` / `max` row NARROWED by
 * exactly the temporal class. Reusing that table here would accept
 * `max(child.shipped_at)` — the very declaration this rule exists to refuse —
 * and the gate would be green because it never fires. ⛔ Do not "simplify"
 * the two into one call; `data-model-rules.summary-rollup.test.ts` pins the
 * disagreement.
 *
 * Membership is READ from the spec's own value classes rather than typed out
 * here, and from these two specifically:
 *
 *   - `NUMERIC_VALUE_TYPES` is the set that DEFINES the acceptance criterion —
 *     it is the very membership `valueSchemaFor` consults to answer
 *     `z.number().finite()`. A type joining that class changes the `summary`
 *     value contract and this door with it, in one edit.
 *   - `BOOLEAN_VALUE_TYPES` is admitted on the authority of maintainer ruling
 *     #11152: booleans aggregate as NUMBERS on every backend with no
 *     per-aggregate exception, pinned by the spec's own `AGGREGATION_CASES`
 *     (`min(flag)=0`, `max(flag)=1`, enrolled on six backends) and implemented
 *     by `driver-sql`'s `int` cast on Postgres (#11635). The answer is a
 *     number, so it fits.
 *
 * ⛔ Deliberately NOT read: `NON_TEXT_STORED_VALUE_TYPES`. It is defined by a
 * third question — "may a text operator be aimed at this column" (#14079) —
 * and it is no longer even coextensive with these two classes: #15683's ruling
 * added `date` / `datetime` / `time` to it on 2026-09-05, and a temporal child
 * field is the very declaration this rule exists to refuse, so reading it here
 * would now widen this door by exactly the class the rule guards. Composing the
 * union states why each half is in, so a future member of that set cannot widen
 * this door as a side effect either.
 */
function summaryRollupAnswerFitsColumn(childFieldType: string): boolean {
  return NUMERIC_VALUE_TYPES.has(childFieldType) || BOOLEAN_VALUE_TYPES.has(childFieldType);
}
/**
 * Field names that give an object a title FACE, for R9
 * (`object/missing-name-field`).
 *
 * DIVERGES from spec's `NAME_ISH_EXACT`
 * (`packages/spec/src/data/display-name.ts`) by exactly one entry: `code`. That
 * difference is INTENTIONAL — the maintainer ruled on 2026-08-10 (#6734) to
 * keep both sets as they are and write the gap down in both places rather than
 * converge them. The two sets answer different questions:
 *
 *   - R9 asks the LOOSER **"will records be anonymous?"** — is there anything
 *     here a human could read instead of a raw id? A `code` clears that bar, so
 *     it counts as a title face and is listed below.
 *   - ADR-0079 derivation (`resolveDisplayField`) asks **"what IS the title?"**
 *     — which field to PICK as the primary. A `code` is an identifier, not a
 *     title, so spec deliberately omits it from tier 1 (name-ish exact) and
 *     tier 2 (name-ish affix). A `code`-only object can still be derived at
 *     tier 3 ("first title-eligible field by declaration order") — by a
 *     different rule and a different priority, so the two are not equivalent
 *     even where they agree on the outcome.
 *
 * Nothing user-visible turns on the gap: R9 is `severity: 'suggestion'` and
 * ADR-0079's `Record #<id>` floor means no object ships without a title either
 * way. Do not "fix" either set into the other without a ruling that supersedes
 * the one above.
 */
const NAME_LIKE_FIELDS = ['name', 'title', 'subject', 'label', 'full_name', 'display_name', 'code'];

/** Child object names that read as line-items / composition (entered with the parent). */
const LINE_ITEM_RE = /_(line|lines|line_item|line_items|item|items|detail|details|entry|entries)$/;
/** Child object names that read as associations (comments/audit/activity — NOT line items). */
const ASSOCIATION_TOKENS = [
  'comment', 'attachment', 'note', 'log', 'audit', 'activity', 'activities',
  'history', 'event', 'reaction', 'like', 'mention', 'notification', 'message',
];

function isLineItemName(name: string): boolean {
  return LINE_ITEM_RE.test(name);
}

function isAssociationName(name: string): boolean {
  const lc = name.toLowerCase();
  return ASSOCIATION_TOKENS.some((t) => lc === t || lc.endsWith(`_${t}`) || lc.endsWith(`_${t}s`));
}

interface FieldEntry {
  name: string;
  def: any;
}

function fieldEntries(fields: any): FieldEntry[] {
  if (!fields) return [];
  if (Array.isArray(fields)) {
    return fields.filter((f) => f && f.name != null).map((f) => ({ name: String(f.name), def: f }));
  }
  return Object.entries<any>(fields).map(([name, def]) => ({ name, def }));
}

/**
 * The `reference` target a relationship field points at.
 *
 * `reference` is the only spelling `FieldSchema` declares; `reference_to` (like
 * `referenceTo` / `relatedTo` / `target`) is a rejected alias the strict error
 * map renames for the author, so a field carrying it does not parse (#5017,
 * #11567 — "one key, one answer, on both doors").
 *
 * The DELIBERATE narrowing here mirrors `refOf` in
 * `packages/lint/src/validate-security-posture.ts`, which was narrowed to
 * canonical-only on purpose and records the reasoning. It applies with more
 * force in THIS file, because these rules exist to tell an author their
 * metadata is wrong: `lintDataModel` runs over a schema-parsed stack
 * (`@objectstack/lint` is "pure `(stack) => Finding[]` … an in-memory,
 * schema-parsed stack object"), where a rejected alias cannot appear — and on
 * any pre-parse path the schema already names the real defect (the alias key)
 * rather than R1 guessing past it. Tolerating the alias made
 * `relationship/missing-reference` report a valid target for a field that has
 * none: the one component whose job is to catch the misspelling was the one
 * accepting it.
 *
 * The narrowing is now a REFUSAL rather than a quiet `undefined` (#13053): a
 * `reference` present in a shape no reader can read throws, because a rule whose
 * job is to tell an author their metadata is wrong must not be the component
 * that reads the wrong metadata as absent. The predicate is the spec's single
 * carrier accessor, so this file, `validate-security-posture.ts` and the runtime
 * cannot drift into three answers.
 */
function refOf(def: any): string | undefined {
  return referenceCarrierOf({ reference: def?.reference }, 'data-model-rules refOf');
}

// ─── R2 under controlled_by_parent ──────────────────────────────────

/** The rule id R2 reports under, on both tiers. */
export const RELATIONSHIP_MASTER_DETAIL_REQUIRED = 'relationship/master-detail-required';

/** The rule id R3 reports under (`master_detail` without `deleteBehavior`). */
export const RELATIONSHIP_DELETE_BEHAVIOR = 'relationship/delete-behavior';

/** The rule id R15 reports under (a code-named `text` field without `valueDomain`). */
export const FIELD_MISSING_VALUE_DOMAIN = 'field/missing-value-domain';

/** Lowercased field name → the domain its name reads as, from the spec's one word list. */
const VALUE_DOMAIN_BY_FIELD_NAME: ReadonlyMap<string, ValueDomain> = new Map(
  (Object.entries(VALUE_DOMAIN_FIELD_NAMES) as Array<[ValueDomain, readonly string[]]>).flatMap(
    ([domain, names]) => names.map((name) => [name, domain] as const),
  ),
);

/**
 * The rule id R16 reports under: a placed child with long-text or JSON fields
 * whose FK declares no form factor (objectstack#41410, ruling Q2 of
 * 7732150933 on objectstack#41407). Module-private, as R5 / R6 spell theirs:
 * an exported id constant is a published-barrel entry
 * (`rule-id-barrel-exports.test.ts`).
 */
const RELATIONSHIP_PLACED_CHILD_FORM_FACTOR = 'relationship/placed-child-form-factor';

/**
 * Field types R16 reads as long text or JSON — the ones a grid cell draws
 * worst, and the reason an author might want the per-row form. Only the
 * child's row-form fields count (`deriveInlineRowFormFields`), so a hidden or
 * system one does not.
 */
const LONG_TEXT_OR_JSON_TYPES: ReadonlySet<string> = new Set([
  'textarea', 'richtext', 'markdown', 'html', 'code', 'json',
]);

/**
 * [#41714] What the data-model rules read beyond the object list: the stack
 * the objects come from, whose extensions place field groups on them and whose
 * `.custom` package may arrange them ({@link servedFieldGroupsByObject}).
 * Absent, the objects are read as a stack of their own.
 */
export interface DataModelLintOptions {
  readonly stack?: unknown;
}

/** The rule id {@link lintInlineEditBulk} reports under. */
export const RELATIONSHIP_INLINE_EDIT_NEEDS_BULK = 'relationship/inline-edit-needs-bulk';

/**
 * A form-inlined relationship whose parent or child withholds `bulk`.
 *
 * The parent's form saves the rows of a child one of its field groups places
 * (`fieldGroups[].relatedList`, objectstack#35889: the group, not the FK's
 * `inlineEdit`, decides that the form inlines it) together with the parent
 * in ONE cross-object `/api/v1/batch` (ADR-0035), and that route gates EVERY op
 * as `bulk` plus its own write on the op's own object
 * (`packages/rest/src/batch-routes.ts`). So a parent or child whose DECLARED
 * `enable.apiMethods` omits `bulk` gets a form that renders and fills, then is
 * refused 405 `OBJECT_API_METHOD_NOT_ALLOWED` on save. An undeclared
 * `apiMethods` is unrestricted, so the spec's own resolver decides, never a
 * copy of its table.
 *
 * Silent where that save never happens: a grid the declarations keep read-only
 * for everybody, always, where New saves nothing of it either
 * (`placed-grid-never-saves.ts`, objectstack#48061). A locked parent that still
 * offers New is reported, and the message names New.
 *
 * A registry rule (`AUTHORING_RULES`), not a `lintDataModel` member: it
 * forecasts a refusal at run time rather than nudging a style, so `os lint`,
 * `os validate` and `os build` all report it. Advisory: a warning that refuses
 * nothing. One finding per object, however many inline children name it. The
 * rule id keeps its name (`inline-edit-needs-bulk`), which every suppression
 * and explanation already cites.
 */
export function lintInlineEditBulk(objects: any[], options: DataModelLintOptions = {}): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  if (!Array.isArray(objects)) return issues;
  const stack = options.stack ?? { objects };
  const servedGroups = servedFieldGroupsByObject(stack);
  const served = new Map(objectsAsServed(stack).objects.map((o) => [o.name, o]));
  const indexByName = new Map<string, number>();
  objects.forEach((o, j) => {
    if (typeof o?.name === 'string' && !indexByName.has(o.name)) indexByName.set(o.name, j);
  });
  const reported = new Set<string>();
  for (const child of objects) {
    if (!child?.name) continue;
    for (const { name: fieldName, def } of fieldEntries(child.fields)) {
      if (!RELATIONSHIP_TYPES.has(def?.type)) continue;
      if (!isGroupPlaceableRelationship(def)) continue;
      const parent = refOf(def);
      if (!parent) continue;
      const parentIndex = indexByName.get(parent);
      if (parentIndex === undefined) continue;
      if (!fieldGroupsPlaceRelationship(servedGroups.get(parent), child.name, fieldName)) continue;
      for (const target of [parent, child.name]) {
        const j = indexByName.get(target);
        if (j === undefined || reported.has(target)) continue;
        if (isApiOperationAllowed(resolveEffectiveApiMethods(objects[j]?.enable), 'bulk')) continue;
        const save = placedGridSave(
          served.get(parent) ?? objects[parentIndex],
          served.get(child.name) ?? child,
          target === parent ? 'parent' : 'child',
        );
        if (save === 'never') continue;
        const onlyOnCreate = save !== 'may-save';
        reported.add(target);
        issues.push({
          severity: 'warning',
          rule: RELATIONSHIP_INLINE_EDIT_NEEDS_BULK,
          where: objectWhere(objects[j]),
          message:
            `the field group of ${parent} that places "${child.name}.${fieldName}" puts its rows in ${parent}'s form, ` +
            `which saves ${parent} and its ${child.name} rows in one ` +
            `/api/v1/batch, which needs 'bulk' on every object in it; "${target}" declares ` +
            `enable.apiMethods without 'bulk', so that save is refused 405 OBJECT_API_METHOD_NOT_ALLOWED` +
            (onlyOnCreate
              ? `. ${parent}'s uiReadonlyWhen locks these rows when a record is edited, but never on New, ` +
                (save === 'only-on-create'
                  ? `which still saves ${parent} together with the ${child.name} rows entered there`
                  : `which still saves ${parent} through that batch`)
              : ''),
          path: `objects[${j}].enable.apiMethods`,
          fix:
            `add 'bulk' to ${target}.enable.apiMethods` +
            (onlyOnCreate
              ? `, or, if nobody creates a ${parent} with New, close it: userActions: { create: false } on ${parent}`
              : ''),
        });
      }
    }
  }
  return issues;
}

/**
 * The rule id R13 reports under: a roll-up whose child field the function
 * cannot aggregate into the summary column — a `min`/`max` whose answer is not
 * a number, or a `sum`/`avg` over a child field type the aggregate × field-type
 * table refuses (see {@link lintSummaryRollups}).
 */
export const ROLLUP_NON_NUMERIC_AGGREGAND = 'rollup/non-numeric-aggregand';

/**
 * The rule id R14 reports under: an object field of type `composite` /
 * `repeater` that declares sub-fields or columns.
 *
 * Ruling 6386744473: an object-level `composite` / `repeater` is untyped JSON,
 * no sub-field member is added to `FieldSchema`, and a list that needs typed
 * columns is a child object (`master_detail`). A form view's `fields` sub-rows
 * (`view.zod.ts`) and the Studio metadata forms are other schemas and are not
 * judged here.
 *
 * ## Intake — which doors reach this rule at all
 *
 * `FieldSchema` is strict, and its `FIELD_KEY_GUIDANCE` rows for these three
 * keys make the parse refusal name the child-object route. So on every door
 * that PARSES first this rule is unreachable by construction — the object
 * never arrives. Measured on the source tree this rule shipped against:
 *
 * | door                                                         | reaches the rule?       |
 * |--------------------------------------------------------------|-------------------------|
 * | `defineStack(x)` (strict default), hence `os validate` /     | no — refused at load    |
 * |   `os build` / `os lint` on such a config                    |                         |
 * | `saveMetaItem` (Studio / REST `/meta` / MCP)                 | no — 422 at the parse   |
 * | **`os lint` on a RAW object-literal config** (never parses)  | **yes — fires**         |
 * | **`defineStack(x, { strict: false })`** (keeps the key)      | **yes — fires**         |
 * | **the metadata-generation rubric** (`scoreMetadata`), beside | **yes — fires**         |
 * |   its own schema verdict                                     |                         |
 * | **`lintDataModel` called directly with an unparsed stack**   | **yes — fires**         |
 *
 * It is not a second opinion on the parse: it exists so the unparsed doors
 * name the same route instead of letting the key ride to `os build`. A
 * consumer crediting it as coverage on a `defineStack`-authored app is
 * crediting the wrong gate — there the credit belongs to the schema.
 */
export const FIELD_EMBEDDED_SUB_FIELDS = 'field/embedded-sub-fields';

/** The two embedded-JSON field types R14 judges. */
const EMBEDDED_JSON_FIELD_TYPES = new Set(['composite', 'repeater']);

/**
 * The keys an author writes when they expect a typed list on R14's types — the
 * three the ruling names, the same three `FIELD_KEY_GUIDANCE` answers.
 */
const SUB_FIELD_KEYS = ['fields', 'subFields', 'columns'] as const;

/**
 * [#22161] The consequence every `controlled_by_parent` arm of R2 ends with —
 * one wording, so the three shapes cannot drift. Why such a record is
 * readable by nobody, and why `readonly` / `system` skip the required check,
 * is the `relationship/master-detail-required` explanation (`os explain`).
 */
const CBP_ORPHAN_CONSEQUENCE =
  'a controlled_by_parent detail saved without its master is readable by nobody';

/**
 * R2's `error` tier — a `master_detail` reference on a
 * `sharingModel: 'controlled_by_parent'` object in one of the three shapes that
 * leave the security gate as the only thing refusing a detail record saved
 * without its master:
 *
 *   1. `required` absent (or `false`);
 *   2. `required: true` + `readonly: true`;
 *   3. `required: true` + `system: true`.
 *
 * ⚠️ Amended by ruling A of #30905 (ADR-0055 §1 as amended): the object's
 * ONLY `master_detail`, declared `required: false`, is its optional master — a
 * detail row may name none, and such a row is read by its owner and by View
 * All on the detail — so that spelling passes, and only `readonly` / `system`
 * on it is reported (the parse refuses it too, shape `master-not-writable`).
 * Shape 1 now reads: `required` absent (or not a boolean) on any
 * `master_detail`, or `false` on one beside another `master_detail`. On the
 * sole `master_detail` an absent `required` is reported with both honest
 * spellings, because the parse cannot see the omission (it reads the parsed
 * `false`, so it admits the optional master) while `ObjectSchema.create()`
 * forces it to `true`: one source, two meanings, until the author writes one.
 * The fix stays `required: true`, the reading the builder already gives it.
 * This rule sees the omission on every stack `os lint` loads: an unparsed one
 * still lacks the key, and on one a strict `defineStack` parsed (the default
 * door, where the field arrives as `false`) the producer RECORDED it on the
 * field — `masterDetailRequiredOmitted` (`@objectstack/spec/data`) is that
 * record's reader (#33940). A field that lost the record (a copy) reads as the
 * explicit `false`, the optional master: the pre-record reading.
 *
 * Why these three. A `controlled_by_parent` detail derives ALL of its record
 * access from the master its `master_detail` reference names (ADR-0055: such an
 * object "must declare exactly one required `master_detail` field"). Record
 * validation (`validateRecord`, `@objectstack/objectql`) never checks a field
 * that is not `required`, and skips `readonly` / `system` fields before its
 * required check is reached — so on all three shapes an insert that omits the
 * master FK is refused by `assertControlledByParentWrite` (plugin-security) and
 * by nothing else. A record that lands without its master anyway is readable by
 * nobody: the derived read filter `masterFK IN (accessible master ids)` never
 * matches null, and every later by-id write is refused.
 *
 * Why `error` here and `warning` elsewhere. This is the criterion
 * `validate-security-posture.ts` states at its head — an `error` rule mirrors a
 * hard runtime enforcement point and moves the failure from runtime-deny to an
 * author-time fix. Under `controlled_by_parent` the security gate's refusal
 * stands behind every one of these shapes; outside it nothing at runtime refuses
 * a non-required `master_detail`, so there it stays a likely-wrong choice at
 * `warning`, unchanged. Maintainer ruling of 2026-08-16, Direction 1, scheduled
 * for the v18 boundary — the card that carries it verbatim is #9139 (the thread
 * the ruling was recorded on no longer resolves on the board); the runtime half
 * of that ruling is untouched
 * (the security gate's fallbacks stay, so metadata already at rest keeps
 * loading and is still guarded).
 *
 * Scope — EVERY `master_detail` field of a `controlled_by_parent` object, not
 * only the one the runtime resolves as the master: that is the scope the
 * builder half of the same ruling already enforces (`ObjectSchema.create()`
 * forces `required: true` on every `master_detail` reference under
 * `controlled_by_parent` and refuses an explicit `required: false` —
 * `forceCbpMasterDetailRequired` in `packages/spec/src/data/object.zod.ts`).
 * The spec parse refuses, at every door that parses, every shape that leaves
 * the object without exactly one writable required master (`ObjectSchema`'s
 * `controlledByParentMasterRefusal`: a missing `required` since ruling B,
 * `readonly` / `system` on the one master since #25092, ruling 6328204856
 * route A, shape `master-not-writable`). What only this rule reports is a
 * shape on a second, non-required `master_detail` beside the master.
 *
 * ⚠ Reach: `lintDataModel` is `os lint`'s sweep and the metadata-generation
 * rubric (`score.ts`), and nothing else — it is not an `AUTHORING_RULES` entry
 * (`authoring-rule-wiring.test.ts` → `DIRECT_CALL_RATCHET`), so `os build`,
 * `os validate` and the metadata save door do not run it; they meet the spec
 * parse's refusal above instead. The `error` moves `os lint`'s exit code and
 * the rubric's `valid`, not a publish verdict.
 *
 * One finding per field, located at the first defect it names; the `fix`
 * names every edit the field needs.
 *
 * ⛔ Keep this above the first `export function`: `authoring-rule-wiring.test.ts`
 * reads an exported rule's body as the source text up to the next `export`, so
 * an `error`-emitting helper placed below one of the three registered advisory
 * rules above `lintDataModel` is read as that rule emitting `error`.
 */
function cbpMasterReferenceFinding(
  objectName: string,
  fieldName: string,
  fieldPath: string,
  parent: string,
  def: any,
  masterDetailCount: number,
): LintIssue | undefined {
  // [ADR-0055 §1 as amended · #30905 ruling A] The object's ONLY
  // `master_detail`, declared `required: false`, is its optional master — the
  // spelling passes. Beside another `master_detail` an explicit `false` is
  // judged as before; an omitted `required` is reported on every field.
  // [#33940] On a stack `defineStack` parsed, an omitted `required` arrives as
  // the parsed `false`; the producer's record of the omission
  // (`masterDetailRequiredOmitted`) is what tells the two apart, so the
  // omitted spelling is reported on the default strict door too.
  const soleMasterDetail = masterDetailCount === 1;
  const optionalMaster = soleMasterDetail && def.required === false && !masterDetailRequiredOmitted(def);
  const missingRequired = def.required !== true && !optionalMaster;
  // On the sole `master_detail`, an omitted (or non-boolean) `required` has
  // two honest spellings; elsewhere only `required: true` is one.
  const eitherSpelling = missingRequired && soleMasterDetail;
  const flags = (['readonly', 'system'] as const).filter((flag) => def[flag] === true);
  if (!missingRequired && flags.length === 0) return undefined;

  const subject = `master_detail "${objectName}.${fieldName}" → ${parent}`;
  // [#22161] One verdict per shape, ending in the one shared consequence; the
  // derivation (why the record is unreadable, why the flags skip the check)
  // is `os explain` text. [#30905] The sole master_detail's omitted
  // `required` names its two spellings instead: the consequence is the
  // required one's only, and which one is meant is the author's to write.
  const message = eitherSpelling
    ? flags.length === 0
      ? `${subject} declares no required: write true (every detail names its master) or false (an optional master)`
      : `${subject} declares no required and is marked ${flags.join(' or ')}: write required: true or false, ` +
        'and drop the flag'
    : missingRequired
    ? flags.length === 0
      ? `${subject} must be required: ${CBP_ORPHAN_CONSEQUENCE}`
      : `${subject} must be required and not marked ${flags.join(' or ')}: ${CBP_ORPHAN_CONSEQUENCE}`
    : optionalMaster
      ? `${subject} is the optional master and is marked ${flags.join(' and ')}, which no detail ` +
        'write supplies: the master reference must be writable'
      : `${subject} is marked ${flags.join(' and ')}, which skips its required check: ` +
        CBP_ORPHAN_CONSEQUENCE;

  return {
    severity: 'error',
    rule: RELATIONSHIP_MASTER_DETAIL_REQUIRED,
    message,
    path: `${fieldPath}.${missingRequired ? 'required' : flags[0]}`,
    fix: [
      ...(missingRequired ? ['required: true'] : []),
      ...flags.map((flag) => `drop ${flag}: true`),
    ].join(', '),
  };
}

// ─── Uniqueness declarations (ADR-0120) ─────────────────────────────

export const UNIQUE_DOUBLE_DECLARATION = 'unique/double-declaration';
export const UNIQUE_UNSCOPED_DECLARED_INDEX = 'unique/unscoped-declared-index';
export const UNIQUE_LEGACY_ORGANIZATION_COMPOSITE = 'unique/legacy-organization-composite';
export const UNIQUE_COMPANY_WITHOUT_COMPANY = 'unique/company-without-company';

/**
 * The organization column, as an AUTHOR would have spelled it.
 *
 * `organization_id` is kernel-injected at registration, not authored — which is
 * exactly why an author who typed it into an index's `fields` was hand-writing
 * the per-organization composite the vocabulary now has a word for (ADR-0120
 * S6). An object may declare a different column via `tenancy.tenantField`; that
 * spelling is honored here for the same reason.
 */
function authoredTenantColumn(obj: any): string {
  const declared = obj?.tenancy?.tenantField;
  return typeof declared === 'string' && declared.trim() ? declared.trim() : 'organization_id';
}

/** The boundaries a declaration can ask for, the widest holder set first. */
type UniqueBoundary = 'global' | 'organization' | 'company';
const BOUNDARIES: readonly UniqueBoundary[] = ['global', 'organization', 'company'];

/** How each boundary is said in a finding. */
const BOUNDARY_WORD: Record<UniqueBoundary, string> = {
  global: 'installation-wide',
  organization: 'per-organization',
  company: 'per-company',
};

/**
 * Which boundary does a FIELD-level `unique` ask for? Bare `true` is the
 * positional synonym of `'organization'` (#3696, ADR-0120 D1 — valid
 * indefinitely).
 */
function fieldUniqueScope(u: unknown): UniqueBoundary {
  return u === 'global' || u === 'company' ? u : 'organization';
}

/**
 * Which boundary does a DECLARED-index `unique` ask for? `'organization'` asks
 * for the NULL-safe organization key part to be prepended at registration
 * (ADR-0120 D1/D3), `'company'` for the record's company beside it; `'global'`
 * is the verbatim column list. Bare `true` — the
 * positional spelling of `'global'`, refused since protocol 18 (#5082) — still
 * reads as `'global'` here, because this rule also runs over the unparsed
 * stack `os lint` sees, where R11 reports the spelling itself.
 */
function indexUniqueScope(u: unknown): UniqueBoundary {
  return u === 'organization' || u === 'company' ? u : 'global';
}

/**
 * (ADR-0120, the note of 2026-12-27 under D1) `unique: 'company'` on an
 * object whose records the platform writes no company on, so no key can compare
 * by it. The judgment and the sentence are the spec's
 * (`companyUniqueWithoutCompany`), which the object's parse and `defineStack`
 * refuse by; this rule says it under `os lint`, which parses nothing.
 *
 * An extension's declaration is judged against the object it extends, where the
 * stack holds that object. Where it does not, the registry judges it when it
 * merges the extension, builds nothing for it and names it.
 */
export function lintCompanyUniqueScope(
  objects: any[],
  extensions: ReadonlyArray<{ target: any; path: string; body: any }> = [],
): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  const report = (object: any, declaring: any, at: string, subject?: string): void => {
    for (const { path, verdict, remedy } of companyUniqueWithoutCompany(object, declaring, subject)) {
      const [surface, key] = path;
      const index = surface === 'indexes' ? declaring.indexes[key as number] : undefined;
      issues.push({
        severity: 'error',
        rule: UNIQUE_COMPANY_WITHOUT_COMPANY,
        where: index === undefined
          ? fieldWhere(object, String(key))
          : indexWhere(object, index, key as number, Array.isArray(index?.fields) ? index.fields.map(String) : []),
        message: verdict,
        path: `${at}.${surface}${surface === 'fields' ? `.${String(key)}` : `[${String(key)}]`}.unique`,
        fix: remedy,
      });
    }
  };
  (Array.isArray(objects) ? objects : []).forEach((obj, i) => {
    if (obj?.name) report(obj, obj, `objects[${i}]`);
  });
  for (const { target, path, body } of extensions) {
    report(target, body, path, `The extension of object \`${String(target?.name)}\``);
  }
  return issues;
}

/**
 * R11 (ADR-0120 D5a) — a declared index carries bare `unique: true`: the one
 * spelling whose scope is unstated.
 *
 * Positional intent is the #4986 trap: an author writes
 * `indexes: [{ fields: ['name'], unique: true }]` on an organization-scoped
 * object, intends "unique per organization", and silently gets
 * installation-wide. This rule fires on the SPELLING alone — deliberately no
 * tenancy or posture inference (`organization_id` is kernel-injected at
 * registration, not authored, so an authoring-time guess would be wrong half
 * the time; that dead end is documented on #4698). Both replacement words are
 * checkable at authoring time, which is what makes this the first gate in the
 * #4986 saga that can actually run here.
 *
 * Protocol 18 (#5082, ADR-0120 D7): an ERROR. 17.x warned; the spelling is
 * now refused, and this rule is one of its two refusal channels. The other is
 * the schema itself — `IndexSchema.unique` refuses bare `true` with the same
 * prescription, at every door that parses (`os validate` / `os build`,
 * `ObjectSchema.create`, the runtime save door). This rule is what refuses it
 * where nothing parses: `os lint` is the cheap pre-flight and runs every rule
 * over the NORMALIZED, unparsed stack.
 *
 * Concrete harm: #8323 measured the cross-tenant 409-vs-201 oracle end to end.
 *
 * Wiring: one AUTHORING_RULES entry on all three commands (a gating rule must
 * run on all three). `lintDataModel` no longer calls it — the registry entry
 * is what reports it under `os lint`, so each command reports each finding
 * exactly once.
 */
export function lintUnscopedDeclaredIndexes(objects: any[]): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  if (!Array.isArray(objects) || objects.length === 0) return issues;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj?.name) continue;
    const declaredIndexes = Array.isArray(obj.indexes) ? obj.indexes : [];
    for (let j = 0; j < declaredIndexes.length; j++) {
      const idx = declaredIndexes[j];
      if (idx?.unique !== true) continue; // fires on the bare spelling only
      const colList: string[] = Array.isArray(idx?.fields)
        ? idx.fields.filter((f: unknown) => typeof f === 'string')
        : [];
      const cols = colList.join(', ');
      const indexLabel = typeof idx?.name === 'string' && idx.name.trim() ? ` '${idx.name.trim()}'` : '';
      issues.push({
        severity: 'error',
        rule: UNIQUE_UNSCOPED_DECLARED_INDEX,
        where: indexWhere(obj, idx, j, colList),
        // [#22161] One verdict; the two refusal channels and the stored-row
        // conversion are `os explain` text.
        message:
          `"${obj.name}" index${indexLabel} [${cols}] has bare \`unique: true\`, an unstated scope protocol 18 ` +
          `refuses (ADR-0120): it built the index installation-wide`,
        path: `objects[${i}].indexes[${j}]`,
        // [#22161] One remedy line. What `'organization'` makes the driver
        // build, and the `os migrate meta` route for existing sources (the
        // house sentence), are `os explain` text.
        fix:
          "State the scope: `unique: 'global'` (installation-wide — the exact index bare `true` built) or " +
          "`unique: 'organization'` (one holder per organization).",
      });
    }
  }
  return issues;
}

/**
 * R10 (ADR-0120 D5b) — the same single column carries BOTH a field-level
 * `unique` and a declared single-column unique index (#3991), judged in the
 * scope vocabulary. Each side states (or positionally implies) a boundary —
 * field: `true`/`'organization'` = per-organization, `'global'` =
 * installation-wide; declared index: `'global'` (or bare `true`, its
 * deprecated spelling) = installation-wide, `'organization'` =
 * per-organization; `'company'` = per-company on both. Two cases:
 *
 *   - Different scopes: CONTRADICTION. The wider index is physically stricter
 *     and wins; the narrower constraint can never be tripped. One declared
 *     intent is silently dead.
 *   - Same scope: REDUNDANCY — the same index declared twice.
 *
 * Tenancy is deliberately NOT inferred here — the cases are judged from
 * the two spellings alone, which is exactly what the vocabulary buys
 * (pre-ADR-0120, the contradiction quadrant could only be described
 * conditionally on unknowable tenancy).
 *
 * A composite declared index (`['organization_id', 'email']`) stays exempt:
 * it is the legacy hand-written organization spelling and agrees with the
 * field-level default (its `'organization'` respelling nudge is ADR-0120 D5c,
 * a separate wave).
 *
 * Advisory. The resulting stack is well-defined — the cost is an intent that
 * never takes effect, not a broken artifact — so this never fails a build.
 */
export function lintUniqueDeclarations(objects: any[]): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  if (!Array.isArray(objects) || objects.length === 0) return issues;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj?.name) continue;
    const declaredIndexes = Array.isArray(obj.indexes) ? obj.indexes : [];
    if (declaredIndexes.length === 0) continue;

    // Columns covered by a declared SINGLE-column unique index. A composite
    // (`['organization_id', 'email']`) is the legacy hand-written organization
    // spelling — it agrees with the field-level default rather than fighting it.
    const singleColumnUniqueIndexes = new Map<string, any>();
    for (const idx of declaredIndexes) {
      if (!isUniqueDeclared(idx?.unique)) continue;
      const cols = Array.isArray(idx?.fields) ? idx.fields.filter((f: unknown) => typeof f === 'string') : [];
      if (cols.length !== 1) continue;
      if (!singleColumnUniqueIndexes.has(cols[0])) singleColumnUniqueIndexes.set(cols[0], idx);
    }
    if (singleColumnUniqueIndexes.size === 0) continue;

    for (const { name, def } of fieldEntries(obj.fields)) {
      if (!isUniqueDeclared(def?.unique)) continue;
      const idx = singleColumnUniqueIndexes.get(name);
      if (!idx) continue;

      const fScope = fieldUniqueScope(def.unique);
      const iScope = indexUniqueScope(idx.unique);
      const indexLabel = typeof idx?.name === 'string' && idx.name.trim() ? ` '${idx.name.trim()}'` : '';
      const fieldSpelling = `\`unique: ${typeof def.unique === 'string' ? `'${def.unique}'` : def.unique}\``;
      const indexSpelling = `\`unique: ${typeof idx.unique === 'string' ? `'${idx.unique}'` : idx.unique}\``;

      // [#22161] One verdict per case; the scope matrix itself is
      // `os explain` text.
      let message: string;
      let fix: string;
      if (fScope === iScope) {
        // Same scope on both sides — the same index declared twice.
        const boundary = BOUNDARY_WORD[fScope];
        message =
          `"${obj.name}.${name}" field ${fieldSpelling} and index${indexLabel} ${indexSpelling} both ask ` +
          `for ${boundary} uniqueness: the same index declared twice`;
        fix =
          `Keep ONE spelling of ${boundary} uniqueness: \`unique: '${fScope}'\` on '${name}'` +
          `${fScope === 'global' ? '' : ' (preferred)'}, or the declared index — not both.`;
      } else {
        // Different scopes — the wider side is physically stricter and wins;
        // the narrower intent is dead on arrival.
        const [wider, narrower] = BOUNDARIES.filter((b) => b === fScope || b === iScope) as [UniqueBoundary, UniqueBoundary];
        message =
          `"${obj.name}.${name}" field ${fieldSpelling} and index${indexLabel} ${indexSpelling} CONTRADICT: ` +
          `the ${BOUNDARY_WORD[wider]} one wins, so the ${BOUNDARY_WORD[narrower]} intent is silently dead`;
        // [#22161] One remedy line; where each spelling may live is
        // `os explain` text.
        fix =
          `Pick ONE scope and say it once: keep \`unique: '${wider}'\` and drop the ${BOUNDARY_WORD[narrower]} side, or set ` +
          `\`unique: '${narrower}'\` and drop the ${BOUNDARY_WORD[wider]} one.`;
      }

      issues.push({
        severity: 'warning',
        rule: UNIQUE_DOUBLE_DECLARATION,
        // More specific than `path` on purpose: this rule's finding is about ONE
        // column, but its `path` has always been the whole object (`objects[i]`)
        // because the defect straddles `fields.<name>.unique` and an entry of
        // `indexes`. `where` can name the column without picking one of the two.
        where: fieldWhere(obj, name),
        message,
        path: `objects[${i}]`,
        fix,
      });
    }
  }
  return issues;
}

/**
 * R12 (ADR-0120 D5c) — a declared unique index whose column list CONTAINS the
 * organization column: the hand-written per-organization composite (S6),
 * predating the vocabulary that can now say so.
 *
 * Why this is worth a nudge rather than left alone. The legacy spelling
 * `{ fields: ['organization_id', 'name'], unique: 'global' }` (bare `true`
 * before protocol 18 — the conversion respells it, zero drift) says "per
 * organization" to a reader and materializes as a plain composite — and SQL
 * UNIQUE is NULL-distinct, so on every row where the organization column is
 * NULL it enforces **nothing** (#5030, measured). A 17.x single-organization
 * deployment wrote *every* row that way; since ADR-0131 D9 a new row carries its
 * organization wherever the organization object is registered, so there the gap
 * now admits that residue (a composition that registers no organization object
 * still writes NULL-organization rows). The `'organization'`
 * respelling is what closes the hole: the driver makes the LISTED organization
 * column NULL-safe in place (`COALESCE(organization_id, '__global__')`), so the
 * NULL rows become one bucket that is unique among themselves.
 *
 * **Advisory, and deliberately no auto-fix.** ADR-0120 D5c is explicit that the
 * legacy spelling stays valid and unmigrated forever if untouched — zero forced
 * drift. Opting in is a real physical tightening that goes through the D4
 * ceremony (a `recreate_index` gated by the duplicate pre-flight probe), because
 * the rows the void constraint admitted may still be there. Fixing this on the
 * author's behalf would schedule that migration without asking.
 *
 * Not fired for `unique: 'organization'` — that IS the respelling — nor for
 * `'company'`, whose listed organization column is keyed as there, nor for a
 * unique declared on the organization column ALONE, which is not a composite and
 * has no per-organization reading to recover.
 */
export function lintLegacyOrganizationComposites(objects: any[]): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  if (!Array.isArray(objects) || objects.length === 0) return issues;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj?.name) continue;
    const tenantColumn = authoredTenantColumn(obj);
    const declaredIndexes = Array.isArray(obj.indexes) ? obj.indexes : [];

    for (let j = 0; j < declaredIndexes.length; j++) {
      const idx = declaredIndexes[j];
      // Already the target spelling, or not a unique at all.
      if (!isUniqueDeclared(idx?.unique) || idx.unique === 'organization' || idx.unique === 'company') continue;
      const cols = Array.isArray(idx?.fields)
        ? idx.fields.filter((f: unknown) => typeof f === 'string')
        : [];
      if (cols.length < 2) continue; // a lone organization column is not a composite
      if (!cols.includes(tenantColumn)) continue;

      const indexLabel = typeof idx?.name === 'string' && idx.name.trim() ? ` '${idx.name.trim()}'` : '';
      issues.push({
        severity: 'warning',
        rule: UNIQUE_LEGACY_ORGANIZATION_COMPOSITE,
        where: indexWhere(obj, idx, j, cols),
        // [#22161] One verdict; what the composite is, and what the
        // respelling costs, is `os explain` text.
        message:
          `"${obj.name}" index${indexLabel} [${cols.join(', ')}] lists the organization column, and SQL ` +
          `UNIQUE is NULL-distinct: on every row whose '${tenantColumn}' is NULL it enforces nothing`,
        path: `objects[${i}].indexes[${j}]`,
        // [#22161] One remedy line; what the respelling builds, what the
        // probe reports and why leaving it is valid are `os explain` text.
        fix:
          "Respell it `unique: 'organization'` and keep `fields` exactly as they are; opting in is a " +
          '`recreate_index` gated by the duplicate pre-flight probe (ADR-0120 D4).',
      });
    }
  }
  return issues;
}

// ─── R13 — the roll-up's aggregand and child object ─────────────────

/**
 * What `sum` / `avg` do to a child field, in the refusal's words. `min` / `max`
 * have their own arm and words below; `count` reads no value.
 */
const SUMMARY_TABLE_FUNCTION_VERB: Readonly<Record<'sum' | 'avg', string>> = {
  sum: 'sum',
  avg: 'average',
};

/** `a, b or c` — the aggregate × field-type table's accepted types for `fn`, in the table's order. */
function acceptedChildTypesOf(fn: AggregationFunction): string {
  const row: readonly string[] = AGGREGATE_FIELD_TYPE_COMPATIBILITY[fn];
  return row.length > 1 ? `${row.slice(0, -1).join(', ')} or ${row[row.length - 1]}` : row.join('');
}

/**
 * R13 — a roll-up must aggregate a child field the platform can store or
 * compute into the summary column.
 *
 * `FieldSchema.summaryOperations` is `{ object, function, field }` with each a
 * bare string, and the object parse cannot see another object's fields, so
 * nothing between the author and the first recompute correlated the three. Two
 * questions are asked of a resolved child field, one per function family.
 *
 * ## `min` / `max` — does the ANSWER fit the column?
 *
 * `aggregateSummaryValue` (objectql) returns the driver's answer verbatim — only
 * an empty-set fallback stands between the backend and the stored value. So an
 * ordinary "latest shipment" roll-up, `max` over a `datetime` child field,
 * computes an INSTANT into a field whose value contract says finite number.
 * Refused unless the child field is numeric or boolean
 * (`summaryRollupAnswerFitsColumn`). ⛔ Not the aggregate table: that table
 * ACCEPTS `min` / `max` over the temporal class, because there the answer is
 * returned to a caller rather than stored.
 *
 * ## `sum` / `avg` — does the ENGINE aggregate the pair at all?
 *
 * A roll-up's recompute is an `engine.aggregate` call, and the engine's
 * aggregate door (`aggregate-field-type-door.ts`) refuses every pair the
 * aggregate × field-type table refuses — `sum` over a `text`, `select`, `date`,
 * `formula` or `percent` field among them — with `INVALID_FIELD` before any
 * driver is asked. On a roll-up that refusal arrives AFTER the child write has
 * committed, on every create, update and delete of the child, for as long as
 * the summary is published. So this arm asks the table itself
 * (`isAggregateCompatibleWithFieldType`, the predicate the engine's door
 * calls): one account of the pair, so the authoring door refuses exactly what
 * every recompute would. The answer of a pair the table accepts is a number,
 * which the column stores.
 *
 * ## The child object — not judged here
 *
 * A `summaryOperations.object` naming no object the walk holds is SILENCE in
 * THIS rule, at every door: on the CLI the child may be a dependency package's
 * object, and the unmanaged install (`install-local --unmanaged`, #28661) saves
 * a package's items one active save at a time, so a parent's roll-up is
 * written before the child it reads exists (`crm_opportunity.line_total` before
 * `crm_opportunity_line_item`). The publish door refuses a child that is
 * neither published nor written by the same publish or install, through
 * `validateObjectReferences` (#46730).
 *
 * ## The child's reference back to the parent — judged once the child resolves
 *
 * A child the walk DOES hold is asked one more question first
 * ({@link ROLLUP_CHILD_WITHOUT_PARENT_REFERENCE}): does the roll-up have a
 * column to match a child row to its parent by? `ObjectQL.buildSummaryIndex`
 * (`engine-summaries-and-expansion.ts`) takes `summaryOperations.relationshipField`
 * when it is written, and otherwise the first authored `lookup` / `master_detail`
 * field of the child whose `reference` names the parent, then, for a roll-up on
 * Users, the first authored `user` field, and last a column the platform adds
 * (`summaryRelationOf` in `@objectstack/spec/data`). With none of them, the index
 * build `continue`s past the summary with nothing logged: it is never seeded
 * and never recomputed, so it reads 0 / null on every parent while every child
 * write reports success. Refused at `error`, mirroring that scan exactly — the
 * same two types, the same comparison, the child's injected columns included
 * (an `owner_id` / `created_by` back to `sys_user` is a real foreign key there)
 * and its fields as served (an object extension may add the foreign key). A
 * written `relationshipField` naming no field the child has is the same
 * defect by another road: the summary is indexed, but no child row yields a
 * parent id, so it is never recomputed and reads the same. One naming a field
 * that exists is not second-guessed (a text column holding the parent id
 * matches by equality all the same).
 *
 * A roll-up left with only the platform's column is computed, through a link
 * the author never wrote: on Users, the records a person CREATED. That is
 * {@link ROLLUP_PLATFORM_COLUMN_AS_PARENT_REFERENCE}, a warning, because a count
 * of created records can be what is meant; naming the column says so (#44748).
 *
 * ## Silence, never a guess
 *
 * A child field that resolves to no declaration, or declares no type, is not
 * judged — the aggregate table's own tier: "a consumer that cannot resolve a
 * field's type must NOT call the predicate with a guess". `count` reads no
 * value, so its field is never judged.
 *
 * Wiring: one `AUTHORING_RULES` entry, gating, on all three commands and the
 * runtime publish gate's `object` writes. `lintDataModel` no longer calls it,
 * so `os lint` reports each finding exactly once.
 */
export function lintSummaryRollups(objects: any[]): LocatedLintIssue[] {
  return summaryRollupFindings(objects);
}

/**
 * The rule id the roll-up's relation arm reports under: a summary whose child
 * object holds no `lookup` / `master_detail` field naming the parent, or whose
 * `summaryOperations.relationshipField` names no field of the child (see
 * {@link lintSummaryRollups}, "The child's reference back to the parent").
 */
const ROLLUP_CHILD_WITHOUT_PARENT_REFERENCE = 'rollup/child-without-parent-reference';

/**
 * The rule id for a roll-up that names no `relationshipField` and whose child
 * points at the parent only through a column the platform adds.
 */
const ROLLUP_PLATFORM_COLUMN_AS_PARENT_REFERENCE = 'rollup/platform-column-as-parent-reference';

/**
 * {@link lintSummaryRollups}, with the child's fields AS SERVED when the
 * caller holds them: `servedFieldsOf(child)` answers the child's fields with
 * every object extension folded in (the registry's merge), or `undefined` to
 * read the declaration. Only the relation arm reads it; the aggregand arms
 * keep judging the declared child field, as they always did.
 */
export function summaryRollupFindings(
  objects: any[],
  servedFieldsOf?: (childName: string) => readonly { name: string; def: any }[] | undefined,
): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  if (!Array.isArray(objects) || objects.length === 0) return issues;

  const objectsByName: Record<string, any> = {};
  for (const o of objects) {
    if (o?.name && !(o.name in objectsByName)) objectsByName[o.name] = o;
  }

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj?.name) continue;
    for (const { name: fieldName, def } of fieldEntries(obj.fields)) {
      if (def?.type !== 'summary') continue;
      const ops = def.summaryOperations;
      const fn: unknown = ops?.function;
      const childName: unknown = ops?.object;
      if (typeof childName !== 'string' || childName === '') continue;
      const fieldPath = `objects[${i}].fields.${fieldName}`;
      const child = objectsByName[childName];

      // Not judged — see the docblock's "The child object" section.
      if (!child) continue;

      // The relation arm — see the docblock's "The child's reference back"
      // section. It reports beside the aggregand arms, not instead of them:
      // each is a fix of its own.
      const childFields = servedFieldsOf?.(childName) ?? fieldEntries(child.fields);
      const injected = injectedColumnDefsFor(child);
      const relationshipField: unknown = ops?.relationshipField;
      if (typeof relationshipField === 'string' && relationshipField !== '') {
        const known =
          relationshipField === 'id' ||
          childFields.some((f) => f.name === relationshipField) ||
          injected.has(relationshipField);
        if (!known) {
          issues.push({
            severity: 'error',
            rule: ROLLUP_CHILD_WITHOUT_PARENT_REFERENCE,
            where: fieldWhere(obj, fieldName),
            message:
              `summary field "${obj.name}.${fieldName}" rolls up ${childName} through ` +
              `relationshipField '${relationshipField}', which is not a field of ${childName}: no child row ` +
              `is matched to its parent, so the summary is never computed`,
            path: `${fieldPath}.summaryOperations.relationshipField`,
            fix:
              `Name the ${childName} field that holds the ${obj.name} id in summaryOperations.relationshipField, ` +
              `or add a lookup or master_detail field to ${childName} with reference: '${obj.name}'.`,
          });
        }
      } else {
        const relation = summaryRelationOf(
          { ...child, fields: Object.fromEntries(childFields.map((f) => [f.name, f.def])) }, obj.name,
        );
        if (relation?.platformColumn) {
          const platformColumn = relation.field;
          issues.push({
            severity: 'warning',
            rule: ROLLUP_PLATFORM_COLUMN_AS_PARENT_REFERENCE,
            where: fieldWhere(obj, fieldName),
            message:
              `summary field "${obj.name}.${fieldName}" rolls up ${childName}, whose only link to ${obj.name} is ` +
              `'${platformColumn}', a column the platform adds: each ${obj.name} totals the ${childName} records whose ` +
              `${platformColumn} is that record`,
            path: `${fieldPath}.summaryOperations`,
            fix:
              `Add a field to ${childName} that points to ${obj.name} and name it in summaryOperations.relationshipField. ` +
              `If '${platformColumn}' is what you mean, name that: relationshipField: '${platformColumn}'.`,
          });
        } else if (relation === undefined) {
          const onUsers = obj.name === SystemObjectName.USER;
          issues.push({
            severity: 'error',
            rule: ROLLUP_CHILD_WITHOUT_PARENT_REFERENCE,
            where: fieldWhere(obj, fieldName),
            // One verdict: why the engine skips it is the docblock's text.
            message:
              `summary field "${obj.name}.${fieldName}" rolls up ${childName}, which has no lookup or ` +
              `master_detail field${onUsers ? ', nor a user field for one person,' : ''} referencing ${obj.name}: the engine finds no child rows of a ${obj.name}, ` +
              `so the summary is never computed and reads 0 or empty`,
            path: `${fieldPath}.summaryOperations.object`,
            fix:
              `Add a field to ${childName} that points back: { type: 'master_detail', reference: '${obj.name}' } ` +
              `(or a lookup${onUsers ? ", or { type: 'user' }" : ''}), or roll up a child object that already references ${obj.name}.`,
          });
        }
      }

      const childFieldName = ops?.field;
      if (typeof childFieldName !== 'string' || childFieldName === '') continue;
      const childType = fieldEntries(child.fields).find((f) => f.name === childFieldName)?.def?.type;
      if (typeof childType !== 'string') continue;

      if (fn === 'min' || fn === 'max') {
        if (summaryRollupAnswerFitsColumn(childType)) continue;
        issues.push({
          severity: 'error',
          rule: ROLLUP_NON_NUMERIC_AGGREGAND,
          where: fieldWhere(obj, fieldName),
          // [#22161] One verdict; the value contract and why the two
          // aggregate tables differ is `os explain` text.
          message:
            `summary field "${obj.name}.${fieldName}" rolls up ` +
            `${fn}(${childName}.${childFieldName}), a ${childType} field: ${fn} answers in the ` +
            `child field's own type, but a summary field stores a finite number`,
          path: `${fieldPath}.summaryOperations.field`,
          // [#22161] One remedy line; why min/max over those answer with a
          // number and `count` reads no value is `os explain` text.
          fix:
            `Aggregate a numeric or boolean child field, or use function: 'count'; a roll-up cannot ` +
            `store a ${childType}, so declare a ${childType} field and maintain it from a flow.`,
        });
      } else if (fn === 'sum' || fn === 'avg') {
        if (isAggregateCompatibleWithFieldType(fn, childType)) continue;
        issues.push({
          severity: 'error',
          rule: ROLLUP_NON_NUMERIC_AGGREGAND,
          where: fieldWhere(obj, fieldName),
          message:
            `summary field "${obj.name}.${fieldName}" rolls up ${fn}(${childName}.${childFieldName}), ` +
            `a ${childType} field the engine does not ${SUMMARY_TABLE_FUNCTION_VERB[fn]}: every recompute is refused`,
          path: `${fieldPath}.summaryOperations.field`,
          fix: `Aggregate a child field of type ${acceptedChildTypesOf(fn)}, or use function: 'count'.`,
        });
      }
    }
  }
  return issues;
}

// ─── Field shapes that save and do not work ─────────────────────────

/** The rule id a `reference` on a type that reads none reports under. */
const FIELD_REFERENCE_ON_NON_REFERENCE_TYPE = 'field/reference-on-non-reference-type';

/** The rule id a count- or total-named relationship field reports under. */
const FIELD_COUNT_NAMED_LOOKUP = 'field/count-named-lookup';

/**
 * Types whose stray `reference` the record page's inline editor never reads:
 * the computed types it hands no editor (`formula`, `autonumber`); the
 * credential and container types it opens no inline editor for at all
 * (`password`, `secret`, `vector`, `composite`, `record`, `repeater`: the
 * detail hosts' inline exclusion, `isInlineExcludedDetailFieldType`); and the
 * types it routes to their own widget before it looks at `reference`
 * (`InlineFieldInput`: a `select` / `multiselect` with options — a `select`
 * parses only with options or a picklist, whose options are served onto the
 * field — `boolean`, the file-backed types, `markdown`, and the multi-line
 * text editor of `textarea`, `html` and `richtext`). On these the key is
 * merely inert. Every other non-reference type (`text`, `number`, `currency`,
 * `percent`, the date types, `json`, …) falls through to the reference branch
 * (`!!field.reference` routes the field to the record picker).
 */
const TYPES_EDITED_WITHOUT_REFERENCE: ReadonlySet<string> = new Set([
  'formula',
  'autonumber',
  'password',
  'secret',
  'vector',
  'composite',
  'record',
  'repeater',
  'select',
  'multiselect',
  'boolean',
  'image',
  'avatar',
  'signature',
  'file',
  'video',
  'audio',
  'markdown',
  'textarea',
  'html',
  'richtext',
]);

/**
 * Non-reference types on which `reference` is still read, so it is not judged
 * there: a `summary`'s `reference` names its child object to the roll-up
 * nudge of this file (R7 reads `summaryOperations.object` first, then it) and
 * to a blueprint builder that derives `summaryOperations` from a bare
 * summary's `reference`. The engine reads `summaryOperations.object`.
 */
const REFERENCE_READ_OFF_TYPE: ReadonlySet<string> = new Set(['summary']);

/** Name tokens that say a field holds a quantity of records, not a link to one. */
const QUANTITY_NAME_TOKENS: ReadonlySet<string> = new Set(['count', 'counts', 'total', 'totals']);

/** The count / total words of `name` (snake_case), one per `_`-separated word that is one. */
function quantityTokensOf(name: string): string[] {
  return name.toLowerCase().split('_').filter((token) => QUANTITY_NAME_TOKENS.has(token));
}

/**
 * Is `name` (snake_case) named like a count or a total of something other than
 * its own `target`? One of its `_`-separated words says so, and that word is
 * not also in the target object's name: a lookup named after the object it
 * links (`own_total` → object `own_total`) says which record it holds, not
 * that it holds a number.
 */
function isQuantityName(name: string, target = ''): boolean {
  const targetTokens = new Set(target.toLowerCase().split('_'));
  return quantityTokensOf(name).some((token) => !targetTokens.has(token));
}

/** One object extension's fields, located, as {@link lintFieldReferenceShapes} reads them. */
export interface FieldShapeExtension {
  /** The object it extends. */
  readonly target: string;
  /** Its config path, e.g. `objectExtensions[0]`. */
  readonly path: string;
  /** Its field records, each carrying `name`. */
  readonly fields: readonly Record<string, unknown>[];
}

/**
 * Two field shapes that parse, publish and then do not do what the name or the
 * key says:
 *
 * - {@link FIELD_REFERENCE_ON_NON_REFERENCE_TYPE} (`error`): `reference` on a
 *   type that points at no record. Only `lookup`, `master_detail`, `user` and
 *   `tree` read it (`REFERENCE_VALUE_TYPES`, the set `referenceTargetOf` — the
 *   one arbiter `$expand` and the expand gate ask — answers for); the parse
 *   judges those four (a missing target, a foreign `user` target, a foreign
 *   `tree` target) and lets the key ride on every other type (`summary` aside,
 *   see {@link REFERENCE_READ_OFF_TYPE}). There the engine
 *   links nothing, and on a text, number or date field the record page's
 *   inline editor still reads it: such a field is edited with the record
 *   picker, which writes a record id into the column (the types the editor
 *   routes elsewhere first or opens no inline editor for, see
 *   {@link TYPES_EDITED_WITHOUT_REFERENCE}, are told only that the key links
 *   nothing). One parse-free rule, so the CLI and the save door refuse it alike.
 * - {@link FIELD_COUNT_NAMED_LOOKUP} (`warning`): a `lookup` / `master_detail`
 *   whose name says it holds a count or a total (`contact_count`,
 *   `total_amount`). A relationship stores the id of ONE record; the author
 *   (often an AI generator) meant a number or a roll-up. Advisory: a field can
 *   be named so on purpose, and nothing at run time refuses it. Silent when the
 *   word is also in the target object's name (`own_total` → `own_total`).
 *
 * Reads the objects' own fields and the fields object extensions add, each
 * located where it is written. Pure and total: a field with no string type is
 * not judged.
 */
export function lintFieldReferenceShapes(
  objects: any[],
  extensions: readonly FieldShapeExtension[] = [],
): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  const judge = (ownerName: string, fieldName: string, def: any, fieldPath: string, where: string) => {
    if (!def || typeof def !== 'object') return;
    const type = def.type;
    if (typeof type !== 'string') return;
    const reference = typeof def.reference === 'string' ? def.reference.trim() : '';
    if (reference !== '' && !REFERENCE_VALUE_TYPES.has(type) && !REFERENCE_READ_OFF_TYPE.has(type)) {
      const editor = TYPES_EDITED_WITHOUT_REFERENCE.has(type)
        ? ''
        : ', and the record page edits it with a record picker that writes a record id into it';
      issues.push({
        severity: 'error',
        rule: FIELD_REFERENCE_ON_NON_REFERENCE_TYPE,
        where,
        message:
          `${type} field "${ownerName}.${fieldName}" declares reference: '${reference}', which only lookup, ` +
          `master_detail, user and tree fields read: it links no record${editor}`,
        path: `${fieldPath}.reference`,
        fix:
          `To link a ${reference} record, make it { type: 'lookup', reference: '${reference}' }; ` +
          `otherwise remove reference.`,
      });
    }
    if ((type === 'lookup' || type === 'master_detail') && isQuantityName(fieldName, reference)) {
      const target = reference !== '' ? reference : 'another object';
      issues.push({
        severity: 'warning',
        rule: FIELD_COUNT_NAMED_LOOKUP,
        where,
        message:
          `${type} field "${ownerName}.${fieldName}" is named like a count or a total, but a ${type} stores ` +
          `the id of one ${target} record, never a number`,
        path: `${fieldPath}.type`,
        fix:
          `For a quantity use type: 'number', or a summary with summaryOperations ` +
          `{ object, function: 'count' | 'sum' } over the child records; if it links one record, rename it ` +
          `to say which.`,
      });
    }
  };

  if (Array.isArray(objects)) {
    objects.forEach((obj, i) => {
      if (!obj?.name) return;
      for (const { name, def } of fieldEntries(obj.fields)) {
        judge(obj.name, name, def, `objects[${i}].fields.${name}`, fieldWhere(obj, name));
      }
    });
  }
  for (const ext of extensions) {
    for (const def of ext.fields) {
      const name = typeof def?.name === 'string' ? def.name : '';
      if (!name) continue;
      judge(ext.target, name, def, `${ext.path}.fields.${name}`, `object extension of "${ext.target}" · field '${name}'`);
    }
  }
  return issues;
}

// ─── Option colours the badge cannot paint ───────────────────────────

/** The rule id an option `color` the option badge renders neutral reports under. */
export const FIELD_OPTION_COLOR_RENDERS_NEUTRAL = 'field/option-color-renders-neutral';

/**
 * The palette families an option badge paints by name, exactly as the badge
 * renderer spells them (`BADGE_COLOR_MAP` in `ui/packages/fields/src/index.tsx`;
 * matched case-sensitively there). This package cannot import the renderer
 * (`@objectstack/lint` depends on `@objectstack/spec` alone and runs at the
 * kernel's save door), so the list is spelled here: a family added to that map
 * is added here in the same change, or this rule warns on a colour that paints.
 */
export const OPTION_COLOR_FAMILIES: readonly string[] = Object.freeze([
  'gray', 'red', 'orange', 'yellow', 'green', 'blue', 'indigo', 'purple', 'pink',
]);

const OPTION_COLOR_FAMILY_SET: ReadonlySet<string> = new Set(OPTION_COLOR_FAMILIES);

/** The hex the badge paints: `#` first, then 3 or 6 hex digits (trailing space tolerated, as the renderer trims). */
const BADGE_HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Does the option badge paint this declared colour (a family name, or a `#rgb` / `#rrggbb` hex)? */
export function isBadgePaintableOptionColor(color: string): boolean {
  return OPTION_COLOR_FAMILY_SET.has(color) || (color.charAt(0) === '#' && BADGE_HEX_RE.test(color.trim()));
}

/** The fix line for one unpainted colour: the nearest spelling the author meant, when the value says it. */
function optionColorFix(color: string): string {
  const trimmed = color.trim();
  const lower = trimmed.toLowerCase();
  const families = OPTION_COLOR_FAMILIES.join(', ');
  if (OPTION_COLOR_FAMILY_SET.has(lower)) return `Write the family in lowercase: color: '${lower}'.`;
  if (/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
    return `Write the hex with a leading #: color: '#${trimmed.replace(/^#/, '')}'.`;
  }
  if (/^#[0-9a-f]{8}$/i.test(trimmed)) {
    return `Drop the alpha digits: color: '${trimmed.slice(0, 7)}' (the badge paints #rgb and #rrggbb only).`;
  }
  return `Declare one of the families (${families}) or a #rgb / #rrggbb hex; remove color for a neutral badge.`;
}

/** One picklist (or picklist extension) as {@link lintOptionColors} reads it. */
export interface OptionColorPicklist {
  /** The picklist it declares or extends. */
  readonly name: string;
  /** Its config path, e.g. `picklists[0]` or `picklistExtensions[1]`. */
  readonly path: string;
  /** Human-readable location, e.g. `picklist "deal_stage"`. */
  readonly where: string;
  /** Its declared options. */
  readonly options: unknown;
}

/**
 * A select option `color` the option badge renders neutral
 * ({@link FIELD_OPTION_COLOR_RENDERS_NEUTRAL}, `warning`).
 *
 * An option is coloured if and only if its author declared a colour, and no
 * colour is derived from its value (the ruling on objectstack#36882, option
 * A). The badge paints a declared colour only when it is one of
 * {@link OPTION_COLOR_FAMILIES} or a `#rgb` / `#rrggbb` hex; anything else —
 * `teal`, `amber`, `Red`, `rgb(…)`, `#rrggbbaa` — reaches the renderer and
 * paints the same neutral grey as an option with no colour, with no signal.
 * This rule is that signal, at save. It never refuses: `SelectOption.color`
 * stays a free string, and other surfaces (charts, gantt) hand the string to
 * the browser as a CSS colour. `os explain field/option-color-renders-neutral`
 * gives the per-surface reading.
 *
 * Reads the inline options of the objects' fields, of the fields object
 * extensions add, and of picklists and picklist extensions, each located where
 * it is written. An empty or blank `color` declares nothing and is not judged.
 */
export function lintOptionColors(
  objects: any[],
  extensions: readonly FieldShapeExtension[] = [],
  picklists: readonly OptionColorPicklist[] = [],
): LocatedLintIssue[] {
  const issues: LocatedLintIssue[] = [];
  const judge = (options: unknown, owner: string, optionsPath: string, where: string) => {
    if (!Array.isArray(options)) return;
    options.forEach((opt: any, j: number) => {
      if (!opt || typeof opt !== 'object') return;
      const color = opt.color;
      if (typeof color !== 'string' || color.trim() === '' || isBadgePaintableOptionColor(color)) return;
      const value = typeof opt.value === 'string' || typeof opt.value === 'number' ? String(opt.value) : `#${j}`;
      issues.push({
        severity: 'warning',
        rule: FIELD_OPTION_COLOR_RENDERS_NEUTRAL,
        where: `${where} · option '${value}'`,
        message:
          `${owner} option '${value}' declares color: '${color}', which the option badge does not paint: ` +
          'it renders neutral grey, the same as an option with no colour',
        path: `${optionsPath}[${j}].color`,
        fix: optionColorFix(color),
      });
    });
  };

  if (Array.isArray(objects)) {
    objects.forEach((obj, i) => {
      if (!obj?.name) return;
      for (const { name, def } of fieldEntries(obj.fields)) {
        if (!def || typeof def !== 'object') continue;
        judge(def.options, `field "${obj.name}.${name}"`, `objects[${i}].fields.${name}.options`, fieldWhere(obj, name));
      }
    });
  }
  for (const ext of extensions) {
    for (const def of ext.fields) {
      const name = typeof def?.name === 'string' ? def.name : '';
      if (!name) continue;
      judge(
        def.options,
        `field "${ext.target}.${name}"`,
        `${ext.path}.fields.${name}.options`,
        `object extension of "${ext.target}" · field '${name}'`,
      );
    }
  }
  for (const list of picklists) {
    judge(list.options, `picklist "${list.name}"`, `${list.path}.options`, list.where);
  }
  return issues;
}

// ─── Rule engine ────────────────────────────────────────────────────

/**
 * Lint the relationship / data-modeling conventions across the full object set.
 * Pure and deterministic — safe to call from both the `lint` command and the
 * metadata-generation scorer.
 */
export function lintDataModel(objects: any[], options: DataModelLintOptions = {}): LintIssue[] {
  // R10/R12 live in their own exported functions so `os validate`/`os build`
  // can run those rules without pulling in the whole best-practice sweep
  // (#3991, ADR-0120 D5b/D5c) — here `os lint` picks both up. R11 is not
  // called here since it became an error at protocol 18 (#5082): a gating
  // rule runs on all three commands through its own registry entry, which is
  // what reports it under `os lint`, exactly once.
  // R13 is not called here either, since it became a gate (`lintSummaryRollups`).
  const issues: LintIssue[] = [
    ...lintUniqueDeclarations(objects),
    ...lintLegacyOrganizationComposites(objects),
  ];
  if (!Array.isArray(objects) || objects.length === 0) return issues;

  // Index: parent object name → child relationships pointing at it.
  const childrenByParent: Record<string, Array<{ child: any; fieldName: string; def: any }>> = {};
  for (const child of objects) {
    if (!child?.name) continue;
    for (const { name: fieldName, def } of fieldEntries(child.fields)) {
      if (!RELATIONSHIP_TYPES.has(def?.type)) continue;
      const parent = refOf(def);
      if (!parent) continue;
      (childrenByParent[parent] ||= []).push({ child, fieldName, def });
    }
  }
  // objectstack#35889 — a child is inlined in its parent's entry form only when
  // one of the PARENT's field groups places it (`fieldGroups[].relatedList`),
  // not by its FK's `inlineEdit`; R5 and R6 read that. [#41714] The groups
  // the parent is SERVED with: its own, those its extensions place, or its
  // `.custom` arrangement.
  const fieldGroupsByObject = servedFieldGroupsByObject(options.stack ?? { objects });
  const formInlines = (childName: string, fieldName: string, def: any, parent: string): boolean =>
    isGroupPlaceableRelationship(def) && fieldGroupsPlaceRelationship(fieldGroupsByObject.get(parent), childName, fieldName);
  // [#41414] The served group of `parent` that places `child.field`, with the
  // config path of its `inlineEdit`: the parent's own group at its index, else
  // the group an extension places (no path of the parent's: the extension's).
  const placingGroupAt = (childName: string, fieldName: string, parent: string): { group: any; path: string } | undefined => {
    const served = fieldGroupsByObject.get(parent);
    if (!Array.isArray(served)) return undefined;
    const group = served.find((g: unknown) => fieldGroupsPlaceRelationship([g], childName, fieldName));
    if (!group) return undefined;
    const p = objects.findIndex((o: any) => o?.name === parent);
    const own = p !== -1 && Array.isArray(objects[p]?.fieldGroups) ? objects[p].fieldGroups.indexOf(group) : -1;
    const key = typeof group.key === 'string' ? group.key : '?';
    return { group, path: own !== -1 ? `objects[${p}].fieldGroups[${own}]` : `objectExtensions(${parent}).fieldGroups(${key})` };
  };

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj?.name) continue;
    const objPath = `objects[${i}]`;
    const fields = fieldEntries(obj.fields);

    // R9 — object should have a derivable display/primary field.
    //
    // `nameField` is ADR-0079's canonical primary-title pointer, so an object
    // that declares one HAS a title face. `titleFormat` is deliberately NOT one:
    // the same ADR retires it (it is a render-only template the server can
    // neither return nor query), `validate-record-title.ts` reports every
    // declaration of it as `title-format-retired` and steers the author to
    // `nameField`, and the shared spec predicate `objectTitleCompleteness`
    // (packages/spec/src/data/display-name.ts) never reads it either.
    //
    // Reading `titleFormat` while ignoring `nameField` made this rule
    // contradict its own package (#6108): an author who followed the platform's
    // own migration advice earned a "records will display as raw IDs"
    // suggestion, while one who kept the retired key did not. The name-like
    // derivation is unchanged.
    //
    // A third limb, `!!obj.primaryField`, was REMOVED here in #6326. That key
    // is declared nowhere in `packages/spec`: measured on 17.0.0-rc.5,
    // `ObjectSchema.safeParse` reports `unrecognized_keys: ['primaryField']`
    // and `ObjectSchema.create()` rejects it outright, so the limb could never
    // be true for an object the spec accepts — a #4984-family dead branch that
    // nonetheless read as a title face here, in `validate-semantic-roles` and
    // in the objectstack-data skill doc. The maintainer ruled remove, not
    // declare: `nameField` is ADR-0079's one canonical title pointer and a
    // second parallel pointer contradicts "one Zod source per metadata type"
    // (Prime Directive #7). Do not reintroduce it as a tolerated alias — a
    // consumer-side `??` for a key the producer rejects is exactly the second
    // de-facto contract Prime Directive #12 bans.
    const hasNameField =
      !!obj.nameField ||
      fields.some((f) => NAME_LIKE_FIELDS.includes(f.name));
    if (fields.length > 0 && !hasNameField) {
      issues.push({
        severity: 'suggestion',
        rule: 'object/missing-name-field',
        message: `Object "${obj.name}" has no nameField and no name-like field — records will display as raw IDs`,
        path: `${objPath}.fields`,
        // [#22161] One remedy line; why `titleFormat` does not count is
        // `title-format-retired`'s `os explain` text.
        fix:
          "Set `nameField` (ADR-0079), never `titleFormat` (`os explain title-format-retired`); a composite title " +
          "to import/sort/search by is a text field with an `expression` (a text formula is display-only).",
      });
    }

    // objectstack#37802 — `fieldTabs` (ADR-0085's Note of 2026-11-27) moves
    // field groups out of the record page's overview into tabs of their own.
    // The overview always exists (the body tables, the approval band and the
    // meta line stay there), so a declaration that moves out every field
    // leaves it a tab with no field: legal, and almost never meant.
    const fieldTabGroups = new Set<string>();
    for (const tab of Array.isArray(obj.fieldTabs) ? obj.fieldTabs : []) {
      for (const group of Array.isArray(tab?.groups) ? tab.groups : []) {
        if (typeof group === 'string') fieldTabGroups.add(group);
      }
    }
    // Membership is read the way the page reads it — a group's own `fields`
    // list first, then a field's `group` (`readFieldGroupMembership`) — and
    // only a field the overview would draw counts: not hidden, and, when
    // ungrouped, not one of the system fields the layout never lists.
    const membership = fieldTabGroups.size > 0 ? readFieldGroupMembership(obj) : undefined;
    const drawn = fields.filter(({ name, def }) =>
      def?.hidden !== true && (membership?.groupOf.has(name) || !FIELD_GROUP_SYSTEM_FIELDS.has(name)));
    if (
      membership !== undefined
      && drawn.length > 0
      && drawn.every(({ name }) => fieldTabGroups.has(membership.groupOf.get(name) ?? ''))
    ) {
      issues.push({
        severity: 'warning',
        rule: 'object/field-tabs-empty-overview',
        message:
          `Object "${obj.name}" moves every field into its \`fieldTabs\` — the record page's overview, still its ` +
          'first tab, draws no field',
        path: `${objPath}.fieldTabs`,
        fix: 'Leave at least one field group out of `fieldTabs` (the overview draws the groups no tab names and the ungrouped fields).',
      });
    }

    for (const { name: fieldName, def } of fields) {
      if (!def || typeof def !== 'object') continue;
      const fieldPath = `${objPath}.fields.${fieldName}`;
      const type = def.type;

      // R8 — option fields need options (or an options source).
      //
      // A `picklist` reference IS an options source: the field takes its
      // options from the shared list it names (`data/picklist.zod.ts`), the
      // same reading `FIELD_CHOICE_WITHOUT_OPTIONS` in the spec's
      // functional-completeness rules makes. And the fix names the two
      // sources as ALTERNATIVES: `FieldSchema` refuses `options` declared
      // beside `picklist`, so a fix that said "add options" to a
      // picklist-bound field would prescribe the schema's own refusal.
      //
      // Those two are the only sources. `optionsFrom` and `dataSource` are
      // keys `FieldSchema` does not declare, and a `reference` on an option
      // type supplies no options (it is `field/reference-on-non-reference-type`'s
      // finding), so none of the three silences this one.
      if (OPTION_FIELD_TYPES.has(type)) {
        const hasOptions =
          (Array.isArray(def.options) && def.options.length > 0) ||
          (typeof def.picklist === 'string' && def.picklist !== '');
        if (!hasOptions) {
          issues.push({
            severity: 'warning',
            rule: 'field/select-missing-options',
            message: `${type} field "${obj.name}.${fieldName}" has no options`,
            path: `${fieldPath}.options`,
            fix:
              "Give the field ONE options source: inline `options: [{ label: '…', value: '…' }]` or " +
              "`picklist: '<name>'` naming a shared list — never both: `options` beside `picklist` is refused.",
          });
        }
      }

      // R14 — an object-level `composite` / `repeater` declares no sub-fields
      // (see FIELD_EMBEDDED_SUB_FIELDS for the ruling and the doors it reaches).
      if (EMBEDDED_JSON_FIELD_TYPES.has(type)) {
        const declared = SUB_FIELD_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(def, k));
        if (declared.length > 0) {
          issues.push({
            severity: 'error',
            rule: FIELD_EMBEDDED_SUB_FIELDS,
            message:
              `${type} field "${obj.name}.${fieldName}" declares \`${declared.join('`, `')}\`, but an ` +
              `object-level ${type} is untyped JSON with no sub-fields`,
            path: `${fieldPath}.${declared[0]}`,
            fix:
              'Make the typed list a child object whose `master_detail` field points back here, name it in ' +
              'a `fieldGroups[].relatedList` here (`inlineEdit` only picks how rows are edited), and remove the key.',
          });
        }
      }

      // R15 — a `text` field named like a currency, country or time-zone code
      // declares no `valueDomain`, so any free text is stored where a code
      // belongs. The whole name is compared, case-insensitively: no namespace
      // prefix is part of a field name (the namespace rule reads object names
      // only, ADR-0146 D3). A warning only: `os validate`, `os build` and the
      // save door are unchanged, but `os lint --strict` fails on it until the
      // field declares the domain (no per-rule switch exists).
      if (type === 'text' && def.valueDomain === undefined) {
        const domain = VALUE_DOMAIN_BY_FIELD_NAME.get(fieldName.toLowerCase());
        if (domain) {
          issues.push({
            severity: 'warning',
            rule: FIELD_MISSING_VALUE_DOMAIN,
            message:
              `text field "${obj.name}.${fieldName}" is named like a value of domain '${domain}' but ` +
              'declares no valueDomain, so any free text is stored in it',
            path: `${fieldPath}.valueDomain`,
            fix:
              `Add \`valueDomain: '${domain}'\` if the field holds values of that domain; ` +
              'until then `os lint --strict` fails on this warning.',
          });
        }
      }

      // R13 (the roll-up's aggregand) is not judged here since it became a
      // gate on all three commands and the runtime publish door: its registry
      // entry, `lintSummaryRollups`, reports it under `os lint` too, exactly
      // once.

      if (!RELATIONSHIP_TYPES.has(type)) continue;
      const parent = refOf(def);

      // R1 — relationship fields must declare a reference target.
      if (!parent) {
        issues.push({
          severity: 'error',
          rule: 'relationship/missing-reference',
          message: `${type} field "${obj.name}.${fieldName}" is missing a reference target`,
          path: `${fieldPath}.reference`,
        });
        continue;
      }

      if (type === 'master_detail') {
        // R2 — master-detail children should require their parent.
        //
        // Two tiers, one rule id. On a `controlled_by_parent` object the master
        // reference is what the object's whole record access is derived through,
        // so an unsafe shape there is refused at `error`
        // (`cbpMasterReferenceFinding`); everywhere else a non-required
        // `master_detail` is a likely-wrong choice and stays a `warning`,
        // byte-for-byte as before.
        if (obj.sharingModel === 'controlled_by_parent') {
          const masterDetailCount = fields.filter(({ def: f }) => f?.type === 'master_detail').length;
          const finding = cbpMasterReferenceFinding(
            obj.name, fieldName, fieldPath, parent, def, masterDetailCount,
          );
          if (finding) issues.push(finding);
        } else if (def.required !== true) {
          issues.push({
            severity: 'warning',
            rule: RELATIONSHIP_MASTER_DETAIL_REQUIRED,
            message: `master_detail "${obj.name}.${fieldName}" → ${parent} should be required (a detail record cannot exist without its master)`,
            path: `${fieldPath}.required`,
            fix: 'required: true',
          });
        }
        // R3 — be explicit about cascade behaviour.
        if (def.deleteBehavior === undefined) {
          issues.push({
            severity: 'suggestion',
            rule: RELATIONSHIP_DELETE_BEHAVIOR,
            // [#22161] One verdict; why `set_null` is not a choice here and
            // what to use when children must survive is `os explain` text.
            message: `master_detail "${obj.name}.${fieldName}" → ${parent} should declare deleteBehavior (cascade/restrict): left unset, deleting the master deletes its details`,
            path: `${fieldPath}.deleteBehavior`,
            fix: "deleteBehavior: 'cascade'",
          });
        }
        // R5 — line-item children are usually entered inline with the parent.
        // A field group of the parent that places them satisfies it
        // (objectstack#35889: that, not the FK's `inlineEdit`, inlines a child
        // in the parent's form and its record page's body). Only a FK a group
        // MAY place is asked: one declaring `relatedList: false` would have its
        // group refused (`related-list-group-not-body`), so the author chose
        // no list on purpose.
        if (isLineItemName(obj.name) && isGroupPlaceableRelationship(def) && !formInlines(obj.name, fieldName, def, parent)) {
          const groupLabel = String(typeof obj.label === 'string' && obj.label ? obj.label : obj.name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
          issues.push({
            severity: 'suggestion',
            rule: 'relationship/line-items-inline-edit',
            message: `"${obj.name}" looks like line items of ${parent}; consider a field group on ${parent} with relatedList: '${obj.name}' so its rows are entered inline within the ${parent} form and drawn in its record page`,
            path: `${fieldPath}`,
            fix: `add { key: '${obj.name}', label: '${groupLabel}', relatedList: '${obj.name}' } to ${parent}.fieldGroups`,
          });
        }
      }

      // R4 — a line-item-shaped child should usually be master_detail, not lookup.
      if (type === 'lookup' && isLineItemName(obj.name)) {
        issues.push({
          severity: 'suggestion',
          rule: 'relationship/line-item-should-be-master-detail',
          message: `"${obj.name}" looks like line items of ${parent} but uses lookup; master_detail gives ownership + cascade + roll-ups`,
          path: `${fieldPath}.type`,
          fix: "type: 'master_detail'",
        });
      }

      // R6 — associations should NOT be inlined into the parent's entry form,
      // which a parent field group placing them does (objectstack#35889).
      if (isAssociationName(obj.name) && formInlines(obj.name, fieldName, def, parent)) {
        issues.push({
          severity: 'warning',
          rule: 'relationship/association-inline-edit',
          message: `"${obj.name}" is an association (comments/audit/activity), not line items — a field group of ${parent} placing it clutters the ${parent} entry form and record body; leave it a tab of the record page instead`,
          path: `${fieldPath}`,
          fix: `remove the ${parent} field group whose relatedList names ${obj.name}`,
        });
      }

      // R16 — a placed child with long-text or JSON fields declares its form
      // factor on the placing group (`fieldGroups[].inlineEdit`, the FK's
      // `inlineEdit` until spec 19.1.0, objectstack#41414). With no
      // `inlineEdit` the parent's form draws its rows as the
      // editable grid, whatever the child's fields (objectstack#41410, ruling
      // Q2 of 7732150933 on objectstack#41407; the maintainer's 2026-12-15
      // 06:07Z words on derived defaults, as objectstack#41400 records them:
      // 「这种还是应该以主动声明为准」), so the author is asked to choose
      // rather than left with a default
      // picked for them. Advice only: it changes nothing the runtime does. An
      // association is left to R6, which asks for no placement at all.
      const placing = formInlines(obj.name, fieldName, def, parent)
        ? placingGroupAt(obj.name, fieldName, parent)
        : undefined;
      if (
        placing
        && placing.group.inlineEdit !== 'grid' && placing.group.inlineEdit !== 'form'
        && !isAssociationName(obj.name)
      ) {
        const fieldMap = Object.fromEntries(fields.map((f) => [f.name, f.def]));
        const longFields = deriveInlineRowFormFields({ fields: fieldMap }, { relationshipField: fieldName })
          .filter((name) => LONG_TEXT_OR_JSON_TYPES.has(fieldMap[name]?.type));
        if (longFields.length > 0) {
          issues.push({
            severity: 'suggestion',
            rule: RELATIONSHIP_PLACED_CHILD_FORM_FACTOR,
            message:
              `"${obj.name}" is placed in the ${parent} form by a field group and has long-text or JSON fields ` +
              `(${longFields.join(', ')}), but the ${parent} field group placing "${fieldName}" declares no inlineEdit, ` +
              'so its rows are edited in a grid; declare the form factor you want',
            path: `${placing.path}.inlineEdit`,
            fix: "inlineEdit: 'grid' (keep the editable grid) or inlineEdit: 'form' (edit each row in the child's full form)",
          });
        }
      }
    }

    // R7 — a parent of master_detail children with numeric fields should roll one up.
    const children = childrenByParent[obj.name] || [];
    const summaryChildObjects = new Set(
      fields
        .filter((f) => f.def?.type === 'summary')
        .map((f) => f.def?.summaryOperations?.object || refOf(f.def))
        .filter(Boolean),
    );
    const seenSuggestedChild = new Set<string>();
    for (const { child, def } of children) {
      if (def?.type !== 'master_detail') continue;
      if (!child?.name || seenSuggestedChild.has(child.name)) continue;
      if (summaryChildObjects.has(child.name)) continue;
      // Only nudge when the child actually has something worth aggregating.
      const numericChildField = fieldEntries(child.fields).find((f) => NUMERIC_TYPES.has(f.def?.type));
      if (!numericChildField) continue;
      seenSuggestedChild.add(child.name);
      issues.push({
        severity: 'suggestion',
        rule: 'rollup/missing-summary',
        message: `"${obj.name}" owns "${child.name}" (master_detail) with numeric field "${numericChildField.name}" but has no roll-up summary; consider a summary field (count/sum) on ${obj.name}`,
        path: `${objPath}.fields`,
        fix: `summary field aggregating ${child.name}.${numericChildField.name}`,
      });
    }
  }

  return issues;
}
