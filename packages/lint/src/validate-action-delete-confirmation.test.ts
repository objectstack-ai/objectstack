// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { ToolSchema } from '@objectstack/spec/ai';
import { ActionSchema } from '@objectstack/spec/ui';

import {
  ACTION_DELETE_UNCONFIRMED,
  validateActionDeleteConfirmation,
} from './validate-action-delete-confirmation.js';
import { AUTHORING_RULES, runAuthoringRules } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { recordStackReads } from './subject-reads.js';

type AnyRec = Record<string, unknown>;

const EXPOSED = { exposed: true, description: 'Deletes one line of a draft invoice, by its record id.' };

const body = (source: string): AnyRec => ({ language: 'js', source, capabilities: ['api.write'] });

const deleteLine = (over: AnyRec = {}): AnyRec => ({
  name: 'delete_line',
  label: 'Delete line',
  type: 'script',
  locations: ['record_page'],
  confirmText: 'Delete this line?',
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

  describe('an action its author marks `variant: \'danger\'` that deletes nothing', () => {
    // An order cancel: a status change, red in the console, open to agents.
    const cancel = (over: AnyRec = {}): AnyRec => deleteLine({
      name: 'cancel_line',
      label: 'Cancel line',
      confirmText: 'Cancel this line?',
      variant: 'danger',
      body: body("await ctx.api.object('invoice_line').updateById(ctx.recordId, { status: 'cancelled' });"),
      ai: { exposed: true, description: 'Cancels one line of an invoice, by its record id.' },
      ...over,
    });

    it('warns without the key, and does not call it a delete', () => {
      const findings = judge(cancel());
      expect(findings).toMatchObject([{
        severity: 'warning', rule: ACTION_DELETE_UNCONFIRMED, path: 'objects[0].actions[0].ai',
        where: 'action "cancel_line" on object "invoice_line"',
      }]);
      expect(findings[0]!.message).toContain("`variant: 'danger'`");
      expect(findings[0]!.message).not.toContain('delete');
    });

    it('is an info note at the key when it is `false`, and silent when it is `true`', () => {
      expect(judge(cancel({ ai: { ...EXPOSED, requiresConfirmation: false } }))).toMatchObject([
        { severity: 'info', path: 'objects[0].actions[0].ai.requiresConfirmation' },
      ]);
      expect(judge(cancel({ ai: { ...EXPOSED, requiresConfirmation: true } }))).toEqual([]);
    });

    it('is silent when it is not open to AI, or leaves the server nothing to run', () => {
      for (const ai of [undefined, {}, { exposed: false }]) expect(judge(cancel({ ai }))).toEqual([]);
      expect(judge(cancel({ type: 'modal', body: undefined, target: 'cancel_line' }))).toEqual([]);
      expect(judge(cancel({ type: 'url', body: undefined, target: 'https://erp.example.com' }))).toEqual([]);
    });

    it('reads neither `confirmText`, another variant nor the name as the mark', () => {
      for (const variant of [undefined, 'primary', 'secondary']) expect(judge(cancel({ variant }))).toEqual([]);
    });

    it('is one finding, worded as a delete, when the action also deletes', () => {
      const findings = judge(deleteLine({ variant: 'danger' }));
      expect(findings).toHaveLength(1);
      expect(findings[0]!.message).toContain('deletes (');
      expect(findings[0]!.message).not.toContain('danger');
    });

    it('is an advisory of an `action` write and of an `object` write, never a refusal', () => {
      const action = runRuntimeAuthoringRules({
        type: 'action', item: cancel({ objectName: 'invoice_line' }), context: { objects: [line()] },
      });
      const object = runRuntimeAuthoringRules({ type: 'object', item: line(cancel()), context: { objects: [] } });
      for (const result of [action, object]) {
        expect(result.errors).toEqual([]);
        expect(result.advisories.map((f) => f.rule)).toContain(ACTION_DELETE_UNCONFIRMED);
      }
    });

    it('is judged through a tool record that binds it, as a delete is', () => {
      const tool = {
        name: 'cancel_invoice_line',
        label: 'Cancel invoice line',
        description: 'Cancels one line of an invoice.',
        binding: { type: 'action', objectName: 'invoice_line', name: 'cancel_line' },
      };
      const bind = (ai: AnyRec | undefined, over: AnyRec = {}) =>
        validateActionDeleteConfirmation({ objects: [line(cancel({ ai }))], tools: [{ ...tool, ...over }] });
      expect(bind(undefined)).toMatchObject([{ severity: 'warning', path: 'tools[0].binding' }]);
      expect(bind(undefined)[0]!.message).not.toContain('delete');
      expect(bind({ requiresConfirmation: false })).toMatchObject([{ severity: 'info' }]);
      expect(bind({ requiresConfirmation: true })).toEqual([]);
      expect(bind(undefined, { requiresConfirmation: true })).toEqual([]);
      expect(bind({ exposed: true }).map((f) => f.path)).toEqual(['objects[0].actions[0].ai']);
    });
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

describe('action-delete-unconfirmed on a tool record that binds the action', () => {
  const unexposed = (over: AnyRec = {}): AnyRec => deleteLine({ ai: undefined, ...over });
  const record = (over: AnyRec = {}): AnyRec => ({
    name: 'remove_line',
    label: 'Remove invoice line',
    description: 'Deletes one line of a draft invoice.',
    parameters: { type: 'object', properties: { recordId: { type: 'string' } } },
    binding: { type: 'action', objectName: 'invoice_line', name: 'delete_line' },
    ...over,
  });
  const bound = (tools: AnyRec[], action: AnyRec = unexposed(), rest: AnyRec = {}) =>
    validateActionDeleteConfirmation({ objects: [line(action)], tools, ...rest });

  it('warns, at the record and naming it, when neither side declares a confirmation', () => {
    expect(ToolSchema.safeParse(record()).error?.issues ?? []).toEqual([]);
    const findings = bound([record()]);
    expect(findings).toMatchObject([{
      severity: 'warning',
      rule: ACTION_DELETE_UNCONFIRMED,
      where: 'tool "remove_line" · binding',
      path: 'tools[0].binding',
    }]);
    expect(findings[0]!.message).toContain('"remove_line"');
  });

  it('is silent when the record, or the action, declares `requiresConfirmation: true`', () => {
    expect(bound([record({ requiresConfirmation: true })])).toEqual([]);
    expect(bound([record()], unexposed({ ai: { requiresConfirmation: true } }))).toEqual([]);
  });

  it('is an info note when the action declares `requiresConfirmation: false`', () => {
    expect(bound([record()], unexposed({ ai: { requiresConfirmation: false } }))).toMatchObject([{ severity: 'info' }]);
  });

  it('names only the record without a confirmation, of two that bind one action', () => {
    const findings = bound([record({ name: 'asks_first', requiresConfirmation: true }), record()]);
    expect(findings.map((f) => f.path)).toEqual(['tools[1].binding']);
  });

  it('leaves an action that is `ai.exposed` too to its own finding, a confirming record beside it or not', () => {
    for (const tool of [record(), record({ requiresConfirmation: true })]) {
      expect(bound([tool], deleteLine()).map((f) => f.path)).toEqual(['objects[0].actions[0].ai']);
    }
  });

  it('resolves the target as the tool-record door does: no `objectName` names a top-level action only', () => {
    const unbound = record({ binding: { type: 'action', name: 'delete_line' } });
    expect(bound([unbound])).toEqual([]);
    for (const objectName of [undefined, 'global', '*']) {
      expect(validateActionDeleteConfirmation({ actions: [unexposed({ objectName })], tools: [unbound] }), objectName).toHaveLength(1);
    }
    const global = record({ binding: { type: 'action', objectName: 'global', name: 'delete_line' } });
    expect(validateActionDeleteConfirmation({ actions: [unexposed()], tools: [global] })).toHaveLength(1);
    // Authored top-level, bound to its object, and merged onto it by `defineStack`.
    const owned = unexposed({ objectName: 'invoice_line' });
    expect(validateActionDeleteConfirmation({ actions: [owned], objects: [line(owned)], tools: [record()] })).toHaveLength(1);
    const elsewhere = record({ binding: { type: 'action', objectName: 'quote_line', name: 'delete_line' } });
    expect(bound([elsewhere])).toEqual([]);
  });

  it('is silent for a record that opens no delete: a flow, a missing action, one that writes or has nothing to run', () => {
    expect(bound([record({ binding: { type: 'flow', name: 'delete_line' }, effect: 'write' })])).toEqual([]);
    expect(bound([record({ binding: undefined })])).toEqual([]);
    expect(bound([record({ binding: { type: 'action', objectName: 'invoice_line', name: 'gone' } })])).toEqual([]);
    expect(bound([record()], unexposed({ body: body("await ctx.api.object('invoice_line').updateById(ctx.recordId, {});") }))).toEqual([]);
    expect(bound([record()], unexposed({ type: 'modal', mode: 'delete', body: undefined, target: 'x' }))).toEqual([]);
  });

  it('is silent where the door runs nothing: an action on a `sys_*` object, a platform package\'s record', () => {
    const onUser = record({ binding: { type: 'action', objectName: 'sys_user', name: 'delete_line' } });
    expect(validateActionDeleteConfirmation({ actions: [unexposed({ objectName: 'sys_user' })], tools: [onUser] })).toEqual([]);
    expect(bound([record()], unexposed(), { manifest: { id: 'com.example.core', scope: 'system' } })).toEqual([]);
    expect(bound([record({ _provenance: 'platform' })])).toEqual([]);
  });

  it('judges a carried package\'s record in that package\'s pass, never in the artifact\'s union pass', () => {
    // A pair's record on a base action the base does not expose: the door confirms every call.
    const base = { id: 'com.example.billing', objects: [line(unexposed())] };
    const pair = { id: 'com.example.billing.custom', tools: [record()] };
    const packages = [{ manifest: base }, { manifest: pair }];
    expect(bound([record()], unexposed(), { manifest: { id: 'com.example.billing' }, packages })).toEqual([]);
    expect(validateActionDeleteConfirmation({ ...pair, manifest: pair, packages })).toEqual([]);
    // The control: a package's own record on its own action, in its own pass.
    const own = { id: 'com.example.billing', objects: [line(unexposed())], tools: [record()] };
    expect(validateActionDeleteConfirmation({ ...own, manifest: own, packages: [{ manifest: own }] })).toHaveLength(1);
  });

  it('still judges a lone action with no other collection to resolve against (`os lint --item`)', () => {
    const recording = recordStackReads({ actions: [deleteLine()] });
    expect(validateActionDeleteConfirmation(recording.stack)).toHaveLength(1);
    expect([...recording.resolved]).toEqual([]);
  });

  it('reaches all three commands as a warning', () => {
    for (const command of ['validate', 'build', 'lint'] as const) {
      const found = runAuthoringRules(command, { normalized: { objects: [line(unexposed())], tools: [record()] } })
        .filter((f) => f.rule === ACTION_DELETE_UNCONFIRMED);
      expect(found.map((f) => f.severity), command).toEqual(['warning']);
    }
  });
});
