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
 * Not judged, beyond the list above: a `parent.F` read, which is the master
 * record's field, another object's options; and the display-only predicates
 * outside a field (`fieldGroups[].visibleWhen`, an object's
 * `uiReadonlyWhen`). A field rule has no `active: false`: writing the value or
 * dropping the predicate is the way out for a stored object.
 */

import { indexSelectOptions, optionLabelComparisons, type FieldReads, type SelectOptions } from './flow-select-options.js';
import { objectExtensionsByTarget, recordsOf } from './object-graph.js';
import { MAX_RULE_NESTING_DEPTH, walkObjectValidationRules } from './validate-rule-compilability.js';

export const VALIDATION_CONDITION_OPTION_LABEL = 'validation-condition-option-label';

/** [#39722] The same comparand in a field's own rule (`requiredWhen`, `readonlyWhen`, `visibleWhen`, an option's `visibleWhen`). */
export const FIELD_RULE_OPTION_LABEL = 'field-rule-option-label';

export interface ValidationRuleOptionLabelFinding {
  severity: 'error';
  rule: typeof VALIDATION_CONDITION_OPTION_LABEL | typeof FIELD_RULE_OPTION_LABEL;
  where: string;
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

/** The rows a validation predicate reads the object's fields on. */
const VALIDATION_RULE_READS: FieldReads = Object.freeze({ roots: ['record', 'previous'], bare: false });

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
  judgeValidationRules(stack, optionFields, findings);
  judgeFieldRules(stack as AnyRec, optionFields, findings);
  return findings;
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
  findings: ValidationRuleOptionLabelFinding[],
): void {
  const judge = (src: string | undefined, options: ReadonlyMap<string, SelectOptions>, objectName: string, slot: FieldRuleSlot, where: string, path: string) => {
    if (!src) return;
    const [never, always] = FIELD_RULE_CONSEQUENCE[slot];
    for (const hit of optionLabelComparisons(src, options, VALIDATION_RULE_READS)) {
      findings.push({
        severity: 'error',
        rule: FIELD_RULE_OPTION_LABEL,
        where,
        path,
        message:
          `compares '${objectName}.${hit.field}' with '${hit.label}', which is that option's label; the field ` +
          `stores the option's value '${hit.value}', not its label: compared with \`==\` or \`in\` ${never}, and ` +
          `with \`!=\` or a negated \`in\` ${always}`,
        hint: `Compare with the option's value: write '${hit.value}' in place of '${hit.label}'`,
      });
    }
  };
  for (const { objectName, field, where, basePath } of walkFieldSites(stack)) {
    const options = optionFields.get(objectName);
    if (!options) continue;
    for (const slot of FIELD_SLOTS) {
      judge(celSourceOf(field[slot]), options, objectName, slot, `${where} ${slot}`, `${basePath}.${slot}`);
    }
    if (!Array.isArray(field.options)) continue;
    field.options.forEach((option: unknown, i: number) => {
      if (!isRec(option)) return;
      const label = typeof option.value === 'string' ? option.value : String(i);
      judge(
        celSourceOf(option.visibleWhen),
        options,
        objectName,
        'option visibleWhen',
        `${where} · option '${label}' visibleWhen`,
        `${basePath}.options[${i}].visibleWhen`,
      );
    });
  }
}
