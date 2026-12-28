// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `hook-insert-result-not-record`: which values are read as no record, and on
 * which hooks that is reported. What the insert answers there is measured in
 * `@objectstack/runtime`'s `stored-write-answer.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { AUTHORING_COMMANDS, runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { HOOK_INSERT_RESULT_NOT_RECORD, nonRecordsLeftOnResult, validateHookInsertResults } from './validate-hook-insert-results.js';

const hook = (source: string, extra: Record<string, unknown> = {}) => ({
  name: 'hide_cost', object: 'pr_task', events: ['afterInsert'], body: { language: 'js', source }, ...extra,
});
const reported = (source: string, extra: Record<string, unknown> = {}): boolean =>
  validateHookInsertResults({ hooks: [hook(source, extra)] }).length > 0;

describe('nonRecordsLeftOnResult', () => {
  it.each<[string, string]>([
    ['ctx.result = null;', 'null'],
    ['ctx.result = undefined;', 'undefined'],
    ['ctx.result = void 0;', 'undefined'],
    [`ctx.result = 'done';`, 'a text'],
    ['ctx.result = `done`;', 'a text'],
    ['ctx.result = `${ctx.result.id} done`;', 'a text'],
    ['ctx.result = 0;', 'a number'],
    ['ctx.result = -1;', 'a number'],
    ['ctx.result = false;', 'a boolean'],
    ['ctx.result = [];', 'a list'],
    ['ctx.result = [ctx.result];', 'a list'],
    [`ctx['result'] = null;`, 'null'],
    ['(ctx as any).result = (null as any);', 'null'],
    ['var hookCtx = ctx; hookCtx.result = null;', 'null'],
    ['if (ctx.input.data.secret) ctx.result = null;', 'null'],
    ['if (ctx.input.data.secret) ctx.result = null; else ctx.result = { id: 1 };', 'null'],
    ['if (ctx.input.data.secret) { ctx.result = null; return; } ctx.result = { ...ctx.result, title: 1 };', 'null'],
    ['ctx.result = ctx.input.data.secret ? null : ctx.result;', 'null'],
    ['ctx.result = []; if (ctx.input.data.open) ctx.result = { id: 1 };', 'a list'],
    ['ctx.result = { id: 1 }; ctx.result = null;', 'null'],
  ])('%s leaves %s', (source, value) => { expect(nonRecordsLeftOnResult(source)).toEqual([value]); });

  it.each([
    'ctx.result = { ...ctx.result, title: null };',
    'ctx.result.cost = null;',
    'ctx.result.tags = [];',
    'delete ctx.result.cost;',
    'const { result } = ctx; result.cost = null;',
    'let { result } = ctx; result = null;',
    'let row = ctx.result; row = null;',
    'const answer = null; ctx.result = answer;',
    'ctx.result = await build();',
    'ctx.result = ctx.result ?? null;',
    'ctx.result ??= null;',
    'ctx.input.result = null;',
    'const out = {}; out.result = null;',
    'if (ctx.result === null) return;',
    'ctx.result = null; ctx.result = { id: 1 };',
    'if (ctx.input.data.open) { ctx.result = []; } ctx.result = await build();',
    `await ctx.api.object('pr_log').insert({ result: null });`,
  ])('nothing to report: %s', (source) => { expect(nonRecordsLeftOnResult(source)).toEqual([]); });
});

describe('hook-insert-result-not-record', () => {
  it('reports the hook once, as a warning that says what the caller gets and how to hide a field', () => {
    const findings = validateHookInsertResults({ hooks: [hook(`if (ctx.input.data.a) ctx.result = null; else ctx.result = 'x';`)] });
    expect(findings).toEqual([{
      severity: 'warning', rule: HOOK_INSERT_RESULT_NOT_RECORD, where: 'hook "hide_cost" › body', path: 'hooks[0].body.source',
      message: expect.stringContaining('the caller gets the stored record instead'),
      hint: expect.stringContaining('`delete ctx.result.field`'),
    }]);
  });

  it('points at `handler` for a body the build lowered from one', () => {
    const stack = { hooks: [hook('ctx.result = null;', { handler: 'hide_cost' })] };
    expect(validateHookInsertResults(stack, { loweredHookRefs: new Set(['hide_cost']) })[0].path).toBe('hooks[0].handler');
  });

  it('leaves alone another event, a hook the caller does not wait for, a body that is no script, and a stack with no hooks', () => {
    for (const events of [['beforeInsert'], ['afterUpdate'], ['afterFind', 'afterDelete']]) expect(reported('ctx.result = null;', { events })).toBe(false);
    expect(reported('ctx.result = null;', { async: true })).toBe(false);
    expect(reported('', { body: { language: 'expression', source: 'ctx.result = null' } })).toBe(false);
    expect(reported('', { body: undefined, handler: 'named' })).toBe(false);
    expect(validateHookInsertResults({})).toEqual([]);
  });

  // On another event the value may be the right answer; then the body has to tell the events apart.
  it.each<[string, string, string, boolean]>([
    ['afterUpdate', 'ctx.result = null;', 'null, and nothing tells the events apart', true],
    ['afterUpdate', `if (ctx.event === 'afterUpdate') ctx.result = null;`, 'null for the update alone', false],
    ['afterUpdate', 'if (ctx.previous) ctx.result = null;', 'null where there was a record before', false],
    ['afterUpdate', `const { event } = ctx; ctx.result = event === 'afterInsert' ? ctx.result : null;`, 'null for the update alone, in one line', false],
    ['afterFind', 'if (Array.isArray(ctx.result)) ctx.result = [];', 'a list for a list', false],
    ['afterFind', 'ctx.result = [];', 'a list, and nothing tells the events apart', true],
    ['afterDelete', `if (ctx.event === 'afterDelete') ctx.result = false;`, 'a boolean for the delete alone', false],
    ['afterDelete', 'if (ctx.result === true) ctx.result = false;', 'a boolean for a boolean', false],
    ['afterDelete', `if (ctx.event === 'afterDelete') ctx.result = null;`, 'null, which a delete cannot be answered with either', true],
    ['afterUpdate', `if (ctx.event === 'afterUpdate') ctx.result = 'done';`, 'a text, which no event can be answered with', true],
    ['beforeInsert', `if (ctx.event === 'afterInsert') ctx.result = null;`, 'null, beside an event with no result', true],
  ])('with %s too: %s (%s)', (other, source, _what, expected) => {
    expect(reported(source, { events: ['afterInsert', other] })).toBe(expected);
  });

  it('every command prints it as an advisory', () => {
    const stack = { hooks: [hook('ctx.result = null;')] };
    for (const command of AUTHORING_COMMANDS) {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
      expect(advisories.map((f) => f.rule), command).toContain(HOOK_INSERT_RESULT_NOT_RECORD);
      expect(errors.map((f) => f.rule), command).not.toContain(HOOK_INSERT_RESULT_NOT_RECORD);
    }
  });

  it('has an explanation', () => {
    expect(explainRule(HOOK_INSERT_RESULT_NOT_RECORD)?.paragraphs.join('\n')).toContain('delete ctx.result.field');
  });
});
