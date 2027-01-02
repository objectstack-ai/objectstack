// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0061 — searchable set] `searchableFields` entries must name a field the
 * object actually has — and, on a list view, one the runtime will agree to scan.
 *
 * `searchableFields` is `z.array(z.string())` in both `object.zod.ts` and the
 * list-view schema, so nothing checks that an entry resolves to anything. Rename
 * a field and the old name stays behind: Zod-valid, shipped, and pointing at a
 * column that no longer exists.
 *
 * ── Why a stale entry is not merely inert ────────────────────────────────
 *
 * The engine tolerates it. `resolveSearchFields` (`@objectstack/objectql`)
 * filters the declaration down to fields that exist —
 * `searchableFields?.filter((f) => all[f])` — so a stale name is dropped
 * without a word. That tolerance is what makes the drift invisible, and it
 * fails in the direction nobody expects:
 *
 *   - Some entries stale → `$search` quietly scans a NARROWER set than the
 *     object declares. Records that should match do not, and the response is
 *     indistinguishable from "no such record".
 *   - EVERY entry stale → the filtered set is empty, so resolution falls
 *     through to the AUTO-DEFAULT (name/title + short-text fields). A
 *     declaration whose entire purpose is to CHOOSE the searchable set ends up
 *     selecting a set the author never wrote — the same "asked narrower,
 *     answered wider" inversion #4226 closed on the projection axis.
 *
 * And it does not stay quiet downstream. objectui's list search echoes
 * `schema.searchableFields` verbatim as the `$searchFields` override, so once
 * the REST read path validates that override against the object (#4254), a
 * stale declaration the engine had been silently skipping becomes a `400
 * INVALID_FIELD` on every list search for that object — a request-time break
 * whose cause is an authoring typo made long before.
 *
 * Hence `error`, not the advisory level the other field-existence rules use
 * (`page-field-unknown`, `form-field-unknown`, `semantic-role-field-unknown`
 * are all warnings). Those describe a consumer that SKIPS an unknown name and
 * renders the rest; this one describes a declaration that either selects the
 * wrong set or refuses the request outright. It is the same call
 * `validate-flow-template-paths` makes for a filter-position token: gating when
 * the miss widens the query rather than shrinking the page.
 *
 * ── What is checked ──────────────────────────────────────────────────────
 *
 * 1. EXISTENCE, on every surface (`searchable-field-unknown`): an entry that
 *    resolves to no field at all is drift, whatever declared it.
 *
 * 2. RUNTIME ADMISSIBILITY, on view-level narrowings only
 *    (`searchable-field-unsearchable`, #4830): a list view's
 *    `searchableFields` is echoed verbatim by clients as the `$searchFields`
 *    override, and the #4254 ingress gate
 *    (`assertSearchFieldsAreSearchable`, `@objectstack/metadata-protocol`)
 *    refuses any entry outside the object's server-resolved allowed set — so
 *    ONE lookup-typed entry 400s EVERY toolbar search on that list, for every
 *    role, and until #4830 `compile`/`validate` passed it in silence. The
 *    allowed set here is computed by the very function the runtime gate and
 *    the engine consult — {@link resolveSearchFieldResolution}
 *    (`@objectstack/spec/data`) — never by a second copy of its type list, so
 *    linter, gate and engine cannot drift apart (the same one-source move
 *    #4254 made between gate and engine).
 *
 * 3. VIRTUALITY, on EVERY surface — the object's own set included
 *    (`searchable-field-unsearchable`, #6674): a `formula` entry names a real
 *    field, so check 1 passes it, and the runtime's declared branch admitted
 *    it verbatim — but the value is computed on read with no stored column, so
 *    the scan looks at nothing. Measured 0 rows on driver-memory and 0 rows
 *    WITH NO ERROR on driver-sql. Since #6674 the spec resolution drops such
 *    an entry and both enforcement faces refuse it by name.
 *
 * 4. CREDENTIALS, on EVERY surface — the object's own set included
 *    (`searchable-field-unsearchable`): a `secret` or `password` entry names a
 *    real, stored field, so checks 1 and 3 pass it — but since the engine's
 *    ADR-0100 search withhold the expansion leaves every credential column out
 *    of the field map it resolves over (`expandSearchOnAst`,
 *    `@objectstack/objectql`, by `collectCredentialFields`), an author-declared
 *    one included, and says nothing. The declared set is silently narrower
 *    than written, and a declaration naming ONLY credential fields falls
 *    through to the auto-default set — #4254's "asked narrower, answered
 *    wider" again. Judged by the spec's own predicate
 *    ({@link isCredentialFieldType}, `@objectstack/spec/data`), the one that
 *    engine collector reads, so linter and engine cannot disagree about which
 *    types are credentials. The withhold is exemption-free (a better-auth
 *    `password` is withheld too), and so is this check.
 *
 *    `error`, the virtual entry's severity, deliberately and for the virtual
 *    entry's reason: the entry can never match wherever it is declared, and a
 *    narrowing the runtime makes in silence gets its word at build time. A
 *    warning would leave `os validate` passing a declaration the runtime does
 *    not honour, which is the gap this check exists to close. The remedy has
 *    one form — drop the entry — since no mirror of a credential onto a
 *    searchable column is a fix: that would publish the very value the
 *    withhold protects.
 *
 * 5. LINKED RECORDS, on EVERY surface (`searchable-field-by-record-id`,
 *    WARNING): a `lookup`, `master_detail`, `user` or `tree` entry the runtime
 *    admits is scanned, over the one thing the column stores: the related
 *    record's id. An author who lists it means the related record's NAME, types
 *    that name, and gets an empty list that reads as "no such record". Nothing
 *    is refused and the scan can match an id, so it is a warning and never
 *    gates. It is the search twin of `sort-field-by-record-id`, and like it
 *    judges the columns the platform injects (`owner_id`) too. An entry another
 *    check already reports is not reported twice.
 *
 * The OBJECT's own `searchableFields` stays existence-only OTHERWISE, and the
 * dividing line is STORAGE, not search quality: the runtime's declared branch
 * filters by existence and scannability, never by type taste, so a lookup or
 * json column declared THERE is admitted to the resolved set: neither a 400
 * nor an error. What it then contributes is the `$search` expansion's call
 * (`expandSearchToFilter`, `@objectstack/objectql`). A single-valued lookup
 * becomes an `$icontains` over the stored foreign key (a `multiple: true` one,
 * a `$contains` membership match) — narrow, rarely useful, but a scan that
 * CAN match. A column whose declared type can never hold a string — the
 * text-operator door's `door-refusal` verdict (`textOperatorDoorVerdict`,
 * `@objectstack/spec/data`), json among them — is admitted but contributes NO
 * clause, and a set made only of such columns answers no rows, never an
 * error. REFUSING either would reject metadata the runtime accepts — the
 * false finding that makes authors stop trusting the linter (ADR-0072 D1).
 * A virtual entry is the
 * opposite case: no column exists on any driver, so admitting it is the
 * fail-open #4254 closed one axis over, surviving on the known-but-virtual
 * axis.
 *
 * Three skips keep false positives near zero (ADR-0072 D1):
 *
 *   1. An object this stack does not define. It may come from another package,
 *      and a field map we cannot see cannot be judged (the same skip the
 *      page/flow/widget rules take).
 *   2. An object that declares no field map at all — external objects and
 *      datasource-introspected schemas whose columns are resolved at runtime.
 *   3. Registry-injected system columns, which exist at runtime but never
 *      appear in authored `fields` — the package-shared `SYSTEM_FIELDS`
 *      (`system-fields.ts`), derived from the spec's own declarations rather
 *      than hand-copied (#4330). The admissibility check also skips them:
 *      their runtime field metadata (type, hidden) is registry-owned and not
 *      visible here, and judging a column we cannot see risks the false
 *      positive this list exists to avoid. (Cost asymmetry: a system column
 *      the runtime would refuse — `created_by` in a view's narrowing — is a
 *      missed finding, not a wrong one.)
 *
 * Skip 3 answers EXISTENCE, and since commit b849e6911 it no longer ends the matter. On an
 * ADR-0015 `external` object the platform registers its injected anchors and
 * provisions no storage behind them (#7865 / #8116), so `owner_id` there is
 * addressable and empty on every record. Existence rightly stays silent —
 * PROVENANCE is a second question, asked only of the names skip 3 already
 * decided not to flag, and answered by the per-object index
 * ({@link indexUnprovisionedAnchors}) rather than the object-independent union.
 * A declared anchor survives into the resolved allow-list and the view's
 * `$searchFields` narrowing, so it reads as search coverage and scans a column
 * that can never match — #4830's own failure mode reached by a different route.
 * WARNING, never gating, for #4330's cost asymmetry: the remote schema is not
 * visible to this pass, so the finding describes a degradation, not a refusal
 * (the same call `warnUnprovisionedAnchors` makes in `validate-expressions.ts`
 * and the four filter/binding rules #8340 wired).
 *
 * Dotted paths are NOT skipped here, unlike every sibling rule. Elsewhere
 * `owner_id.name` is left alone because the query engine resolves the traversal;
 * search does not — `resolveSearchFields` matches the field map by exact string,
 * so a dotted entry is dropped exactly like a typo. Skipping it would exempt the
 * one wrong spelling most likely to be borrowed from `select`/`sort`.
 */

import {
  resolveSearchFieldResolution,
  isCredentialFieldType,
  isVirtualSearchField,
  SEARCH_AUTO_EXCLUDED_FIELDS,
  SEARCH_FLAG_EXCLUDED_TYPES,
  type SearchFieldMeta,
} from '@objectstack/spec/data';
import { objectsAsServed, recordsOf, RELATIONSHIP_FIELD_TYPES, suggestName } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';
import {
  SYSTEM_FIELDS,
  indexUnprovisionedAnchors,
  injectedColumnDefsFor,
  unprovisionedAnchorFix,
  unprovisionedAnchorVerdict,
  unprovisionedInjectedColumnsFor,
} from './system-fields.js';

export const SEARCHABLE_FIELD_UNKNOWN = 'searchable-field-unknown';
export const SEARCHABLE_FIELD_UNSEARCHABLE = 'searchable-field-unsearchable';
export const SEARCHABLE_FIELD_UNPROVISIONED = 'searchable-field-unprovisioned';
export const SEARCHABLE_FIELD_BY_RECORD_ID = 'searchable-field-by-record-id';

export type SearchableFieldSeverity = 'error' | 'warning';

export interface SearchableFieldFinding {
  /** `error` where the entry narrows, widens or refuses the search; `warning` where it is scanned and misleads (see module note). */
  severity: SearchableFieldSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `object "crm_lead"`. */
  where: string;
  /** Config path, e.g. `objects[0].searchableFields[2]`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
  /**
   * The names this finding's user sentence interpolates
   * (`validate-searchable-fields.user-text.ts`): set on
   * `searchable-field-unprovisioned` and `searchable-field-by-record-id`, the
   * advisories the publish door returns.
   * The errors carry none.
   */
  userTextParams?: UserTextParams;
}

/**
 * Which runtime judgment applies to the declaration being checked:
 *
 * - `'canonical'` — the object's own `searchableFields`. The runtime honors
 *   any entry that exists and has a stored column to scan (existence- and
 *   scannability-filtered, never type-filtered), apart from the credential
 *   columns the engine withholds, so existence, virtuality and credentials
 *   are checked and nothing else (#6674, module note check 4).
 * - `'narrowing'` — a list view's `searchableFields` (metadata or react
 *   surface). Clients echo it as the `$searchFields` override, which the
 *   #4254 ingress gate intersects with the object's allowed set — entries the
 *   runtime would refuse are flagged (#4830).
 */
export type SearchableFieldRole = 'canonical' | 'narrowing';

type AnyRec = Record<string, unknown>;

/**
 * [#22161] The verdict clause for a virtual (`formula`) entry, shared by the
 * SEARCH and SORT axes (`sort-field-unsortable` reads it from here) so the two
 * rules state the one storage fact in one wording. Each rule appends its own
 * consequence; the measured reading behind it is each id's `os explain` entry.
 */
export function virtualFieldClause(vtype: string | undefined): string {
  return `a virtual '${vtype}' field: its value is computed on read and never stored`;
}

/**
 * [#22161] The object's declared searchable set as a verdict quotes it: the
 * first three names, then a count, so a long declaration cannot stretch the
 * one-line verdict (the `fix:` line names where the set is declared).
 */
function declaredRoster(names: readonly string[]): string {
  const shown = names.slice(0, 3).join(', ');
  return names.length > 3 ? `${shown} (and ${names.length - 3} more)` : shown;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * The slice of an object the search checks resolve against: the authored
 * field map (existence + the `type`/`hidden` meta search resolution reads),
 * plus the object's own declarations the runtime's resolution consumes.
 * `null` when the object declares no readable field map (external /
 * introspected — nothing to judge against).
 */
export interface ObjectSearchTarget {
  /** Authored field names, for the existence check. */
  names: Set<string>;
  /** name → the metadata slice `resolveSearchFieldResolution` reads. */
  fields: Record<string, SearchFieldMeta>;
  /** The object's own `searchableFields`, when declared as an array. */
  searchableFields?: string[];
  /** `nameField` / `displayNameField` — ordering only, passed for parity. */
  displayField?: string;
  /**
   * The fields that store the id of ANOTHER record (`RELATIONSHIP_FIELD_TYPES`),
   * each with its type and the name a user sentence shows for it: the authored
   * ones, and the stored columns the registry injects on this object
   * (`owner_id`), which carry no label and show their API name. Optional: a caller that built
   * its own target without it is asked nothing about linked records.
   */
  linkedFields?: ReadonlyMap<string, { type: string; shownName: string }>;
  /**
   * The name a USER sentence shows for the object
   * (`validate-searchable-fields.user-text.ts`): its stored `label` when that
   * is a non-blank string, else its API name ({@link userTextName}). Only
   * `userTextParams` read it; `where`, `message` and `hint` keep the API name
   * (ruling of record on analysis 7397883558, option B). Carried on the target
   * so every surface that runs {@link checkSearchableFieldList} (the metadata
   * rule and a react page's `<ListView>`) names the object the same way.
   */
  shownName: string;
}

/**
 * The name a USER sentence shows for an object: its stored `label` when that
 * is a non-blank string, else `fallback`, the API name. A blank label or an
 * inline locale map (not a plain string) falls back.
 */
function userTextName(doc: unknown, fallback: string): string {
  const label = doc && typeof doc === 'object' ? (doc as AnyRec).label : undefined;
  return typeof label === 'string' && label.trim() !== '' ? label : fallback;
}

/**
 * Read both field-map shapes (name-keyed map, legacy array of `{ name }`) into
 * the target slice, or `null` when the object declares no readable field map.
 */
function declaredFieldTarget(obj: AnyRec, name: string): ObjectSearchTarget | null {
  const fields = obj.fields;
  if (!fields || typeof fields !== 'object') return null;
  const names = new Set<string>();
  const metas: Record<string, SearchFieldMeta> = {};
  const linkedFields = new Map<string, { type: string; shownName: string }>();
  for (const f of recordsOf(fields)) {
    const n = strName(f.name);
    if (!n) continue;
    names.add(n);
    metas[n] = {
      type: typeof f.type === 'string' ? f.type : undefined,
      hidden: f.hidden === true,
      // The field's own opt-in: with no `searchableFields` declared, the
      // runtime resolution admits a field marked `searchable: true` (ruling
      // record 6573569376), so a narrowing naming it is accepted there.
      searchable: f.searchable === true,
    };
    if (typeof f.type === 'string' && RELATIONSHIP_FIELD_TYPES.has(f.type)) {
      linkedFields.set(n, { type: f.type, shownName: userTextName(f, n) });
    }
  }
  if (names.size === 0) return null;
  // An injected column with no storage behind it stores no id either: that is
  // `searchable-field-unprovisioned`'s fact, not a linked record.
  const unstored = unprovisionedInjectedColumnsFor(obj);
  for (const [n, def] of injectedColumnDefsFor(obj)) {
    const type = def.type;
    if (!names.has(n) && !unstored.has(n) && typeof type === 'string' && RELATIONSHIP_FIELD_TYPES.has(type)) {
      linkedFields.set(n, { type, shownName: n });
    }
  }
  const searchableFields = Array.isArray(obj.searchableFields)
    ? obj.searchableFields.filter((e): e is string => typeof e === 'string')
    : undefined;
  return {
    names,
    fields: metas,
    searchableFields,
    displayField: strName(obj.nameField) ?? strName(obj.displayNameField),
    linkedFields,
    shownName: userTextName(obj, name),
  };
}

/**
 * The object's ALLOWED search-field set, judged by the SAME function the
 * runtime ingress gate and the engine consult (`resolveSearchFieldResolution`,
 * `@objectstack/spec/data`) — the one-source-of-truth requirement of #4830.
 *
 * One seam papered over deliberately: the runtime resolves the declared branch
 * against the REGISTRY field map (authored + injected system columns), while
 * this rule only sees authored `fields`. A declared entry naming a system
 * column (`searchableFields: ['name', 'created_at']`) must therefore survive
 * the resolution's existence filter exactly as it does at runtime, so such
 * entries get a stub meta ({}). The stub cannot leak into the auto-default:
 * `autoDefaultFields` requires a readable searchable `type`, which a stub
 * never has.
 */
function resolveAllowedSet(target: ObjectSearchTarget): {
  allowed: Set<string>;
  source: 'declared' | 'auto';
  declaredList: string[];
} {
  let fields = target.fields;
  const systemDeclared = (target.searchableFields ?? []).filter(
    (f) => !target.names.has(f) && SYSTEM_FIELDS.has(f),
  );
  if (systemDeclared.length > 0) {
    fields = { ...fields };
    for (const f of systemDeclared) fields[f] = {};
  }
  const { allowed, source } = resolveSearchFieldResolution({
    fields,
    searchableFields: target.searchableFields,
    displayField: target.displayField,
  });
  return { allowed: new Set(allowed), source, declaredList: allowed };
}

/**
 * object name → the search-target slice. `null` marks an object with no
 * readable field map, so "declared nothing" stays distinguishable from "not in
 * stack". Exported alongside `checkSearchableFieldList` so every surface that
 * authors a searchable set resolves against the identical index (#4329).
 *
 * [#30608] This is the DECLARED reading, and stays one: it reads the objects
 * it is handed, folds no `objectExtensions` entry, and is the primitive the
 * served readings compose ({@link indexServedSearchTargets}, and the sort
 * rule's `indexServedSortFields`, which hands it pre-served objects and reads
 * its `null` skip off the declared ones). Changing it would move every
 * out-of-repo caller of this exported core at once. Both in-repo search
 * surfaces read the served index: `validateSearchableFields` and a react
 * page's `<ListView searchableFields>` (`validate-react-page-props`), whose
 * `$searchFields` override reaches the same ingress gate, which resolves the
 * set against `registry.getObject` (`resolveQueryFields`, metadata-protocol),
 * the folded object.
 */
export function indexObjectSearchTargets(
  stack: Record<string, unknown>,
): Map<string, ObjectSearchTarget | null> {
  const fieldsByObject = new Map<string, ObjectSearchTarget | null>();
  if (!isRec(stack)) return fieldsByObject;
  for (const obj of recordsOf(stack.objects)) {
    const name = strName(obj.name);
    if (name) fieldsByObject.set(name, declaredFieldTarget(obj, name));
  }
  return fieldsByObject;
}

/**
 * [#30608] {@link indexObjectSearchTargets} over the objects as SERVED
 * (`objectsAsServed`, the package's one fold): the runtime resolves a
 * searchable set against the registry's merged object (`resolveQueryFields`
 * reads `registry.getObject`, metadata-protocol; the engine's search
 * expansion reads the same schema), so a field an `objectExtensions` entry of
 * the same artifact adds is a field of the object, and an owner's field an
 * extension re-declares is judged on the extension's definition, which
 * replaces the owner's whole (the registry's `mergeObjectDefinitions`).
 *
 * - The type, `hidden` and `searchable` meta are the field's definition, so a
 *   field two packages tie on keeps its name (read off the served objects,
 *   ties kept), is no linked field, and gets a stub meta (`{}`),
 *   the way `resolveAllowedSet` stubs a system column: existence holds, the
 *   virtual and credential checks have no type to read, and the auto-default
 *   admissibility pass reads an unreadable type as unresolvable, not wrong.
 * - An object that declares no field map keeps its declared `null` (skip ②),
 *   extended or not: an extension adding to an introspected schema does not
 *   make the rest of it knowable.
 * - The object's own `searchableFields`, `nameField` and `displayNameField`
 *   are the owner's: only the fields move in the fold.
 */
export function indexServedSearchTargets(
  stack: Record<string, unknown>,
): Map<string, ObjectSearchTarget | null> {
  if (!isRec(stack)) return new Map();
  const served = objectsAsServed(stack);
  // Names from the served objects, ties kept, THEN the tied metas blanked: a
  // target built from the tie-dropped objects is `null` when every served
  // field is tied, which would turn the existence check off.
  const out = indexObjectSearchTargets({ objects: served.objects });
  for (const [name, tiedKeys] of served.tied) {
    const target = out.get(name);
    if (!target) continue;
    for (const key of tiedKeys) target.fields[key] = {};
    target.linkedFields = new Map([...(target.linkedFields ?? [])].filter(([key]) => !tiedKeys.has(key)));
  }
  for (const [name, target] of indexObjectSearchTargets(stack)) {
    if (target === null) out.set(name, null);
  }
  return out;
}

/**
 * Check one `searchableFields` array against the target `fieldsByObject`
 * holds for `objectName` — the shared core behind every surface that authors a
 * searchable set: the object/list-view metadata walked by
 * `validateSearchableFields` below, and the react page surface
 * (`<ListView searchableFields={…}>`, `validate-react-page-props`), which
 * reuses it so the two surfaces agree on what counts as a field — same three
 * skips, same dotted-path strictness (#4329), same runtime-admissibility
 * judgment for a view-level narrowing (#4830).
 *
 * `subject` names the declaration for the message, since an object's own set
 * and a view's narrowing of it are fixed differently; the entry index is
 * appended to `path` so the author can go straight to the stale name. `role`
 * picks the runtime judgment to mirror — see {@link SearchableFieldRole};
 * every list-view surface is a `'narrowing'`, which is the default.
 */
export function checkSearchableFieldList(
  declared: unknown,
  objectName: string | undefined,
  fieldsByObject: ReadonlyMap<string, ObjectSearchTarget | null>,
  where: string,
  path: string,
  subject: string,
  role: SearchableFieldRole = 'narrowing',
  // [commit b849e6911] `objectName -> its unprovisioned injected anchors`
  // ({@link indexUnprovisionedAnchors}). OPTIONAL, and its absence means
  // exactly one thing: this caller did not build the index, so the provenance
  // question goes unasked and only existence/admissibility are answered — the
  // behaviour before commit b849e6911, preserved for out-of-repo callers of this exported
  // core (cloud graph-lint, the AI authoring path). Every in-repo caller passes
  // it: `validateSearchableFields` below and `validate-react-page-props`.
  unprovisionedAnchors?: ReadonlyMap<string, ReadonlySet<string>>,
): SearchableFieldFinding[] {
  const findings: SearchableFieldFinding[] = [];
  if (!Array.isArray(declared) || declared.length === 0) return findings;
  if (!objectName) return findings; // nothing to resolve against
  if (!fieldsByObject.has(objectName)) return findings; // ① object from another package
  const target = fieldsByObject.get(objectName);
  if (!target) return findings; // ② external / introspected — no authored field map

  const known = target.names;
  const anchors = unprovisionedAnchors?.get(objectName);
  const resolution = role === 'narrowing' ? resolveAllowedSet(target) : undefined;

  for (let i = 0; i < declared.length; i++) {
    const entry = declared[i];
    // Pre-parse input may carry junk here; a non-string is a SHAPE error the
    // schema owns, not a dangling reference.
    const name = strName(entry);
    if (!name) continue;

    if (!known.has(name) && !SYSTEM_FIELDS.has(name)) {
      const dotted = name.includes('.');
      findings.push({
        severity: 'error',
        rule: SEARCHABLE_FIELD_UNKNOWN,
        where,
        path: `${path}[${i}]`,
        message:
          `${subject} entry "${name}" is not a field on object "${objectName}", so the ` +
          `engine drops it from the search.` +
          (dotted ? '' : suggestName(name, known)),
        // [#22161] One remedy line. Why a stale entry is a 400 on list search
        // and not merely a narrowed one (the `$searchFields` echo) is the id's
        // `os explain` entry; the field roster is not echoed, since the
        // verdict's "Did you mean" names the near miss.
        hint: dotted
          ? `'search' scans this object's own columns only: copy the value onto a stored text field ` +
            `here, or search the related object instead`
          : `Fix the name, or add "${name}" to ${objectName}.fields`,
      });
      continue;
    }

    // ── [commit b849e6911] Provenance — the second question about a name skip 3 kept ──
    //
    // Existence answered "yes" (authored, or a registry-injected system
    // column). On a federated object the injected anchor is addressable and
    // has no storage, so the entry survives `resolveAllowedSet`'s stub into the
    // resolved allow-list and scans a column empty on every record. Emitted
    // HERE, per declared entry, rather than at the stub: `resolveAllowedSet`
    // reads the OBJECT's declaration and runs once per narrowing, so warning
    // there would repeat one object-level fact for every view and attribute it
    // to the view's path. Deliberately NOT `continue` — the later checks are
    // no-ops for a name absent from authored `fields` (no meta to be virtual,
    // and the admissibility pass skips it at ③), so falling through keeps this
    // warning additive instead of masking a finding about an authored column.
    if (anchors?.has(name)) {
      findings.push({
        severity: 'warning',
        rule: SEARCHABLE_FIELD_UNPROVISIONED,
        where,
        path: `${path}[${i}]`,
        userTextParams: { object: target.shownName, field: name, role },
        // [#22161] One verdict sentence: the shared short anchor clause and
        // the role's consequence. Why a narrowing reaches the runtime at all
        // (the `$searchFields` echo) is the id's `os explain` entry.
        message:
          `${subject}: ${unprovisionedAnchorVerdict(objectName, name)}, so ` +
          (role === 'narrowing'
            ? `the list's toolbar search scans an empty column and matches nothing`
            : `'search' never matches it and the searchable set is narrower than it declares`),
        hint: unprovisionedAnchorFix(objectName, name),
      });
    }

    // ── [#6674] Virtual entries — EVERY surface, canonical included ──
    //
    // The one check that is not view-level, because the runtime's declared
    // branch no longer executes it: a `formula` value is computed on read and
    // has no stored column, so the entry can never match wherever it is
    // declared. Judged by the spec's own predicate, so linter and runtime
    // cannot disagree about which types have a column.
    if (isVirtualSearchField(target.fields[name])) {
      const vtype = target.fields[name]?.type;
      findings.push({
        severity: 'error',
        rule: SEARCHABLE_FIELD_UNSEARCHABLE,
        where,
        path: `${path}[${i}]`,
        message:
          `${subject} entry "${name}" on object "${objectName}" is ` +
          `${virtualFieldClause(vtype)}, so 'search' never matches it`,
        // [#22161] One remedy line; that the ingress gate refuses the entry
        // with 400 INVALID_FIELD is the id's `os explain` entry.
        hint:
          `Mirror the computed value onto a stored text field on "${objectName}" and declare that ` +
          `instead, or drop "${name}"`,
      });
      continue;
    }

    // ── Credential entries — EVERY surface, canonical included ──
    //
    // The engine's search expansion withholds every `secret` / `password`
    // column from the set it scans (ADR-0100), a declared one included, without
    // a word; this is that withhold's build-time voice (module note, check 4).
    // Judged by the spec predicate the engine's collector reads. Ahead of the
    // admissibility pass on purpose: on a view over an auto-default object
    // that pass would otherwise explain the entry by its type alone, and the
    // remedy it offers ("target a text-like field") is not this one.
    const ctype = target.fields[name]?.type;
    if (isCredentialFieldType(ctype)) {
      findings.push({
        severity: 'error',
        rule: SEARCHABLE_FIELD_UNSEARCHABLE,
        where,
        path: `${path}[${i}]`,
        message:
          `${subject} entry "${name}" on object "${objectName}" is a '${ctype}' field, a ` +
          `credential: 'search' never scans it`,
        // One remedy line; what the engine does with the entry on each surface
        // is the id's `os explain` entry.
        hint: `Drop "${name}": credential fields are never searched`,
      });
      continue;
    }

    // ── Runtime admissibility (#4830) — view-level narrowings only ──
    if (!resolution || resolution.allowed.has(name)) {
      // ── Linked records — EVERY surface: an entry the runtime scans, over the
      // related record's stored id (module note, check 5).
      const linked = target.linkedFields?.get(name);
      if (linked) {
        findings.push({
          severity: 'warning',
          rule: SEARCHABLE_FIELD_BY_RECORD_ID,
          where,
          path: `${path}[${i}]`,
          userTextParams: { object: target.shownName, field: linked.shownName },
          message:
            `${subject} entry "${name}" is a \`${linked.type}\` field of object "${objectName}", so 'search' ` +
            `matches only the record id it stores, never the related record's name`,
          // How to keep the copy current, and the filter that reaches the name
          // today, are the id's `os explain` entry.
          hint:
            `Copy the related name onto a stored text field of "${objectName}" and list that field ` +
            `instead of "${name}"`,
        });
      }
      continue;
    }
    // ③ System column outside the allowed set: its runtime metadata is
    // registry-owned and invisible here — skip rather than risk the false
    // positive (module note).
    if (!known.has(name)) continue;
    const meta = target.fields[name];

    if (resolution.source === 'declared') {
      findings.push({
        severity: 'error',
        rule: SEARCHABLE_FIELD_UNSEARCHABLE,
        where,
        path: `${path}[${i}]`,
        message:
          `${subject} entry "${name}" is outside the declared searchableFields ` +
          `(${declaredRoster(resolution.declaredList)}), so list search answers 400 INVALID_FIELD`,
        // [#22161] One remedy line; that a view narrows the object's set and
        // never widens it (ADR-0061) is the id's `os explain` entry. Adding a
        // linked record's field to the object's set is no remedy: search would
        // match its stored id, which `searchable-field-by-record-id` warns of.
        hint: target.linkedFields?.has(name)
          ? `Drop "${name}" from this view; to search by the related record's name, copy it onto a stored ` +
            `text field and add that to ${objectName}.searchableFields`
          : `Add "${name}" to ${objectName}.searchableFields, or drop it from this view`,
      });
      continue;
    }

    // Auto-default source. Mirror the gate's own "why" — excluded name, then
    // hidden, then type; an unreadable type is unresolvable, not wrong.
    const isReference = meta?.type === 'lookup' || meta?.type === 'master_detail';
    let why: string;
    if (SEARCH_AUTO_EXCLUDED_FIELDS.has(name)) {
      why = 'a system/audit column';
    } else if (meta?.hidden) {
      why = 'hidden';
    } else if (typeof meta?.type === 'string') {
      // The runtime admits a field of any type its author marks
      // `searchable: true`, except the hard exclusions — so "cannot scan" is
      // said only of those, and every other type names the opt-in it lacks.
      why = SEARCH_FLAG_EXCLUDED_TYPES.has(meta.type)
        ? `of type '${meta.type}', never scanned even with \`searchable: true\``
        : `of type '${meta.type}' and not marked \`searchable: true\``;
    } else {
      continue; // no readable type — unresolvable, not wrong (ADR-0072 D1)
    }
    // Whether the field's own opt-in would admit it — every arm above, a
    // system name and `hidden` included, since the flag is asked before the
    // auto-default's exclusions (`@objectstack/spec/data` `search-fields.ts`).
    const flaggable = typeof meta?.type === 'string' && !SEARCH_FLAG_EXCLUDED_TYPES.has(meta.type);
    findings.push({
      severity: 'error',
      rule: SEARCHABLE_FIELD_UNSEARCHABLE,
      where,
      path: `${path}[${i}]`,
      // [#22161] The auto-default set's type list and the `$searchFields`
      // echo are the id's `os explain` entry.
      message:
        `${subject} entry "${name}" is ${why}, so the auto-default search set excludes it ` +
        `and list search answers 400 INVALID_FIELD`,
      // [#22161] One remedy line; that a reference column stores only an id,
      // and that declaring the object's own set chooses it explicitly, are the
      // id's `os explain` entry.
      hint: isReference
        ? `Drop "${name}" from this view; to search by the related record's title, mirror it onto ` +
          `a stored text field here and declare that instead`
        : flaggable
          ? `Mark "${name}" \`searchable: true\` on "${objectName}", drop it from this view, or target ` +
            `a text-like field instead`
          : `Drop "${name}" from this view, or target a text-like field instead`,
    });
  }
  return findings;
}

/**
 * Validate every `searchableFields` declaration in the stack — the object's own
 * (the canonical set, ADR-0061) and the list views that narrow it, including
 * the two standalone `views[]` shapes the `PUT /api/v1/meta/view` door
 * carries and the runtime publish gate snapshots: the flattened list overlay
 * (#9313, top-level set) and the ViewItem record (commit f1b5ad39a,
 * `config.searchableFields` one level down). Returns findings (empty = clean).
 *
 * The react page surface (`<ListView searchableFields={…}>`) is deliberately
 * NOT walked here: its declaration lives inside JSX source, and
 * `validate-react-page-props` — the gate that already parses that source —
 * runs the same `checkSearchableFieldList` core on it (#4329).
 */
export function validateSearchableFields(stack: AnyRec): SearchableFieldFinding[] {
  const findings: SearchableFieldFinding[] = [];
  if (!isRec(stack)) return findings;

  // [#30608] The walk below stays on the declared objects, so every finding
  // keeps its declared path; the index it resolves against is the served one
  // ({@link indexServedSearchTargets}). The provenance index is object-level
  // (`external`, the injected anchors) and stays on the declared objects.
  const objects = recordsOf(stack.objects);
  const fieldsByObject = indexServedSearchTargets(stack);
  const unprovisionedAnchors = indexUnprovisionedAnchors(stack);

  const check = (
    declared: unknown,
    objectName: string | undefined,
    where: string,
    path: string,
    subject: string,
    role: SearchableFieldRole,
  ) => {
    findings.push(
      ...checkSearchableFieldList(
        declared,
        objectName,
        fieldsByObject,
        where,
        path,
        subject,
        role,
        unprovisionedAnchors,
      ),
    );
  };

  // ── The object's own canonical set, and its built-in named list views ──
  for (let oi = 0; oi < objects.length; oi++) {
    const obj = objects[oi];
    if (!isRec(obj)) continue;
    const objName = strName(obj.name);
    const label = objName ? `object "${objName}"` : `objects[${oi}]`;

    check(
      obj.searchableFields,
      objName,
      label,
      `objects[${oi}].searchableFields`,
      'searchableFields',
      'canonical',
    );

    if (isRec(obj.listViews)) {
      for (const [key, lv] of Object.entries(obj.listViews)) {
        if (!isRec(lv)) continue;
        check(
          lv.searchableFields,
          // A built-in list view belongs to its object; an inline `data.object`
          // may still retarget it (ADR-0047 allows the explicit binding).
          listViewObject(lv) ?? objName,
          `${label} › listViews.${key}`,
          `objects[${oi}].listViews.${key}.searchableFields`,
          'list-view searchableFields',
          'narrowing',
        );
      }
    }
  }

  // ── `defineView` aggregates: the default `list` + named `listViews` ──
  const views = recordsOf(stack.views);
  for (let vi = 0; vi < views.length; vi++) {
    const view = views[vi];
    if (!isRec(view)) continue;
    const viewLabel = strName(view.name) ?? strName(view.objectName) ?? `#${vi}`;
    // The aggregate's own binding is the fallback for a list view that declares
    // none — the same resolution order `validate-list-view-mode` reads.
    const viewObject = strName(view.objectName) ?? strName(view.object);

    // ── [#9313] The SELF rung: a flattened standalone list overlay ──
    //
    // A `views[]` entry that IS a single list view — `ViewMetadataSchema`'s
    // list-overlay member, the shape a standalone list view takes through
    // `PUT /api/v1/meta/view` and the shape the runtime publish gate
    // snapshots as `views: [item]`. Recognised exactly as the sort axis
    // recognises it (`validate-sortable-fields.ts` carries the full note):
    // `viewKind: 'list'` (required on the overlay arm since #7741, refused by
    // name on the strict container schema) with no nested `config` (that
    // shape is a ViewItem RECORD — judged by its own record rung below since
    // commit f1b5ad39a). A `narrowing`, like
    // every list-view surface: the overlay's set is echoed verbatim as the
    // `$searchFields` override and judged by the #4254 ingress gate.
    if (view.viewKind === 'list' && !isRec(view.config)) {
      check(
        view.searchableFields,
        listViewObject(view) ?? viewObject,
        `view "${viewLabel}" (flattened list overlay)`,
        `views[${vi}].searchableFields`,
        'list-view searchableFields',
        'narrowing',
      );
    }

    // ── [commit f1b5ad39a] The RECORD rung: a standalone ViewItem record ──
    //
    // The self rung's structural complement — `ViewMetadataSchema`'s member 1
    // (`ViewItemWireSchema`, `{ name, object, viewKind: 'list', config }`),
    // the Studio-saved-view shape through the same door, its set one level
    // down inside `config`. Recogniser, binding order and the deliberate
    // non-reading of the record's top level are mirrored from the sort twin
    // (`validate-sortable-fields.ts`), which carries the full note. A
    // `narrowing` for the same reason as every list-view surface: the
    // record's config set is echoed as the `$searchFields` override on that
    // view's toolbar search and judged by the #4254 ingress gate.
    if (view.viewKind === 'list' && isRec(view.config)) {
      check(
        view.config.searchableFields,
        listViewObject(view.config) ?? viewObject,
        `view "${viewLabel}" (ViewItem record)`,
        `views[${vi}].config.searchableFields`,
        'list-view searchableFields',
        'narrowing',
      );
    }

    if (isRec(view.list)) {
      check(
        view.list.searchableFields,
        listViewObject(view.list) ?? viewObject,
        `view "${viewLabel}" › list`,
        `views[${vi}].list.searchableFields`,
        'list-view searchableFields',
        'narrowing',
      );
    }

    if (isRec(view.listViews)) {
      for (const [key, lv] of Object.entries(view.listViews)) {
        if (!isRec(lv)) continue;
        check(
          lv.searchableFields,
          listViewObject(lv) ?? viewObject,
          `view "${viewLabel}" › listViews.${key}`,
          `views[${vi}].listViews.${key}.searchableFields`,
          'list-view searchableFields',
          'narrowing',
        );
      }
    }
  }

  return findings;
}

/** A list view's own object binding: `data: { provider: 'object', object }`. */
function listViewObject(listView: AnyRec): string | undefined {
  const data = listView.data;
  return isRec(data) ? strName(data.object) : undefined;
}
