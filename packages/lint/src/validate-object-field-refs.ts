// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#15254 — object-level field-name list reference integrity] Every field name
 * an OBJECT names in one of its own field-name LISTS — `highlightFields`,
 * `publicSharing.redactFields`, `indexes[].fields` — and every field name one
 * of its FIELDS names in a field-level list (`lookupColumns`,
 * `lookupFilters[].field`, `dependsOn`, #20432) must name a
 * field the object that list addresses actually has; so must the title pointer
 * (`nameField` / `displayNameField`) and each `activityMilestones[].field`
 * (#33101).
 *
 * ## The state this rule ends, measured on `origin/main` (f01adfa5c)
 *
 * The sibling `validate-list-view-field-refs.ts` answers the same question for
 * a LIST VIEW, and between them the two siblings that predate it
 * (`validate-searchable-fields`, `validate-sortable-fields`) cover a list
 * view's remaining field axes. Nothing answered it for the object's OWN
 * pointers, at the tier that refuses:
 *
 * ```
 * highlightFields[i]            warning/semantic-role-field-unknown   (advisory, cli-only)
 * publicSharing.redactFields[i] nothing
 * ```
 *
 * The gap is not that the miss went unreported — for `highlightFields` it was
 * reported, as an ADVISORY on the CLI alone. It is that no surface REFUSED it,
 * and one surface never saw it at all. Both halves were measured:
 *
 *  - `os validate` / `os build` / `os lint` reported
 *    `semantic-role-field-unknown` at `warning`, so the command exits 0 and
 *    the stack is declared valid. An author who reads the verdict rather than
 *    the warning list ships the dangling pointer.
 *  - The RUNTIME publish door reported nothing whatsoever.
 *    `runtimeAuthoringRulesFor('object')` dispatched seven rules and the
 *    reference-integrity suite was not among them (its entry declares
 *    `runtimeTypes: ['flow', 'view']`), while `validateSemanticRoles` is held
 *    off that door entirely by the #4716 advisory-volume fence. So the only
 *    door a Studio tenant, a REST `/meta` author or an MCP/AI author has ran
 *    NO reference-integrity rule at all on an object write.
 *
 * ## Why the click path produces this, in the natural order
 *
 * Studio's app builder mints no `view` items, so every rule in the list-view
 * half of this family has nothing to inspect on the artifacts Studio actually
 * authors. What it DOES author is the object, and the object's
 * `highlightFields`. The reproduction is not contrived: place a field (it is
 * minted as `field_10`), add it to `highlightFields`, then give it a label —
 * the API name auto-derives to `health_score` and `highlightFields` keeps
 * `field_10`. Naming a field after placing it is the natural order, so any
 * author who does it produces a dangling reference, and the publish accepted
 * it (`outcome: 'published'`, `failedCount: 0`).
 *
 * ## Severity: `error`, and why this family's two-tier rule lands here
 *
 * The list-view sibling grades per position, on whether the miss is REFUSED
 * downstream or merely renders wrong. Neither test is the one that decides
 * this rule, because an object-level list is consumed by renderers that all
 * degrade quietly — nothing 400s, and that is precisely the complaint. The
 * deciding property is the one ADR-0078 names: the reference is PARSED,
 * UNMARKED and SILENTLY INERT, on the authoring surface AI authors and humans
 * share, and the platform's own asymmetry (a code author is warned, a click
 * author is not told at all) is what makes it a defect rather than a hint.
 * Warning is the tier that produced the measured state above; it is not
 * enough for this judgement, so both surfaces gate.
 *
 * The positions #20432 added take the same tier on the same argument. Some of
 * their misses can reach a refusal downstream — the data route judges a filter
 * key against the object's field map — but only when a USER opens the view or
 * the picker, which is a refusal the author never sees; a misspelt `dependsOn`
 * gates its field for good, and the index miss is the silent kind outright. The bar they fall short of is the one the #19332
 * ruling states for this family: a misspelling is refused loudly at authoring.
 *
 * ## What this rule owns, and what it deliberately does NOT
 *
 * It owns the object-level keys whose value is a LIST of names of fields on
 * THAT object, and that no other rule already resolves:
 *
 *  - **`highlightFields[]`** (ADR-0085, `packages/spec/src/data/object.zod.ts`
 *    line 2092) — drives default list columns, cards, previews, the hover
 *    card and the record picker. A dangling entry is dropped by every consumer.
 *  - **`publicSharing.redactFields[]`** (`object.zod.ts` line 2258) — the
 *    field names stripped from records served through a share link. This one
 *    fails OPEN, which the schema's own `history` note says in as many words:
 *    a redaction the author wrote and mis-spelled does not redact, and the
 *    field is served to whoever holds the link. Same shape, worse consequence.
 *  - **`indexes[].fields[]`** (`IndexSchema`, `object.zod.ts`) — the columns
 *    of a declared index. A misspelt column makes
 *    `SqlDriver.syncDeclaredIndexes` skip the WHOLE index at `warn`, and
 *    `expectedIndexes` drops it from drift, so `os migrate plan` never shows
 *    it; for a `unique` index the declared constraint is silently unenforced
 *    while the system looks normal — the AGENTS.md durability-degradation
 *    shape (#20432).
 *
 * …and, since #20432, the FIELD-level lists — the keys on one field whose
 * value names other fields. Each is a bare `z.string()` in `FieldSchema`
 * (`packages/spec/src/data/field.zod.ts`), so the parse cannot judge one, and
 * no other authoring door read them for existence: a misspelling surfaced only
 * when a user opened the view or the picker, or never.
 *
 *  - **`lookupColumns[]`** (both arms: a name, or `{ field }`) — the columns
 *    of this field's record picker.
 *  - **`lookupFilters[].field`** — the picker's base filter.
 *  - **`lookupFilters[].value.$record`** (#34200) — a comparand read from the
 *    RECORD BEING EDITED (`LookupFilterRecordReferenceSchema`, #34009): a
 *    field of the object that owns the picker field, or one relationship hop from
 *    it (`account.cb_market`). The parse judges its SHAPE (snake_case names,
 *    at most one dot, the whole value, a scalar operator); only the object
 *    graph can say whether `account` is a relationship of the edited object
 *    and `cb_market` a field of what it references. Judged on the picker
 *    types alone, the picker being its only reader. A path of two hops is
 *    refused at the second hop on the raw `os lint` path the parse has not
 *    seen; a hop's leaf on an object outside this stack stays unjudged, as
 *    every cross-package name in this family does. A path through or to a
 *    MULTI-VALUED field (#34378) — a hop through a `multiple: true` lookup
 *    (`accounts.cb_market`), a plain path to one (`tags`), or a leaf that is
 *    one behind a single-valued hop — is refused too: the comparand is ONE
 *    value under a scalar operator, and a list has no such value. The
 *    predicate is `isMultiValueField` (`@objectstack/spec/data`), the one
 *    `FieldSchema` reads. A plain path to, or a leaf behind a hop at, a
 *    STRUCTURED field (#34562) — a member of `STRUCTURED_JSON_TYPES`
 *    (`@objectstack/spec/data`): json, address, location, … — is refused the
 *    same way, with the same hint: it holds a list or an object rather than
 *    one value. A
 *    registry-injected column, and a leaf on an object outside this stack,
 *    stay unjudged. Under `notIn` (#42083) the path is the other way round: it
 *    must END at a multi-valued field, whose whole list the picker sends, and
 *    a path that ends at one value, or hops through a list, is refused. A `{ $record }` nested
 *    deeper inside a literal (`value: { any: { $record: 'x' } }`) is an
 *    opaque literal to the parse, and this rule does not name it either: no
 *    reader resolves that shape, nothing first-party writes it, and the
 *    unresolved-`$record` refusal belongs to the server door that meets it.
 *  - **`dependsOn[]`** (both arms: a name, or `{ field, param }`) — the fields
 *    whose values gate this field and, on a picker, scope its candidates.
 *    The filter half (`param`, or the bare name) is also refused when it names
 *    a field of the referenced object computed on read (a `formula`,
 *    `isVirtualSearchField`, #37717): the picker's candidate query and the
 *    importer's scoped lookup filter by it, and the engine's filter seam
 *    refuses every such filter, so the picker gets no answer and every import
 *    of the column fails its lookup. The filter half is judged on every type
 *    the importer scopes by `dependsOn` (`REFERENCE_VALUE_TYPES`, #37936):
 *    the three picker types below, plus `tree` — a tree that names no
 *    `reference` judged against its own object, as the registry stamps it.
 *  - **`summaryOperations.filter`** — every field key of a roll-up's child-row
 *    predicate (#31224), judged against the CHILD object
 *    `summaryOperations.object` names, never the object that owns the summary
 *    field: the engine ANDs the filter with the parent-FK match and runs it as
 *    the `where` of an aggregate on the child (`summary-aggregate.ts`
 *    `aggregateSummaryValue`). Measured on a real `SqlDriver` (better-sqlite3):
 *    a key the child lacks makes every child insert answer
 *    `SummaryRecomputeError` (the row IS written) and the roll-up keeps its
 *    stale value; the parse cannot see it, because one field's Zod parse has
 *    no view of another object's field map. The keys are read as AUTHORED
 *    ({@link judgeSummaryFilter}), not through `walkFilterFieldKeys`, which
 *    flattens a dotted key and a nested condition into one path: that `where`
 *    serves only the nested one-level relation form (#20802) and refuses the
 *    dotted spelling (`assertFilterIsMaterializable`), a condition beneath a
 *    second relation, and a field computed on read, each of which would fail
 *    every recompute the same way.
 *
 * …and, since #33101, the object-level SCALAR pointers whose reader takes the
 * name verbatim, under the #19332 ruling above (a misspelling is refused
 * loudly at authoring). Each is a bare `z.string()` in `ObjectSchema`, and no
 * other rule judged one for existence: `validateRecordTitle` reports only an
 * object with NO title (`title-unresolvable`, `warning`, CLI only), and its
 * shared predicate grades a pointer to a missing field `synthesized`, which it
 * never reports; `validateSemanticRoles` skips a title pointer it cannot
 * resolve. Measured on `origin/main` (24f2f401): both misses published.
 *
 *  - **`nameField` / `displayNameField`** — the record's title field
 *    (ADR-0079; `displayNameField` is the deprecated alias the parse copies
 *    onto `nameField` when that is absent). `resolveRecordDisplayName` reads
 *    `record[pointer]` verbatim, so a name no record carries titles every
 *    record `Record #<id>`, and `sys_activity.record_label` is the id. The
 *    alias is judged where it says something `nameField` does not: when the
 *    two carry the same name (the parse's copy, or an author who wrote both
 *    alike) the miss is reported once, at `displayNameField`, the key the
 *    author wrote.
 *  - **`activityMilestones[].field`** (ADR-0052 §5b.2) — the field a
 *    milestone watches. plugin-audit's `matchMilestone` reads
 *    `after[field]` verbatim, so a name no record carries never transitions
 *    and the milestone never fires.
 *
 * Both are judged like `indexes[].fields`: verbatim (a dotted name is one name
 * no field carries) against the authored field map PLUS the registry-injected
 * columns, because each reader is a record key and an injected column is one
 * (`id`, `created_at`, `owner_id` on an owned object). That is the #5378
 * false-finding trap the earlier deferral named, answered by the same
 * per-object injection plan skip 3 uses, so a correct name is never refused.
 *
 * ## Which object a field-level name addresses — measured on each reader
 *
 * Not always the object that owns the field, and a rule that assumed so would
 * refuse correct metadata and pass broken metadata in equal measure. Read at
 * the objectui pin (`.objectui-sha` `dd3f7e1b`):
 *
 * ```
 * lookupColumns[i] / .field  REFERENCE  LookupField.tsx — picker columns over
 *                                       the referenced object's records
 * lookupFilters[i].field     REFERENCE  LookupField.tsx `lookupFiltersToRecord`
 *                                       → the query on `referenceTo`
 *                                       (`validate-preset-comparands.ts` binds
 *                                       the same key the same way, #19791)
 * lookupFilters[i].value     OWNER      field.zod.ts `LookupFilterRecordReference`
 *   .$record                            — the picker swaps in the edited
 *                                       record's value (its reader is #34197,
 *                                       not yet landed: judged as declared)
 * dependsOn[i] / .field      OWNER      LookupField.tsx — the gate reads the
 *                                       host's record by this key
 * dependsOn[i] / .param      REFERENCE  LookupField.tsx `dependentFilter` — the
 *                                       candidate filter key; a bare name is
 *                                       BOTH (`param` defaults to `field`)
 * ```
 *
 * REFERENCE is the field's target as `referenceTargetOf` answers it (the
 * graph's `GraphField.reference`), judged only on the three types that render
 * that picker — `lookup` and `master_detail` (`FieldEditWidget.tsx`) and
 * `user`, whose `UserField` delegates to it with `sys_user` fixed. On any
 * other type the REFERENCE positions have no reader and stay unjudged, with
 * one exception: the filter half of `dependsOn` is also read by the importer,
 * which scopes an import cell by it on `tree` (a self-reference) too, so that
 * one position is judged on the importer's set (#37936), and a tree that names
 * no `reference` is judged against its own object, the target the registry
 * stamps on it.
 *
 * `lookupColumns`, `dependsOn` and `indexes[].fields` are read VERBATIM by
 * their readers — a picker column key, a record key, a physical column — so
 * a dotted name there addresses nothing and is judged as one name, never
 * walked as a relationship path. `lookupFilters[].field` and
 * `lookupFilters[].value.$record` keep the family's path resolution — the
 * last bounded to one hop. (A related list's columns are the parent's since
 * 19.1, #41415, judged by `validate-related-list-refs`.)
 *
 * On `dependsOn`, a bare name that misses on the owner is reported once,
 * there; the same name is not reported a second time against the referenced
 * object, since one fix answers both.
 *
 * NOT owned, each with the reason its schema gives:
 *
 *  - **`searchableFields[]`** — `validate-searchable-fields.ts` owns it, at
 *    `error`, with a runtime-admissibility verdict on top of existence.
 *    Re-measured on this base: a dangling entry already reports
 *    `searchable-field-unknown`.
 *  - **`listViews.*`** — the three list-view members of this suite own every
 *    field-naming position inside a built-in list view. Re-measured: a
 *    dangling `listViews.all.columns` entry already reports
 *    `list-view-field-unknown`.
 *  - **`stageField`** — a SCALAR role pointer, `validateSemanticRoles`' at
 *    `warning`. Promoting it to `error` is the same judgement one key over,
 *    but it is a separate decision with its own blast radius and it is left
 *    to one. (The title pair sat here until #33101 moved it in, above:
 *    `validateRecordTitle` asks whether an object HAS a title, never whether
 *    its pointer resolves, so no rule owned that position.)
 *  - **Whether an index column is MATERIALIZED** — a name that resolves to a
 *    virtual field (a `formula`) is judged here as existing, and the driver
 *    still skips the index at sync. `indexes[].fields[]` used to sit in this
 *    list whole, as a storage question for the registration path answered
 *    against the physical column set. That left a MISSPELLING with no door at
 *    all: the sync's skip was a `warn` and drift dropped the index, so nothing
 *    anywhere refused a name that is not a field. (Since #20432 step 2 the
 *    skip is logged at `error` through `logDurabilityFailure` and `os migrate
 *    plan` reports the unbuildable index, but both still come after the
 *    authoring doors.) Existence is therefore
 *    judged here, against the authored field map plus the injected columns —
 *    exactly the physical set a correct name can land in — and only the
 *    materialization question stays with the sync (#20432 step 2, the
 *    driver's half).
 *  - **`tenancy.tenantField` / `tenancy.organizationField` /
 *    `lifecycle.ttl.field`** — scalars that habitually name REGISTRY-INJECTED
 *    columns (`organization_id`, `created_at`), which is the #5378
 *    false-finding trap; they are judgeable, but each needs its own
 *    injected-column measurement. (`activityMilestones[].field` sat here until
 *    #33101 measured it in, above.)
 *  - **`external.columnMap` / `external.ignoreColumns` / `systemFields`** —
 *    by their schema these are REMOTE column names and system-column registry
 *    names, not names in this object's own field map. Out by definition, not
 *    by deferral.
 *  - **`titleFormat`** — a template expression, owned by the expression rules.
 *
 * ## The retired `compactLayout` alias
 *
 * `compactLayout` was renamed to `highlightFields` in `@objectstack/spec`
 * 11.7.0 (ADR-0085); the `object-compactLayout-to-highlightFields` conversion
 * normalized it before a parsed stack reached any rule until #25767 retired it
 * (a ≤16.x kit), and since then the strict parse refuses the alias with the
 * rename prescription — so on the parsed tier this alias cannot appear either
 * way. It is read here anyway, at the same
 * position, for one reason and not as a tolerance: the clause this rule takes
 * over from `validateSemanticRoles` read it, and the `lint` path carries raw
 * config that has not been through the conversion. Dropping the read would be
 * a silent coverage regression on that path, which is the failure mode this
 * whole family exists to end. It is NOT an accepted spelling — the parse
 * refuses it — and nothing else in this file widens to an alias.
 *
 * ## Skips — the same three every field-existence rule in this package takes
 *
 * Resolution is {@link resolveFieldPath}'s and its `unknowable` verdicts are
 * never reported (ADR-0072 D1): an object this stack does not define, an
 * object that declares no readable field map (ADR-0015 `external`,
 * datasource-introspected schemas), and a registry-injected system column —
 * the last resolved per object, so `highlightFields: ['owner_id']` is a live
 * pointer on an owned object and a real miss under `ownership: 'none'`
 * (#5378).
 */

import {
  describeFieldPathVerdict,
  indexServedObjectGraph,
  isUnjudgeable,
  recordsOf,
  resolveFieldPath,
  type FieldPathVerdict,
  type GraphField,
  type ObjectGraph,
} from './object-graph.js';
import {
  judgeActionParamLookupFilters,
  RECORD_LIST_PRESCRIPTION,
  RECORD_LIST_RULE,
  takesRecordList,
  type ActionParamFilterJudges,
} from './validate-object-field-refs.action-params.js';
import {
  classifyDottedFilterHead,
  isMultiValueField,
  isVirtualSearchField,
  REFERENCE_VALUE_TYPES,
  STRUCTURED_JSON_TYPES,
} from '@objectstack/spec/data';

/**
 * A field-name list entry — object-level, or on one of the object's fields —
 * that resolves to no field on the object the list addresses.
 */
export const OBJECT_FIELD_REF_UNKNOWN = 'object-field-ref-unknown';

export type ObjectFieldRefSeverity = 'error' | 'warning';

export interface ObjectFieldRefFinding {
  /** Always `error` — see the severity note on this module. */
  severity: ObjectFieldRefSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /**
   * Human-readable location, e.g. `object "proj_task" › highlightFields` or
   * `object "invoice" › fields.account.lookupColumns`.
   */
  where: string;
  /**
   * Config path, e.g. `objects[0].highlightFields[1]`,
   * `objects[0].indexes[0].fields[1]` or
   * `objects[0].fields.account.lookupColumns[1].field`.
   */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Coerce a collection (array or name-keyed map) to an array of records. */
function asArray(v: unknown): AnyRec[] {
  if (Array.isArray(v)) return v as AnyRec[];
  if (v && typeof v === 'object') {
    return Object.entries(v as AnyRec).map(([name, def]) => ({ name, ...(def as AnyRec) }));
  }
  return [];
}

/**
 * The object-level field-name LIST positions, as
 * `[block, key]` where `''` is the object's own top level.
 *
 * Declarative for the same reason the list-view sibling's table is: the
 * failure this family exists to end is a position nobody remembered to walk,
 * and a table can be read against `ObjectSchema` key by key. [#22161] What
 * the platform does with a miss differs per position, and that account is
 * `os explain object-field-ref-unknown`'s, written out per position: the
 * verdict is the family's shared field-path sentence, as on the list-view
 * sibling, so it stays one line on every position (a dotted path's hop
 * verdicts included).
 */
interface ListPosition {
  /** `''` = the object's own top level, else the nested block that holds `key`. */
  block: string;
  /** The key whose value is the array of field names. */
  key: string;
  /**
   * Also read this retired spelling at the same position. See the
   * `compactLayout` note on this module — coverage preservation on the raw
   * `lint` path, never an accepted spelling.
   */
  retiredAlias?: string;
  /** The hint: this position's remedy, one line (the verdict carries the "Did you mean"). */
  prescription: string;
}

const LIST_POSITIONS: readonly ListPosition[] = [
  {
    block: '',
    key: 'highlightFields',
    retiredAlias: 'compactLayout',
    prescription:
      'Fix the field name, or drop the entry. `highlightFields` is ordered — the first entry '
      + 'wins where only one field fits (ADR-0085).',
  },
  {
    block: 'publicSharing',
    key: 'redactFields',
    prescription:
      'Fix the field name so the redaction binds, or drop the entry if the field is meant to '
      + 'be served through share links.',
  },
];

/**
 * `indexes[i].fields[j]` — a position of its own rather than a
 * {@link ListPosition} row: the list sits one collection deeper (each entry of
 * `indexes` carries one), and its reader takes every name VERBATIM as a
 * physical column. See the module note for what is judged here and what the
 * sync keeps.
 */
const INDEX_POSITION = {
  prescription:
    'Fix the column name. An index column is a field of this object, or a column the platform '
    + 'injects on it (`created_at`, `organization_id`, …), spelled exactly — never a dotted path.',
} as const;

/**
 * [#33101] The object-level SCALAR pointers, each read verbatim as a record
 * key by its reader (see the module note): judged like an index column,
 * against the authored field map plus the injected columns. `displayNameField`
 * is the deprecated alias of `nameField`; the walk reports a name the two
 * share once, at the alias.
 */
const TITLE_POINTER_PRESCRIPTION =
  'Fix the name — the record title is read from this field of the object, spelled exactly; '
  + 'a name no record carries titles every record by its id.';

const MILESTONE_POSITION = {
  prescription:
    'Fix `field` — a milestone watches a field of this object (or a column the platform injects '
    + 'on it), spelled exactly; a name no record carries never fires.',
} as const;

/**
 * Which object's field map judges a field-level name: the object that OWNS
 * the field, or the object the field REFERENCES. Decided per key on the key's
 * runtime reader — the module note's table is the measurement.
 */
type NameAddress = 'owner' | 'reference';

/**
 * The field types whose editor is the record picker that reads the
 * REFERENCE-addressed keys (`lookupColumns`, `lookupFilters`, the filter half
 * of `dependsOn`): `lookup` and `master_detail` render `LookupField`, and
 * `user` renders `UserField`, which delegates to it with `sys_user` fixed. On
 * any other type those keys have no reader, so they are not judged.
 */
const PICKER_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail', 'user']);

/**
 * [#37936] The field types whose `dependsOn` filter half has a reader: every
 * type an import scopes a cell by `dependsOn` on (`referenceScopeSources`,
 * `packages/core/src/utils/import-coerce.ts`). That is {@link PICKER_FIELD_TYPES}
 * plus `tree`, which the console also renders with the lookup widget that
 * reads `dependsOn` — the spec's reference types, `REFERENCE_VALUE_TYPES`
 * (`@objectstack/spec/data`), imported, never restated. The importer's own
 * gate, `IMPORT_REFERENCE_TYPES`, also admits the legacy `reference` spelling,
 * but that member is inert: `buildFieldMetaMap` takes the target from
 * `referenceTargetOf`, which answers none for it, so no `reference` cell is
 * ever scoped. Only this slot reads the set: `lookupColumns` and
 * `lookupFilters` keep {@link PICKER_FIELD_TYPES}, since the importer reads
 * neither.
 */
const DEPENDS_ON_SCOPED_TYPES: ReadonlySet<string> = REFERENCE_VALUE_TYPES;

/** One name read out of one list entry, and where it sits inside the entry. */
interface SlotRead {
  name: string;
  /** Path suffix after `key[i]` — `''` for a bare-name entry, `.field` / `.param` for a member. */
  suffix: string;
}

/**
 * One field-level NAME SLOT: a key on a field, the object its names address,
 * and how a name is read out of each entry. Declarative for the reason
 * {@link LIST_POSITIONS} is — the table can be read against `FieldSchema` key
 * by key, and against each key's reader row by row.
 */
interface FieldNameSlot {
  /** The field key whose value is the list. */
  key: string;
  /** Which object's field map judges the name. */
  address: NameAddress;
  /**
   * `true` when the reader takes the name VERBATIM — a picker column key, a
   * record key — so a dotted name is one name that names no field, never a
   * relationship path. `false` keeps the family's path resolution.
   */
  verbatim: boolean;
  /** Read this slot's name out of one entry, or `undefined` when it holds none. */
  read: (entry: unknown) => SlotRead | undefined;
  /** The hint: this position's remedy, one line (the verdict carries the "Did you mean"). */
  prescription: string;
  /**
   * [#34200] `true` when the slot's only reader is the record picker, so it is
   * judged only on {@link PICKER_FIELD_TYPES} even though its names address
   * the OWNER. (A REFERENCE slot needs the field's target anyway, so it is
   * judged on {@link referenceTypes} alone without saying so.)
   */
  pickerOnly?: boolean;
  /**
   * [#37936] At a REFERENCE slot, the field types whose readers read it, and so
   * the types on which the field's target is the object it is judged against.
   * Unset = {@link PICKER_FIELD_TYPES}.
   */
  referenceTypes?: ReadonlySet<string>;
  /**
   * [#37936] `true` when a `tree` field that names no `reference` is judged
   * against the object that declares it, as the registry reads it:
   * `materializeTreeSelfReferences` (`@objectstack/spec/data`) stamps that
   * self-reference when the object is registered, so the importer scopes such
   * a field against its own object, while a body the parse has not seen (the
   * runtime save door passes the raw body) gives the graph no target. Set on
   * this one slot only.
   */
  treeSelfTarget?: boolean;
  /**
   * [#34200] The most relationship hops a path may take before its leaf, at a
   * path-resolved (`verbatim: false`) position whose reader walks a bounded
   * number. A path longer than that is refused at the first segment past the
   * bound, before anything is resolved. Unset = the family's path resolution,
   * unbounded.
   */
  maxHops?: number;
  /**
   * [#34200] `true` when a miss here is its own finding, never folded into
   * another slot's at the same entry: the `dependsOn` pair reports a shared
   * name once because one fix answers both, which is not true of a `$record`
   * path beside the same entry's `.field` — the two name fields of two
   * different objects.
   */
  ownFinding?: boolean;
  /**
   * [#34378] `true` when the path must read ONE value: its first segment and,
   * behind a hop, its leaf may not be multi-valued (`isMultiValueField`) or
   * structured (`STRUCTURED_JSON_TYPES`, #34562). A
   * path whose head is multi-valued is refused whether it ends there or hops
   * through it, at the head; a multi-valued leaf behind a single-valued hop is
   * refused at the leaf. Judged only on a path the family's resolution did
   * not already refuse, and only on AUTHORED fields: a registry-injected
   * column, or a leaf on an object outside the stack, stays unjudged.
   *
   * [#42083] That is the rule under a scalar operator. An entry whose operator
   * takes a list ({@link takesRecordList}) is judged for the opposite: its
   * path must end at a list.
   */
  singleValued?: boolean;
  /** [#34378] The hint when {@link singleValued} refuses a path. */
  singleValuedPrescription?: string;
  /**
   * [#37717] `true` when the reader FILTERS by the name: a name that resolves
   * to a field computed on read (`isVirtualSearchField`, the predicate the
   * engine's filter seam refuses by) has no column to filter, so it is refused
   * too. Judged only on an AUTHORED field of the addressed object.
   */
  filtered?: boolean;
  /** [#37717] The hint when {@link filtered} refuses a name. */
  filteredPrescription?: string;
}

function nameOf(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** A bare-name entry (`'status'`). */
function readString(entry: unknown): SlotRead | undefined {
  const name = nameOf(entry);
  return name ? { name, suffix: '' } : undefined;
}

/** A named member of an object entry (`{ field: 'status' }`). */
function readMember(entry: unknown, member: string): SlotRead | undefined {
  const name = isRec(entry) ? nameOf(entry[member]) : undefined;
  return name ? { name, suffix: `.${member}` } : undefined;
}

/**
 * [#34200] The path of a `{ $record: 'path' }` comparand that is the WHOLE
 * `value` of a `lookupFilters` entry — the one place `refuseMalformedLookupFilterEntry`
 * (`field.zod.ts`) admits it. A `$record` object as a member of a list value
 * is refused by that parse with its own sentence, so it is not read here; one
 * nested deeper inside a literal is an opaque literal to the parse and to this
 * rule alike (see the module note).
 */
function readRecordReference(entry: unknown): SlotRead | undefined {
  if (!isRec(entry) || !isRec(entry.value)) return undefined;
  if (!Object.prototype.hasOwnProperty.call(entry.value, '$record')) return undefined;
  const name = nameOf(entry.value.$record);
  return name ? { name, suffix: '.value.$record' } : undefined;
}

const FIELD_NAME_SLOTS: readonly FieldNameSlot[] = [
  {
    key: 'lookupColumns',
    address: 'reference',
    verbatim: true,
    read: (entry) => readString(entry) ?? readMember(entry, 'field'),
    prescription:
      'Fix the column name — a picker column is a field of the referenced object, not of the '
      + 'object that owns this field — or drop the entry and let the columns derive.',
  },
  {
    key: 'lookupFilters',
    address: 'reference',
    verbatim: false,
    read: (entry) => readMember(entry, 'field'),
    prescription:
      'Fix `field` — a picker filter runs on the referenced object, so it names a field of that '
      + 'object, not of the object that owns this field.',
  },
  {
    // [#34200] `{ $record: 'path' }` reads the RECORD BEING EDITED — the record
    // of the object that owns this field — and at most one relationship hop from it
    // (`account.cb_market`). Its reader is the picker, which swaps the value in
    // before the query leaves the browser.
    key: 'lookupFilters',
    address: 'owner',
    verbatim: false,
    pickerOnly: true,
    maxHops: 1,
    ownFinding: true,
    singleValued: true,
    read: readRecordReference,
    prescription:
      'Fix the path — `$record` reads the record being edited: a field of this object, or one '
      + 'relationship field of it and then a field of the object it references (`account.cb_market`).',
    singleValuedPrescription:
      'Point `$record` at a single-valued field: a multi-valued field holds a list, and no scalar comparison '
      + 'takes one. Copy the value you mean onto a single-valued field and reference that.',
  },
  {
    key: 'dependsOn',
    address: 'owner',
    verbatim: true,
    read: (entry) => readString(entry) ?? readMember(entry, 'field'),
    prescription:
      'Fix the name — `dependsOn` names fields on the same record, i.e. of the object that owns '
      + 'this field — or drop the entry.',
  },
  {
    // The filter half of the same entry. A bare name is the key on BOTH sides;
    // `{ field, param }` names the referenced object's key in `param`, and
    // without one `param` defaults to `field` (LookupField's own mapping).
    key: 'dependsOn',
    address: 'reference',
    verbatim: true,
    read: (entry) => readString(entry) ?? readMember(entry, 'param') ?? readMember(entry, 'field'),
    // [#37936] The importer scopes by this key on every type in its set, not
    // only the picker types, so the slot is judged on that set.
    referenceTypes: DEPENDS_ON_SCOPED_TYPES,
    treeSelfTarget: true,
    prescription:
      'When the two sides are spelled differently, write the entry as '
      + '`{ field: \'this_record_field\', param: \'referenced_object_field\' }`; otherwise fix '
      + 'the name.',
    // [#37717] The picker's candidate query and the importer's scoped lookup
    // both filter the referenced object by this key, and the engine refuses
    // every filter on a field computed on read: the picker then lists nothing
    // and every import of the column fails its lookup.
    filtered: true,
    filteredPrescription:
      'Point the entry at a stored field of the referenced object that holds the same value, '
      + 'written as `{ field: \'this_record_field\', param: \'stored_referenced_field\' }`, or drop '
      + 'the entry.',
  },
];

/**
 * The hints at a roll-up filter key (#31224), one line each: the position's
 * remedy for each verdict {@link judgeSummaryFilter} gives. An unknown key's
 * verdict carries the "Did you mean" that names the nearest field.
 */
const SUMMARY_FILTER_PRESCRIPTION =
  'Fix the key — `summaryOperations.filter` runs on the child object `summaryOperations.object` '
  + 'names, so each key is a field of that child, not of the object that owns this summary.';
const SUMMARY_FILTER_DENORMALISE =
  'Denormalise the value onto the child object (a stored field, written when its source changes) '
  + 'and filter on that field.';

/** A plain condition object with no `$` key — the nested-relation form when it sits under a relation. */
function isNoOperatorObject(v: unknown): v is AnyRec {
  return isRec(v) && !Object.keys(v).some((k) => k.startsWith('$'));
}

/** The nested spelling the engine serves for a dotted relation key (#20802), one level only. */
function nestedRoute(head: string, rest: string[]): string {
  return rest.length === 1
    ? `{ ${head}: { ${rest[0]}: VALUE } }`
    : `{ ${head}: { FIELD: VALUE } } (one level only)`;
}

/**
 * {@link resolveFieldPath}, or — at a position whose reader takes the name
 * verbatim — the one-name verdict: a dotted name there is not a path to walk,
 * it is a name no field carries.
 */
function resolveName(
  graph: ObjectGraph,
  objectName: string,
  name: string,
  verbatim: boolean,
): FieldPathVerdict | undefined {
  if (!verbatim || !name.includes('.')) return resolveFieldPath(graph, objectName, name);
  if (!graph.has(objectName)) return { kind: 'unknowable', reason: 'object-not-in-stack', object: objectName };
  const obj = graph.get(objectName);
  if (!obj) return { kind: 'unknowable', reason: 'no-field-map', object: objectName };
  return { kind: 'field-unknown', object: objectName, field: name, candidates: obj.names };
}

/**
 * Validate every object's own field-name lists, and its fields' field-level
 * lists, against the object graph. Returns findings (empty = clean). Pure
 * `(stack) => Finding[]`; no I/O, and safe on both the schema-parsed stack and
 * the raw config the `lint` path carries.
 */
export function validateObjectFieldRefs(stack: AnyRec): ObjectFieldRefFinding[] {
  const findings: ObjectFieldRefFinding[] = [];
  if (!isRec(stack)) return findings;

  const graph: ObjectGraph = indexServedObjectGraph(stack);
  if (graph.size === 0) return findings;

  /**
   * Resolve one name and push the finding when it misses. `true` = reported.
   * Every position funnels through here, so the message shape — the verdict's
   * account, and the position's prescription as the hint — is one
   * shape across the family.
   */
  const judge = (at: {
    against: string;
    name: string;
    verbatim: boolean;
    subject: string;
    where: string;
    path: string;
    prescription: string;
  }): boolean => {
    const verdict = resolveName(graph, at.against, at.name, at.verbatim);
    if (isUnjudgeable(verdict) || !verdict) return false;
    const account = describeFieldPathVerdict(verdict, at.name, at.subject);
    if (!account) return false; // the name resolves — nothing to say
    findings.push({
      severity: 'error',
      rule: OBJECT_FIELD_REF_UNKNOWN,
      where: at.where,
      path: at.path,
      // [#22161] The shared field-path sentence alone; what the miss costs at
      // each position is `os explain object-field-ref-unknown`. The hint is
      // the position's remedy alone: the verdict's "Did you mean" names the
      // nearest field, so the addressed object's field list
      // (`account.detail`) is not echoed.
      message: account.message,
      hint: at.prescription,
    });
    return true;
  };

  /** A finding this position words itself (not the unknown-name verdict). */
  const refuseKey = (at: { where: string; path: string }, message: string, hint: string): void => {
    findings.push({ severity: 'error', rule: OBJECT_FIELD_REF_UNKNOWN, where: at.where, path: at.path, message, hint });
  };

  /**
   * [#34378] Where a path that resolved stops reading ONE value: its AUTHORED
   * first segment on `objectName` when that is multi-valued (a plain path to
   * it, or a hop through it), else — behind a single-valued hop — its
   * authored leaf when that is. A STRUCTURED field (#34562: a member of
   * `STRUCTURED_JSON_TYPES`, `@objectstack/spec/data` — json, address,
   * location, …) holds a list or an object rather than one value, so it has
   * no scalar value either and is
   * named at the same two positions. `what` is the finding's noun for the
   * field. `undefined` = one scalar value, or not judgeable here (a
   * registry-injected column, an object outside the stack).
   */
  const multiValuedSegment = (
    objectName: string,
    segments: readonly string[],
  ): { how: string; field: string; object: string; what: string } | undefined => {
    const nonScalar = (m: GraphField | undefined): string | undefined => {
      if (typeof m?.type !== 'string') return undefined;
      if (isMultiValueField({ type: m.type, multiple: m.multiple === true })) return 'a multi-valued field';
      return STRUCTURED_JSON_TYPES.has(m.type) ? 'a structured field' : undefined;
    };
    const head = graph.get(objectName)?.fields.get(segments[0]!);
    const headWhat = nonScalar(head);
    if (headWhat) {
      return {
        how: segments.length > 1 ? 'goes through' : 'names',
        field: segments[0]!,
        object: objectName,
        what: headWhat,
      };
    }
    if (segments.length < 2) return undefined;
    const verdict = resolveFieldPath(graph, objectName, segments.join('.'));
    if (verdict?.kind !== 'ok' || verdict.injected) return undefined;
    const leafWhat = nonScalar(verdict.meta);
    return leafWhat ? { how: 'ends at', field: verdict.field, object: verdict.object, what: leafWhat } : undefined;
  };

  /**
   * [#42083] {@link multiValuedSegment}'s counterpart under an operator that
   * takes a list ({@link takesRecordList}): where a path that resolved fails
   * to END at one. The first segment of a hop must still read one row, so a
   * multi-valued or structured one is named as there; the segment the path
   * ends at must be multi-valued (`isMultiValueField`). `undefined` = it ends
   * at a list, or not judgeable here (the same two cases).
   */
  const notListSegment: typeof multiValuedSegment = (objectName, segments) => {
    const fault = (m: GraphField | undefined): string | undefined => {
      if (typeof m?.type !== 'string') return undefined;
      if (isMultiValueField({ type: m.type, multiple: m.multiple === true })) return undefined;
      return STRUCTURED_JSON_TYPES.has(m.type) ? 'a structured field' : 'a single-valued field';
    };
    if (segments.length < 2) {
      const what = fault(graph.get(objectName)?.fields.get(segments[0]!));
      return what ? { how: 'names', field: segments[0]!, object: objectName, what } : undefined;
    }
    const head = multiValuedSegment(objectName, segments.slice(0, 1));
    if (head) return { ...head, how: 'goes through' };
    const verdict = resolveFieldPath(graph, objectName, segments.join('.'));
    if (verdict?.kind !== 'ok' || verdict.injected) return undefined;
    const what = fault(verdict.meta);
    return what ? { how: 'ends at', field: verdict.field, object: verdict.object, what } : undefined;
  };

  /** Judge how many values a resolved `$record` path reads against what the entry's operator takes. */
  const judgeRecordArity: ActionParamFilterJudges['judgeRecordArity'] = (at, objectName, segments, entry) => {
    const takesList = takesRecordList(entry);
    const fault = takesList ? notListSegment(objectName, segments) : multiValuedSegment(objectName, segments);
    if (!fault) return;
    refuseKey(
      { where: at.where, path: at.path },
      `${at.subject} "${segments.join('.')}" ${fault.how} "${fault.field}", ${fault.what} on object "${fault.object}"; `
        + (takesList ? RECORD_LIST_RULE : 'a $record comparand is one value under a scalar operator.'),
      takesList ? RECORD_LIST_PRESCRIPTION : at.singleValuedPrescription,
    );
  };

  /** The declared slice of `name` on `objectName` — authored, else registry-injected. */
  const fieldOf = (objectName: string, name: string) => {
    const o = graph.get(objectName);
    return o ? (o.fields.get(name) ?? o.injected.get(name)) : undefined;
  };

  /**
   * [#31224] Judge one roll-up filter against the child object, key by key as
   * AUTHORED, at the four verdicts the aggregate's `where` gives at recompute:
   *
   *  - a key the child lacks — the family's unknown-name verdict;
   *  - a DOTTED key — refused by `assertFilterIsMaterializable` whenever its
   *    head is a relation, a computed or a plain scalar field
   *    (`classifyDottedFilterHead`, the engine's own classification); a
   *    relation head is given the nested spelling the engine serves (#20802);
   *  - a field computed on read (`isVirtualSearchField`, the engine's
   *    predicate) — no column to filter, at the top level or one level down;
   *  - beneath a relation, the nested form is served ONE level deep: each key
   *    a field of the related object, undotted, and not a second relation
   *    holding a condition of its own (`admitRelationCondition`).
   *
   * `$and` / `$or` arms and a `$not` body are descended; other `$` keys are
   * operators and end the descent. An object the stack does not define, or
   * one with no readable field map, is not judged, as at every position.
   */
  const judgeSummaryFilter = (
    node: AnyRec,
    path: string,
    child: string,
    at: { objPath: string; where: string },
    depth = 0,
  ): void => {
    if (depth > 32 || !graph.get(child)) return;
    for (const [key, value] of Object.entries(node)) {
      const here = `${path}.${key}`;
      if (key === '$and' || key === '$or') {
        if (Array.isArray(value)) {
          value.forEach((arm, i) => {
            if (isRec(arm)) judgeSummaryFilter(arm, `${here}[${i}]`, child, at, depth + 1);
          });
        }
        continue;
      }
      if (key === '$not') {
        if (isRec(value)) judgeSummaryFilter(value, here, child, at, depth + 1);
        continue;
      }
      if (key.startsWith('$')) continue;
      const pos = { where: at.where, path: here };
      const subject = here.slice(at.objPath.length + 1);

      if (key.includes('.')) {
        const [head, ...rest] = key.split('.');
        if (!fieldOf(child, head)) {
          judge({ against: child, name: head, verbatim: true, subject, ...pos, prescription: SUMMARY_FILTER_PRESCRIPTION });
          continue;
        }
        const headMeta = fieldOf(child, head)!;
        const headClass = classifyDottedFilterHead(headMeta as never);
        if (headClass === 'relation') {
          refuseKey(
            pos,
            `"${key}" is a dotted path through the relation "${head}" of "${child}"; the roll-up's `
              + 'query refuses a dotted key, so every recompute fails.',
            `Nest the condition beneath the relation field: ${nestedRoute(head, rest)}.`,
          );
        } else if (headClass !== null) {
          refuseKey(
            pos,
            `"${key}" is a dotted path into "${head}", a ${headMeta.type} field of "${child}"; no `
              + 'backend serves the path, so every recompute fails and the summary stays stale.',
            SUMMARY_FILTER_DENORMALISE,
          );
        }
        continue;
      }

      const meta = fieldOf(child, key);
      if (!meta) {
        judge({ against: child, name: key, verbatim: true, subject, ...pos, prescription: SUMMARY_FILTER_PRESCRIPTION });
        continue;
      }
      if (isVirtualSearchField(meta as never)) {
        refuseKey(
          pos,
          `"${key}" is a ${meta.type} field of "${child}", computed on read, so the roll-up's `
            + 'query has no column to filter and every recompute fails.',
          SUMMARY_FILTER_DENORMALISE,
        );
        continue;
      }
      if (classifyDottedFilterHead(meta as never) !== 'relation' || !isNoOperatorObject(value)) continue;

      // The nested-relation form, one level (#20802).
      const target = meta.reference;
      if (!target || !graph.get(target)) continue;
      const keys = Object.keys(value);
      if (keys.length === 0) {
        refuseKey(
          pos,
          `the condition beneath the relation "${key}" names no field of "${target}", so the `
            + "roll-up's query refuses it and every recompute fails.",
          `Name a field of "${target}": { ${key}: { FIELD: VALUE } }.`,
        );
        continue;
      }
      for (const inner of keys) {
        const innerPath = `${here}.${inner}`;
        const innerPos = { where: at.where, path: innerPath };
        const innerSubject = innerPath.slice(at.objPath.length + 1);
        if (inner.includes('.')) {
          refuseKey(
            innerPos,
            `"${inner}" is a dotted path beneath the relation "${key}"; the nested condition `
              + 'reaches one level only, so every recompute fails.',
            SUMMARY_FILTER_DENORMALISE,
          );
          continue;
        }
        const innerMeta = fieldOf(target, inner);
        if (!innerMeta) {
          judge({ against: target, name: inner, verbatim: true, subject: innerSubject, ...innerPos, prescription:
            `Fix the key — beneath the relation "${key}" each key is a field of "${target}".` });
          continue;
        }
        if (classifyDottedFilterHead(innerMeta as never) === 'relation' && isNoOperatorObject(value[inner])) {
          refuseKey(
            innerPos,
            `"${inner}" is itself a relation of "${target}" holding a condition; the nested `
              + 'condition reaches one level only, so every recompute fails.',
            SUMMARY_FILTER_DENORMALISE,
          );
          continue;
        }
        if (isVirtualSearchField(innerMeta as never)) {
          refuseKey(
            innerPos,
            `"${inner}" is a ${innerMeta.type} field of "${target}", computed on read, so the `
              + 'related read has no column to filter and every recompute fails.',
            SUMMARY_FILTER_DENORMALISE,
          );
        }
      }
    }
  };

  const objects = asArray(stack.objects);
  for (let oi = 0; oi < objects.length; oi++) {
    const obj = objects[oi];
    if (!isRec(obj)) continue;
    const objName = typeof obj.name === 'string' && obj.name.length > 0 ? obj.name : undefined;
    if (!objName) continue;

    // ── Skips 1 & 2, once for the whole object ──
    // An object with no entry, or a null entry (no readable field map), is
    // `resolveFieldPath`'s `unknowable` — asking per entry would report the
    // same non-answer once per list member.
    const owner = graph.get(objName);
    if (!owner) continue;

    const label = `object "${objName}"`;
    const objPath = `objects[${oi}]`;

    for (const position of LIST_POSITIONS) {
      const host = position.block === '' ? obj : obj[position.block];
      if (!isRec(host)) continue;
      const hostPath = position.block === '' ? objPath : `${objPath}.${position.block}`;

      // The canonical key, else the retired alias at the same position.
      const written = Array.isArray(host[position.key])
        ? position.key
        : (position.retiredAlias && Array.isArray(host[position.retiredAlias]))
          ? position.retiredAlias
          : undefined;
      if (!written) continue;
      const list = host[written] as unknown[];

      list.forEach((entry, i) => {
        if (typeof entry !== 'string' || entry.length === 0) return;
        judge({
          against: objName,
          name: entry,
          verbatim: false,
          subject: `${written}[${i}]`,
          where: `${label} › ${written}`,
          path: `${hostPath}.${written}[${i}]`,
          prescription: position.prescription,
        });
      });
    }

    // ── nameField / displayNameField — the title pointer, verbatim (#33101) ──
    // The parse copies the alias onto `nameField` when that is absent, so a
    // name the two share is one miss: reported once, at the alias the author
    // wrote, and `nameField` is judged only when it says something else.
    const nameField = nameOf(obj.nameField);
    const displayNameField = nameOf(obj.displayNameField);
    for (const [key, name] of [
      ['nameField', nameField !== displayNameField ? nameField : undefined],
      ['displayNameField', displayNameField],
    ] as const) {
      if (!name) continue;
      judge({
        against: objName,
        name,
        verbatim: true,
        subject: key,
        where: `${label} › ${key}`,
        path: `${objPath}.${key}`,
        prescription: TITLE_POINTER_PRESCRIPTION,
      });
    }

    // ── activityMilestones[i].field — the watched field, verbatim (#33101) ──
    const milestones = Array.isArray(obj.activityMilestones) ? obj.activityMilestones : [];
    milestones.forEach((milestone, mi) => {
      const name = isRec(milestone) ? nameOf(milestone.field) : undefined;
      if (!name) return;
      judge({
        against: objName,
        name,
        verbatim: true,
        subject: `activityMilestones[${mi}].field`,
        where: `${label} › activityMilestones`,
        path: `${objPath}.activityMilestones[${mi}].field`,
        prescription: MILESTONE_POSITION.prescription,
      });
    });

    // ── indexes[i].fields[j] — verbatim physical column names ──
    const indexes = Array.isArray(obj.indexes) ? obj.indexes : [];
    indexes.forEach((index, xi) => {
      if (!isRec(index) || !Array.isArray(index.fields)) return;
      index.fields.forEach((entry, j) => {
        const name = nameOf(entry);
        if (!name) return;
        judge({
          against: objName,
          name,
          verbatim: true,
          subject: `indexes[${xi}].fields[${j}]`,
          where: `${label} › indexes[${xi}].fields`,
          path: `${objPath}.indexes[${xi}].fields[${j}]`,
          prescription: INDEX_POSITION.prescription,
        });
      });
    });

    // ── fields.<f>.<key>[i] — the field-level lists ──
    for (const field of recordsOf(obj.fields)) {
      const fieldName = nameOf(field.name);
      if (!fieldName) continue;
      const meta = owner.fields.get(fieldName);
      /** The field's target, on the types whose readers read the slot's REFERENCE names. */
      const targetOn = (slot: FieldNameSlot): string | undefined => {
        if (!meta?.type || !(slot.referenceTypes ?? PICKER_FIELD_TYPES).has(meta.type)) return undefined;
        if (meta.reference) return meta.reference;
        // A tree is a self-reference: the registry writes its own object's name
        // onto a tree that names none (`materializeTreeSelfReferences`).
        return slot.treeSelfTarget && meta.type === 'tree' ? objName : undefined;
      };

      // A name already reported at an entry is not reported a second time
      // against the other object (the `dependsOn` pair): one fix answers both.
      const reported = new Set<string>();

      for (const slot of FIELD_NAME_SLOTS) {
        const list = field[slot.key];
        if (!Array.isArray(list)) continue;
        if (slot.pickerOnly && !(meta?.type && PICKER_FIELD_TYPES.has(meta.type))) continue;
        const against = slot.address === 'owner' ? objName : targetOn(slot);
        if (!against) continue;

        list.forEach((entry, i) => {
          const read = slot.read(entry);
          if (!read) return;
          const at = `${slot.key}[${i}]`;
          if (!slot.ownFinding && reported.has(`${at}=${read.name}`)) return;
          const subject = `fields.${fieldName}.${at}${read.suffix}`;
          const where = `${label} › fields.${fieldName}.${slot.key}`;
          const path = `${objPath}.fields.${fieldName}.${at}${read.suffix}`;

          // A path past the slot's hop bound is refused at the first segment
          // beyond it, whatever the earlier segments resolve to: no reader
          // walks it, so the rest is not worth resolving.
          const segments = read.name.split('.');
          if (slot.maxHops !== undefined && segments.length - 1 > slot.maxHops) {
            const past = segments[slot.maxHops];
            refuseKey(
              { where, path },
              `${subject} "${read.name}" takes a second hop at "${past}"; it reads at most one relationship hop `
                + `from the record being edited.`,
              slot.prescription,
            );
            return;
          }

          const hit = judge({
            against,
            name: read.name,
            verbatim: slot.verbatim,
            subject,
            where,
            path,
            prescription: slot.prescription,
          });
          if (hit && !slot.ownFinding) reported.add(`${at}=${read.name}`);

          // [#37717] A name the reader filters by must name a field it can
          // filter: one computed on read has no column, so the engine refuses
          // the filter and the reader gets no answer at all.
          if (!hit && slot.filtered) {
            const named = graph.get(against)?.fields.get(read.name);
            if (named && isVirtualSearchField(named as never)) {
              refuseKey(
                { where, path },
                `${subject} "${read.name}" is a ${named.type} field of "${against}", computed on read: `
                  + 'no record-picker query or import lookup can filter on it.',
                slot.filteredPrescription ?? slot.prescription,
              );
            }
          }

          // [#34378] A path that names real fields can still read a LIST: a
          // multi-valued head, or a multi-valued leaf behind one hop — or
          // (#34562) an OBJECT: a structured head or leaf. The comparand is
          // one value under a scalar operator, so it is refused.
          // [#42083] Under `notIn` it must read a list, and is judged for that.
          if (!hit && slot.singleValued) {
            judgeRecordArity(
              { subject, where, path, singleValuedPrescription: slot.singleValuedPrescription ?? slot.prescription },
              against,
              segments,
              entry,
            );
          }
        });
      }

      // ── fields.<f>.summaryOperations.filter — keys of the CHILD (#31224) ──
      const ops = meta?.type === 'summary' && isRec(field.summaryOperations) ? field.summaryOperations : undefined;
      const child = ops ? nameOf(ops.object) : undefined;
      if (ops && child && isRec(ops.filter)) {
        judgeSummaryFilter(ops.filter, `${objPath}.fields.${fieldName}.summaryOperations.filter`, child, {
          objPath,
          where: `${label} › fields.${fieldName}.summaryOperations.filter`,
        });
      }
    }
  }

  // ── actions[].params[].lookupFilters — a param's own picker filters ──
  // The walk lives in the sibling module; the judges are this rule's.
  judgeActionParamLookupFilters(stack, graph, { judge, refuseKey, judgeRecordArity });

  return findings;
}
