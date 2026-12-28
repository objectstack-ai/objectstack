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
  CONDITIONAL_FORMATTING_OPTION_LABEL,
  DISPLAY_RULE_OPTION_LABEL,
  FIELD_RULE_OPTION_LABEL,
  VALIDATION_CONDITION_OPTION_LABEL,
  validateConditionalFormattingOptionLabels,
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

/**
 * [#39722] The same reading over a field's own rules, reported as
 * `field-rule-option-label`: a field's `requiredWhen`, `readonlyWhen` and
 * `visibleWhen`, and each option's `visibleWhen`. The server evaluates each of
 * them against the stored row merged with the payload (`rule-validator.ts`),
 * where a choice field holds the option VALUE, so a label comparand never
 * equals it. Same module and registry entry as the validation-rule check; the
 * protocol-level half is the #39722 block of
 * `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`.
 */
describe('#39722 — a field rule comparing a choice field with an option label', () => {
  const PRIORITY = {
    type: 'select',
    label: 'Priority',
    options: [{ label: 'Urgent', value: 'urgent' }, { label: 'Low', value: 'low' }],
  };

  /** `sharingModel` keeps `security-owd-unset` quiet, so a refusal is this rule's. */
  const fxTicket = (fields: Record<string, unknown>) => ({
    name: 'fx_ticket',
    label: 'Ticket',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' }, priority: PRIORITY, ...fields },
  });

  const note = (rules: Record<string, unknown>) => ({ note: { type: 'text', label: 'Note', ...rules } });

  const fieldLabelFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
    fs.filter((f) => f.rule === FIELD_RULE_OPTION_LABEL);

  const atFieldObjectDoor = (item: unknown, objects: unknown[] = []) =>
    runRuntimeAuthoringRules({ type: 'object', item, context: { objects } });

  const atFieldBuild = (stack: Record<string, unknown>) =>
    fieldLabelFindings(runAuthoringRules('build', { normalized: stack, parsed: stack }));

  const dumpField = (r: unknown) => JSON.stringify(r, null, 2);

  describe('#39722 — the doors that save fields run the label check on field rules', () => {
    it('rides the #39441 entry: on the object and object_extension publish doors, and on all three CLI commands', () => {
      for (const type of ['object', 'object_extension']) {
        expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateValidationRuleOptionLabels');
      }
      for (const command of ['build', 'validate', 'lint'] as const) {
        const stack = { objects: [fxTicket(note({ requiredWhen: "record.priority == 'Urgent'" }))] };
        expect(fieldLabelFindings(runAuthoringRules(command, { normalized: stack, parsed: stack }))).toHaveLength(1);
      }
    });

    it('⭐ each of the four slots comparing a choice field with an option label is REFUSED at the object door, naming the value', () => {
      const body = fxTicket({
        ...note({
          requiredWhen: "record.priority == 'Urgent'",
          readonlyWhen: "record.priority != 'Low'",
          visibleWhen: "record.priority in ['Urgent']",
        }),
        channel: {
          type: 'select',
          label: 'Channel',
          options: [
            { label: 'Phone', value: 'phone', visibleWhen: "'Urgent' == record.priority" },
            { label: 'Mail', value: 'mail' },
          ],
        },
      });
      const result = atFieldObjectDoor(body);

      const errs = fieldLabelFindings(result.errors);
      expect(errs.map((f) => [f.where, f.path]), dumpField(result)).toEqual([
        ["object 'fx_ticket' · field 'note' requiredWhen", 'objects.fx_ticket.fields.note.requiredWhen'],
        ["object 'fx_ticket' · field 'note' readonlyWhen", 'objects.fx_ticket.fields.note.readonlyWhen'],
        ["object 'fx_ticket' · field 'note' visibleWhen", 'objects.fx_ticket.fields.note.visibleWhen'],
        ["object 'fx_ticket' · field 'channel' · option 'phone' visibleWhen", 'objects.fx_ticket.fields.channel.options[0].visibleWhen'],
      ]);
      for (const f of errs) {
        expect(f.severity).toBe('error');
        expect(f.message).toContain("compares 'fx_ticket.priority' with '");
        expect(f.hint).toMatch(/^Compare with the option's value: write '(urgent|low)' in place of '(Urgent|Low)'$/);
      }
      // Each slot names what the label does to it, in both directions.
      expect(errs[0]!.message).toContain('the field is never required');
      expect(errs[1]!.message).toContain('the field is never locked');
      expect(errs[2]!.message).toContain('the field is never shown');
      expect(errs[3]!.message).toContain('the option is never offered');
    });

    it('⭐ an object_extension publish whose added field compares the target\'s choice field with a label is REFUSED at the entry', () => {
      const entry = { extend: 'fx_ticket', fields: note({ requiredWhen: "previous.priority == 'Low'" }) };
      const result = runRuntimeAuthoringRules({
        type: 'object_extension',
        item: entry,
        context: { objects: [fxTicket({})] },
      });

      const errs = fieldLabelFindings(result.errors);
      expect(errs, dumpField(result)).toHaveLength(1);
      expect(errs[0]).toMatchObject({
        severity: 'error',
        rule: FIELD_RULE_OPTION_LABEL,
        where: "object 'fx_ticket' · objectExtensions[0] · field 'note' requiredWhen",
        path: 'objectExtensions[0].fields.note.requiredWhen',
      });
      expect(errs[0]!.hint).toContain("write 'low' in place of 'Low'");
    });

    it('an extension write is not charged with a label the target\'s own stored field rule carries', () => {
      const entry = { extend: 'fx_ticket', fields: note({ requiredWhen: "record.priority == 'urgent'" }) };
      const stored = fxTicket({ other: { type: 'text', label: 'Other', readonlyWhen: "record.priority == 'Urgent'" } });
      const result = runRuntimeAuthoringRules({ type: 'object_extension', item: entry, context: { objects: [stored] } });
      expect(fieldLabelFindings(result.errors), dumpField(result)).toEqual([]);
    });

    it('the build refuses the same field rule with the door\'s finding (rule, location, message, hint)', () => {
      const body = fxTicket(note({ readonlyWhen: "record.priority == 'Urgent'" }));
      const door = fieldLabelFindings(atFieldObjectDoor(body).errors);
      expect(door).toHaveLength(1);
      expect(atFieldBuild({ objects: [body] })).toEqual(door);
    });

    it('a field rule finding never carries the validation-rule id, and a validation-rule finding never this one', () => {
      const body = {
        ...fxTicket(note({ requiredWhen: "record.priority == 'Urgent'" })),
        validations: [{ name: 'v', type: 'script', condition: "record.priority == 'Urgent'", message: 'm' }],
      };
      const ids = validateValidationRuleOptionLabels({ objects: [body] }).map((f) => `${f.rule} ${f.path}`);
      expect(ids).toEqual([
        `${VALIDATION_CONDITION_OPTION_LABEL} objects.fx_ticket.validations.v.condition`,
        `${FIELD_RULE_OPTION_LABEL} objects.fx_ticket.fields.note.requiredWhen`,
      ]);
    });
  });

  describe('#39722 — what is refused and what saves', () => {
    it('the VALUE comparand saves, in every slot', () => {
      const body = fxTicket({
        ...note({
          requiredWhen: "record.priority == 'urgent'",
          readonlyWhen: "record.priority != 'low'",
          visibleWhen: "record.priority in ['urgent']",
        }),
        channel: { type: 'select', label: 'Channel', options: [{ label: 'Phone', value: 'phone', visibleWhen: "record.priority == 'urgent'" }] },
      });
      expect(fieldLabelFindings(atFieldObjectDoor(body).errors)).toEqual([]);
      expect(atFieldBuild({ objects: [body] })).toEqual([]);
    });

    it('⭐ the negated comparands are refused with the opposite consequence named', () => {
      const cases: Array<[string, string]> = [
        ['requiredWhen', 'required on every write'],
        ['readonlyWhen', 'locked on every row'],
        ['visibleWhen', 'shown on every row'],
      ];
      for (const [slot, consequence] of cases) {
        const errs = fieldLabelFindings(atFieldObjectDoor(fxTicket(note({ [slot]: "record.priority != 'Urgent'" }))).errors);
        expect(errs, slot).toHaveLength(1);
        expect(errs[0]!.message, slot).toContain(consequence);
      }
    });

    it('[#39792] a `parent.F` read on an object with no master_detail field is not judged: nothing binds `parent`', () => {
      const body = fxTicket(note({ readonlyWhen: "parent.priority == 'Urgent'", requiredWhen: "parent.priority != 'Low'" }));
      expect(fieldLabelFindings(atFieldObjectDoor(body).errors)).toEqual([]);
    });

    it('a non-choice field compared with the same text is untouched', () => {
      expect(fieldLabelFindings(atFieldObjectDoor(fxTicket(note({ requiredWhen: "record.name == 'Urgent'" }))).errors)).toEqual([]);
    });

    it('a label that is also some option\'s value, a readonly choice field, a picklist-bound one and a non-CEL dialect are not judged', () => {
      const body = fxTicket({
        tier: { type: 'radio', label: 'Tier', options: [{ label: 'gold', value: 'silver' }, { label: 'Silver', value: 'gold' }] },
        stage: { type: 'select', label: 'Stage', readonly: true, options: [{ label: 'Done', value: 'done' }] },
        region: { type: 'select', label: 'Region', picklist: 'regions', options: [{ label: 'North', value: 'north' }] },
        a: { type: 'text', label: 'A', requiredWhen: "record.tier == 'gold'" },
        b: { type: 'text', label: 'B', requiredWhen: "record.stage == 'Done'" },
        c: { type: 'text', label: 'C', requiredWhen: "record.region == 'North'" },
        d: { type: 'text', label: 'D', requiredWhen: { dialect: 'js', source: "record.priority == 'Urgent'" } },
      });
      expect(fieldLabelFindings(validateValidationRuleOptionLabels({ objects: [body] }))).toEqual([]);
    });

    it('the CEL envelope spelling is judged as the bare string is', () => {
      const body = fxTicket(note({ requiredWhen: { dialect: 'cel', source: "record.priority == 'Urgent'" } }));
      expect(fieldLabelFindings(validateValidationRuleOptionLabels({ objects: [body] })).map((f) => f.path)).toEqual([
        'objects.fx_ticket.fields.note.requiredWhen',
      ]);
    });

    it('the array spelling of `fields` is located by each field\'s name', () => {
      const body = {
        name: 'fx_ticket',
        label: 'Ticket',
        sharingModel: 'private',
        fields: [{ name: 'priority', ...PRIORITY }, { name: 'note', type: 'text', label: 'Note', readonlyWhen: "record.priority == 'Low'" }],
      };
      expect(fieldLabelFindings(validateValidationRuleOptionLabels({ objects: [body] })).map((f) => f.path)).toEqual([
        'objects.fx_ticket.fields.note.readonlyWhen',
      ]);
    });
  });

  describe('#39722 — a stored object the publish door already holds', () => {
    /**
     * The door's standing differential (`runtime-gate.ts`, "What 'added'
     * means"): a finding located on the WRITTEN item is this write's whatever its
     * stored self held. A field rule has no `active: false`; writing the value or
     * dropping the predicate is the way to republish.
     */
    it('a re-publish that leaves the label field rule unchanged is judged; writing the value republishes clean', () => {
      const stored = fxTicket(note({ requiredWhen: "record.priority == 'Urgent'" }));
      const relabelled = { ...fxTicket(note({ requiredWhen: "record.priority == 'Urgent'" })), label: 'Support Ticket' };
      expect(fieldLabelFindings(atFieldObjectDoor(relabelled, [stored]).errors)).toHaveLength(1);

      const fixed = { ...fxTicket(note({ requiredWhen: "record.priority == 'urgent'" })), label: 'Support Ticket' };
      expect(fieldLabelFindings(atFieldObjectDoor(fixed, [stored]).errors)).toEqual([]);
    });

    it('another stored object\'s label field rule is never charged to this write', () => {
      const sibling = { ...fxTicket(note({ requiredWhen: "record.priority == 'Urgent'" })), name: 'fx_other' };
      expect(fieldLabelFindings(atFieldObjectDoor(fxTicket({}), [sibling]).errors)).toEqual([]);
    });
  });
});

/**
 * [#39792] Ruling 7500722162, option A. A display rule (object and field
 * `uiReadonlyWhen`, `settledWhen`, `fieldGroups[].visibleWhen`, a
 * placing field group's `formColumns[].readonlyWhen` / `.requiredWhen`)
 * comparing a choice field with an option label is refused as
 * `display-rule-option-label`; a field rule's `parent.F` is judged against the
 * header's options under `field-rule-option-label`.
 *
 * Measured first, with the real evaluators (reading round, comment
 * 7498220432): `fieldReadOnlyByHand`, `isDeadlineSettled`, the form section
 * gate and `resolveFieldRuleState` with the grid's `parent` scope each gave
 * `false` for the label and `true` for the value; the publish door accepted
 * every one of them (re-probed at `389b4f9c18` before this change: 0 findings).
 *
 * The header (`fx_order`) and the line (`fx_line`) both carry a `status`
 * field, with DIFFERENT options, so a test proves which object's options each
 * root reads.
 */
describe('#39792 — a display rule, or a field rule\'s parent root, comparing a choice field with an option label', () => {
  const ORDER = {
    name: 'fx_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Confirmed', value: 'confirmed' }, { label: 'Draft', value: 'draft' }] },
    },
  };

  /** A line of `fx_order`, its own `status` options differing from the header's. */
  const line = (extra: Record<string, unknown> = {}, fields: Record<string, unknown> = {}, order: Record<string, unknown> = {}) => ({
    name: 'fx_line',
    label: 'Line',
    sharingModel: 'controlled_by_parent',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }] },
      due: { type: 'date', label: 'Due', dueLike: true },
      note: { type: 'text', label: 'Note', group: 'more' },
      order: { type: 'master_detail', label: 'Order', reference: 'fx_order', ...order },
      ...fields,
    },
    fieldGroups: [{ key: 'more', label: 'More' }],
    ...extra,
  });

  const displayFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
    fs.filter((f) => f.rule === DISPLAY_RULE_OPTION_LABEL);
  const fieldFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
    fs.filter((f) => f.rule === FIELD_RULE_OPTION_LABEL);

  // [#41714] The header places the line's master_detail with a field group: after #41413 that, not the
  // field type, is what draws the line grid whose columns (and the header bound as `parent`) are judged.
  const PLACING = { ...ORDER, fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'fx_line.order' }] };
  /** [#41414] The header placing the line with the grid columns on its group (`formColumns`). */
  const placing = (formColumns: unknown[]) => ({ ...ORDER, fieldGroups: [{ ...PLACING.fieldGroups[0], formColumns }] });

  const atDoor = (item: unknown, objects: unknown[] = [PLACING]) =>
    runRuntimeAuthoringRules({ type: 'object', item, context: { objects } });

  /**
   * Every ruled display position on the line, each holding `pred(record root)`.
   * The column's requiredWhen (`parentPred`) sits on the header's placing
   * group since #41414: {@link everyPositionHeader}.
   */
  const everyPosition = (pred: string, _parentPred: string) =>
    line(
      { uiReadonlyWhen: pred, fieldGroups: [{ key: 'more', label: 'More', visibleWhen: pred }] },
      {
        due: { type: 'date', label: 'Due', dueLike: true, settledWhen: pred },
        note: { type: 'text', label: 'Note', group: 'more', uiReadonlyWhen: pred },
      },
    );
  /** The header carrying the column positions of {@link everyPosition}. */
  const everyPositionHeader = (pred: string, parentPred: string) =>
    [placing([{ name: 'note', readonlyWhen: pred, requiredWhen: parentPred }])];

  describe('#39792 — the doors that save objects run the label check on display rules', () => {
    it('rides the #39441 entry: on the object and object_extension publish doors, and on all three CLI commands', () => {
      for (const type of ['object', 'object_extension']) {
        expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateValidationRuleOptionLabels');
      }
      for (const command of ['build', 'validate', 'lint'] as const) {
        const stack = { objects: [ORDER, line({ uiReadonlyWhen: "record.status == 'Closed'" })] };
        expect(displayFindings(runAuthoringRules(command, { normalized: stack, parsed: stack })), command).toHaveLength(1);
      }
    });

    it('[#46538] so is a line grid column\'s `visibleWhen`, which reads the header', () => {
      const result = atDoor(line({}, {}), [placing([{ name: 'note', visibleWhen: "parent.status == 'Draft'" }])]);
      const [found, ...rest] = displayFindings(result.errors);
      expect(rest).toEqual([]);
      expect(found!.path).toBe('objects.fx_order.fieldGroups.lines.formColumns[0].visibleWhen');
      expect(found!.message).toContain('the column is never in the grid, unless a line holds a value');
      expect(found!.hint).toBe("Compare with the option's value: write 'draft' in place of 'Draft'");
    });

    it('⭐ each ruled position comparing a choice field with an option label is REFUSED at the object door, naming the value', () => {
      const result = atDoor(
        everyPosition("record.status == 'Closed'", "parent.status == 'Draft'"),
        everyPositionHeader("record.status == 'Closed'", "parent.status == 'Draft'"),
      );

      const errs = displayFindings(result.errors);
      expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
        ["object 'fx_line' uiReadonlyWhen", 'objects.fx_line.uiReadonlyWhen'],
        ["object 'fx_line' · field group 'more' visibleWhen", 'objects.fx_line.fieldGroups[0].visibleWhen'],
        ["object 'fx_line' · field 'due' settledWhen", 'objects.fx_line.fields.due.settledWhen'],
        ["object 'fx_line' · field 'note' uiReadonlyWhen", 'objects.fx_line.fields.note.uiReadonlyWhen'],
        ["object 'fx_order' · field group 'lines' · column 'note' readonlyWhen", 'objects.fx_order.fieldGroups.lines.formColumns[0].readonlyWhen'],
        ["object 'fx_order' · field group 'lines' · column 'note' requiredWhen", 'objects.fx_order.fieldGroups.lines.formColumns[0].requiredWhen'],
      ]);
      for (const f of errs) expect(f.severity).toBe('error');
      // The record root reads the line's own options; the parent root the header's.
      for (const f of errs.slice(0, 5)) {
        expect(f.message).toContain("compares 'fx_line.status' with 'Closed'");
        expect(f.hint).toBe("Compare with the option's value: write 'closed' in place of 'Closed'");
      }
      expect(errs[5]!.message).toContain("compares 'fx_order.status' (the header record, read as `parent`) with 'Draft'");
      expect(errs[5]!.hint).toBe("Compare with the option's value: write 'draft' in place of 'Draft'");
      // Each slot names what the label does to it.
      expect(errs[0]!.message).toContain('no field is locked by this rule');
      expect(errs[1]!.message).toContain('the group is never shown');
      expect(errs[2]!.message).toContain('the deadline never settles');
      expect(errs[3]!.message).toContain('the field is never locked by hand');
      expect(errs[4]!.message).toContain('the cell is never read-only');
      expect(errs[5]!.message).toContain('the cell is never flagged required');
    });

    it('the VALUE comparand saves, in every ruled position', () => {
      const result = atDoor(
        everyPosition("record.status == 'closed'", "parent.status == 'draft'"),
        everyPositionHeader("record.status == 'closed'", "parent.status == 'draft'"),
      );
      expect(displayFindings(result.errors), dump(result)).toEqual([]);
      expect(fieldFindings(result.errors)).toEqual([]);
    });

    it('⭐ the negated comparands are refused with the opposite consequence named', () => {
      const errs = displayFindings(atDoor(
        everyPosition("!(record.status in ['Closed'])", "parent.status != 'Draft'"),
        everyPositionHeader("!(record.status in ['Closed'])", "parent.status != 'Draft'"),
      ).errors);
      expect(errs.map((f) => f.message.split('and with `!=` or a negated `in` ')[1])).toEqual([
        'every field with no lock rule of its own is locked by hand on every record',
        'it is shown on every record',
        'it is settled on every record, so none ever shows overdue',
        'it is locked by hand on every record',
        'it is read-only on every row',
        'it is flagged required on every row',
      ]);
    });

    it('the build refuses the same display rule with the door\'s finding (rule, location, message, hint)', () => {
      const body = line({ uiReadonlyWhen: "record.status == 'Open'" });
      const door = displayFindings(atDoor(body).errors);
      expect(door).toHaveLength(1);
      const stack = { objects: [ORDER, body] };
      expect(displayFindings(runAuthoringRules('build', { normalized: stack, parsed: stack }))).toEqual(door);
    });

    it('a display finding never carries the field-rule id, and a field-rule finding never this one', () => {
      const body = line({ uiReadonlyWhen: "record.status == 'Open'" }, { note: { type: 'text', label: 'Note', readonlyWhen: "record.status == 'Open'" } });
      const ids = validateValidationRuleOptionLabels({ objects: [ORDER, body] }).map((f) => `${f.rule} ${f.path}`);
      expect(ids).toEqual([
        `${FIELD_RULE_OPTION_LABEL} objects.fx_line.fields.note.readonlyWhen`,
        `${DISPLAY_RULE_OPTION_LABEL} objects.fx_line.uiReadonlyWhen`,
      ]);
    });
  });

  describe('#39792 — which object\'s options each root reads', () => {
    it('⭐ a line-grid column\'s `parent.F` reads the HEADER\'s options, its `record.F` the line\'s own', () => {
      const columns = [
        { name: 'a', readonlyWhen: "parent.status == 'Confirmed'" }, // header label: refused
        { name: 'b', readonlyWhen: "parent.status == 'Open'" }, // the LINE's label, not the header's: neither label nor value there
        { name: 'c', readonlyWhen: "record.status == 'Confirmed'" }, // the HEADER's label, not the line's
        { name: 'd', requiredWhen: "record.status in ['Open', 'closed']" }, // the line's label beside a value
      ];
      const errs = displayFindings(validateValidationRuleOptionLabels({ objects: [placing(columns), line()] }));
      expect(errs.map((f) => [f.path, f.hint])).toEqual([
        ['objects.fx_order.fieldGroups.lines.formColumns[0].readonlyWhen', "Compare with the option's value: write 'confirmed' in place of 'Confirmed'"],
        ['objects.fx_order.fieldGroups.lines.formColumns[3].requiredWhen', "Compare with the option's value: write 'open' in place of 'Open'"],
      ]);
    });

    it('⭐ a field rule\'s `parent.F` on a line is refused against the header\'s options, under the field-rule id', () => {
      const body = line({}, {
        note: { type: 'text', label: 'Note', readonlyWhen: "parent.status == 'Confirmed'", requiredWhen: "parent.status != 'Draft'" },
        memo: { type: 'text', label: 'Memo', visibleWhen: "parent.status == 'Open'", readonlyWhen: "record.status == 'Draft'" },
      });
      const result = atDoor(body);
      const errs = fieldFindings(result.errors);
      expect(errs.map((f) => [f.path, f.hint]), dump(result)).toEqual([
        ['objects.fx_line.fields.note.requiredWhen', "Compare with the option's value: write 'draft' in place of 'Draft'"],
        ['objects.fx_line.fields.note.readonlyWhen', "Compare with the option's value: write 'confirmed' in place of 'Confirmed'"],
      ]);
      expect(errs[0]!.message).toContain("compares 'fx_order.status' (the header record, read as `parent`) with 'Draft'");
      expect(errs[0]!.message).toContain('it is required on every write');
      expect(errs[1]!.message).toContain('the field is never locked');
      // The value saves.
      const fixed = line({}, { note: { type: 'text', label: 'Note', readonlyWhen: "parent.status == 'confirmed'" } });
      expect(fieldFindings(atDoor(fixed).errors)).toEqual([]);
    });

    it('a field rule\'s `parent.F` on an object with TWO master_detail fields is not judged: no single header', () => {
      const body = line({}, {
        other: { type: 'master_detail', label: 'Other', reference: 'fx_order' },
        note: { type: 'text', label: 'Note', readonlyWhen: "parent.status == 'Confirmed'" },
      });
      expect(fieldFindings(validateValidationRuleOptionLabels({ objects: [ORDER, body] }))).toEqual([]);
    });

    it('a `parent.F` with no master_detail header (a lookup, or a header the stack does not carry) is not judged', () => {
      const lookup = line({}, {
        order: { type: 'lookup', label: 'Order', reference: 'fx_order' },
        note: { type: 'text', label: 'Note', readonlyWhen: "parent.status == 'Confirmed'" },
      });
      expect(validateValidationRuleOptionLabels({ objects: [ORDER, lookup] })).toEqual([]);
      const orphan = line({}, { note: { type: 'text', label: 'Note', readonlyWhen: "parent.status == 'Confirmed'" } });
      expect(validateValidationRuleOptionLabels({ objects: [orphan] })).toEqual([]);
    });
    it('[#41414] a group naming a relationship no group may place draws no line grid: its `formColumns` are left unjudged on either root', () => {
      // Both roots carry a label of the object they would read: the line's `Open`, the header's `Confirmed`.
      const columns = [{ name: 'note', readonlyWhen: "record.status == 'Open'", requiredWhen: "parent.status == 'Confirmed'" }];
      const unplaceable = line({}, {}, { relatedList: false });
      expect(validateValidationRuleOptionLabels({ objects: [placing(columns), unplaceable] })).toEqual([]);
      // Control: the same columns on the group of a placeable master_detail are refused on both roots.
      expect(displayFindings(validateValidationRuleOptionLabels({ objects: [placing(columns), line()] })).map((f) => f.path)).toEqual([
        'objects.fx_order.fieldGroups.lines.formColumns[0].readonlyWhen',
        'objects.fx_order.fieldGroups.lines.formColumns[0].requiredWhen',
      ]);
    });

    it('a master_detail field two packages\' extensions tie on with different references is not judged on the parent root', () => {
      const OTHER = { name: 'fx_other', label: 'Other', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
      // The line declares no master of its own; the header is the extensions' tied `head`.
      const body = line({}, {
        order: { type: 'text', label: 'Order' },
        note: { type: 'text', label: 'Note', readonlyWhen: "parent.status == 'Confirmed'" },
      });
      const head = (reference: string) => ({ extend: 'fx_line', fields: { head: { type: 'master_detail', label: 'Head', reference } } });
      const tied = {
        objects: [ORDER, OTHER, body],
        packages: [{ manifest: { objectExtensions: [head('fx_other')] } }, { manifest: { objectExtensions: [head('fx_order')] } }],
      };
      expect(fieldFindings(validateValidationRuleOptionLabels(tied))).toEqual([]);
      // Control: one extension declaring it, so the header is stated and the label is refused.
      const once = { ...tied, packages: [{ manifest: { objectExtensions: [head('fx_order')] } }] };
      expect(fieldFindings(validateValidationRuleOptionLabels(once)).map((f) => f.path)).toEqual(['objects.fx_line.fields.note.readonlyWhen']);
    });
  });

  describe('#39792 — object extensions', () => {
    it('⭐ an object_extension publish whose field group compares the target\'s choice field with a label is REFUSED at the entry', () => {
      const entry = { extend: 'fx_line', fieldGroups: [{ key: 'extra', label: 'Extra', visibleWhen: "record.status != 'Open'" }] };
      const result = runRuntimeAuthoringRules({ type: 'object_extension', item: entry, context: { objects: [ORDER, line()] } });
      const errs = displayFindings(result.errors);
      expect(errs, dump(result)).toHaveLength(1);
      expect(errs[0]).toMatchObject({
        severity: 'error',
        rule: DISPLAY_RULE_OPTION_LABEL,
        where: "object 'fx_line' · objectExtensions[0] · field group 'extra' visibleWhen",
        path: 'objectExtensions[0].fieldGroups[0].visibleWhen',
      });
      expect(errs[0]!.message).toContain('it is shown on every record');
      expect(errs[0]!.hint).toContain("write 'open' in place of 'Open'");

      const fixed = { extend: 'fx_line', fieldGroups: [{ key: 'extra', label: 'Extra', visibleWhen: "record.status != 'open'" }] };
      expect(displayFindings(runRuntimeAuthoringRules({ type: 'object_extension', item: fixed, context: { objects: [ORDER, line()] } }).errors)).toEqual([]);
    });

    it('a field an extension adds is judged in its uiReadonlyWhen and settledWhen at the entry', () => {
      const entry = {
        extend: 'fx_line',
        fields: {
          remind: { type: 'date', label: 'Remind', dueLike: true, settledWhen: "record.status == 'Closed'", uiReadonlyWhen: "previous.status == 'Closed'" },
        },
      };
      const result = runRuntimeAuthoringRules({ type: 'object_extension', item: entry, context: { objects: [ORDER, line()] } });
      expect(displayFindings(result.errors).map((f) => f.path), dump(result)).toEqual([
        'objectExtensions[0].fields.remind.uiReadonlyWhen',
        'objectExtensions[0].fields.remind.settledWhen',
      ]);
    });

    it('an extension write is not charged with a label the target\'s own stored display rule carries', () => {
      const entry = { extend: 'fx_line', fieldGroups: [{ key: 'extra', label: 'Extra', visibleWhen: "record.status == 'open'" }] };
      const stored = line({ uiReadonlyWhen: "record.status == 'Closed'" });
      const result = runRuntimeAuthoringRules({ type: 'object_extension', item: entry, context: { objects: [ORDER, stored] } });
      expect(displayFindings(result.errors), dump(result)).toEqual([]);
    });
  });

  describe('#39792 — what is not judged', () => {
    it('a readonly choice field, a picklist-bound one, a label that is also a value and a non-CEL dialect are not judged', () => {
      const body = line(
        {
          uiReadonlyWhen: "record.stage == 'Done'",
          fieldGroups: [{ key: 'more', label: 'More', visibleWhen: "record.region == 'North'" }],
        },
        {
          stage: { type: 'select', label: 'Stage', readonly: true, options: [{ label: 'Done', value: 'done' }] },
          region: { type: 'select', label: 'Region', picklist: 'regions', options: [{ label: 'North', value: 'north' }] },
          tier: { type: 'radio', label: 'Tier', options: [{ label: 'gold', value: 'silver' }, { label: 'Silver', value: 'gold' }] },
          due: { type: 'date', label: 'Due', dueLike: true, settledWhen: "record.tier == 'gold'" },
          note: { type: 'text', label: 'Note', group: 'more', uiReadonlyWhen: { dialect: 'js', source: "record.status == 'Closed'" } },
        },
      );
      expect(displayFindings(validateValidationRuleOptionLabels({ objects: [ORDER, body] }))).toEqual([]);
    });

    it('a field two object extensions both declare (a tie) is not judged in a display rule', () => {
      const tier = { type: 'select', label: 'Tier', options: [{ label: 'Gold', value: 'gold' }] };
      const ext = { extend: 'fx_line', fields: { tier } };
      const stack = {
        objects: [ORDER, line({ uiReadonlyWhen: "record.tier == 'Gold'" })],
        packages: [{ manifest: { objectExtensions: [ext] } }, { manifest: { objectExtensions: [ext] } }],
      };
      expect(displayFindings(validateValidationRuleOptionLabels(stack))).toEqual([]);
      // Control: one extension declaring it, so the field is in hand and the label is refused.
      const once = { ...stack, packages: [{ manifest: { objectExtensions: [ext] } }] };
      expect(displayFindings(validateValidationRuleOptionLabels(once)).map((f) => f.path)).toEqual(['objects.fx_line.uiReadonlyWhen']);
    });

    it('a list view\'s conditionalFormatting and a field\'s own conditionalFormatting are not judged (not ruled; no reader)', () => {
      const body = line(
        { listViews: { all: { label: 'All', conditionalFormatting: [{ condition: "record.status == 'Closed'", style: { color: 'red' } }] } } },
        { note: { type: 'text', label: 'Note', group: 'more', conditionalFormatting: [{ condition: "record.status == 'Closed'", style: { color: 'red' } }] } },
      );
      expect(validateValidationRuleOptionLabels({ objects: [ORDER, body] })).toEqual([]);
    });
  });

  describe('#39792 — a stored object the publish door already holds', () => {
    it('a re-publish that leaves the label display rule unchanged is judged; writing the value republishes clean', () => {
      const stored = line({ uiReadonlyWhen: "record.status == 'Closed'" });
      const relabelled = { ...line({ uiReadonlyWhen: "record.status == 'Closed'" }), label: 'Order Line' };
      expect(displayFindings(atDoor(relabelled, [ORDER, stored]).errors)).toHaveLength(1);
      const fixed = { ...line({ uiReadonlyWhen: "record.status == 'closed'" }), label: 'Order Line' };
      expect(displayFindings(atDoor(fixed, [ORDER, stored]).errors)).toEqual([]);
    });

    it('another stored object\'s label display rule is never charged to this write', () => {
      const sibling = { ...line({ uiReadonlyWhen: "record.status == 'Closed'" }), name: 'fx_other' };
      expect(displayFindings(atDoor(line(), [ORDER, sibling]).errors)).toEqual([]);
    });
  });
});

/**
 * [#40293] Ruling 7690647748 item 1 (option A): a list view's row formatting
 * rule (`conditionalFormatting[].condition`) comparing a choice field of the
 * BOUND object with one of its option labels is refused at the view and page
 * doors and by `os validate`. Measured before (reading 7626403449, at
 * 80c4f2f36d): the view door ran 3 rules and the page door 12, none this one,
 * 0 errors; `resolveConditionalFormatting` answered `{}` for the label and
 * `{ color: 'red' }` for the value.
 */
describe('#40293 — a list view\'s conditionalFormatting comparing a choice field with an option label', () => {
  const ORDER = {
    name: 'fx_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Confirmed', value: 'confirmed' }, { label: 'Draft', value: 'draft' }] },
    },
  };
  /** Another object whose `status` options differ, so a test can tell whose options were read. */
  const TASK = {
    name: 'fx_task',
    label: 'Task',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
    },
  };

  const cf = (condition: string) => [{ condition, style: { color: 'red' } }];

  const view = (condition: string, extra: Record<string, unknown> = {}) => ({
    name: 'fx_order_views',
    objectName: 'fx_order',
    list: { type: 'grid', columns: ['name', 'status'], conditionalFormatting: cf(condition) },
    ...extra,
  });

  const block = (type: string, condition: string, props: Record<string, unknown> = { objectName: 'fx_order' }, extra: Record<string, unknown> = {}) => ({
    type,
    properties: { ...props, conditionalFormatting: cf(condition) },
    ...extra,
  });

  const page = (...components: unknown[]) => ({ name: 'fx_board', type: 'app', regions: [{ name: 'main', components }] });

  const cfFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
    fs.filter((f) => f.rule === CONDITIONAL_FORMATTING_OPTION_LABEL);

  const atViewDoor = (item: unknown, objects: unknown[] = [ORDER, TASK]) =>
    runRuntimeAuthoringRules({ type: 'view', item, context: { objects } });
  const atPageDoor = (item: unknown, objects: unknown[] = [ORDER, TASK]) =>
    runRuntimeAuthoringRules({ type: 'page', item, context: { objects } });

  const LABEL = "record.status == 'Confirmed'";
  const VALUE = "record.status == 'confirmed'";

  describe('#40293 — the doors that save views and pages run the label check', () => {
    it('rides the #39441 entry, widened to the view and page publish doors, and all three CLI commands', () => {
      for (const type of ['view', 'page']) {
        expect(runtimeAuthoringRulesFor(type).map((r) => r.name), type).toContain('validateValidationRuleOptionLabels');
      }
      for (const command of ['build', 'validate', 'lint'] as const) {
        const stack = { objects: [ORDER], views: [view(LABEL)], pages: [page(block('object-grid', LABEL))] };
        expect(cfFindings(runAuthoringRules(command, { normalized: stack, parsed: stack })).map((f) => f.path), command).toEqual([
          'views[0].list.conditionalFormatting[0].condition',
          'pages[0].regions[0].components[0].properties.conditionalFormatting[0].condition',
        ]);
      }
    });

    it('⭐ a label comparand in a view\'s list view is REFUSED at the view door, naming the bound object\'s value', () => {
      const result = atViewDoor(view(LABEL));
      const errs = cfFindings(result.errors);
      expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
        ["view 'fx_order_views' · list · conditionalFormatting[0] condition", 'views[0].list.conditionalFormatting[0].condition'],
      ]);
      expect(errs[0]!.severity).toBe('error');
      expect(errs[0]!.message).toContain("compares 'fx_order.status' with 'Confirmed'");
      expect(errs[0]!.message).toContain('the rule never styles a row or card');
      expect(errs[0]!.hint).toBe("Compare with the option's value: write 'confirmed' in place of 'Confirmed'");
    });

    it('⭐ a label comparand in an object-grid, object-kanban or list-view page block is REFUSED at the page door', () => {
      const result = atPageDoor(
        page(
          block('object-grid', LABEL),
          block('object-kanban', LABEL),
          block('list-view', LABEL, { data: { provider: 'object', object: 'fx_order' } }),
        ),
      );
      const errs = cfFindings(result.errors);
      expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
        ["page 'fx_board' · object-grid · conditionalFormatting[0] condition", 'pages[0].regions[0].components[0].properties.conditionalFormatting[0].condition'],
        ["page 'fx_board' · object-kanban · conditionalFormatting[0] condition", 'pages[0].regions[0].components[1].properties.conditionalFormatting[0].condition'],
        ["page 'fx_board' · list-view · conditionalFormatting[0] condition", 'pages[0].regions[0].components[2].properties.conditionalFormatting[0].condition'],
      ]);
      for (const f of errs) {
        expect(f.severity).toBe('error');
        expect(f.hint).toBe("Compare with the option's value: write 'confirmed' in place of 'Confirmed'");
      }
    });

    it('⭐ the stored VALUE saves at both doors', () => {
      const v = atViewDoor(view(VALUE));
      expect(cfFindings(v.errors), dump(v)).toEqual([]);
      const p = atPageDoor(page(block('object-grid', VALUE), block('object-kanban', VALUE), block('list-view', VALUE, { data: { provider: 'object', object: 'fx_order' } })));
      expect(cfFindings(p.errors), dump(p)).toEqual([]);
    });

    it('⭐ a non-select field compared with the same text is untouched at both doors', () => {
      const text = "record.name == 'Confirmed'";
      expect(cfFindings(atViewDoor(view(text)).errors)).toEqual([]);
      expect(cfFindings(atPageDoor(page(block('object-grid', text), block('object-kanban', text))).errors)).toEqual([]);
    });

    it('the negated comparands are refused with the opposite consequence named', () => {
      for (const negated of ["record.status != 'Confirmed'", "!(record.status in ['Confirmed'])"]) {
        const errs = cfFindings(atViewDoor(view(negated)).errors);
        expect(errs, negated).toHaveLength(1);
        expect(errs[0]!.message.split('and with `!=` or a negated `in` ')[1]).toBe(
          'it styles every row or card, and no rule after it is ever reached',
        );
      }
    });

    it('a view or page write is never charged with a carried object\'s own label rule (the object-door halves cancel)', () => {
      const locked = { ...ORDER, uiReadonlyWhen: LABEL, validations: [{ name: 'r', type: 'script', condition: LABEL, message: 'm' }] };
      expect(atViewDoor(view(VALUE), [locked, TASK]).errors.filter((f) => f.rule.endsWith('-option-label'))).toEqual([]);
      expect(atPageDoor(page(block('object-grid', VALUE)), [locked, TASK]).errors.filter((f) => f.rule.endsWith('-option-label'))).toEqual([]);
      // Control: the same object at its own door is refused on both rules.
      expect(runRuntimeAuthoringRules({ type: 'object', item: locked, context: { objects: [TASK] } }).errors.filter((f) => f.rule.endsWith('-option-label'))).toHaveLength(2);
    });

    it('os validate refuses the same rule with the door\'s finding (rule, message, hint)', () => {
      const door = cfFindings(atViewDoor(view(LABEL)).errors);
      const stack = { objects: [ORDER, TASK], views: [view(LABEL)] };
      const cli = cfFindings(runAuthoringRules('validate', { normalized: stack, parsed: stack }));
      expect(cli.map(({ rule, message, hint }) => ({ rule, message, hint }))).toEqual(
        door.map(({ rule, message, hint }) => ({ rule, message, hint })),
      );
    });
  });

  describe('#40293 — which object\'s options each list view reads', () => {
    it('every rung of a view: list, each listViews entry, a flattened list view and a ViewItem record', () => {
      const stack = {
        objects: [ORDER, TASK],
        views: [
          view(LABEL, { listViews: { mine: { label: 'Mine', conditionalFormatting: cf("record.status == 'Draft'") } } }),
          { name: 'fx_flat', objectName: 'fx_order', viewKind: 'list', conditionalFormatting: cf(LABEL) },
          { name: 'fx_item', objectName: 'fx_order', viewKind: 'list', config: { conditionalFormatting: cf(LABEL) } },
        ],
      };
      expect(validateConditionalFormattingOptionLabels(stack).map((f) => f.path)).toEqual([
        'views[0].list.conditionalFormatting[0].condition',
        'views[0].listViews.mine.conditionalFormatting[0].condition',
        'views[1].conditionalFormatting[0].condition',
        'views[2].config.conditionalFormatting[0].condition',
      ]);
    });

    it('a list view\'s own data.object wins over the view\'s objectName; a block\'s dataSource.object over its objectName', () => {
      const retargeted = view("record.status == 'Done'", {
        list: { type: 'grid', data: { provider: 'object', object: 'fx_task' }, conditionalFormatting: cf("record.status == 'Done'") },
      });
      expect(validateConditionalFormattingOptionLabels({ objects: [ORDER, TASK], views: [retargeted] }).map((f) => f.message)).toEqual([
        expect.stringContaining("compares 'fx_task.status' with 'Done'"),
      ]);
      // Read against the view's objectName instead, 'Done' is no label of fx_order: nothing to report.
      expect(validateConditionalFormattingOptionLabels({ objects: [ORDER, TASK], views: [view("record.status == 'Done'")] })).toEqual([]);

      const bound = page(block('object-grid', "record.status == 'Done'", { objectName: 'fx_order' }, { dataSource: { object: 'fx_task' } }));
      expect(validateConditionalFormattingOptionLabels({ objects: [ORDER, TASK], pages: [bound] }).map((f) => f.message)).toEqual([
        expect.stringContaining("compares 'fx_task.status' with 'Done'"),
      ]);
    });

    it('a block or view bound to no object this stack holds, or to none at all, is not judged', () => {
      const stack = {
        objects: [ORDER],
        views: [view(LABEL, { objectName: 'fx_elsewhere' })],
        pages: [page(block('object-grid', LABEL, {}), block('object-grid', LABEL, { objectName: 'fx_elsewhere' }))],
      };
      expect(validateConditionalFormattingOptionLabels(stack)).toEqual([]);
    });

    /**
     * L2 S1 on PR #41376: rows a list view or block is handed are not the
     * bound object's stored records and may hold the label as written, so a
     * label rule there styles them today. Each case is paired with the same
     * site bound to the object's store, which is refused, so a pin cannot
     * pass by judging nothing.
     */
    describe('#40293 — a list view or block handed rows of its own is not judged', () => {
      const ROWS = [{ name: 'A', status: 'Confirmed' }];
      const paths = (stack: Record<string, unknown>) => validateConditionalFormattingOptionLabels({ objects: [ORDER, TASK], ...stack }).map((f) => f.path);

      it('a view\'s list view on data.provider value: list, a listViews entry and a flattened list view', () => {
        const value = { provider: 'value', items: ROWS };
        const views = [
          view(LABEL, { list: { type: 'grid', data: value, conditionalFormatting: cf(LABEL) } }),
          view(VALUE, { listViews: { inline: { label: 'Inline', data: value, conditionalFormatting: cf(LABEL) } } }),
          { name: 'fx_flat', objectName: 'fx_order', viewKind: 'list', data: value, conditionalFormatting: cf(LABEL) },
        ];
        expect(paths({ views })).toEqual([]);
        const v = atViewDoor(views[0]);
        expect(cfFindings(v.errors), dump(v)).toEqual([]);
        // Control: the same list view on the object provider is refused.
        expect(paths({ views: [view(LABEL, { list: { type: 'grid', data: { provider: 'object', object: 'fx_order' }, conditionalFormatting: cf(LABEL) } })] })).toEqual([
          'views[0].list.conditionalFormatting[0].condition',
        ]);
      });

      it('an object-grid on value-provider data, or on staticData with no data on the object arm', () => {
        const blocks = [
          block('object-grid', LABEL, { objectName: 'fx_order', data: { provider: 'value', items: ROWS } }),
          block('object-grid', LABEL, { objectName: 'fx_order', staticData: ROWS }),
          // A bare data array is passed over by the first rung, so staticData beside it is what draws.
          block('object-grid', LABEL, { objectName: 'fx_order', data: ROWS, staticData: ROWS }),
        ];
        expect(paths({ pages: [page(...blocks)] })).toEqual([]);
        const p = atPageDoor(page(...blocks));
        expect(cfFindings(p.errors), dump(p)).toEqual([]);
        // Control: object-provider data outranks staticData (the first rung wins), so those rows are the store's.
        expect(paths({ pages: [page(block('object-grid', LABEL, { objectName: 'fx_order', data: { provider: 'object', object: 'fx_order' }, staticData: ROWS }))] })).toEqual([
          'pages[0].regions[0].components[0].properties.conditionalFormatting[0].condition',
        ]);
      });

      /**
       * L2 S2 on PR #41376: the renderer's first rung on the view-data arm
       * passes over a bare `data` array (and the authored `data` key is
       * stripped from the props bags), so a grid with `objectName` and a bare
       * array, and no `staticData`, reads the object's store: judged.
       */
      it('⭐ an object-grid with objectName and a bare data array is judged: the rows are the store\'s', () => {
        expect(paths({ pages: [page(block('object-grid', LABEL, { objectName: 'fx_order', data: ROWS }))] })).toEqual([
          'pages[0].regions[0].components[0].properties.conditionalFormatting[0].condition',
        ]);
      });

      it('an object-kanban with static data cards', () => {
        const kanban = block('object-kanban', LABEL, { objectName: 'fx_order', data: ROWS });
        expect(paths({ pages: [page(kanban)] })).toEqual([]);
        const p = atPageDoor(page(kanban));
        expect(cfFindings(p.errors), dump(p)).toEqual([]);
      });

      it('a list-view block on data.provider value, even beside a dataSource.object', () => {
        const listBlock = block('list-view', LABEL, { data: { provider: 'value', items: ROWS } }, { dataSource: { object: 'fx_order' } });
        expect(paths({ pages: [page(listBlock)] })).toEqual([]);
      });
    });

    it('⭐ an api dataSource beside objectName is judged: its answer is the expression root data, and the rows still come from the object', () => {
      const api = { provider: 'api', read: { url: '/api/v1/orders/summary' } };
      const p = atPageDoor(page(
        block('object-grid', LABEL, { objectName: 'fx_order' }, { dataSource: api }),
        block('object-kanban', LABEL, { objectName: 'fx_order' }, { dataSource: api }),
      ));
      expect(cfFindings(p.errors).map((f) => f.path), dump(p)).toEqual([
        'pages[0].regions[0].components[0].properties.conditionalFormatting[0].condition',
        'pages[0].regions[0].components[1].properties.conditionalFormatting[0].condition',
      ]);
    });

    it('another block type, and an object\'s own listViews (the object door, not this ruling\'s), are not judged', () => {
      const stack = {
        objects: [{ ...ORDER, listViews: { all: { label: 'All', conditionalFormatting: cf(LABEL) } } }],
        pages: [page(block('object-calendar', LABEL))],
      };
      expect(validateConditionalFormattingOptionLabels(stack)).toEqual([]);
      expect(cfFindings(validateValidationRuleOptionLabels(stack))).toEqual([]);
    });

    it('a readonly choice field, a picklist-bound one, a label that is also a value and a non-CEL dialect are not judged', () => {
      const object = {
        ...ORDER,
        fields: {
          ...ORDER.fields,
          stage: { type: 'select', label: 'Stage', readonly: true, options: [{ label: 'Done', value: 'done' }] },
          region: { type: 'select', label: 'Region', picklist: 'regions', options: [{ label: 'North', value: 'north' }] },
          tier: { type: 'radio', label: 'Tier', options: [{ label: 'gold', value: 'silver' }, { label: 'Silver', value: 'gold' }] },
        },
      };
      const list = {
        type: 'grid',
        conditionalFormatting: [
          { condition: "record.stage == 'Done'", style: { color: 'red' } },
          { condition: "record.region == 'North'", style: { color: 'red' } },
          { condition: "record.tier == 'gold'", style: { color: 'red' } },
          { condition: { dialect: 'js', source: LABEL }, style: { color: 'red' } },
        ],
      };
      expect(validateConditionalFormattingOptionLabels({ objects: [object], views: [view(LABEL, { list })] })).toEqual([]);
    });
  });
});

/**
 * [#40293] Ruling 7690647748 item 2 (option A), step 1: the object-definition
 * positions `display-rule-option-label` did not read. Measured before (reading
 * 7626403449, at 80c4f2f36d; re-read on this branch's base c115ab3c38 by the
 * same fixtures below, every one 0 findings): each accepted with no finding,
 * and the console's evaluator answered false for the label and true for the
 * value — the line grid's `resolveFieldRuleState` (the header bound as
 * `parent`), and `useRowPredicate` → `evalRowPredicate` for a row CRUD
 * override. `parent.F` in a `settledWhen` is not here: `parent` is unbound
 * there for every spelling, a separate root-binding defect.
 */
describe('#40293 — object-door display positions comparing a choice field with an option label', () => {
  const ORDER = {
    name: 'fx_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Confirmed', value: 'confirmed' }, { label: 'Draft', value: 'draft' }] },
    },
  };

  /** A line of `fx_order`: its own `status` options differ from the header's; `size` is TEXT on the object. */
  const line = (extra: Record<string, unknown> = {}, fields: Record<string, unknown> = {}, order: Record<string, unknown> = {}) => ({
    name: 'fx_line',
    label: 'Line',
    sharingModel: 'controlled_by_parent',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }] },
      size: { type: 'text', label: 'Size' },
      note: { type: 'text', label: 'Note' },
      order: { type: 'master_detail', label: 'Order', reference: 'fx_order', ...order },
      ...fields,
    },
    ...extra,
  });

  /** A column declaring its own choice options over the TEXT child field `size`. */
  const SIZE_COLUMN = { name: 'size', type: 'select', options: [{ label: 'Large', value: 'lg' }, { label: 'Small', value: 'sm' }] };

  const displayFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
    fs.filter((f) => f.rule === DISPLAY_RULE_OPTION_LABEL);

  // #41413: the header places the line's lists (the bare child names its lookup `dossier` and its master_detail
  // `order`) with a field group, which is what makes each draw a line grid (#41714: a master_detail too).
  const PLACING = { ...ORDER, fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'fx_line' }] };
  const atDoor = (item: unknown, objects: unknown[] = [PLACING]) =>
    runRuntimeAuthoringRules({ type: 'object', item, context: { objects } });

  /**
   * Every position of this step, the header read as `parent.status` and the
   * line as `record.status` / `record.size`, each written by `spell(field, literal)`.
   */
  const everyPosition = (spell: (read: string, literal: string) => string, labels: boolean) => {
    const [header, own] = labels ? ['Draft', 'Closed', 'Large'] : ['draft', 'closed', 'lg'];
    return line(
      {
        userActions: {
          edit: { visibleWhen: spell('record.status', own) },
          delete: { disabledWhen: spell('record.status', own) },
          transfer: { visibleWhen: spell('record.status', own), disabledWhen: spell('record.status', own) },
        },
      },
      {
        note: { type: 'text', label: 'Note', uiReadonlyWhen: spell('parent.status', header) },
        dossier: { type: 'lookup', label: 'Dossier', reference: 'fx_order' },
      },
    );
  };
  /**
   * [#41414] The header of {@link everyPosition}, carrying its grid columns:
   * one placing group per relationship, each with its own `formColumns`.
   */
  const everyPositionHeader = (spell: (read: string, literal: string) => string, labels: boolean) => {
    const [header, own, size] = labels ? ['Draft', 'Closed', 'Large'] : ['draft', 'closed', 'lg'];
    return {
      ...ORDER,
      fieldGroups: [
        { key: 'orders', label: 'Orders', relatedList: 'fx_line.order', formColumns: [SIZE_COLUMN, { name: 'note', readonlyWhen: spell('record.size', size) }] },
        {
          key: 'dossiers',
          label: 'Dossiers',
          relatedList: 'fx_line.dossier',
          formColumns: [{ name: 'note', readonlyWhen: spell('record.status', own), requiredWhen: spell('parent.status', header) }],
        },
      ],
    };
  };
  /** [#41414] The line under a header placing it with `formColumns` (the bare child name: both relationships). */
  const placedWith = (formColumns: unknown[]) => ({ ...ORDER, fieldGroups: [{ ...PLACING.fieldGroups[0], formColumns }] });
  const EQ = (read: string, literal: string) => `${read} == '${literal}'`;
  const NE = (read: string, literal: string) => `${read} != '${literal}'`;

  it('⭐ each position comparing a choice field with an option label is REFUSED at the object door, naming the value', () => {
    const result = atDoor(everyPosition(EQ, true), [everyPositionHeader(EQ, true)]);
    const errs = displayFindings(result.errors);
    expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
      ["object 'fx_line' · userActions.edit visibleWhen", 'objects.fx_line.userActions.edit.visibleWhen'],
      ["object 'fx_line' · userActions.delete disabledWhen", 'objects.fx_line.userActions.delete.disabledWhen'],
      ["object 'fx_line' · userActions.transfer visibleWhen", 'objects.fx_line.userActions.transfer.visibleWhen'],
      ["object 'fx_line' · userActions.transfer disabledWhen", 'objects.fx_line.userActions.transfer.disabledWhen'],
      ["object 'fx_line' · field 'note' uiReadonlyWhen", 'objects.fx_line.fields.note.uiReadonlyWhen'],
      ["object 'fx_order' · field group 'orders' · column 'note' readonlyWhen", 'objects.fx_order.fieldGroups.orders.formColumns[1].readonlyWhen'],
      ["object 'fx_order' · field group 'dossiers' · column 'note' readonlyWhen", 'objects.fx_order.fieldGroups.dossiers.formColumns[0].readonlyWhen'],
      ["object 'fx_order' · field group 'dossiers' · column 'note' requiredWhen", 'objects.fx_order.fieldGroups.dossiers.formColumns[0].requiredWhen'],
    ]);
    for (const f of errs) expect(f.severity).toBe('error');
    for (const i of [0, 1, 2, 3, 6]) {
      expect(errs[i]!.message).toContain("compares 'fx_line.status' with 'Closed'");
      expect(errs[i]!.hint).toBe("Compare with the option's value: write 'closed' in place of 'Closed'");
    }
    for (const i of [4, 7]) {
      expect(errs[i]!.message).toContain("compares 'fx_order.status' (the header record, read as `parent`) with 'Draft'");
      expect(errs[i]!.hint).toBe("Compare with the option's value: write 'draft' in place of 'Draft'");
    }
    expect(errs[5]!.message).toContain("compares 'fx_line.size' (this grid column's own options) with 'Large'");
    expect(errs[5]!.hint).toBe("Compare with the option's value: write 'lg' in place of 'Large'");
    // Each slot names what the label does to it.
    expect(errs[0]!.message).toContain('the button is never shown');
    expect(errs[1]!.message).toContain('the button is never disabled');
    expect(errs[4]!.message).toContain('the cell is never locked by hand in the line grid');
    expect(errs[5]!.message).toContain('the cell is never read-only');
    expect(errs[7]!.message).toContain('the cell is never flagged required');
  });

  it('the stored VALUE saves, in every position', () => {
    const result = atDoor(everyPosition(EQ, false), [everyPositionHeader(EQ, false)]);
    expect(result.errors.filter((f) => f.rule.endsWith('-option-label')), dump(result)).toEqual([]);
  });

  it('⭐ the negated comparands are refused with the opposite consequence named', () => {
    const errs = displayFindings(atDoor(everyPosition(NE, true), [everyPositionHeader(NE, true)]).errors);
    expect(errs.map((f) => f.message.split('and with `!=` or a negated `in` ')[1])).toEqual([
      'it is shown on every record',
      'it is disabled on every record',
      'it is shown on every record',
      'it is disabled on every record',
      'it is locked by hand on every line of the grid',
      'it is read-only on every row',
      'it is read-only on every row',
      'it is flagged required on every row',
    ]);
  });

  it('the build and validate commands refuse the same positions with the door\'s findings', () => {
    const body = everyPosition(EQ, true);
    const head = everyPositionHeader(EQ, true);
    const door = displayFindings(atDoor(body, [head]).errors);
    const stack = { objects: [head, body] };
    for (const command of ['build', 'validate'] as const) {
      expect(displayFindings(runAuthoringRules(command, { normalized: stack, parsed: stack })), command).toEqual(door);
    }
  });

  describe('#40293 — what is not judged', () => {
    it('a comparison with a field that is not a choice field is untouched, in every position', () => {
      const text = (read: string, literal: string) => `${read.split('.')[0]}.name == '${literal}'`;
      expect(validateValidationRuleOptionLabels({ objects: [everyPositionHeader(text, true), everyPosition(text, true)] })).toEqual([]);
    });

    it('a column\'s own options are read only on a column that declares a choice `type`', () => {
      const flag = { name: 'size', type: 'boolean', options: [{ label: 'Large', value: 'true' }, { label: 'Small', value: 'false' }] };
      const untyped = { name: 'size', options: [{ label: 'Large', value: 'lg' }] };
      for (const column of [flag, untyped]) {
        const head = placedWith([column, { name: 'note', readonlyWhen: "record.size == 'Large'" }]);
        expect(validateValidationRuleOptionLabels({ objects: [head, line()] }), JSON.stringify(column)).toEqual([]);
      }
    });

    it('a column\'s own options answer for its own name only: another column\'s child field keeps the child\'s options', () => {
      const head = placedWith([SIZE_COLUMN, { name: 'note', readonlyWhen: "record.status == 'Open' && record.size == 'sm'" }]);
      expect(displayFindings(validateValidationRuleOptionLabels({ objects: [head, line()] })).map((f) => f.hint)).toEqual([
        "Compare with the option's value: write 'open' in place of 'Open'",
      ]);
    });

    it('`create` and `import` overrides are not judged: they read the host record of a related list, another object\'s row', () => {
      const body = line({
        userActions: {
          create: { visibleWhen: "record.status == 'Closed'" },
          import: { disabledWhen: "record.status == 'Closed'" },
          edit: true,
        },
      });
      expect(validateValidationRuleOptionLabels({ objects: [ORDER, body] })).toEqual([]);
    });

    it('[#41414] a group\'s `formColumns` over a lookup no group may place (`relatedList: false`) are left unjudged on either root', () => {
      const columns = [{ name: 'note', readonlyWhen: "record.status == 'Open'", requiredWhen: "parent.status == 'Confirmed'" }];
      const head = { ...ORDER, fieldGroups: [{ key: 'dossiers', label: 'Dossiers', relatedList: 'fx_line.dossier', formColumns: columns }] };
      const body = line({}, { dossier: { type: 'lookup', label: 'Dossier', reference: 'fx_order', relatedList: false } }, { relatedList: false });
      expect(validateValidationRuleOptionLabels({ objects: [head, body] })).toEqual([]);
    });

    it('a field\'s `uiReadonlyWhen` `parent.F` is not judged where the grid has no single header', () => {
      const OTHER = { ...PLACING, name: 'fx_other' };
      const note = { type: 'text', label: 'Note', uiReadonlyWhen: "parent.status == 'Confirmed'" };
      // Two grid-drawing relationships to two different headers: no single `parent`.
      const two = line({}, { note, dossier: { type: 'lookup', label: 'Dossier', reference: 'fx_other' } });
      expect(validateValidationRuleOptionLabels({ objects: [PLACING, OTHER, two] })).toEqual([]);
      // The only master_detail derives no list (`relatedList: false`): nothing binds `parent`.
      const panel = line({}, { note }, { relatedList: false });
      expect(validateValidationRuleOptionLabels({ objects: [ORDER, panel] })).toEqual([]);
      // Control: two grid-drawing relationships to the SAME header bind it.
      const same = line({}, { note, dossier: { type: 'lookup', label: 'Dossier', reference: 'fx_order' } });
      expect(displayFindings(validateValidationRuleOptionLabels({ objects: [PLACING, same] })).map((f) => f.path)).toEqual([
        'objects.fx_line.fields.note.uiReadonlyWhen',
      ]);
    });

    it('`parent.F` in a `settledWhen` is not judged: `parent` is unbound there for every spelling', () => {
      const body = line({}, { due: { type: 'date', label: 'Due', dueLike: true, settledWhen: "parent.status == 'Confirmed'" } });
      expect(validateValidationRuleOptionLabels({ objects: [ORDER, body] })).toEqual([]);
    });
  });

  describe('#40293 — a stored object the publish door already holds', () => {
    it('a re-publish that leaves a label override unchanged is judged; writing the value republishes clean', () => {
      const stored = line({ userActions: { delete: { visibleWhen: "record.status == 'Closed'" } } });
      const relabelled = { ...stored, label: 'Order Line' };
      expect(displayFindings(atDoor(relabelled, [ORDER, stored]).errors)).toHaveLength(1);
      const fixed = { ...line({ userActions: { delete: { visibleWhen: "record.status == 'closed'" } } }), label: 'Order Line' };
      expect(displayFindings(atDoor(fixed, [ORDER, stored]).errors)).toEqual([]);
    });

    it('another stored object\'s label override is never charged to this write', () => {
      const sibling = { ...line({ userActions: { edit: { visibleWhen: "record.status == 'Closed'" } } }), name: 'fx_other' };
      expect(displayFindings(atDoor(line(), [ORDER, sibling]).errors)).toEqual([]);
    });
  });
});

describe('#40293 — form and page predicates comparing a choice field with an option label (ruling 7690647748 item 2, step 2)', () => {
  const ORDER = {
    name: 'fx_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Confirmed', value: 'confirmed' }, { label: 'Draft', value: 'draft' }] },
    },
  };
  /** Another object whose `status` options differ, so a test can tell whose options were read. */
  const TASK = {
    name: 'fx_task',
    label: 'Task',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
    },
  };

  const LABEL = "record.status == 'Confirmed'";
  const VALUE = "record.status == 'confirmed'";

  const form = (section: string, field: string, extra: Record<string, unknown> = {}) => ({
    name: 'fx_order.intake',
    object: 'fx_order',
    sections: [{ label: 'Main', visibleWhen: section, fields: [{ field: 'name', visibleWhen: field }] }],
    ...extra,
  });
  const recordPage = (...components: unknown[]) => ({ name: 'fx_order_page', type: 'record', object: 'fx_order', regions: [{ name: 'main', components }] });
  const appPage = (binding: unknown, ...components: unknown[]) => ({ name: 'fx_app', type: 'app', record: binding, regions: [{ name: 'main', components }] });
  const homePage = (...components: unknown[]) => ({ name: 'fx_home', type: 'home', regions: [{ name: 'main', components }] });
  const shown = (predicate: string, extra: Record<string, unknown> = {}) => ({ type: 'record:details', visibleWhen: predicate, ...extra });
  const objectForm = (predicate: string, props: Record<string, unknown> = { objectName: 'fx_order' }, extra: Record<string, unknown> = {}) => ({
    type: 'object-form',
    properties: {
      ...props,
      customFields: [{ name: 'extra', type: 'text', label: 'Extra', visibleWhen: predicate, readonlyWhen: predicate, requiredWhen: predicate }],
    },
    ...extra,
  });

  const displayFindings = <T extends { rule: string }>(fs: readonly T[]): T[] =>
    fs.filter((f) => f.rule === DISPLAY_RULE_OPTION_LABEL);
  const atFormDoor = (item: unknown, objects: unknown[] = [ORDER, TASK]) =>
    runRuntimeAuthoringRules({ type: 'form', item, context: { objects } });
  const atPageDoor = (item: unknown, objects: unknown[] = [ORDER, TASK]) =>
    runRuntimeAuthoringRules({ type: 'page', item, context: { objects } });
  const judged = (stack: Record<string, unknown>) => displayFindings(validateValidationRuleOptionLabels({ objects: [ORDER, TASK], ...stack }));
  const paths = <T extends { path: string }>(fs: readonly T[]) => fs.map((f) => f.path);

  describe('#40293 — the doors that save forms and pages run the label check', () => {
    it('rides the #39441 entry, widened to the form publish door beside the page door, and all three CLI commands', () => {
      for (const type of ['form', 'page']) {
        expect(runtimeAuthoringRulesFor(type).map((r) => r.name), type).toContain('validateValidationRuleOptionLabels');
      }
      for (const command of ['build', 'validate', 'lint'] as const) {
        const stack = { objects: [ORDER], forms: [form(LABEL, VALUE)], pages: [recordPage(shown(LABEL))] };
        expect(paths(displayFindings(runAuthoringRules(command, { normalized: stack, parsed: stack }))), command).toEqual([
          'forms[0].sections[0].visibleWhen',
          'pages[0].regions[0].components[0].visibleWhen',
        ]);
      }
    });

    it('⭐ a form\'s section and field visibleWhen comparing a choice field with an option label are REFUSED at the form door', () => {
      const result = atFormDoor(form(LABEL, "previous.status == 'Draft'"));
      const errs = displayFindings(result.errors);
      expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
        ["form 'fx_order.intake' · sections[0] visibleWhen", 'forms[0].sections[0].visibleWhen'],
        ["form 'fx_order.intake' · field 'name' visibleWhen", 'forms[0].sections[0].fields[0].visibleWhen'],
      ]);
      expect(errs[0]!.severity).toBe('error');
      expect(errs[0]!.message).toContain("compares 'fx_order.status' with 'Confirmed'");
      expect(errs[0]!.message).toContain('the section is never shown on the form');
      expect(errs[0]!.hint).toBe("Compare with the option's value: write 'confirmed' in place of 'Confirmed'");
      expect(errs[1]!.message).toContain('the field is never shown on the form');
      expect(errs[1]!.hint).toBe("Compare with the option's value: write 'draft' in place of 'Draft'");
    });

    it('⭐ a page component\'s visibleWhen is REFUSED at the page door, on a record page and on an app page with a record binding', () => {
      const result = atPageDoor(recordPage(shown(LABEL)));
      const errs = displayFindings(result.errors);
      expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
        ["page 'fx_order_page' · record:details visibleWhen", 'pages[0].regions[0].components[0].visibleWhen'],
      ]);
      expect(errs[0]!.message).toContain('the component is never shown');
      expect(errs[0]!.hint).toBe("Compare with the option's value: write 'confirmed' in place of 'Confirmed'");
      const app = displayFindings(atPageDoor(appPage({ object: 'fx_task' }, shown("record.status == 'Done'"))).errors);
      expect(app.map((f) => f.hint)).toEqual(["Compare with the option's value: write 'done' in place of 'Done'"]);
    });

    it('⭐ an object-form block\'s customFields visibleWhen, readonlyWhen and requiredWhen are REFUSED at the page door', () => {
      const result = atPageDoor(homePage(objectForm(LABEL)));
      const errs = displayFindings(result.errors);
      const at = 'pages[0].regions[0].components[0].properties.customFields[0]';
      expect(errs.map((f) => [f.where, f.path]), dump(result)).toEqual([
        ["page 'fx_home' · object-form · custom field 'extra' visibleWhen", `${at}.visibleWhen`],
        ["page 'fx_home' · object-form · custom field 'extra' readonlyWhen", `${at}.readonlyWhen`],
        ["page 'fx_home' · object-form · custom field 'extra' requiredWhen", `${at}.requiredWhen`],
      ]);
      expect(errs.map((f) => f.message.split('compared with `==` or `in` ')[1]!.split(', and')[0])).toEqual([
        'the field is never shown on the form',
        'the field is never read-only on the form',
        'the field is never required on the form',
      ]);
    });

    it('⭐ the stored VALUE saves at both doors, in every position', () => {
      expect(displayFindings(atFormDoor(form(VALUE, VALUE)).errors)).toEqual([]);
      expect(displayFindings(atPageDoor(recordPage(shown(VALUE), objectForm(VALUE))).errors)).toEqual([]);
      expect(displayFindings(atPageDoor(homePage(objectForm(VALUE))).errors)).toEqual([]);
    });

    it('the negated comparands are refused with the opposite consequence named', () => {
      for (const negated of ["record.status != 'Confirmed'", "!(record.status in ['Confirmed'])"]) {
        const errs = judged({ forms: [form(negated, VALUE)], pages: [recordPage(shown(negated))] });
        expect(errs.map((f) => f.message.split('and with `!=` or a negated `in` ')[1]), negated).toEqual([
          'it is shown on every record',
          'it is shown on every record',
        ]);
      }
    });

    it('a form or page write is never charged with a carried object\'s own label rule (the object-door halves cancel)', () => {
      const locked = { ...ORDER, uiReadonlyWhen: LABEL };
      expect(displayFindings(atFormDoor(form(VALUE, VALUE), [locked, TASK]).errors)).toEqual([]);
      expect(displayFindings(atPageDoor(recordPage(shown(VALUE)), [locked, TASK]).errors)).toEqual([]);
    });

    it('os validate refuses the same positions with the doors\' findings (rule, message, hint)', () => {
      const door = [
        ...displayFindings(atFormDoor(form(LABEL, LABEL)).errors),
        ...displayFindings(atPageDoor(recordPage(shown(LABEL), objectForm(LABEL))).errors),
      ];
      const stack = { objects: [ORDER, TASK], forms: [form(LABEL, LABEL)], pages: [recordPage(shown(LABEL), objectForm(LABEL))] };
      const cli = displayFindings(runAuthoringRules('validate', { normalized: stack, parsed: stack }));
      expect(cli.map(({ rule, message, hint }) => ({ rule, message, hint }))).toEqual(
        door.map(({ rule, message, hint }) => ({ rule, message, hint })),
      );
    });
  });

  describe('#40293 — which object\'s options each position reads', () => {
    it('a form reads its own object; a record page its object; an object-form its dataSource.object before its objectName', () => {
      expect(judged({ forms: [{ ...form("record.status == 'Done'", VALUE), name: 'fx_task.intake', object: 'fx_task' }] }).map((f) => f.hint)).toEqual([
        "Compare with the option's value: write 'done' in place of 'Done'",
      ]);
      expect(judged({ pages: [{ ...recordPage(shown("record.status == 'Done'")), object: 'fx_task' }] })).toHaveLength(1);
      expect(judged({ pages: [recordPage(shown("record.status == 'Done'"))] })).toEqual([]);
      const both = objectForm("record.status == 'Done'", { objectName: 'fx_order' }, { dataSource: { object: 'fx_task' } });
      expect(judged({ pages: [homePage(both)] })).toHaveLength(3);
      expect(judged({ pages: [homePage(objectForm("record.status == 'Done'"))] })).toEqual([]);
    });

    it('the groups bucket of a form is judged as sections is', () => {
      const legacy = { name: 'fx_order.intake', object: 'fx_order', groups: [{ visibleWhen: LABEL, fields: [{ field: 'name' }] }] };
      expect(paths(judged({ forms: [legacy] }))).toEqual(['forms[0].groups[0].visibleWhen']);
    });
  });

  describe('#40293 — what is not judged: no single object answers for the row', () => {
    it('a page with no row: a home page, an app page with no record binding, a page drawn through interfaceConfig.source', () => {
      expect(judged({ pages: [homePage(shown(LABEL))] })).toEqual([]);
      expect(judged({ pages: [appPage(undefined, shown(LABEL))] })).toEqual([]);
      expect(judged({ pages: [{ ...recordPage(shown(LABEL)), interfaceConfig: { source: 'fx_order' } }] })).toEqual([]);
      expect(judged({ pages: [{ ...appPage({ object: 'fx_order' }, shown(LABEL)), interfaceConfig: { source: 'fx_order' } }] })).toEqual([]);
    });

    it('a record page with no type is the schema default, a record page, and is judged', () => {
      const { type: _type, ...untyped } = recordPage(shown(LABEL));
      expect(judged({ pages: [untyped] })).toHaveLength(1);
    });

    it('a component nested under one that binds a row of its own; the binding block\'s own visibleWhen is still the page row\'s', () => {
      const card = (bind: Record<string, unknown>) => ({ type: 'page:card', visibleWhen: LABEL, ...bind, properties: { children: [shown(LABEL)], ...(bind.properties as object) } });
      expect(paths(judged({ pages: [recordPage(card({ dataSource: { object: 'fx_task' } }))] }))).toEqual([
        'pages[0].regions[0].components[0].visibleWhen',
      ]);
      expect(paths(judged({ pages: [recordPage(card({ properties: { parentDataSource: { object: 'fx_task' } } }))] }))).toEqual([
        'pages[0].regions[0].components[0].visibleWhen',
      ]);
      // Control: the same nesting under a container that binds nothing is judged at both depths.
      expect(judged({ pages: [recordPage(card({}))] })).toHaveLength(2);
    });

    it('an object-form bound to no object, even on a record page', () => {
      expect(judged({ pages: [recordPage(objectForm(LABEL, {}))] })).toEqual([]);
    });

    it('a field the form re-declares: a form field entry with its own options or type, a customFields member', () => {
      const reOptioned = form(VALUE, VALUE, {
        sections: [{ fields: [{ field: 'status', options: [{ label: 'Yes', value: 'Confirmed' }] }, { field: 'name', visibleWhen: LABEL }] }],
      });
      expect(judged({ forms: [reOptioned] })).toEqual([]);
      const reTyped = form(VALUE, VALUE, { sections: [{ fields: [{ field: 'status', type: 'text' }, { field: 'name', visibleWhen: LABEL }] }] });
      expect(judged({ forms: [reTyped] })).toEqual([]);
      const member = {
        type: 'object-form',
        properties: { objectName: 'fx_order', customFields: [{ name: 'status', type: 'text' }, { name: 'extra', type: 'text', visibleWhen: LABEL }] },
      };
      expect(judged({ pages: [homePage(member)] })).toEqual([]);
    });

    it('a bare form view in views[] (a metadata form, rooted at data), a parent.F read, and a non-choice field', () => {
      const metadataForm = { name: 'fx_meta', type: 'simple', data: { provider: 'object', object: 'fx_order' }, sections: [{ visibleWhen: LABEL, fields: [] }] };
      expect(judged({ views: [metadataForm] })).toEqual([]);
      expect(judged({ forms: [form("parent.status == 'Confirmed'", VALUE)], pages: [recordPage(shown("parent.status == 'Confirmed'"))] })).toEqual([]);
      expect(judged({ forms: [form("record.name == 'Confirmed'", VALUE)], pages: [recordPage(shown("record.name == 'Confirmed'"))] })).toEqual([]);
    });

    it('a form bound to an object the snapshot does not carry is not judged', () => {
      expect(displayFindings(atFormDoor(form(LABEL, LABEL), [TASK]).errors)).toEqual([]);
    });
  });
});

/**
 * [#41714] After #41413 a child's line grid is drawn at a field group of the
 * header that places it, and nowhere else (`attachInlineSubforms`), for a
 * `master_detail` as for a lookup: item 1, an unplaced master_detail draws no
 * grid, so its columns and the header bound as `parent` are not judged. Item
 * 2: the group may come from any layer the header is SERVED with, its own
 * `fieldGroups`, an extension's `place` group, or a `.custom` arrangement
 * (`servedFieldGroupsByObject`).
 */
describe('#41714 — a line grid is judged where a served group of the header places it', () => {
  const ORDER = {
    name: 'fx_order',
    label: 'Order',
    sharingModel: 'private',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Confirmed', value: 'confirmed' }, { label: 'Draft', value: 'draft' }] },
    },
  };
  // [#41414] The grid's columns are the placing group's `formColumns`.
  const LINES_GROUP = {
    key: 'lines',
    label: 'Lines',
    relatedList: 'fx_line.order',
    formColumns: [{ name: 'note', readonlyWhen: "record.status == 'Open'", requiredWhen: "parent.status == 'Draft'" }],
  };
  /** A line under `fx_order` whose grid columns and hand lock compare with labels on both roots. */
  const LINE = {
    name: 'fx_line',
    label: 'Line',
    sharingModel: 'controlled_by_parent',
    fields: {
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Closed', value: 'closed' }] },
      note: { type: 'text', label: 'Note', uiReadonlyWhen: "parent.status == 'Confirmed'" },
      order: { type: 'master_detail', label: 'Order', reference: 'fx_order' },
    },
  };
  const GRID_PATHS = [
    'objects.fx_line.fields.note.uiReadonlyWhen',
    'objects.fx_order.fieldGroups.lines.formColumns[0].readonlyWhen',
    'objects.fx_order.fieldGroups.lines.formColumns[0].requiredWhen',
  ];
  const gridPaths = (stack: Record<string, unknown>) =>
    validateValidationRuleOptionLabels(stack)
      .filter((f) => f.rule === DISPLAY_RULE_OPTION_LABEL)
      .map((f) => f.path)
      .sort();

  it('⭐ item 1: an unplaced master_detail draws no line grid, so neither root of its grid is judged', () => {
    expect(gridPaths({ objects: [ORDER, LINE] })).toEqual([]);
    // Control: the header's own group places it, and every grid position is judged.
    expect(gridPaths({ objects: [{ ...ORDER, fieldGroups: [LINES_GROUP] }, LINE] })).toEqual(GRID_PATHS);
  });

  it('⭐ item 2: a group an extension places on the header draws the grid', () => {
    const owned = { ...ORDER, fieldGroups: [{ key: 'main', label: 'Main' }] };
    const placing = { extend: 'fx_order', place: [{ group: LINES_GROUP }] };
    expect(gridPaths({ objects: [owned, LINE], objectExtensions: [placing] })).toEqual(GRID_PATHS);
    // A header that declares no `fieldGroups` applies no group placement: no grid.
    expect(gridPaths({ objects: [ORDER, LINE], objectExtensions: [placing] })).toEqual([]);
  });

  it('⭐ item 2: a `.custom` arrangement replaces the header\'s groups whole, adding or taking the grid', () => {
    const arranging = (fieldGroups: unknown[]) => ({ extend: 'fx_order', fieldGroups });
    expect(gridPaths({ objects: [ORDER, LINE], objectExtensions: [arranging([LINES_GROUP])] })).toEqual(GRID_PATHS);
    const owned = { ...ORDER, fieldGroups: [LINES_GROUP] };
    expect(gridPaths({ objects: [owned, LINE], objectExtensions: [arranging([{ key: 'main', label: 'Main' }])] })).toEqual([]);
  });
});
