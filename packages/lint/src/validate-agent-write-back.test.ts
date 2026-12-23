// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  AGENT_WRITE_BACK_ALLOWED_VALUES,
  AGENT_WRITE_BACK_FIELD_DUPLICATE,
  AGENT_WRITE_BACK_FIELD_NOT_TEXT,
  AGENT_WRITE_BACK_NUMBER_UNBOUNDED,
  AGENT_WRITE_BACK_SELECT_MULTIPLE,
  AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS,
  AGENT_WRITE_BACK_FIELD_UNKNOWN,
  AGENT_WRITE_BACK_OBJECT_UNKNOWN,
  validateAgentWriteBack,
} from './validate-agent-write-back.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';

const objects = [
  {
    name: 'support_ticket',
    fields: {
      subject: { type: 'text' },
      ai_note: { type: 'textarea' },
      ai_summary: { type: 'markdown' },
      body_html: { type: 'html' },
      priority: { type: 'select', options: [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }] },
      due: { type: 'date' },
      score: { type: 'number', min: 0, max: 10 },
      score_open: { type: 'number', min: 0 },
      score_inverted: { type: 'number', min: 10, max: 1 },
      rating: { type: 'select', options: [{ label: 'One', value: 1 }, { label: 'Two', value: 2 }, { label: 'Yes', value: true }] },
      urgent: { type: 'boolean' },
      tags: { type: 'select', multiple: true, options: [{ label: 'A', value: 'a' }] },
      region: { type: 'select', picklist: 'regions' },
      bare_select: { type: 'select' },
    },
  },
];

const agent = (writeBack: Record<string, unknown> | undefined) => ({
  name: 'ticket_triage',
  label: 'Ticket Triage',
  instructions: 'Classify the ticket.',
  ...(writeBack ? { writeBack } : {}),
});

const WB_RULE = /^agent-write-back-/;

/** `os validate`'s verdict: the CLI command's own registry entry over the stack. */
const atValidate = (a: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
  const stack = { objects, agents: [a], ...extra };
  return runAuthoringRules('validate', { parsed: stack, normalized: stack }).filter((f) => WB_RULE.test(f.rule));
};

/** The runtime publish door's verdict on one agent written against `objects` as the live context. */
const atPublish = (a: Record<string, unknown>) => runRuntimeAuthoringRules({ type: 'agent', item: a, context: { objects } });

describe('validateAgentWriteBack (cloud#5023 slice 1)', () => {
  it.each(['subject', 'ai_note', 'ai_summary'])('accepts a %s target (text, textarea, markdown)', (field) => {
    expect(atValidate(agent({ object: 'support_ticket', field }))).toEqual([]);
    expect(atPublish(agent({ object: 'support_ticket', field })).errors).toEqual([]);
  });

  it('judges nothing on an agent with no writeBack', () => {
    expect(validateAgentWriteBack({ objects, agents: [agent(undefined)] })).toEqual([]);
  });

  const REFUSED: ReadonlyArray<[string, Record<string, unknown>, string, string, RegExp]> = [
    ['an object the stack does not have', { object: 'support_tiket', field: 'subject' }, AGENT_WRITE_BACK_OBJECT_UNKNOWN, 'agents[0].writeBack.object', /'support_tiket'.*Did you mean "support_ticket"/],
    ['a field the object does not declare', { object: 'support_ticket', field: 'summary' }, AGENT_WRITE_BACK_FIELD_UNKNOWN, 'agents[0].writeBack.field', /'summary'.*does not declare/],
    ['a date field', { object: 'support_ticket', field: 'due' }, AGENT_WRITE_BACK_FIELD_NOT_TEXT, 'agents[0].writeBack.field', /a `date` field.*`text`, `textarea`, `markdown`, `number`, `boolean`, `select`/],
    ['an html field', { object: 'support_ticket', field: 'body_html' }, AGENT_WRITE_BACK_FIELD_NOT_TEXT, 'agents[0].writeBack.field', /a `html` field/],
    ['a system column', { object: 'support_ticket', field: 'created_at' }, AGENT_WRITE_BACK_FIELD_NOT_TEXT, 'agents[0].writeBack.field', /system column/],
  ];

  it.each(REFUSED)('os validate refuses %s with the reason', (_label, writeBack, rule, path, message) => {
    const findings = atValidate(agent(writeBack));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule, severity: 'error', path });
    expect(findings[0]!.message).toMatch(message);
  });

  it.each(REFUSED)('the publish door refuses %s with the reason', (_label, writeBack, rule, _path, message) => {
    const verdict = atPublish(agent(writeBack));
    const own = verdict.errors.filter((f) => f.rule === rule);
    expect(own).toHaveLength(1);
    expect(own[0]!.message).toMatch(message);
  });

  describe('several fields (#41535, ADR-0164 D6 Note of 2026-12-16)', () => {
    const several = (fields: unknown[]) => agent({ object: 'support_ticket', fields });

    it('accepts text, number, boolean and select targets together, the select narrowed', () => {
      const a = several([{ field: 'ai_summary' }, { field: 'score' }, { field: 'urgent' }, { field: 'priority', allowedValues: ['high'] }]);
      expect(atValidate(a)).toEqual([]);
      expect(atPublish(a).errors).toEqual([]);
    });

    it('accepts allowed values that are the string form of numeric or boolean options', () => {
      expect(atValidate(several([{ field: 'rating', allowedValues: ['1', 'true'] }]))).toEqual([]);
    });

    it.each(['priority', 'score', 'urgent'])('accepts the older single field naming a %s field', (field) => {
      expect(atValidate(agent({ object: 'support_ticket', field }))).toEqual([]);
    });

    const REFUSED_SEVERAL: ReadonlyArray<[string, unknown[], string, string, RegExp]> = [
      ['a field named twice', [{ field: 'ai_summary' }, { field: 'ai_summary' }], AGENT_WRITE_BACK_FIELD_DUPLICATE, 'agents[0].writeBack.fields[1].field', /'ai_summary' more than once/],
      ['a multi-value select', [{ field: 'tags' }], AGENT_WRITE_BACK_SELECT_MULTIPLE, 'agents[0].writeBack.fields[0].field', /holds several values/],
      ['a select reading a shared picklist', [{ field: 'region' }], AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS, 'agents[0].writeBack.fields[0].field', /shared picklist 'regions'/],
      ['a select with no options', [{ field: 'bare_select' }], AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS, 'agents[0].writeBack.fields[0].field', /declares no options/],
      ['a number with no max', [{ field: 'score_open' }], AGENT_WRITE_BACK_NUMBER_UNBOUNDED, 'agents[0].writeBack.fields[0].field', /declares no `max`/],
      ['a number whose min is above its max', [{ field: 'score_inverted' }], AGENT_WRITE_BACK_NUMBER_UNBOUNDED, 'agents[0].writeBack.fields[0].field', /`min` \(10\) is greater than its `max` \(1\)/],
      ['allowed values outside numeric options', [{ field: 'rating', allowedValues: ['1', '3'] }], AGENT_WRITE_BACK_ALLOWED_VALUES, 'agents[0].writeBack.fields[0].allowedValues', /'3'.*not an option.*'1', '2', 'true'/],
      ['allowed values outside the options', [{ field: 'priority', allowedValues: ['high', 'urgent'] }], AGENT_WRITE_BACK_ALLOWED_VALUES, 'agents[0].writeBack.fields[0].allowedValues', /'urgent'.*not an option.*'high', 'low'/],
      ['allowed values on a field that is not a select', [{ field: 'ai_note', allowedValues: ['x'] }], AGENT_WRITE_BACK_ALLOWED_VALUES, 'agents[0].writeBack.fields[0].allowedValues', /`textarea` field/],
      ['a later field of another type', [{ field: 'ai_summary' }, { field: 'body_html' }], AGENT_WRITE_BACK_FIELD_NOT_TEXT, 'agents[0].writeBack.fields[1].field', /a `html` field/],
      ['a later field the object does not declare', [{ field: 'ai_summary' }, { field: 'summary' }], AGENT_WRITE_BACK_FIELD_UNKNOWN, 'agents[0].writeBack.fields[1].field', /'summary'.*does not declare/],
    ];

    it.each(REFUSED_SEVERAL)('os validate refuses %s with the reason', (_label, fields, rule, path, message) => {
      const findings = atValidate(several(fields));
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ rule, severity: 'error', path });
      expect(findings[0]!.message).toMatch(message);
    });

    it.each(REFUSED_SEVERAL)('the publish door refuses %s with the reason', (_label, fields, rule, _path, message) => {
      const own = atPublish(several(fields)).errors.filter((f) => f.rule === rule);
      expect(own).toHaveLength(1);
      expect(own[0]!.message).toMatch(message);
    });

  });

  describe('a picklist select as the publish door serves it, the list\'s options written beside `picklist`', () => {
    // The object read the runtime door judges against: the registry folds a
    // shared picklist's options into every field that names it.
    const served = [
      {
        name: 'showcase_account',
        fields: {
          name: { type: 'text' },
          lead_source: {
            type: 'select',
            picklist: 'lead_sources',
            options: [{ label: 'Web', value: 'web' }, { label: 'Referral', value: 'referral' }],
          },
        },
      },
    ];
    const publish = (writeBack: Record<string, unknown>) =>
      runRuntimeAuthoringRules({ type: 'agent', item: agent(writeBack), context: { objects: served } });

    it.each([
      ['the one-field form', { object: 'showcase_account', field: 'lead_source' }],
      ['the several-field form', { object: 'showcase_account', fields: [{ field: 'lead_source' }, { field: 'name' }] }],
      ['a form narrowing it to a served option', { object: 'showcase_account', fields: [{ field: 'lead_source', allowedValues: ['web'] }] }],
    ])('refuses %s under the no-inline-options rule', (_label, writeBack) => {
      const errors = publish(writeBack).errors;
      expect(errors.map((f) => f.rule)).toEqual([AGENT_WRITE_BACK_SELECT_NO_INLINE_OPTIONS]);
      expect(errors[0]!.message).toMatch(/shared picklist 'lead_sources'/);
    });
  });

  it('runs on the runtime agent door', () => {
    expect(runtimeAuthoringRulesFor('agent').map((r) => r.name)).toContain('validateAgentWriteBack');
  });

  it('warns, not refuses, on the CLI while a dependency the build cannot see may define the object', () => {
    const findings = atValidate(agent({ object: 'crm_lead', field: 'note' }), {
      manifest: { id: 'com.acme.triage', dependencies: { 'com.acme.crm': '^1.0.0' } },
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN, severity: 'warning' });
  });

  it('words an object outside a stated package closure with the dependency remedy', () => {
    const findings = validateAgentWriteBack(
      { objects, agents: [agent({ object: 'crm_lead', field: 'note' })] },
      { packageScope: { packageId: 'com.acme.triage', dependencies: [] } },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN, severity: 'error' });
    expect(findings[0]!.hint).toMatch(/Declare a dependency/);
  });

  it('accepts a text field a package adds to a sibling package\'s object, in the per-package pass', () => {
    // The shape the CLI's per-package pass hands the rule: package B's body as
    // the stack, the artifact's packages beside it. B ships the agent and an
    // extension adding `ai_summary` to package A's `support_ticket`.
    const bodyA = { id: 'com.acme.helpdesk', objects: [{ name: 'support_ticket', fields: { subject: { type: 'text' } } }] };
    const bodyB = {
      id: 'com.acme.triage',
      objectExtensions: [{ extend: 'support_ticket', fields: { ai_summary: { type: 'markdown' } } }],
      agents: [agent({ object: 'support_ticket', field: 'ai_summary' })],
    };
    const stack = { ...bodyB, manifest: bodyB, packages: [{ manifest: bodyA }, { manifest: bodyB }] };
    expect(validateAgentWriteBack(stack)).toEqual([]);
    // Control: a field nobody adds is still refused on the same object.
    const missing = { ...stack, agents: [agent({ object: 'support_ticket', field: 'ai_note' })] };
    expect(validateAgentWriteBack(missing).map((f) => f.rule)).toEqual([AGENT_WRITE_BACK_FIELD_UNKNOWN]);
  });

  it('words an absent system object under a closure without the dependency remedy', () => {
    const findings = validateAgentWriteBack(
      { objects, agents: [agent({ object: 'sys_nothing', field: 'note' })] },
      { packageScope: { packageId: 'com.acme.triage', dependencies: [] } },
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ rule: AGENT_WRITE_BACK_OBJECT_UNKNOWN, severity: 'error' });
    expect(findings[0]!.message).toMatch(/system object the host does not serve/);
    expect(findings[0]!.hint).not.toMatch(/Declare a dependency/);
  });
});
