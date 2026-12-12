// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import {
  AGENT_WRITE_BACK_FIELD_NOT_TEXT,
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
      priority: { type: 'select', options: [{ label: 'High', value: 'high' }] },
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
    ['a select field', { object: 'support_ticket', field: 'priority' }, AGENT_WRITE_BACK_FIELD_NOT_TEXT, 'agents[0].writeBack.field', /a `select` field.*`text`, `textarea`, `markdown`/],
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
