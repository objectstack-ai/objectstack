// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ActionSchema } from '@objectstack/spec/ui';

import {
  ACTION_DELETE_UNCONFIRMED,
  validateActionDeleteConfirmation,
} from './validate-action-delete-confirmation.js';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type AnyRec = Record<string, unknown>;

const EXPOSED = { exposed: true, description: 'Deletes one line of a draft invoice, by its record id.' };

const body = (source: string): AnyRec => ({ language: 'js', source, capabilities: ['api.write'] });

const deleteLine = (over: AnyRec = {}): AnyRec => ({
  name: 'delete_line',
  label: 'Delete line',
  type: 'script',
  locations: ['record_page'],
  confirmText: 'Delete this line?',
  variant: 'danger',
  body: body("await ctx.api.object('invoice_line').delete({ where: { id: ctx.recordId } });"),
  ai: { ...EXPOSED },
  ...over,
});

const line = (...actions: AnyRec[]): AnyRec => ({
  name: 'invoice_line',
  label: 'Invoice line',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' } },
  actions,
});

const judge = (action: AnyRec) => validateActionDeleteConfirmation({ objects: [line(action)] });

describe('action-delete-unconfirmed', () => {
  it('warns on an AI-exposed action whose body deletes and declares no confirmation', () => {
    const findings = judge(deleteLine());
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: ACTION_DELETE_UNCONFIRMED,
      path: 'objects[0].actions[0].ai',
      where: 'action "delete_line" on object "invoice_line"',
    });
  });

  it('is silent once the action declares `ai.requiresConfirmation: true`', () => {
    expect(judge(deleteLine({ ai: { ...EXPOSED, requiresConfirmation: true } }))).toEqual([]);
  });

  it('is an info note, at the key, when the author declared `requiresConfirmation: false`', () => {
    const findings = judge(deleteLine({ ai: { ...EXPOSED, requiresConfirmation: false } }));
    expect(findings).toMatchObject([{
      severity: 'info',
      rule: ACTION_DELETE_UNCONFIRMED,
      path: 'objects[0].actions[0].ai.requiresConfirmation',
    }]);
  });

  it('is silent for an action not open to AI: no `ai` block, `exposed` unset or false', () => {
    for (const ai of [undefined, {}, { exposed: false }]) expect(judge(deleteLine({ ai }))).toEqual([]);
  });

  it('reads `deleteMany`, a bound api and a bound handle, and names what the body calls', () => {
    const sources = [
      "await ctx.api.object('invoice_line').deleteMany({ where: { invoice: ctx.recordId } });",
      "const { api } = ctx;\nawait api.object('invoice_line').delete({ where: { id: ctx.recordId } });",
      "const lines = ctx.api.object('invoice_line');\nawait lines.delete({ where: { id: ctx.recordId } });",
    ];
    for (const source of sources) expect(judge(deleteLine({ body: body(source) })), source).toHaveLength(1);
    expect(judge(deleteLine({ body: body(sources[0]!) }))[0]!.message).toContain('deleteMany');
  });

  it('is silent for a body that deletes no record: other writes, a mention in text, a Map', () => {
    const sources = [
      "await ctx.api.object('capex_request').updateById(ctx.recordId, { status: 'cancelled' });",
      "// ctx.api.object('x').delete({})\nreturn \"ctx.api.object('x').delete({})\";",
      "const seen = new Map();\nseen.delete('x');\nreturn await ctx.api.object('x').find({});",
    ];
    for (const source of sources) expect(judge(deleteLine({ body: body(source) })), source).toEqual([]);
  });

  it('reads an `api` action by its method, and only where the server runs it for an agent', () => {
    const api = (over: AnyRec) => deleteLine({
      type: 'api', body: undefined, target: '/api/v1/data/invoice_line/${ctx.recordId}', method: 'DELETE', ...over,
    });
    expect(judge(api({}))).toHaveLength(1);
    expect(judge(api({ method: 'POST' }))).toEqual([]);
    expect(judge(api({ target: 'https://erp.example.com/lines/1' }))).toEqual([]);
  });

  it('reads `mode: \'delete\'` whatever the type, and not on an action the browser alone runs', () => {
    const named = { body: undefined, mode: 'delete' };
    expect(judge(deleteLine({ ...named, target: 'removeLine' }))).toHaveLength(1);
    expect(judge(deleteLine({ ...named, type: 'flow', target: 'remove_line' }))).toHaveLength(1);
    expect(judge(deleteLine({ ...named, type: 'modal', target: 'remove_line' }))).toEqual([]);
    expect(judge(deleteLine({ body: undefined, target: 'removeLine' }))).toEqual([]);
  });

  it('reports a top-level action merged onto its object once, where it was authored', () => {
    const action = deleteLine({ objectName: 'invoice_line' });
    const findings = validateActionDeleteConfirmation({ actions: [action], objects: [line(action)] });
    expect(findings.map((f) => f.path)).toEqual(['actions[0].ai']);
  });

  it('judges same-named actions on two objects apart, and an action on no object', () => {
    const other = { ...line(deleteLine()), name: 'quote_line' };
    expect(validateActionDeleteConfirmation({ objects: [line(deleteLine()), other] })).toHaveLength(2);
    expect(validateActionDeleteConfirmation({ actions: [deleteLine()] })).toMatchObject([
      { where: 'action "delete_line"', path: 'actions[0].ai' },
    ]);
  });

  it('judges the shape `ActionSchema` parses to, on an action it accepts', () => {
    const parsed = ActionSchema.safeParse(deleteLine({ objectName: 'invoice_line' }));
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(validateActionDeleteConfirmation({ actions: [parsed.data as AnyRec] })).toHaveLength(1);
  });

  const toolRecord = (over: AnyRec = {}): AnyRec => ({
    name: 'delete_line_tool',
    label: 'Delete invoice line',
    description: 'Deletes one line of a draft invoice.',
    parameters: { type: 'object', properties: {} },
    binding: { type: 'action', objectName: 'invoice_line', name: 'delete_line' },
    ...over,
  });

  it('warns when a tool record binds a deleting action that does not expose itself, naming the record', () => {
    const findings = validateActionDeleteConfirmation({
      objects: [line(deleteLine({ ai: undefined }))],
      tools: [toolRecord()],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: ACTION_DELETE_UNCONFIRMED,
      where: 'action "delete_line" on object "invoice_line"',
      path: 'tools[0]',
    });
    expect(findings[0]!.message).toContain('delete_line_tool');
  });

  it('is silent when the tool record binding the deleting action declares `requiresConfirmation: true`', () => {
    expect(validateActionDeleteConfirmation({
      objects: [line(deleteLine({ ai: undefined }))],
      tools: [toolRecord({ requiresConfirmation: true })],
    })).toEqual([]);
  });

  it('runs on all three commands and never gates one', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateActionDeleteConfirmation');
    expect(entry).toMatchObject({ tier: 'advisory', commands: ['validate', 'build', 'lint'] });
    for (const command of ['validate', 'build', 'lint'] as const) {
      const found = runAuthoringRules(command, { normalized: { objects: [line(deleteLine())] } })
        .filter((f) => f.rule === ACTION_DELETE_UNCONFIRMED);
      expect(found.map((f) => f.severity), command).toEqual(['warning']);
    }
  });

  it('is an advisory of an `action` write and of an `object` write, never a refusal', () => {
    const action = runRuntimeAuthoringRules({
      type: 'action', item: deleteLine({ objectName: 'invoice_line' }), context: { objects: [line()] },
    });
    const object = runRuntimeAuthoringRules({ type: 'object', item: line(deleteLine()), context: { objects: [] } });
    for (const result of [action, object]) {
      expect(result.errors).toEqual([]);
      expect(result.advisories.map((f) => f.rule)).toEqual([ACTION_DELETE_UNCONFIRMED]);
    }
  });

  it('has an `os explain` entry', () => {
    expect(explainRule(ACTION_DELETE_UNCONFIRMED)?.rule).toBe(ACTION_DELETE_UNCONFIRMED);
  });
});
