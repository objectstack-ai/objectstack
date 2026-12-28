// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `hook-async-result-write`: which bodies are read as changing `ctx.result`,
 * and on which hooks that is reported. What an `async` hook's change comes to
 * at run time is measured in `@objectstack/runtime`'s
 * `sandbox/hook-result-carry.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { AUTHORING_COMMANDS, runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { HOOK_ASYNC_RESULT_WRITE, bodyChangesResult, validateAsyncHookResultWrites } from './validate-async-hook-result-writes.js';

const hook = (source: string, extra: Record<string, unknown> = {}) => ({
  name: 'label_rows', object: 'pr_task', events: ['afterFind'], async: true, body: { language: 'js', source }, ...extra,
});

const CHANGES: string[] = [
  `for (const r of ctx.result) r.label = 'x';`,
  `const rows = Array.isArray(ctx.result) ? ctx.result : [ctx.result]; for (const r of rows) if (r) r.label = null;`,
  `ctx.result.forEach((r) => { delete r.note; });`,
  `ctx.result.filter((r) => r.open).forEach(function (r) { r.label += '!'; });`,
  `ctx.result = ctx.result.map((r) => ({ ...r, label: 'x' }));`,
  `ctx.result.splice(0, 1);`,
  `ctx['result'].label = 'x';`,
  `const { result } = ctx; result.count++;`,
  `var { result: rows } = ctx; rows.sort();`,
  `const c = ctx; c.result.contact.label = 'x';`,
  `var hookCtx = ctx; hookCtx.result = null;`,
  `const first = ctx.result.find((r) => r.id === 'a'); first.label = 'x';`,
  `Object.assign(ctx.result, { label: 'x' });`,
  `if (ctx.result) { (ctx.result as any).label = 'x'; }`,
  `const copy = ctx.result.map((r) => ({ ...r })); copy.forEach((r) => { r.seen = true; }); ctx.result.forEach((r) => { r.label = 'x'; });`,
  `const rows = ctx.result; [1].forEach(() => { rows[0].label = 'x'; });`,
];

const LEAVES: string[] = [
  `await ctx.api.object('pr_log').insert({ task: ctx.result.id, result: 'ok' });`,
  `const copy = ctx.result.map((r) => ({ ...r })); copy[0].label = 'x';`,
  `const copy = { ...ctx.result }; copy.label = 'x';`,
  `const sorted = ctx.result.slice(); sorted.sort();`,
  `let label = ctx.result.label; label = 'x';`,
  `const out = {}; out.result = 'x';`,
  `ctx.input.result = 'x';`,
  `const r = ctx.result; if (r.label === 'x') return;`,
  `const copy = ctx.result.map((r) => ({ ...r })); copy.forEach((r) => { r.label = 'x'; });`,
  `const copy = ctx.result.map((r) => ({ ...r })); for (const r of copy) r.label = 'x';`,
  `const r = ctx.result; const log = (r) => { r.label = 'x'; }; log({ id: r.id });`,
];

describe('bodyChangesResult', () => {
  it.each(CHANGES)('a change: %s', (source) => { expect(bodyChangesResult(source)).toBe(true); });
  it.each(LEAVES)('no change: %s', (source) => { expect(bodyChangesResult(source)).toBe(false); });
});

describe('hook-async-result-write', () => {
  it('reports an async hook on an after event, once, as a warning', () => {
    expect(validateAsyncHookResultWrites({ hooks: [hook(CHANGES[0])] })).toMatchObject([
      { severity: 'warning', rule: HOOK_ASYNC_RESULT_WRITE, where: 'hook "label_rows" › body', path: 'hooks[0].body.source' },
    ]);
  });

  it('points at `handler` for a body the build lowered from one', () => {
    const stack = { hooks: [hook(CHANGES[0], { handler: 'label_rows' })] };
    expect(validateAsyncHookResultWrites(stack, { loweredHookRefs: new Set(['label_rows']) })[0].path).toBe('hooks[0].handler');
  });

  it('leaves alone a hook the caller waits for, a before event, a body that is no script, and a stack with no hooks', () => {
    expect(validateAsyncHookResultWrites({
      hooks: [
        hook(CHANGES[0], { async: false }),
        hook(CHANGES[0], { async: undefined }),
        hook(CHANGES[0], { events: ['beforeFind'] }),
        hook('', { body: { language: 'expression', source: 'ctx.result.label = 1' } }),
        hook('', { body: undefined, handler: 'named' }),
        hook(LEAVES[0]),
      ],
    })).toEqual([]);
    expect(validateAsyncHookResultWrites({})).toEqual([]);
  });

  it('every command prints it as an advisory', () => {
    const stack = { hooks: [hook(CHANGES[0])] };
    for (const command of AUTHORING_COMMANDS) {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
      expect(advisories.map((f) => f.rule), command).toContain(HOOK_ASYNC_RESULT_WRITE);
      expect(errors.map((f) => f.rule), command).not.toContain(HOOK_ASYNC_RESULT_WRITE);
    }
  });

  it('has an explanation', () => {
    expect(explainRule(HOOK_ASYNC_RESULT_WRITE)?.paragraphs.join('\n')).toContain('async: true');
  });
});
