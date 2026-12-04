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
 * - A literal that is neither a label nor a value: the spec admits stored
 *   values outside the options (`createMissingOptions`, a retired option rows
 *   still hold), so such a literal may match real records. The ruling did not
 *   choose that wider refusal.
 */

import { indexSelectOptions, optionLabelComparisons, type FieldReads, type SelectOptions } from './flow-select-options.js';
import { walkObjectValidationRules } from './validate-rule-compilability.js';

export const VALIDATION_CONDITION_OPTION_LABEL = 'validation-condition-option-label';

export interface ValidationRuleOptionLabelFinding {
  severity: 'error';
  rule: typeof VALIDATION_CONDITION_OPTION_LABEL;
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

/**
 * Refuse every validation-rule predicate that compares a choice field of the
 * rule's object with one of that field's option labels. Pure
 * `(stack) => findings`; never throws.
 */
export function validateValidationRuleOptionLabels(stack: unknown): ValidationRuleOptionLabelFinding[] {
  const findings: ValidationRuleOptionLabelFinding[] = [];
  if (!stack || typeof stack !== 'object' || Array.isArray(stack)) return findings;
  const walked = walkObjectValidationRules(stack);
  if (walked.length === 0) return findings;
  const optionFields = writableOptionFields(stack as AnyRec);
  if (optionFields.size === 0) return findings;

  // The walk hands a rule before its branches; a switched-off rule silences
  // everything under its path.
  const switchedOff: string[] = [];
  for (const { rule, objectName, where, basePath } of walked) {
    if (switchedOff.some((p) => basePath === p || basePath.startsWith(`${p}.`))) continue;
    if (rule.active === false) {
      switchedOff.push(basePath);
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
            `stores the value '${hit.value}', so no record holds '${hit.label}': compared with \`==\` or \`in\` the ` +
            `rule never fires, and with \`!=\` or a negated \`in\` it refuses every write`,
          hint: `Compare with the option's value: write '${hit.value}' in place of '${hit.label}'`,
        });
      }
    }
  }
  return findings;
}
