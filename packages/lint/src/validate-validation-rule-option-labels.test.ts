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
  FIELD_RULE_OPTION_LABEL,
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

    it('a `parent.F` read is not judged: it is another object\'s field', () => {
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
