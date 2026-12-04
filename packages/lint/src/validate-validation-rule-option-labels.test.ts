// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39441] A validation rule whose predicate compares a choice field with one
 * of its option LABELS is refused at every door that saves validation rules:
 * the three CLI commands (`runAuthoringRules`) and the metadata publish door
 * (`runRuntimeAuthoringRules`, the verdict `saveMetaItem` / `publishMetaItem`
 * answer with a 422 on an `object` or `object_extension` write; the
 * protocol-level half is the #39441 block of
 * `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`).
 *
 * Measured first, with the rule validator (`evaluateValidationRules`) at
 * `a92f1ed9`, options `Urgent → urgent`, `Low → low`:
 * `record.priority == 'Urgent'` refused neither row (never fires);
 * `record.priority != 'Urgent'` and `!(record.priority in ['Urgent'])`
 * refused BOTH rows (fire on every write); the value spellings refused only
 * the row they name. So the negated comparand is covered, with the same id.
 */
import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import {
  VALIDATION_CONDITION_OPTION_LABEL,
  validateValidationRuleOptionLabels,
} from './validate-validation-rule-option-labels.js';

/** `sharingModel` keeps `security-owd-unset` quiet, so a refusal is this rule's. */
const ticket = (validations: unknown[], extraFields: Record<string, unknown> = {}) => ({
  name: 'fx_ticket',
  label: 'Ticket',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    priority: {
      type: 'select',
      label: 'Priority',
      options: [{ label: 'Urgent', value: 'urgent' }, { label: 'Low', value: 'low' }],
    },
    ...extraFields,
  },
  validations,
});

const rule = (condition: string, extra: Record<string, unknown> = {}) => ({
  name: 'urgent_needs_name',
  type: 'script',
  condition,
  message: 'An urgent ticket needs a name.',
  ...extra,
});

const LABEL = "record.priority == 'Urgent' && record.name == null";
const VALUE = "record.priority == 'urgent' && record.name == null";

const labelFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
  fs.filter((f) => f.rule === VALIDATION_CONDITION_OPTION_LABEL);

const atObjectDoor = (item: unknown, objects: unknown[] = []) =>
  runRuntimeAuthoringRules({ type: 'object', item, context: { objects } });

const atBuild = (stack: Record<string, unknown>) =>
  labelFindings(runAuthoringRules('build', { normalized: stack, parsed: stack }));

const dump = (r: unknown) => JSON.stringify(r, null, 2);

describe('#39441 — the doors that save validation rules run the label check', () => {
  it('is on the object and object_extension publish doors, and on all three CLI commands', () => {
    for (const type of ['object', 'object_extension']) {
      expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateValidationRuleOptionLabels');
    }
    for (const command of ['build', 'validate', 'lint'] as const) {
      const stack = { objects: [ticket([rule(LABEL)])] };
      expect(labelFindings(runAuthoringRules(command, { normalized: stack, parsed: stack }))).toHaveLength(1);
    }
  });

  it('⭐ an object publish whose rule compares a choice field with an option label is REFUSED, naming the value to write', () => {
    const result = atObjectDoor(ticket([rule(LABEL)]));

    const errs = labelFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({
      severity: 'error',
      rule: VALIDATION_CONDITION_OPTION_LABEL,
      where: "object 'fx_ticket' · validation 'urgent_needs_name'",
      path: 'objects.fx_ticket.validations.urgent_needs_name.condition',
    });
    // The named subjects: the field, the label written, the value to write.
    expect(errs[0]!.message).toContain("'fx_ticket.priority'");
    expect(errs[0]!.message).toContain("'Urgent'");
    expect(errs[0]!.hint).toContain("write 'urgent' in place of 'Urgent'");
  });

  it('⭐ an object_extension publish whose added rule compares the target\'s choice field with a label is REFUSED at the entry', () => {
    const entry = { extend: 'fx_ticket', validations: [rule(LABEL)] };
    const result = runRuntimeAuthoringRules({ type: 'object_extension', item: entry, context: { objects: [ticket([])] } });

    const errs = labelFindings(result.errors);
    expect(errs, dump(result)).toHaveLength(1);
    expect(errs[0]).toMatchObject({
      severity: 'error',
      where: "object 'fx_ticket' · objectExtensions[0] · validation 'urgent_needs_name'",
      path: 'objectExtensions[0].validations.urgent_needs_name.condition',
    });
    expect(errs[0]!.hint).toContain("write 'urgent'");
  });

  it('an extension write is not charged with a label the target\'s own stored rule carries', () => {
    const entry = { extend: 'fx_ticket', validations: [rule(VALUE, { name: 'other' })] };
    const result = runRuntimeAuthoringRules({
      type: 'object_extension',
      item: entry,
      context: { objects: [ticket([rule(LABEL)])] },
    });
    expect(labelFindings(result.errors), dump(result)).toEqual([]);
  });

  it('the build refuses the same rule with the door\'s finding (rule, location, message, hint)', () => {
    const body = ticket([rule(LABEL)]);
    const door = labelFindings(atObjectDoor(body).errors);
    const build = atBuild({ objects: [body] });
    expect(build).toEqual(door);
  });
});

describe('#39441 — what is refused and what saves', () => {
  it('the VALUE comparand saves', () => {
    expect(labelFindings(atObjectDoor(ticket([rule(VALUE)])).errors)).toEqual([]);
    expect(atBuild({ objects: [ticket([rule(VALUE)])] })).toEqual([]);
  });

  it('a non-choice field compared with the same text is untouched', () => {
    const body = ticket([rule("record.name == 'Urgent'")]);
    expect(labelFindings(atObjectDoor(body).errors)).toEqual([]);
  });

  it('⭐ the negated comparands (`!=`, a negated `in`) are refused: measured, they refuse every write', () => {
    for (const condition of [
      "record.priority != 'Urgent'",
      "!(record.priority in ['Urgent', 'low'])",
      "'Urgent' != record.priority",
    ]) {
      const errs = labelFindings(atObjectDoor(ticket([rule(condition)])).errors);
      expect(errs, condition).toHaveLength(1);
      expect(errs[0]!.message).toContain('refuses every write');
    }
  });

  it('a `previous.F` read, a `when`, and a nested branch are each judged at their own slot', () => {
    const conditional = {
      type: 'conditional',
      name: 'gate',
      when: "previous.priority == 'Low'",
      message: 'x',
      then: { type: 'script', name: 'child', condition: "record.priority in ['Urgent']", message: 'y' },
    };
    const paths = labelFindings(atObjectDoor(ticket([conditional])).errors).map((f) => f.path);
    expect(paths).toEqual([
      'objects.fx_ticket.validations.gate.when',
      'objects.fx_ticket.validations.gate.then.child.condition',
    ]);
  });

  it('a label that is also some option\'s value, and a literal that is neither, are not refused', () => {
    const fields = {
      tier: {
        type: 'radio',
        label: 'Tier',
        options: [{ label: 'gold', value: 'silver' }, { label: 'Silver', value: 'gold' }],
      },
    };
    const body = ticket([rule("record.tier == 'gold'"), rule("record.priority == 'urgnet'", { name: 'typo' })], fields);
    expect(labelFindings(atObjectDoor(body).errors)).toEqual([]);
  });

  it('a readonly choice field, a picklist-bound one and a CEL-less dialect are not judged', () => {
    const fields = {
      stage: { type: 'select', label: 'Stage', readonly: true, options: [{ label: 'Done', value: 'done' }] },
      region: { type: 'select', label: 'Region', picklist: 'regions', options: [{ label: 'North', value: 'north' }] },
    };
    const body = ticket([
      rule("record.stage == 'Done'", { name: 'a' }),
      rule("record.region == 'North'", { name: 'b' }),
      rule('x', { name: 'c', condition: { dialect: 'js', source: "record.priority == 'Urgent'" } }),
    ], fields);
    expect(validateValidationRuleOptionLabels({ objects: [body] })).toEqual([]);
  });

  it('a rule switched off (`active: false`) is not judged, nor any branch under it', () => {
    const off = {
      type: 'conditional',
      name: 'gate',
      active: false,
      when: "record.priority == 'Urgent'",
      message: 'x',
      then: { type: 'script', name: 'child', condition: "record.priority == 'Low'", message: 'y' },
    };
    expect(labelFindings(atObjectDoor(ticket([rule(LABEL, { active: false }), off])).errors)).toEqual([]);
  });

  it('⭐ a live rule sharing a switched-off rule\'s name is still judged, and so are its branches', () => {
    // `validations` is an array and nothing refuses a repeated name; the
    // evaluator runs every member, so the second rule below refuses writes.
    const top = ticket([rule(LABEL, { active: false }), rule("record.priority != 'Urgent'")]);
    expect(labelFindings(atObjectDoor(top).errors).map((f) => f.path)).toEqual([
      'objects.fx_ticket.validations.urgent_needs_name.condition',
    ]);

    const gate = (extra: Record<string, unknown>, child: string) => ({
      type: 'conditional',
      name: 'gate',
      when: 'true',
      message: 'x',
      then: { type: 'script', name: 'child', condition: child, message: 'y' },
      ...extra,
    });
    const nested = ticket([gate({ active: false }, "record.priority == 'Low'"), gate({}, "record.priority == 'Urgent'")]);
    const nestedHits = labelFindings(atObjectDoor(nested).errors);
    expect(nestedHits.map((f) => f.path)).toEqual(['objects.fx_ticket.validations.gate.then.child.condition']);
    expect(nestedHits[0]!.hint).toContain("write 'urgent' in place of 'Urgent'");

    const entry = { extend: 'fx_ticket', validations: [rule(LABEL, { active: false }), rule(LABEL)] };
    const ext = runRuntimeAuthoringRules({ type: 'object_extension', item: entry, context: { objects: [ticket([])] } });
    expect(labelFindings(ext.errors).map((f) => f.path)).toEqual([
      'objectExtensions[0].validations.urgent_needs_name.condition',
    ]);
  });
});

describe('#39441 — a stored object the publish door already holds', () => {
  /**
   * The door's standing differential (`runtime-gate.ts`, "What 'added'
   * means"): a finding located on the WRITTEN item is this write's whatever
   * its stored self held — "re-saving a row is writing it". So a publish of a
   * stored object whose label rule is unchanged is judged like any other
   * publish of it; the stored row itself keeps loading and evaluating.
   * Switching the rule off is the one-key way to republish the object without
   * writing the value.
   */
  it('a re-publish that leaves the label rule unchanged is judged; switching the rule off republishes clean', () => {
    const stored = ticket([rule(LABEL)]);
    const relabelled = { ...ticket([rule(LABEL)]), label: 'Support Ticket' };
    expect(labelFindings(atObjectDoor(relabelled, [stored]).errors)).toHaveLength(1);

    const switchedOff = { ...ticket([rule(LABEL, { active: false })]), label: 'Support Ticket' };
    expect(labelFindings(atObjectDoor(switchedOff, [stored]).errors)).toEqual([]);
  });

  it('another stored object\'s label rule is never charged to this write', () => {
    const sibling = { ...ticket([rule(LABEL)]), name: 'fx_other' };
    expect(labelFindings(atObjectDoor(ticket([rule(VALUE)]), [sibling]).errors)).toEqual([]);
  });
});
