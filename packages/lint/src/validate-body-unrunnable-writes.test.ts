// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `body-unrunnable-write`: which calls of a body name a `ctx.api` write method
 * no script can run, on a handle or on `ctx.api` itself, and through which doors the finding reaches an author.
 * Whether each of the names really fails, and each form a hint gives
 * really writes, is measured in `@objectstack/runtime`'s
 * `sandbox/body-unrunnable-writes.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import {
  ACTION_BODY_WRITE_CAPABILITY_UNDECLARED,
  HOOK_BODY_CAPABILITY_UNDECLARED,
  SANDBOX_API_WRITE_METHODS,
  validateActionBodyCapabilities,
} from './validate-action-body-capabilities.js';
import { validateBodyUnrunnableReads } from './validate-body-unrunnable-reads.js';
import {
  BODY_UNRUNNABLE_WRITE,
  UNRUNNABLE_API_WRITES,
  UNRUNNABLE_WRITE_METHODS,
  validateBodyUnrunnableWrites,
} from './validate-body-unrunnable-writes.js';

const TASK = { name: 'pr_task', label: 'Task', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
const body = (source: string, capabilities = ['api.read', 'api.write']) => ({ language: 'js', source, capabilities });
const action = (source: string, capabilities?: string[]) => ({
  name: 'pr_sync', label: 'Sync', objectName: 'pr_task', type: 'script', body: body(source, capabilities),
});
const hook = (source: string, capabilities?: string[]) => ({ name: 'pr_sweep', object: 'pr_task', events: ['afterInsert'], body: body(source, capabilities) });

/** Each method, a call of it, and the form its hint names. */
const CALLS: ReadonlyArray<readonly [method: string, source: string, form: RegExp]> = [
  ['upsert', "await ctx.api.object('pr_task').upsert({ name: 'A' }, ['name']);", /findOne\(.*update\(\{ id, … \}\).*insert\(\{ … \}\).*`unique: true`/],
  ['updateMany', "await ctx.api.object('pr_task').updateMany({ name: 'B' }, { where: { name: 'A' } });", /update\(\{ … \}, \{ where, multi: true \}\)/],
  ['deleteMany', "await ctx.api.object('pr_task').deleteMany({ where: { name: 'A' } });", /delete\(\{ where, multi: true \}\)/],
  ['deleteById', "await ctx.api.object('pr_task').deleteById(ctx.recordId);", /delete\(\{ where: \{ id \} \}\)/],
];
/** A write on `ctx.api` itself, and the form its hint names. */
const ON_API: ReadonlyArray<readonly [method: string, source: string, form: string]> = [
  ['update', "await ctx.api.update('pr_task', { id: ctx.recordId, name: 'B' });", "ctx.api.object('NAME').update({ id, … })"],
  ['updateById', "await ctx.api.updateById('pr_task', ctx.recordId, { name: 'B' });", "ctx.api.object('NAME').updateById(id, { … })"],
  ['updateEach', "await ctx.api.updateEach('pr_task', []);", "ctx.api.object('NAME').updateEach([{ where: { id }, data: { … } }])"],
  ['delete', "await ctx.api.delete('pr_task', ctx.recordId);", "ctx.api.object('NAME').delete({ where: { id } })"],
  ['upsert', "await ctx.api.upsert('pr_task', { name: 'A' });", 'insert({ … }) when there is none'],
  ['updateMany', "await ctx.api.updateMany('pr_task', { name: 'B' });", 'update({ … }, { where, multi: true })'],
  ['deleteMany', "await ctx.api.deleteMany('pr_task', { name: 'A' });", 'delete({ where, multi: true })'],
  ['deleteById', "await ctx.api.deleteById('pr_task', ctx.recordId);", 'delete({ where: { id } })'],
];
const RIGHT = [
  "await ctx.api.object('pr_task').update({ name: 'B' }, { where: { name: 'A' }, multi: true });",
  "await ctx.api.object('pr_task').delete({ where: { name: 'A' }, multi: true });",
  "await ctx.api.object('pr_task').delete({ where: { id: ctx.recordId } });",
  "await ctx.api.object('pr_task').updateById(ctx.recordId, { name: 'B' });",
  "const t = ctx.api.object('pr_task'); const found = await t.findOne({ where: { name: 'A' } });\n" +
    "if (found) await t.update({ id: found.id, name: 'B' }); else await t.insert({ name: 'A' });",
];
const ours = <T extends { rule?: string }>(findings: readonly T[]): T[] => findings.filter((f) => f.rule === BODY_UNRUNNABLE_WRITE);
const reported = (source: string) =>
  validateBodyUnrunnableWrites({ actions: [action(source)] }).map((f) => /object\(…\)\.(\w+)\(/.exec(f.message)?.[1]);
const reportedOnApi = (source: string) =>
  validateBodyUnrunnableWrites({ actions: [action(source)] }).map((f) => /^body calls ctx\.api\.(\w+)\(…\), but /.exec(f.message)?.[1]);

describe('the finding', () => {
  it('judges the four names, no more', () => {
    expect([...UNRUNNABLE_WRITE_METHODS].sort()).toEqual(CALLS.map(([method]) => method).sort());
  });

  it.each(CALLS)('%s: an action body and a hook body at error, with the form that works', (method, source, form) => {
    const findings = validateBodyUnrunnableWrites({ actions: [action(source)], hooks: [hook(source)] });
    expect(findings.map((f) => [f.severity, f.rule, f.where, f.path])).toEqual([
      ['error', BODY_UNRUNNABLE_WRITE, 'action "pr_sync" › body', 'actions[0].body.source'],
      ['error', BODY_UNRUNNABLE_WRITE, 'hook "pr_sweep" › body', 'hooks[0].body.source'],
    ]);
    for (const f of findings) {
      expect(f.message).toContain(`ctx.api.object(…).${method}(…)`);
      expect(f.hint).toMatch(form);
      expect(validateBodyUnrunnableWrites({ actions: [action(f.hint)] })).toEqual([]);
    }
  });

  it('reads an inline action of an object, and gives one finding per method', () => {
    const [, upsert] = CALLS[0];
    expect(validateBodyUnrunnableWrites({ objects: [{ ...TASK, actions: [action(upsert)] }] }).map((f) => f.path)).toEqual([
      'objects[0].actions[0].body.source',
    ]);
    expect(reported([upsert, upsert, CALLS[2][1]].join('\n'))).toEqual(['upsert', 'deleteMany']);
  });

  it('leaves the right forms alone, and a stack with nothing to read', () => {
    for (const source of RIGHT) expect(reported(source), source).toEqual([]);
    expect(validateBodyUnrunnableWrites({ hooks: [{ ...hook(''), body: { language: 'expression', source: CALLS[0][1] } }, { name: 'h' }] })).toEqual([]);
    expect(validateBodyUnrunnableWrites(null as never)).toEqual([]);
  });

  // The names stay gated: a body without the token is told of both.
  it.each(CALLS)('%s: the capability finding of a body without `api.write` is unchanged', (method, source) => {
    const rules = validateActionBodyCapabilities({ actions: [action(source, [])], hooks: [hook(source, [])] }).map((f) => f.rule);
    // `deleteById` is no gate: the sandbox does not install it.
    expect(rules).toEqual(method === 'deleteById' ? [] : [ACTION_BODY_WRITE_CAPABILITY_UNDECLARED, HOOK_BODY_CAPABILITY_UNDECLARED]);
    expect(validateBodyUnrunnableWrites({ actions: [action(source, [])] })).toHaveLength(1);
  });
});

describe('a write on ctx.api itself', () => {
  // `insert` is the same mistake, and the read rule tells it: one finding, not two.
  it('judges every write name but insert, which the read rule reports', () => {
    expect([...UNRUNNABLE_API_WRITES].sort()).toEqual(ON_API.map(([method]) => method).sort());
    for (const method of new Set([...SANDBOX_API_WRITE_METHODS, ...UNRUNNABLE_WRITE_METHODS])) {
      const stack = { actions: [action(`await ctx.api.${method}('pr_task', {});`)] };
      const rules = [...validateBodyUnrunnableWrites(stack), ...validateBodyUnrunnableReads(stack)].map((f) => f.rule);
      expect(rules, method).toEqual([method === 'insert' ? 'body-unrunnable-read' : BODY_UNRUNNABLE_WRITE]);
    }
  });

  it.each(ON_API)('%s: an action body and a hook body at error, with the right call', (method, source, form) => {
    const findings = validateBodyUnrunnableWrites({ actions: [action(source)], hooks: [hook(source)] });
    expect(findings.map((f) => [f.severity, f.rule, f.where, f.path])).toEqual([
      ['error', BODY_UNRUNNABLE_WRITE, 'action "pr_sync" › body', 'actions[0].body.source'],
      ['error', BODY_UNRUNNABLE_WRITE, 'hook "pr_sweep" › body', 'hooks[0].body.source'],
    ]);
    for (const f of findings) {
      expect(f.message).toContain(`ctx.api.${method}(…)`);
      expect(f.hint).toContain("ctx.api.object('NAME')");
      expect(f.hint).toContain(form);
      expect(validateBodyUnrunnableWrites({ actions: [action(f.hint)] })).toEqual([]);
    }
  });

  it('gives one finding for each name on each receiver', () => {
    const source = "await ctx.api.update('t', {}); await ctx.api.update('t', {}); await ctx.api.upsert('t', {}); await ctx.api.object('t').upsert({});";
    expect(validateBodyUnrunnableWrites({ actions: [action(source)] }).map((f) => f.message.split(', but ')[0])).toEqual([
      'body calls ctx.api.update(…)', 'body calls ctx.api.upsert(…)', 'body calls ctx.api.object(…).upsert(…)',
    ]);
  });

  it.each([
    ['optional chaining', "await ctx?.api?.update('t', {});"],
    ['an alias of ctx.api', "const api = ctx.api; await api.update('t', {});"],
    ['api destructured from ctx', "const { api } = ctx; await api.update('t', {});"],
    ['a renamed context', "var c = ctx; await c.api.update('t', {});"],
    ['inside a transaction', "await ctx.api.transaction(async () => { await ctx.api.update('t', {}); });"],
    ['a call that is caught', "try { await ctx.api.update('t', {}); } catch (e) { return null; }"],
    ['a call that is guarded', "if (ctx.api.update) await ctx.api.update('t', {});"],
  ])('reported: %s', (_label, source) => {
    expect(reportedOnApi(source)).toEqual(['update']);
  });

  it.each([
    ['sudo()', "await ctx.api.sudo().update('t', {}); await ctx.api.sudo().object('t').update({ id });"],
    ['a handle of sudo()', "const sys = ctx.api.sudo(); await sys.update('t', {});"],
    ['withRunAs', "await withRunAs(ctx, 'system').update('t', {}); await ctx.api.withRunAs('system').delete('t');"],
    ['the engine of an action handler', "await ctx.engine.update('t', {}); return ctx.api;"],
    ['another api', "await other.api.update('t', {});"],
    ['an optional call', "await ctx.api.update?.('t', {});"],
    ['ctx as a parameter', "const run = (ctx) => ctx.api.update('t', {}); return run(mine);"],
    ['the api as a parameter of a transaction', "const api = ctx.api; await ctx.api.transaction(async (api) => { await api.update('t', {}); });"],
    ['a method the body puts there', "ctx.api.update = go; await ctx.api.update('t', {});"],
    ['a method the body puts there with brackets', "ctx.api['delete'] = go; await ctx.api.delete('t');"],
    ['an api the body hands on', "Object.assign(ctx.api, mine); await ctx.api.update('t', {});"],
    ['a comment', "// ctx.api.update('t', {})\nreturn 1;"],
    ['a string', "return \"ctx.api.delete('t')\";"],
    ['a longer name', "await ctx.api.updateAll('t');"],
    ['a read of the member', 'return typeof ctx.api.update;'],
  ])('not reported: %s', (_label, source) => {
    expect(reportedOnApi(source)).toEqual([]);
  });
});

// The receiver is the capability rule's reading, shared with the two sibling rules.
describe('which receivers are read', () => {
  it.each([
    ['optional chaining', "await ctx.api?.object('t')?.upsert({ a: 1 });", ['upsert']],
    ['a computed object name', 'await ctx.api.object(name).updateMany({ a: 1 }, { where });', ['updateMany']],
    ['an alias of ctx.api', "const api = ctx.api; await api.object('t').deleteMany({ where });", ['deleteMany']],
    ['api destructured from ctx', "const { api } = ctx; await api.object('t').deleteById(id);", ['deleteById']],
    ['a bound handle', "const repo = ctx.api.object('t');\nawait repo.upsert({ a: 1 });", ['upsert']],
    ['a renamed context', "var c = ctx; await c.api.object('t').deleteById(id);", ['deleteById']],
    ['ctx.api inside a transaction', "await ctx.api.transaction(async () => { await ctx.api.object('t').updateMany({ a: 1 }, { where }); });", ['updateMany']],
  ])('reported: %s', (_label, source, methods) => {
    expect(reported(source)).toEqual(methods);
  });

  it.each([
    ["a helper of the author's own", 'const rows = { upsert(r) { this.last = r; } }; rows.upsert({ a: 1 }); return ctx.api;'],
    ['a list with such a helper', 'const list = [1, 2]; list.deleteMany = (n) => list.splice(0, n); list.deleteMany(1); return typeof ctx.api;'],
    ['a function of that name', "function upsert(r) { return r; } upsert({ a: 1 }); await ctx.api.object('t').insert({ a: 1 });"],
    ["the author's own object(…)", "const store = { object: () => ({ deleteById() {} }) }; store.object('t').deleteById(1); return ctx.api;"],
    ['another api', "await other.api.object('t').updateMany({ a: 1 }, { where });"],
    ['a handle declared twice', "let repo = ctx.api.object('t'); repo = mine; repo.upsert({ a: 1 });"],
    ['a line comment', "// ctx.api.object('t').upsert({ a: 1 })\nreturn 1;"],
    ['a block comment', "/* ctx.api.object('t').updateMany({}, {}) */ return 1;"],
    ['a string', "return \"ctx.api.object('t').deleteMany({})\";"],
    ['a template literal', "return `ctx.api.object('t').deleteById(1)`;"],
    ['a longer name', "await ctx.api.object('t').upsertAll({ a: 1 });"],
    ['a read of the member', "return typeof ctx.api.object('t').upsert;"],
    ['the seed and option spellings', "const seed = { mode: 'upsert', upsert: true }; return [seed, ctx.api];"],
    // Accepted misses, as for the siblings: the sandbox still refuses the first two.
    ['the parameter of a transaction', "await ctx.api.transaction(async (tx) => { await tx.object('t').upsert({ a: 1 }); });"],
    ['an optional call', "await ctx.api.object('t').upsert?.({ a: 1 });"],
    ['an optional call of a method that is not there, which does nothing', "await ctx.api.object('t').deleteById?.(id);"],
  ])('not reported: %s', (_label, source) => {
    expect(reported(source)).toEqual([]);
  });
});

describe('the doors', () => {
  it.each(['validate', 'build', 'lint'] as const)('`os %s` reports both bodies at error, and nothing on the right forms', (command) => {
    const run = (source: string) => {
      const stack = { objects: [TASK], actions: [action(source)], hooks: [hook(source)] };
      return splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
    };
    for (const [method, source] of [...CALLS, ...ON_API]) {
      expect(ours(run(source).errors).map((f) => f.path), method).toEqual(['actions[0].body.source', 'hooks[0].body.source']);
    }
    for (const source of RIGHT) expect(ours(run(source).errors), source).toEqual([]);
  });

  it.each([
    ['action', (source: string) => action(source), 'actions[0].body.source'],
    ['hook', (source: string) => hook(source), 'hooks[0].body.source'],
    ['object', (source: string) => ({ ...TASK, actions: [action(source)] }), 'objects.pr_task.actions[0].body.source'],
  ] as const)('the %s publish gate, which the draft verdict reads, refuses the call and takes the right forms', (type, item, path) => {
    expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateBodyUnrunnableWrites');
    const errors = (source: string) =>
      ours(runRuntimeAuthoringRules({ type, item: item(source), context: { objects: type === 'object' ? [] : [TASK] } }).errors);
    for (const [method, source] of [...CALLS, ...ON_API]) expect(errors(source).map((e) => e.path), method).toEqual([path]);
    for (const source of RIGHT) expect(errors(source), source).toEqual([]);
  });

  it('`os explain` names the form for each method', () => {
    const text = explainRule(BODY_UNRUNNABLE_WRITE)?.paragraphs.join('\n') ?? '';
    for (const method of UNRUNNABLE_WRITE_METHODS) expect(text).toContain(method);
    for (const form of ['multi: true })', 'delete({ where: { id } })', 'findOne(', 'unique: true', '`ctx.api` itself has no write']) expect(text).toContain(form);
  });

  // The entry offered `.upsert(…)` and `.updateMany(…)` as ways to write before this rule.
  it('no other explanation offers one of the four as a way to write', () => {
    for (const rule of ['action-body-write-unknown-field', ACTION_BODY_WRITE_CAPABILITY_UNDECLARED]) {
      const text = explainRule(rule)?.paragraphs.join('\n') ?? '';
      for (const method of UNRUNNABLE_WRITE_METHODS) expect(text, rule).not.toContain(method);
    }
  });
});
