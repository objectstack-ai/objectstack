// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39441] A validation rule whose predicate compares a choice field with one
 * of its option LABELS, where the record holds the option's VALUE.
 *
 * A `select` / `radio` / `multiselect` / `checkboxes` field stores the option
 * value (`urgent`), never its label (`Urgent`), and the rule validator
 * evaluates a rule's CEL against the stored record as written. So a label
 * comparand never equals the field (measured with `evaluateValidationRules`
 * at `a92f1ed9`): `record.priority == 'Urgent'` is false on every record and
 * the rule never refuses a write; `record.priority != 'Urgent'` and
 * `!(record.priority in ['Urgent'])` are true on every record and the rule
 * refuses EVERY write, the rows holding `urgent` included. Both saved with no
 * finding at every door: the silently inert (or silently blocking) metadata
 * ADR-0078 prohibits. Refused `error`, the tier of the flow rule for the same
 * mistake (`flow-condition-option-label`), under the ruling on the sharing-rule
 * sibling (record 7403149741, option A): the label comparand only, the refusal
 * naming the value to write.
 *
 * ## The reading — shared, never a second matcher
 *
 * Which literals are labels, and which are comparands of the field, is
 * `flow-select-options.ts`'s reading, the one `flow-condition-option-label`
 * uses: {@link indexSelectOptions} (inline non-empty `options`, no shared
 * `picklist`, no field two extensions tie on; a label that is also some
 * option's value is never a label) and {@link optionLabelComparisons}
 * (`F == 'L'`, `F != 'L'`, `'L' == F`, `'L' != F`, each member of
 * `F in [...]`). The roots are the ones a validation predicate binds for the
 * rule's own object: `record.F` and `previous.F`. A bare `F` is not a read
 * there (the expression rule refuses it on its own), and `parent.F` is
 * another object's field.
 *
 * Which rules exist, and where each sits, is the walk the compile rule reads
 * ({@link walkObjectValidationRules}): an object's own `validations[]` and
 * the ones an `objectExtensions` entry adds, every `conditional` branch
 * flattened in. Judged on each: `condition` and `when`.
 *
 * ## Not judged
 *
 * - A `readonly` choice field: the record validator judges its value by shape
 *   only, so a stored label is possible and the comparison may hold.
 * - A rule switched off (`active: false`), and every branch under it: the
 *   evaluator skips it, so it refuses nothing either way, and switching a
 *   rule off stays the one-key way out for a stored object that carries one.
 *   Keyed on the rule record, not its name: another, active rule of the same
 *   name is judged.
 * - The membership spelling `'L' in record.F` on a `multiselect` /
 *   `checkboxes` field: not a comparand form the shared reading knows.
 * - A literal that is neither a label nor a value: the spec admits stored
 *   values outside the options (`createMissingOptions`, a retired option rows
 *   still hold), so such a literal may match real records. The ruling did not
 *   choose that wider refusal.
 *
 * ## [#39722] A field's own rules — `field-rule-option-label`
 *
 * The same mistake in the predicates a FIELD carries: its `requiredWhen`,
 * `readonlyWhen` and `visibleWhen`, and each option's `visibleWhen`. The
 * server evaluates every one of them against the stored row merged with the
 * write (`rule-validator.ts`: `requiredWhen` and `readonlyWhen` always,
 * an option's `visibleWhen` on a write that picks it, a field's own
 * `visibleWhen` on a `required` field), and the form evaluates them against
 * the values it holds, which are option values too. So a label comparand
 * never equals the field: with `==` or `in` the field is never required,
 * never locked, never shown, the option never offered (and a write picking it
 * refused); with `!=` or a negated `in` the opposite holds on every row.
 *
 * Its own id, so the refusal names the kind of rule it judged; the same
 * reading, exclusions and roots as above (`record.F`, `previous.F`; the field
 * rule binds the same two for the record's own fields). Judged on the fields
 * of each object and on the fields each `objectExtensions` entry adds
 * ({@link objectExtensionsByTarget}, the entries the stack itself carries).
 * [#39792] A `parent.F` read is judged too, against the HEADER object's
 * options: the server binds the single master as `parent` for a field's
 * `readonlyWhen` and `requiredWhen` on a master-detail line
 * (`rule-validator.ts`), and the form binds it beside `record` for the line
 * grid. The header is the object's one `master_detail` reference; an object
 * with none, or with two (no single "the parent", the expression rule's own
 * test), has its `parent.F` reads left unjudged. A field rule has no
 * `active: false`: writing the value or dropping the predicate is the way
 * out for a stored object.
 *
 * ## [#39792] Display rules — `display-rule-option-label`
 *
 * The same mistake in the predicates the console evaluates to draw a record
 * (ruling 7500722162, option A): an object's `uiReadonlyWhen` and a field's
 * (the hand lock, `field-hand-lock.ts`, over `record` and `previous`), a
 * field's `settledWhen` (`isDeadlineSettled`, over `record`), a field group's
 * `visibleWhen` on an object and on an `objectExtensions` entry (the form
 * section and the record page, over `record`), and a placing field group's
 * `formColumns[].visibleWhen` / `.readonlyWhen` / `.requiredWhen` (the line
 * grid, over the line as `record`, read against the child's options, and the
 * header as `parent`, read against the options of the object the group sits
 * on; `visibleWhen` is asked once for the grid and binds `parent` alone).
 * Each evaluates against the stored option value, so a label comparand never
 * matches: with `==` or `in` the lock never locks, the deadline never
 * settles, the group never shows, the cell is never read-only or required;
 * with `!=` or a negated `in`, each holds on every record. Its own id, so the
 * refusal says the rule it judged draws the screen; the same reading and
 * exclusions as above. Not judged here: a list view's `conditionalFormatting`
 * (another door, the next section) and a field's own `conditionalFormatting`
 * (no reader: its route is enforce-or-remove).
 *
 * [#40293] Widened at the same door (ruling 7690647748 item 2, option A, step
 * 1) to the object-definition positions the console reads and this rule did
 * not: a field's `uiReadonlyWhen` read as `parent.F` (the line grid carries the
 * field's hand lock onto its column and binds the header as `parent`; judged
 * against the options of the one object every grid-drawing relationship of
 * the line references: a relationship a field group of its target places,
 * `master_detail` included since #41714); a line-grid column
 * that declares its own choice options (`type: 'select'` or `'multiselect'`
 * opts it out of hydration, so `record.NAME` in that grid's column predicates
 * reads the column's options, not the child field's); the `formColumns` of
 * the group that places a lookup, on both roots (the one lookup
 * whose columns reach a grid, `attachInlineSubforms`; #41413 retired the FK's
 * `'primary'`, which no longer says where a list sits); and the `visibleWhen` /
 * `disabledWhen` of a `userActions` row CRUD override on `edit`, `delete` and
 * `transfer` (`useRowPredicate` → `evalRowPredicate`, this object's row as
 * `record`). Not judged: a `create` or `import` override (evaluated against
 * the host record of a related list, another object's row), a lookup that
 * draws no grid, a `parent.F` where the line's grids have no single header,
 * and a `parent.F` or `previous.F` in a `settledWhen` (neither is bound there,
 * so the expression rule refuses every spelling of it).
 *
 * [#40293] Step 2 of the same ruling, at the `form` and `page` doors, each a
 * cross-type read of the ONE object the position binds (the `objects` the
 * runtime gate carries on those writes, as for the row formatting rules
 * below): a `form` item's section `visibleWhen` and section field
 * `visibleWhen` (the form renderer, the form's values as `record` and the
 * saved row as `previous`, against the form's `object`); a page component's
 * `visibleWhen` (the node evaluator, the page's row as `record`: a record
 * page's `object`, an app page's `record` binding); and an `object-form`
 * block's `customFields[]` `visibleWhen` / `readonlyWhen` / `requiredWhen`
 * (the same form renderer, against the block's `dataSource.object`, then its
 * `objectName`). Not judged, each because no single object answers for the
 * row: a page with no row (a `home`, `utility` or list page, an app page with
 * no `record` binding, a page drawn through `interfaceConfig.source`); a
 * component nested under one that binds a row of its own (`dataSource`,
 * `parentDataSource`), whose `record` is that block's; an `object-form` bound
 * to no object; a field the form re-declares (a form field entry's own
 * `options` or `type`, a `customFields` member, which replaces the generated
 * field whole); a bare form view in `views[]` (a metadata form, whose root is
 * `data`); and a `parent.F` on any of these (no header is bound).
 *
 * [#41514] Three positions of the same two families, at the same doors. An
 * object's own `uiReadonlyWhen` read as `parent.F`: a child field with no lock
 * rule of its own takes it into the line grid (`effectiveUiReadonlyWhen`),
 * where the header is bound, so it is read against the header a field's is. An
 * `object-form` block's `sections[]`: each section's `visibleWhen`, each
 * `{ field }` entry's, and an inline field's three predicates, read as the
 * `customFields` ones are; a field a section entry re-declares (an inline
 * field of that `name`, or an entry with its own `options` or `type`) is left
 * out for the whole form. An `object-master-detail-form` block's `sections[]`
 * are judged the same way: it hands them unread to the same form for its parent
 * half, bound by `dataSource.object`, then `objectName`. Not judged: the
 * `visibleWhen` of a wizard's step, which the wizard never reads. And the two
 * row formatting positions below.
 *
 * ## [#40293] Row formatting rules — `conditional-formatting-option-label`
 *
 * The same mistake in a list view's `conditionalFormatting[].condition`, at
 * the view and page doors (ruling 7690647748 item 1, option A, superseding
 * ruling 7500722162's "not built" line for these positions). The grid, the
 * list and the board each paint a row or card through
 * `resolveConditionalFormatting` (`@object-ui/core`), which evaluates every
 * rule's condition with `evalRowPredicate`: the stored row as `record` and no
 * other root that reads it, so the roots read are {@link ROW_READS}. The first
 * rule whose condition holds wins. A label comparand never equals the field:
 * with `==` or `in` the rule never styles a row; with `!=` or a negated `in`
 * it styles every row, and no rule after it is ever reached.
 *
 * Its own id, so the refusal names the position it judged; the same entry,
 * whose doors now include `view` and `page`. A cross-type read: the rule's options
 * are the BOUND object's, read from the snapshot's `objects`, which the
 * runtime gate carries on every write type; on those doors the object-door
 * halves above judge only the carried objects, the same in every pass, so the
 * differential charges a view or page write with its own rules alone.
 * Judged on each list view a `views[]` entry carries (the rungs
 * `validate-list-view-field-refs.ts` walks: the flattened list overlay, the
 * ViewItem record's `config`, `list`, each `listViews.<key>`, bound by its own
 * `data.object` before the entry's `objectName` / `object`), [#41514] on each
 * list view an object ships in its own `listViews` (bound by its own
 * `data.object`, then the object), and on each
 * `object-grid`, `object-kanban` and `list-view` page block (bound by the
 * block's `dataSource.object` before its own position, a grid's own
 * `data.object` before either, the order `ObjectGrid` resolves: `objectName` on a grid,
 * as `validate-sortable-fields.ts` reads it, `objectName` on a board, as
 * `ObjectKanbanPropsSchema` declares it, and `data.object` on a `list-view`
 * block). An `api` `dataSource` names no object, so the block's own position
 * binds it: the renderer mounts that binding's answer as the expression root
 * `data` and still fetches the rows from the object.
 * The same reading and exclusions as above. Not judged: a list view or block
 * handed rows of its own, which are not the object's stored records and may
 * hold the label itself (a list view's `data.provider: 'value'`, the provider
 * that hands rows, where any other provider that is not `object`, such as
 * `schema`, is simply not judged: the same skip as
 * `validate-list-view-field-refs.ts` and `validate-preset-comparands.ts`; an
 * `object-grid`'s value-provider `data` or, with no `data` on the object arm,
 * `staticData`, the rungs of `resolveRecordSourceConfig`, whose first rung
 * passes over a bare `data` array; an `object-kanban`'s `data` cards, which bypass
 * the object query), a block bound to no object of its own, and a report
 * (its `conditionalFormatting` is not a key: the parse refuses it).
 */

import { fieldGroupsPlaceRelationship, isGroupPlaceableRelationship, referenceTargetOf } from '@objectstack/spec/data';
import { indexSelectOptions, optionLabelComparisons, selectOptionsOf, type FieldReads, type SelectOptions } from './flow-select-options.js';
import { objectExtensionsByTarget, objectsAsServed, recordsOf, servedFieldGroupsByObject } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import { MAX_RULE_NESTING_DEPTH, walkObjectValidationRules } from './validate-rule-compilability.js';
import { formItemName, formItemSites } from './view-walk.js';

export const VALIDATION_CONDITION_OPTION_LABEL = 'validation-condition-option-label';

/** [#39722] The same comparand in a field's own rule (`requiredWhen`, `readonlyWhen`, `visibleWhen`, an option's `visibleWhen`). */
export const FIELD_RULE_OPTION_LABEL = 'field-rule-option-label';

/**
 * [#39792] The same comparand in a rule the console evaluates to draw a record:
 * `uiReadonlyWhen` (object and field), `settledWhen`, `fieldGroups[].visibleWhen`,
 * `formColumns[].visibleWhen` / `.readonlyWhen` / `.requiredWhen`; [#40293] a row CRUD
 * override's `visibleWhen` / `disabledWhen`, a `form`'s section and field
 * `visibleWhen`, a page component's `visibleWhen` and an `object-form`'s
 * `customFields[]` and [#41514] `sections[]` predicates.
 */
export const DISPLAY_RULE_OPTION_LABEL = 'display-rule-option-label';

/**
 * [#40293] The same comparand in a list view's row formatting rule:
 * `conditionalFormatting[].condition` on a view's list views, on an object's
 * own `listViews` and on an `object-grid`, `object-kanban` or `list-view` page block.
 */
export const CONDITIONAL_FORMATTING_OPTION_LABEL = 'conditional-formatting-option-label';

export interface ValidationRuleOptionLabelFinding {
  severity: 'error';
  rule:
    | typeof VALIDATION_CONDITION_OPTION_LABEL
    | typeof FIELD_RULE_OPTION_LABEL
    | typeof DISPLAY_RULE_OPTION_LABEL
    | typeof CONDITIONAL_FORMATTING_OPTION_LABEL;
  where: string;
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

/** The rows a validation predicate reads the object's fields on. */
const VALIDATION_RULE_READS: FieldReads = Object.freeze({ roots: ['record', 'previous'], bare: false });

/** [#39792] The master-detail header, as a field rule or a line-grid column reads it. */
const PARENT_READS: FieldReads = Object.freeze({ roots: ['parent'], bare: false });

/** [#39792] The row a display rule reads: `record` alone (`evalRowPredicate` binds nothing else). */
const ROW_READS: FieldReads = Object.freeze({ roots: ['record'], bare: false });

/** The two predicate slots a validation rule carries. */
const PREDICATE_SLOTS = ['condition', 'when'] as const;

/** A predicate's CEL source: the bare string, or a CEL envelope's `source`. */
function celSourceOf(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as AnyRec;
    if (typeof rec.dialect === 'string' && rec.dialect !== 'cel') return undefined;
    if (typeof rec.source === 'string') return rec.source;
  }
  return undefined;
}

/** The judgeable choice fields of each object, `readonly` ones left out. */
function writableOptionFields(stack: AnyRec): Map<string, ReadonlyMap<string, SelectOptions>> {
  const out = new Map<string, ReadonlyMap<string, SelectOptions>>();
  for (const [objectName, byField] of indexSelectOptions(stack)) {
    const kept = new Map<string, SelectOptions>();
    for (const [field, options] of byField) if (!options.readonly && options.labels.size > 0) kept.set(field, options);
    if (kept.size > 0) out.set(objectName, kept);
  }
  return out;
}

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Every branch under a rule, depth-first, `then` before `otherwise`: the order
 * {@link walkObjectValidationRules} hands them in right after the rule. Capped
 * at the walk's own depth, so a cyclic record ends; where the walk stopped
 * sooner, the first entry it does not hand ends the silencing.
 */
function branchesOf(rule: AnyRec, depth = 0): AnyRec[] {
  const out: AnyRec[] = [];
  if (depth >= MAX_RULE_NESTING_DEPTH) return out;
  for (const branch of ['then', 'otherwise'] as const) {
    const nested = rule[branch];
    if (isRec(nested)) out.push(nested, ...branchesOf(nested, depth + 1));
  }
  return out;
}

/**
 * Refuse every validation-rule predicate that compares a choice field of the
 * rule's object with one of that field's option labels, and (#39722) every
 * field-rule predicate that compares a choice field of the field's object the
 * same way. Pure `(stack) => findings`; never throws.
 */
export function validateValidationRuleOptionLabels(stack: unknown): ValidationRuleOptionLabelFinding[] {
  const findings: ValidationRuleOptionLabelFinding[] = [];
  if (!stack || typeof stack !== 'object' || Array.isArray(stack)) return findings;
  const optionFields = writableOptionFields(stack as AnyRec);
  if (optionFields.size === 0) return findings;
  const masters = singleMasters(stack as AnyRec);
  judgeValidationRules(stack, optionFields, findings);
  judgeFieldRules(stack as AnyRec, optionFields, masters, findings);
  judgeDisplayRules(stack as AnyRec, optionFields, findings);
  judgeFormPagePredicates(stack as AnyRec, optionFields, findings);
  judgeConditionalFormatting(stack as AnyRec, optionFields, findings);
  return findings;
}

/**
 * The object a `master_detail` field references, or `undefined` when it names
 * none or names it in a shape no reader can read (the reference rules report
 * that; this judge has no options to read through it).
 */
function masterOf(field: AnyRec): string | undefined {
  if (field.type !== 'master_detail') return undefined;
  try {
    return referenceTargetOf(field);
  } catch {
    return undefined;
  }
}

/**
 * [#39792] object name → its header, for each served object with exactly one
 * `master_detail` reference: the record the write path binds as `parent`.
 * Zero is nothing to bind, and two is no single "the parent". An object one of
 * whose `master_detail` fields two extensions tie on is left out as well: which
 * definition is served, and so which object is the header, is registration
 * order, which the stack does not state (the option index's tie exclusion).
 */
function singleMasters(stack: AnyRec): Map<string, string> {
  const out = new Map<string, string>();
  const served = objectsAsServed(stack);
  const extensions = served.tied.size > 0 ? objectExtensionsByTarget(stack) : undefined;
  const tiedOnAMaster = (name: string): boolean => {
    const tiedKeys = served.tied.get(name);
    if (!tiedKeys) return false;
    return (extensions?.get(name) ?? []).some(({ fields }) =>
      fields.some((f) => typeof f.name === 'string' && tiedKeys.has(f.name) && f.type === 'master_detail'),
    );
  };
  for (const obj of served.objects) {
    if (typeof obj.name !== 'string' || !obj.name) continue;
    if (tiedOnAMaster(obj.name)) continue;
    const masters = recordsOf(obj.fields).map(masterOf).filter((m): m is string => m !== undefined);
    if (masters.length === 1) out.set(obj.name, masters[0]!);
  }
  return out;
}

/** The #39441 half: every validation-rule predicate. */
function judgeValidationRules(
  stack: unknown,
  optionFields: Map<string, ReadonlyMap<string, SelectOptions>>,
  findings: ValidationRuleOptionLabelFinding[],
): void {
  const walked = walkObjectValidationRules(stack);

  // A switched-off rule silences itself and the branches under it, keyed on
  // the walked records themselves, never on their path: the path is built from
  // `name`, and a live rule sharing a switched-off rule's name is still live.
  // The walk hands a rule, then its branches depth-first, so the silenced
  // entries are exactly the ones that follow, in the order `branchesOf` lists.
  let silenced: AnyRec[] = [];
  for (const { rule, objectName, where, basePath } of walked) {
    if (silenced.length > 0 && silenced[0] === rule) {
      silenced.shift();
      continue;
    }
    silenced = [];
    if (rule.active === false) {
      silenced = branchesOf(rule);
      continue;
    }
    const options = optionFields.get(objectName);
    if (!options) continue;
    for (const slot of PREDICATE_SLOTS) {
      const src = celSourceOf(rule[slot]);
      if (!src) continue;
      for (const hit of optionLabelComparisons(src, options, VALIDATION_RULE_READS)) {
        findings.push({
          severity: 'error',
          rule: VALIDATION_CONDITION_OPTION_LABEL,
          where: slot === 'when' ? `${where} when` : where,
          path: `${basePath}.${slot}`,
          message:
            `compares '${objectName}.${hit.field}' with '${hit.label}', which is that option's label; the field ` +
            `stores the option's value '${hit.value}', not its label: compared with \`==\` or \`in\` the rule never ` +
            `fires on a row holding a value, and with \`!=\` or a negated \`in\` it refuses every write that stores one`,
          hint: `Compare with the option's value: write '${hit.value}' in place of '${hit.label}'`,
        });
      }
    }
  }
}

/**
 * [#39722] What a label comparand does to each field-rule slot: with `==` or
 * `in` (never true), then with `!=` or a negated `in` (always true).
 */
const FIELD_RULE_CONSEQUENCE = {
  requiredWhen: ['the field is never required', 'it is required on every write'],
  readonlyWhen: ['the field is never locked', 'it is locked on every row'],
  visibleWhen: ['the field is never shown (nor, on a required field, required)', 'it is shown on every row'],
  'option visibleWhen': ['the option is never offered and a write that picks it is refused', 'it is offered on every row'],
} as const;

type FieldRuleSlot = keyof typeof FIELD_RULE_CONSEQUENCE;

/** The three slots a field carries on itself, read literally. */
const FIELD_SLOTS = ['requiredWhen', 'readonlyWhen', 'visibleWhen'] as const;

/** One field an author declared, with the location strings a finding needs. */
interface FieldSite {
  objectName: string;
  field: AnyRec;
  where: string;
  basePath: string;
}

/**
 * Every field an author declared: each object's own, then those each
 * `objectExtensions` entry the stack carries adds (located at the entry, as
 * the validation-rule walk locates the rules an entry adds).
 */
function walkFieldSites(stack: AnyRec): FieldSite[] {
  const sites: FieldSite[] = [];
  for (const obj of recordsOf(stack.objects)) {
    if (typeof obj.name !== 'string' || !obj.name) continue;
    for (const field of recordsOf(obj.fields)) {
      const fname = typeof field.name === 'string' ? field.name : '?';
      sites.push({
        objectName: obj.name,
        field,
        where: `object '${obj.name}' · field '${fname}'`,
        basePath: `objects.${obj.name}.fields.${fname}`,
      });
    }
  }
  for (const [target, entries] of objectExtensionsByTarget(stack)) {
    for (const { path, fields, stored } of entries) {
      if (stored) continue;
      for (const field of fields) {
        const fname = typeof field.name === 'string' ? field.name : '?';
        sites.push({
          objectName: target,
          field,
          where: `object '${target}' · ${path} · field '${fname}'`,
          basePath: `${path}.fields.${fname}`,
        });
      }
    }
  }
  return sites;
}

/** The #39722 half: every predicate a field carries. */
function judgeFieldRules(
  stack: AnyRec,
  optionFields: Map<string, ReadonlyMap<string, SelectOptions>>,
  masters: ReadonlyMap<string, string>,
  findings: ValidationRuleOptionLabelFinding[],
): void {
  for (const { objectName, field, where, basePath } of walkFieldSites(stack)) {
    // The record's own fields under `record.` / `previous.`, and [#39792] the
    // header's under `parent.`, each read against its own object's options.
    const reads: ReadSet[] = [];
    const own = optionFields.get(objectName);
    if (own) reads.push({ objectName, options: own, reads: VALIDATION_RULE_READS });
    const header = masters.get(objectName);
    const headerOptions = header === undefined ? undefined : optionFields.get(header);
    if (header !== undefined && headerOptions) reads.push({ objectName: header, options: headerOptions, reads: PARENT_READS });
    if (reads.length === 0) continue;
    const judge = (src: string | undefined, slot: FieldRuleSlot, at: string, path: string) =>
      pushLabelFindings(findings, FIELD_RULE_OPTION_LABEL, src, reads, FIELD_RULE_CONSEQUENCE[slot], at, path);
    for (const slot of FIELD_SLOTS) judge(celSourceOf(field[slot]), slot, `${where} ${slot}`, `${basePath}.${slot}`);
    if (!Array.isArray(field.options)) continue;
    field.options.forEach((option: unknown, i: number) => {
      if (!isRec(option)) return;
      const label = typeof option.value === 'string' ? option.value : String(i);
      judge(
        celSourceOf(option.visibleWhen),
        'option visibleWhen',
        `${where} · option '${label}' visibleWhen`,
        `${basePath}.options[${i}].visibleWhen`,
      );
    });
  }
}

/** One object whose choice fields a predicate reaches, and the roots it reaches them under. */
interface ReadSet {
  objectName: string;
  options: ReadonlyMap<string, SelectOptions>;
  reads: FieldReads;
  /** [#40293] Where the options come from, when not the object's own field: named in the message. */
  source?: string;
}

/**
 * One finding per label comparand `src` holds, under any of `reads`, naming
 * what the label does to the slot: `[never, always]`, with `==` or `in` and
 * with `!=` or a negated `in`.
 */
function pushLabelFindings(
  findings: ValidationRuleOptionLabelFinding[],
  rule: typeof FIELD_RULE_OPTION_LABEL | typeof DISPLAY_RULE_OPTION_LABEL | typeof CONDITIONAL_FORMATTING_OPTION_LABEL,
  src: string | undefined,
  reads: readonly ReadSet[],
  [never, always]: readonly [string, string],
  where: string,
  path: string,
): void {
  if (!src) return;
  for (const { objectName, options, reads: roots, source } of reads) {
    const read = source ?? (roots === PARENT_READS ? ' (the header record, read as `parent`)' : '');
    for (const hit of optionLabelComparisons(src, options, roots)) {
      findings.push({
        severity: 'error',
        rule,
        where,
        path,
        message:
          `compares '${objectName}.${hit.field}'${read} with '${hit.label}', which is that option's label; the field ` +
          `stores the option's value '${hit.value}', not its label: compared with \`==\` or \`in\` ${never}, and ` +
          `with \`!=\` or a negated \`in\` ${always}`,
        hint: `Compare with the option's value: write '${hit.value}' in place of '${hit.label}'`,
      });
    }
  }
}

/**
 * [#39792] What a label comparand does to each display-rule slot: with `==`
 * or `in` (never true), then with `!=` or a negated `in` (always true).
 */
const DISPLAY_RULE_CONSEQUENCE = {
  'object uiReadonlyWhen': ['no field is locked by this rule', 'every field with no lock rule of its own is locked by hand on every record'],
  uiReadonlyWhen: ['the field is never locked by hand', 'it is locked by hand on every record'],
  'object line uiReadonlyWhen': ['no cell is locked by this rule in the line grid', 'every cell with no lock rule of its own is locked by hand on every line of the grid'],
  'line uiReadonlyWhen': ['the cell is never locked by hand in the line grid', 'it is locked by hand on every line of the grid'],
  settledWhen: ['the deadline never settles, so its overdue colour never clears', 'it is settled on every record, so none ever shows overdue'],
  'group visibleWhen': ['the group is never shown, header included', 'it is shown on every record'],
  'column visibleWhen': ['the column is never in the grid, unless a line holds a value', 'it is there on every record'],
  'column readonlyWhen': ['the cell is never read-only', 'it is read-only on every row'],
  'column requiredWhen': ['the cell is never flagged required', 'it is flagged required on every row'],
  'action visibleWhen': ['the button is never shown', 'it is shown on every record'],
  'action disabledWhen': ['the button is never disabled', 'it is disabled on every record'],
} as const;

/** The two predicates a line-grid column carries. */
const COLUMN_SLOTS = ['visibleWhen', 'readonlyWhen', 'requiredWhen'] as const;

/**
 * [#40293] The `userActions` affordances whose override predicates evaluate per
 * record against THIS object's row (`edit`, `delete`, the Change Owner
 * `transfer`). `create` and `import` are left out: they evaluate once per
 * toolbar against the host record of a related list, a row of another object
 * (and nothing at all on a standalone list), so this object's options say
 * nothing about what they compare.
 */
const ROW_ACTION_VERBS = ['edit', 'delete', 'transfer'] as const;

/** [#40293] The two predicates a row CRUD override carries. */
const ROW_ACTION_SLOTS = ['visibleWhen', 'disabledWhen'] as const;

/**
 * [#41413] object name → its served `fieldGroups`, the declaration that places a child's grid:
 * [#41714] the one reader of them, its extensions' placed groups and its `.custom` arrangement included.
 */
type FieldGroupsByObject = ReadonlyMap<string, unknown>;

/**
 * [#40293] The object a relationship field draws a line grid for, when its
 * placing group's `formColumns` are read at all: a `master_detail` or `lookup` field's only
 * where a field group of the object it references places it
 * (`isGroupPlaceableRelationship` and `fieldGroupsPlaceRelationship`, the
 * test `attachInlineSubforms` reads its columns through). #41413 moved that
 * placement off the FK onto the parent's group for both types, so [#41714] an
 * unplaced `master_detail` draws no grid either: its list is a tab.
 * `undefined` for any other field, or a target in a shape no reader can read.
 */
function lineGridHeaderOf(field: AnyRec, child: string, groups: FieldGroupsByObject): string | undefined {
  if (field.type !== 'lookup' && field.type !== 'master_detail') return undefined;
  if (!isGroupPlaceableRelationship(field as never)) return undefined;
  const target = relationTargetOf(field);
  if (target === undefined || typeof field.name !== 'string') return undefined;
  return fieldGroupsPlaceRelationship(groups.get(target), child, field.name) ? target : undefined;
}

/** [#41414] The first of a parent's served field groups that places `child.field`, or `undefined`. */
function placingGroupOf(groups: unknown, child: string, field: string): AnyRec | undefined {
  if (!Array.isArray(groups)) return undefined;
  const group = groups.find((g) => isRec(g) && fieldGroupsPlaceRelationship([g], child, field));
  return isRec(group) ? group : undefined;
}

/** The object a relationship field references, or `undefined` in a shape no reader can read. */
function relationTargetOf(field: AnyRec): string | undefined {
  try {
    return referenceTargetOf(field);
  } catch {
    return undefined;
  }
}

/**
 * [#40293] object name → the header its line grid binds as `parent`, for each
 * served object whose grid-drawing relationship fields (a `master_detail` or
 * lookup its target's field group places: {@link lineGridHeaderOf}) all
 * reference ONE object. The grid binds the header it is drawn under, so
 * with two different headers a `parent.F` read names no single object and is
 * left unjudged, as is an object one such field of which two extensions tie on
 * (which definition is served is registration order).
 */
function lineGridHeaders(stack: AnyRec, groups: FieldGroupsByObject): Map<string, string> {
  const out = new Map<string, string>();
  const served = objectsAsServed(stack);
  const extensions = served.tied.size > 0 ? objectExtensionsByTarget(stack) : undefined;
  const tiedOnARelation = (name: string): boolean => {
    const tiedKeys = served.tied.get(name);
    if (!tiedKeys) return false;
    return (extensions?.get(name) ?? []).some(({ fields }) =>
      fields.some((f) => typeof f.name === 'string' && tiedKeys.has(f.name) && (f.type === 'master_detail' || f.type === 'lookup')),
    );
  };
  for (const obj of served.objects) {
    if (typeof obj.name !== 'string' || !obj.name) continue;
    if (tiedOnARelation(obj.name)) continue;
    const placeable = recordsOf(obj.fields).filter((f) => lineGridHeaderOf(f, obj.name as string, groups) !== undefined);
    const headers = new Set(placeable.map(relationTargetOf).filter((h): h is string => h !== undefined));
    if (headers.size === 1) out.set(obj.name, [...headers][0]!);
  }
  return out;
}

/**
 * [#40293] The choice options a line-grid column DECLARES of its own: a column
 * that declares `type: 'select'` or `'multiselect'` opts out of hydration, so
 * its cell offers (and the row holds) the column's own option values, whatever
 * the child field declares. Keyed by the column's `name`, the row key its
 * predicates read as `record.NAME`; only the columns whose options carry a
 * label that is not also a value.
 */
function columnDeclaredOptions(columns: readonly unknown[]): Map<string, SelectOptions> {
  const out = new Map<string, SelectOptions>();
  for (const column of columns) {
    if (!isRec(column) || typeof column.name !== 'string' || !column.name) continue;
    const options = selectOptionsOf(column);
    if (options && options.labels.size > 0) out.set(column.name, options);
  }
  return out;
}

/** [#39792] The display-rule half: every predicate the console evaluates to draw a record. */
function judgeDisplayRules(
  stack: AnyRec,
  optionFields: Map<string, ReadonlyMap<string, SelectOptions>>,
  findings: ValidationRuleOptionLabelFinding[],
): void {
  const judge = (
    src: string | undefined,
    reads: readonly ReadSet[],
    slot: keyof typeof DISPLAY_RULE_CONSEQUENCE,
    where: string,
    path: string,
  ) => pushLabelFindings(findings, DISPLAY_RULE_OPTION_LABEL, src, reads, DISPLAY_RULE_CONSEQUENCE[slot], where, path);
  const own = (objectName: string, reads: FieldReads): ReadSet[] => {
    const options = optionFields.get(objectName);
    return options ? [{ objectName, options, reads }] : [];
  };
  const groups = (objectName: string, list: unknown, where: string, basePath: string) => {
    if (!Array.isArray(list)) return;
    list.forEach((group: unknown, i: number) => {
      if (!isRec(group)) return;
      const key = typeof group.key === 'string' ? group.key : String(i);
      judge(
        celSourceOf(group.visibleWhen),
        own(objectName, ROW_READS),
        'group visibleWhen',
        `${where} · field group '${key}' visibleWhen`,
        `${basePath}.fieldGroups[${i}].visibleWhen`,
      );
    });
  };

  const placingGroups: FieldGroupsByObject = servedFieldGroupsByObject(stack);
  const headers = lineGridHeaders(stack, placingGroups);

  for (const obj of recordsOf(stack.objects)) {
    if (typeof obj.name !== 'string' || !obj.name) continue;
    const where = `object '${obj.name}'`;
    const basePath = `objects.${obj.name}`;
    judge(celSourceOf(obj.uiReadonlyWhen), own(obj.name, VALIDATION_RULE_READS), 'object uiReadonlyWhen', `${where} uiReadonlyWhen`, `${basePath}.uiReadonlyWhen`);
    // [#41514] A child field with no lock rule of its own carries this one into
    // the line grid, which binds the header as `parent`.
    const lineHeader = headers.get(obj.name);
    if (lineHeader !== undefined) {
      judge(celSourceOf(obj.uiReadonlyWhen), own(lineHeader, PARENT_READS), 'object line uiReadonlyWhen', `${where} uiReadonlyWhen`, `${basePath}.uiReadonlyWhen`);
    }
    groups(obj.name, obj.fieldGroups, where, basePath);
    // [#40293] A row CRUD override's predicates, over this object's row as `record`.
    if (!isRec(obj.userActions)) continue;
    for (const verb of ROW_ACTION_VERBS) {
      const override = obj.userActions[verb];
      if (!isRec(override)) continue;
      for (const slot of ROW_ACTION_SLOTS) {
        judge(
          celSourceOf(override[slot]),
          own(obj.name, ROW_READS),
          `action ${slot}`,
          `${where} · userActions.${verb} ${slot}`,
          `${basePath}.userActions.${verb}.${slot}`,
        );
      }
    }
  }
  for (const [target, entries] of objectExtensionsByTarget(stack)) {
    for (const { path, fieldGroups, stored } of entries) {
      if (!stored) groups(target, fieldGroups, `object '${target}' · ${path}`, path);
    }
  }

  // [#41414] The placing groups whose `formColumns` were judged.
  const judgedGroups = new Set<AnyRec>();
  for (const { objectName, field, where, basePath } of walkFieldSites(stack)) {
    judge(celSourceOf(field.uiReadonlyWhen), own(objectName, VALIDATION_RULE_READS), 'uiReadonlyWhen', `${where} uiReadonlyWhen`, `${basePath}.uiReadonlyWhen`);
    // [#40293] The line grid carries the field's hand lock onto its column and
    // evaluates it with the header bound as `parent` (`GridFieldWidget`).
    const header = headers.get(objectName);
    if (header !== undefined) {
      judge(celSourceOf(field.uiReadonlyWhen), own(header, PARENT_READS), 'line uiReadonlyWhen', `${where} uiReadonlyWhen`, `${basePath}.uiReadonlyWhen`);
    }
    judge(celSourceOf(field.settledWhen), own(objectName, ROW_READS), 'settledWhen', `${where} settledWhen`, `${basePath}.settledWhen`);
    // [#40293, #41714] The line grid of a `master_detail` or lookup field a
    // field group of its target places. [#41414] Its columns are that
    // group's `formColumns` (the FK's `inlineColumns` until spec 19.1.0).
    const gridHeader = lineGridHeaderOf(field, objectName, placingGroups);
    if (gridHeader === undefined) continue;
    const placing = placingGroupOf(placingGroups.get(gridHeader), objectName, field.name as string);
    const formColumns = placing?.formColumns;
    if (!placing || !Array.isArray(formColumns)) continue;
    // A group naming the bare child places each of its relationships to this
    // header, with one column list: judged once.
    if (judgedGroups.has(placing)) continue;
    judgedGroups.add(placing);
    const groupKey = typeof placing.key === 'string' ? placing.key : '?';
    const groupPath = `objects.${gridHeader}.fieldGroups.${groupKey}`;
    const groupWhere = `object '${gridHeader}' · field group '${groupKey}'`;
    // The line is a row of THIS object; the header is the object the field
    // references. [#40293] A column that declares its own choice options is
    // read against those, in place of the child field's.
    const declared = columnDeclaredOptions(formColumns);
    const childOptions = optionFields.get(objectName);
    const hydrated = new Map([...(childOptions ?? [])].filter(([name]) => !declared.has(name)));
    const reads: ReadSet[] = [
      ...(hydrated.size > 0 ? [{ objectName, options: hydrated, reads: ROW_READS }] : []),
      ...(declared.size > 0 ? [{ objectName, options: declared, reads: ROW_READS, source: " (this grid column's own options)" }] : []),
      ...own(gridHeader, PARENT_READS),
    ];
    if (reads.length === 0) continue;
    formColumns.forEach((column: unknown, i: number) => {
      if (!isRec(column)) return;
      const name = typeof column.name === 'string' ? column.name : String(i);
      for (const slot of COLUMN_SLOTS) {
        judge(
          celSourceOf(column[slot]),
          reads,
          `column ${slot}`,
          `${groupWhere} · column '${name}' ${slot}`,
          `${groupPath}.formColumns[${i}].${slot}`,
        );
      }
    });
  }
}

/**
 * [#40293] What a label comparand does to a form or page predicate: with `==`
 * or `in` (never true), then with `!=` or a negated `in` (always true).
 */
const FORM_PAGE_CONSEQUENCE = {
  'section visibleWhen': ['the section is never shown on the form', 'it is shown on every record'],
  visibleWhen: ['the field is never shown on the form', 'it is shown on every record'],
  readonlyWhen: ['the field is never read-only on the form', 'it is read-only on every record'],
  requiredWhen: ['the field is never required on the form', 'it is required on every record'],
  'component visibleWhen': ['the component is never shown', 'it is shown on every record'],
} as const;

/** [#40293] The three predicates an `object-form`'s inline field carries: a custom field, [#41514] or one in a section. */
const CUSTOM_FIELD_SLOTS = ['visibleWhen', 'readonlyWhen', 'requiredWhen'] as const;

/**
 * [#40293] The object a page's row is read from: a record page's `object`, an
 * app page's `record` binding. `undefined` on every other page, and on a page
 * drawn through `interfaceConfig.source`, which reads no row.
 */
function pageRowObject(page: AnyRec): string | undefined {
  if (isRec(page.interfaceConfig) && page.interfaceConfig.source !== undefined) return undefined;
  const type = page.type ?? 'record'; // `PageSchema.type`'s default
  if (type === 'record') return nameOf(page.object);
  return type === 'app' && isRec(page.record) ? nameOf(page.record.object) : undefined;
}

/** [#41514] The fields a section's entries re-declare: an inline field (`name`), or an entry with its own `options` or `type`. */
const redeclaredBySections = (sections: readonly unknown[]): string[] =>
  sections
    .flatMap((s) => (isRec(s) && Array.isArray(s.fields) ? s.fields : []))
    .filter((e): e is AnyRec => isRec(e) && (e.options !== undefined || e.type !== undefined || e.field === undefined))
    .map((e) => nameOf(e.field) ?? nameOf(e.name) ?? '');

/** [#40293] The form and page half: a `form`'s sections and fields, page components, `object-form` custom fields and [#41514] sections. */
function judgeFormPagePredicates(
  stack: AnyRec,
  optionFields: Map<string, ReadonlyMap<string, SelectOptions>>,
  findings: ValidationRuleOptionLabelFinding[],
): void {
  // The bound object's options, less the fields the form re-declares: its own definition answers for those.
  const readsOf = (objectName: string | undefined, redeclared: ReadonlySet<string>, reads: FieldReads): ReadSet[] => {
    const options = objectName === undefined ? undefined : optionFields.get(objectName);
    const kept = new Map([...(options ?? [])].filter(([name]) => !redeclared.has(name)));
    return kept.size > 0 ? [{ objectName: objectName!, options: kept, reads }] : [];
  };
  const judge = (src: unknown, reads: ReadSet[], slot: keyof typeof FORM_PAGE_CONSEQUENCE, where: string, path: string) =>
    pushLabelFindings(findings, DISPLAY_RULE_OPTION_LABEL, celSourceOf(src), reads, FORM_PAGE_CONSEQUENCE[slot], where, path);

  for (const site of formItemSites(stack)) {
    const buckets = (['sections', 'groups'] as const).map((bucket) => ({
      bucket,
      sections: Array.isArray(site.view[bucket]) ? (site.view[bucket] as unknown[]) : [],
    }));
    const entries = buckets.flatMap(({ sections }) => sections.flatMap((s) => (isRec(s) && Array.isArray(s.fields) ? s.fields : [])));
    const redeclared = new Set(
      entries.filter((e): e is AnyRec => isRec(e) && (e.options !== undefined || e.type !== undefined)).map((e) => nameOf(e.field) ?? ''),
    );
    const reads = readsOf(nameOf(site.view.object), redeclared, VALIDATION_RULE_READS);
    if (reads.length === 0) continue;
    const where = `form '${formItemName(site)}'`;
    for (const { bucket, sections } of buckets) {
      sections.forEach((section, s) => {
        if (!isRec(section)) return;
        const at = `${site.path}.${bucket}[${s}]`;
        judge(section.visibleWhen, reads, 'section visibleWhen', `${where} · ${bucket}[${s}] visibleWhen`, `${at}.visibleWhen`);
        if (!Array.isArray(section.fields)) return;
        section.fields.forEach((entry: unknown, f: number) => {
          if (!isRec(entry)) return;
          const name = nameOf(entry.field) ?? String(f);
          judge(entry.visibleWhen, reads, 'visibleWhen', `${where} · field '${name}' visibleWhen`, `${at}.fields[${f}].visibleWhen`);
        });
      });
    }
  }

  const pages = Array.isArray(stack.pages) ? stack.pages : [];
  pages.forEach((page: unknown, pi: number) => {
    if (!isRec(page)) return;
    const label = nameOf(page.name) ?? `#${pi}`;
    const rowReads = readsOf(pageRowObject(page), new Set(), ROW_READS);
    // Components under a block that binds a row of its own read that block's row as `record`.
    const rebound: string[] = [];
    for (const { component, path } of walkPageComponents(page, `pages[${pi}]`)) {
      const type = nameOf(component.type) ?? 'component';
      const props = isRec(component.properties) ? component.properties : {};
      if (!rebound.some((p) => path.startsWith(`${p}.`))) {
        judge(component.visibleWhen, rowReads, 'component visibleWhen', `page '${label}' · ${type} visibleWhen`, `${path}.visibleWhen`);
      }
      if (isRec(component.dataSource) || isRec(props.parentDataSource)) rebound.push(path);
      // [#41514] `object-master-detail-form` hands its `sections` to the same form for its parent half.
      if (type !== 'object-form' && type !== 'object-master-detail-form') continue;
      const members = type === 'object-form' && Array.isArray(props.customFields) ? props.customFields : [];
      const sections = Array.isArray(props.sections) ? props.sections : [];
      const bound = nameOf(isRec(component.dataSource) ? component.dataSource.object : undefined) ?? nameOf(props.objectName);
      const reads = readsOf(bound, new Set([...members.filter(isRec).map((m) => nameOf(m.name) ?? ''), ...redeclaredBySections(sections)]), VALIDATION_RULE_READS);
      const form = `page '${label}' · ${type}`;
      members.forEach((member: unknown, i: number) => {
        if (!isRec(member)) return;
        const name = nameOf(member.name) ?? String(i);
        for (const slot of CUSTOM_FIELD_SLOTS) {
          judge(member[slot], reads, slot, `${form} · custom field '${name}' ${slot}`, `${path}.properties.customFields[${i}].${slot}`);
        }
      });
      sections.forEach((section: unknown, s: number) => {
        if (!isRec(section)) return;
        const at = `${path}.properties.sections[${s}]`;
        // A wizard reads no predicate off a step (`ObjectForm` drops it), so a label there does nothing.
        if (props.formType !== 'wizard') judge(section.visibleWhen, reads, 'section visibleWhen', `${form} · sections[${s}] visibleWhen`, `${at}.visibleWhen`);
        if (!Array.isArray(section.fields)) return;
        section.fields.forEach((entry: unknown, f: number) => {
          if (!isRec(entry)) return;
          const name = nameOf(entry.field) ?? nameOf(entry.name) ?? String(f);
          // A `{ field }` entry carries `visibleWhen` alone; an inline field all three.
          for (const slot of entry.field === undefined ? CUSTOM_FIELD_SLOTS : (['visibleWhen'] as const)) {
            judge(entry[slot], reads, slot, `${form} · field '${name}' ${slot}`, `${at}.fields[${f}].${slot}`);
          }
        });
      });
    }
  });
}

/**
 * [#40293] What a label comparand does to a row formatting rule: with `==` or
 * `in` (never true), then with `!=` or a negated `in` (always true; the first
 * rule that holds wins, so the rules after it are never reached).
 */
const CONDITIONAL_FORMATTING_CONSEQUENCE = [
  'the rule never styles a row or card',
  'it styles every row or card, and no rule after it is ever reached',
] as const;

/**
 * [#40293] The page blocks that paint rows through a list view's
 * `conditionalFormatting`, and the position in `properties` that names the
 * object each binds when no `dataSource.object` does ([#41514] nor, on a grid,
 * its own `data.object`, which the grid reads first): a grid's as
 * `validate-sortable-fields.ts` reads it, a board's as
 * `ObjectKanbanPropsSchema.objectName` declares it, a `list-view` block's as
 * its `ListViewSchema` `data.object`.
 */
const FORMATTING_BLOCK_OBJECT_PROP: Readonly<Record<string, readonly string[]>> = {
  'object-grid': ['objectName'],
  'object-kanban': ['objectName'],
  'list-view': ['data', 'object'],
};

const nameOf = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** A list view's own object binding: `data: { provider: 'object', object }`. */
const listViewObject = (listView: AnyRec): string | undefined =>
  isRec(listView.data) ? nameOf(listView.data.object) : undefined;

/**
 * Whether a list view or page block hands the renderer rows of its own, so
 * the rows its rules style are not the bound object's stored records and may
 * hold an option's label as written. A list view (and a `list-view` block):
 * `data.provider: 'value'`, the provider that hands rows; any other provider
 * that is not `object` (`schema`) is simply not judged. An
 * `object-grid`: `data` on a provider other than `object`, or, with no `data`
 * on the object arm, a `staticData` array — the rungs of
 * `resolveRecordSourceConfig` on the `view-data` arm, whose first rung passes
 * over a bare `data` array, so a grid with one reads `staticData` or, with
 * none, the store, and is judged. An `object-kanban`: any `data`, which
 * replaces the board's own fetch. Such rows are never judged.
 */
function handsItsOwnRows(listView: AnyRec, blockType: string | undefined): boolean {
  const data = listView.data;
  if (blockType === 'object-kanban') return Boolean(data);
  if (blockType === 'object-grid' && (!data || Array.isArray(data))) return Array.isArray(listView.staticData);
  return isRec(data) && data.provider !== undefined && data.provider !== 'object';
}

/** One list view a `views[]` entry carries, with its binding and location. */
interface ListViewSite {
  listView: AnyRec;
  objectName: string | undefined;
  where: string;
  basePath: string;
}

/**
 * Every list view a `views[]` entry carries: the rungs and the binding order
 * of `validate-list-view-field-refs.ts` (its own `data.object`, then the
 * entry's `objectName`, then its `object`).
 */
function viewListSites(stack: AnyRec): ListViewSite[] {
  const sites: ListViewSite[] = [];
  const views = Array.isArray(stack.views) ? stack.views : [];
  views.forEach((view: unknown, vi: number) => {
    if (!isRec(view)) return;
    const label = nameOf(view.name) ?? nameOf(view.objectName) ?? `#${vi}`;
    const fallback = nameOf(view.objectName) ?? nameOf(view.object);
    const add = (listView: unknown, where: string, basePath: string) => {
      if (!isRec(listView) || handsItsOwnRows(listView, undefined)) return;
      sites.push({ listView, objectName: listViewObject(listView) ?? fallback, where, basePath });
    };
    if (view.viewKind === 'list' && !isRec(view.config)) add(view, `view '${label}'`, `views[${vi}]`);
    if (view.viewKind === 'list' && isRec(view.config)) add(view.config, `view '${label}' · config`, `views[${vi}].config`);
    add(view.list, `view '${label}' · list`, `views[${vi}].list`);
    if (isRec(view.listViews)) {
      for (const [key, lv] of Object.entries(view.listViews)) {
        add(lv, `view '${label}' · listViews.${key}`, `views[${vi}].listViews.${key}`);
      }
    }
  });
  return sites;
}

/**
 * [#41514] Every list view an object ships in its own `listViews`, bound as
 * `validate-list-view-field-refs.ts` binds it: its own `data.object` (an
 * explicit retarget), then the object that carries it.
 */
function objectListSites(stack: AnyRec): ListViewSite[] {
  const sites: ListViewSite[] = [];
  for (const obj of recordsOf(stack.objects)) {
    const objectName = nameOf(obj.name);
    if (objectName === undefined || !isRec(obj.listViews)) continue;
    for (const [key, listView] of Object.entries(obj.listViews)) {
      if (!isRec(listView) || handsItsOwnRows(listView, undefined)) continue;
      sites.push({
        listView,
        objectName: listViewObject(listView) ?? objectName,
        where: `object '${objectName}' · listViews.${key}`,
        basePath: `objects.${objectName}.listViews.${key}`,
      });
    }
  }
  return sites;
}

/** Every `object-grid`, `object-kanban` and `list-view` block on every page, with its binding. */
function pageBlockSites(stack: AnyRec): ListViewSite[] {
  const sites: ListViewSite[] = [];
  const pages = Array.isArray(stack.pages) ? stack.pages : [];
  pages.forEach((page: unknown, pi: number) => {
    if (!isRec(page)) return;
    const label = nameOf(page.name) ?? `#${pi}`;
    for (const { component, path } of walkPageComponents(page, `pages[${pi}]`)) {
      const type = nameOf(component.type);
      const objectProp = type === undefined ? undefined : FORMATTING_BLOCK_OBJECT_PROP[type];
      if (!objectProp || !isRec(component.properties)) continue;
      const props = component.properties;
      if (handsItsOwnRows(props, type)) continue;
      let bound: unknown = props;
      for (const key of objectProp) bound = isRec(bound) ? bound[key] : undefined;
      const dataSource = isRec(component.dataSource) ? component.dataSource : undefined;
      sites.push({
        listView: props,
        objectName: (type === 'object-grid' ? listViewObject(props) : undefined) ?? nameOf(dataSource?.object) ?? nameOf(bound),
        where: `page '${label}' · ${type}`,
        basePath: `${path}.properties`,
      });
    }
  });
  return sites;
}

/**
 * [#40293] Refuse every list-view row formatting rule (`conditionalFormatting[].condition`)
 * that compares a choice field of the bound object with one of that field's
 * option labels, on a view's list views, an object's own `listViews` and the `object-grid`,
 * `object-kanban` and `list-view` page blocks. A cross-type read: the options
 * are those of the object the list view binds, read from the stack's
 * `objects` (at the publish door, the objects the runtime gate carries beside
 * the written view or page). A binding to no object this stack holds is not
 * judged, nor a list view or block handed rows of its own (`data.provider:
 * 'value'`, a grid's `staticData`, a board's `data` cards): those rows are not
 * the object's stored records; any other provider that is not `object` is
 * simply not judged. The `conditional-formatting-option-label`
 * half of {@link validateValidationRuleOptionLabels}, alone. Pure
 * `(stack) => findings`; never throws. A test seam: exported from this module
 * for the tests, kept off the package's `index.ts`, where the rule ships
 * through the entry and the `CONDITIONAL_FORMATTING_OPTION_LABEL` id.
 */
export function validateConditionalFormattingOptionLabels(stack: unknown): ValidationRuleOptionLabelFinding[] {
  const findings: ValidationRuleOptionLabelFinding[] = [];
  if (!isRec(stack)) return findings;
  const optionFields = writableOptionFields(stack);
  if (optionFields.size > 0) judgeConditionalFormatting(stack, optionFields, findings);
  return findings;
}

/** [#40293] The row-formatting half: every list view's `conditionalFormatting[].condition`. */
function judgeConditionalFormatting(
  stack: AnyRec,
  optionFields: Map<string, ReadonlyMap<string, SelectOptions>>,
  findings: ValidationRuleOptionLabelFinding[],
): void {
  for (const { listView, objectName, where, basePath } of [...objectListSites(stack), ...viewListSites(stack), ...pageBlockSites(stack)]) {
    if (objectName === undefined || !Array.isArray(listView.conditionalFormatting)) continue;
    const options = optionFields.get(objectName);
    if (!options) continue;
    const reads: ReadSet[] = [{ objectName, options, reads: ROW_READS }];
    listView.conditionalFormatting.forEach((rule: unknown, i: number) => {
      if (!isRec(rule)) return;
      pushLabelFindings(
        findings,
        CONDITIONAL_FORMATTING_OPTION_LABEL,
        celSourceOf(rule.condition),
        reads,
        CONDITIONAL_FORMATTING_CONSEQUENCE,
        `${where} · conditionalFormatting[${i}] condition`,
        `${basePath}.conditionalFormatting[${i}].condition`,
      );
    });
  }
}
