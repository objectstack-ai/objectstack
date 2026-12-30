// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `body-update-fields-as-options`: which `ctx.api` `update` calls of a body
 * carry fields where the options belong, and through which doors the finding
 * reaches an author. Whether each reported shape really never writes, and each
 * shape left alone can, is measured in `@objectstack/runtime`'s
 * `sandbox/body-update-fields-as-options.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import {
  BODY_UPDATE_FIELDS_AS_OPTIONS,
  bodyUpdatesWithFieldsAsOptions,
  validateBodyUpdateOptions,
} from './validate-body-update-options.js';

const TASK = {
  name: 'pr_task',
  label: 'Task',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, decision: { type: 'text', label: 'Decision' }, decided_on: { type: 'datetime', label: 'Decided' } },
};
const body = (source: string) => ({ language: 'js', source, capabilities: ['api.write'] });
const action = (source: string) => ({ name: 'pr_decide', label: 'Decide', objectName: 'pr_task', type: 'script', body: body(source) });
const hook = (source: string) => ({ name: 'pr_stamp', object: 'pr_task', events: ['afterInsert'], body: body(source) });

/** The card's own call. */
const WRONG = "await ctx.api.object('pr_task').update(ctx.recordId, { decision: ctx.input.decision, decided_on: new Date().toISOString() });";
const RIGHT = [
  "await ctx.api.object('pr_task').update({ id: ctx.recordId, decision: ctx.input.decision });",
  "await ctx.api.object('pr_task').updateById(ctx.recordId, { decision: ctx.input.decision });",
  "await ctx.api.object('pr_task').update({ decision: 'late' }, { where: { decision: null }, multi: true });",
];
const ours = <T extends { rule?: string }>(findings: readonly T[]): T[] => findings.filter((f) => f.rule === BODY_UPDATE_FIELDS_AS_OPTIONS);

describe('the finding', () => {
  it('reports an action body and a hook body at error, naming the keys, the refusal and both right forms', () => {
    const findings = validateBodyUpdateOptions({ actions: [action(WRONG)], hooks: [hook(WRONG)] });
    expect(findings.map((f) => [f.severity, f.rule, f.where, f.path])).toEqual([
      ['error', BODY_UPDATE_FIELDS_AS_OPTIONS, 'action "pr_decide" › body', 'actions[0].body.source'],
      ['error', BODY_UPDATE_FIELDS_AS_OPTIONS, 'hook "pr_stamp" › body', 'hooks[0].body.source'],
    ]);
    for (const f of findings) {
      expect(f.message).toContain('decision, decided_on');
      expect(f.hint).toContain('update({ id, decision, decided_on })');
      expect(f.hint).toContain('updateById(id, { decision, decided_on })');
    }
  });

  it('reads an inline action of an object, and a merged action once', () => {
    expect(validateBodyUpdateOptions({ objects: [{ ...TASK, actions: [action(WRONG)] }] }).map((f) => f.path)).toEqual([
      'objects[0].actions[0].body.source',
    ]);
    expect(validateBodyUpdateOptions({ actions: [action(WRONG)], objects: [{ ...TASK, actions: [action(WRONG)] }] })).toHaveLength(1);
  });

  it('leaves the right forms alone, and a body that is not a script source', () => {
    for (const source of RIGHT) expect(validateBodyUpdateOptions({ actions: [action(source)], hooks: [hook(source)] }), source).toEqual([]);
    expect(
      validateBodyUpdateOptions({
        actions: [{ ...action(WRONG), type: 'flow', target: 'x' }],
        hooks: [{ ...hook(''), body: { language: 'expression', source: WRONG } }, { ...hook(''), body: null }, { name: 'h' }],
      }),
    ).toEqual([]);
    expect(validateBodyUpdateOptions(null as never)).toEqual([]);
  });

  it('gives a body one finding per distinct key list, and names no `id` twice in the remedy', () => {
    const twice = `${WRONG}\n${WRONG}\nawait ctx.api.object('pr_task').update({ decision: 'x' }, { id: ctx.recordId, name: 'n' });`;
    const findings = validateBodyUpdateOptions({ actions: [action(twice)] });
    expect(findings).toHaveLength(2);
    expect(findings[1].hint).toContain('update({ id, name })');
  });
});

/** `update(ARGS)` on the direct receiver. */
const call = (args: string) => bodyUpdatesWithFieldsAsOptions(`await ctx.api.object('pr_task').update(${args});`);

describe('which calls are reported', () => {
  it.each([
    ['a value that is never null, whatever the first argument', "row, { decision: 'x' }", ['decision']],
    ['the same beside real options', "data, { where: { id }, decision: 'x' }", ['decision']],
    ['a number, a boolean, a list, an object, a date', 'row, { a: 1, b: true, c: [], d: {}, e: new Date() }', ['a', 'b', 'c', 'd', 'e']],
    ['a negation and a date part', "row, { a: !row.a, b: new Date().toISOString().slice(0, 10), c: new Date().toISOString().split('T')[0] }", ['a', 'b', 'c']],
    ['shorthand keys after a record id', 'id, { decision, decided_on }', ['decision', 'decided_on']],
    ['quoted keys and a trailing comma', "ctx.recordId, { 'decision': d, \"decided_on\": t, }", ['decision', 'decided_on']],
    ['an id path', 'ctx.record?.id, { decision: d }', ['decision']],
    ['a snake_case id', 'leave_id, { decision: d }', ['decision']],
    ['an id fallback', 'ctx.recordId || ctx.record.id, { decision: d }', ['decision']],
    ['an id literal', "'rec_1', { decision: d }", ['decision']],
    ['an id template', '`rec_${n}`, { decision: d }', ['decision']],
    ['the id among the options', '{ decision }, { id: `${ctx.recordId}` }', ['id']],
    ['a value that is never null, beside `multi`', "id, { multi: true, decision: 'x' }", ['decision']],
    ['a comment and a comma inside a value', "id, { /* a, b */ decision: pick(a, b), decided_on: { x: 1, y: 2 } }", ['decision', 'decided_on']],
  ])('%s', (_label, args, keys) => {
    expect(call(args)).toEqual([keys]);
  });

  it.each([
    ['one argument', '{ id, decision }'],
    ['only options', "{ decision: 'x' }, { where: { id }, multi: false, returning: true }"],
    ['the `filter` alias', "{ decision: 'x' }, { filter: { id } }"],
    ['an option outside the serializable schema', '{ id, decision }, { strictReadonlyWrites: true, expect: { decision: null } }'],
    ['the retired `upsert`, which the engine answers itself', '{ id, decision }, { upsert: true }'],
    ['a value that may be null, after a data object', '{ id, decision }, { note: ctx.input.note }'],
    ['a value that may be null, after an unknown first argument', 'patch, { note }'],
    ['the last duplicate of a key wins', "{ id }, { note: 'x', note: maybe }"],
    ['a variable second argument', 'id, patch'],
    ['a spread', "id, { decision: 'x', ...rest }"],
    ['a computed key', "id, { decision: 'x', [key]: 1 }"],
    ['a spread first argument', "...args, { decision: 'x' }"],
    ['a method member', '{ id }, { decision() {} }'],
    ['a method that replaces a key of the same name', "{ id }, { note: 'x', note() {} }"],
    ['a bare id beside `multi`, which the engine does not refuse', 'id, { multi: true, note }'],
    ['an expression over a literal', "id, { decision: 'x' }.patch"],
    ['an empty bag', 'id, {}'],
    ['a name that only ends like an id', 'paid, { decision: d }'],
    ...[')', ']', '}'].map((c): [string, string] => [`a regular expression that holds a ${c}`, `{ decision }, { where: { code: raw.replace(/\\${c}/g, ''), stage: 'won' } }`]),
  ])('is silent on %s', (_label, args) => {
    expect(call(args)).toEqual([]);
  });

  // A bare name spelled like an id is one only while the body binds it to nothing else.
  const given = (before: string, args = 'recordId, { note: ctx.input.note }', after = '') =>
    bodyUpdatesWithFieldsAsOptions(`${before}\nawait ctx.api.object('pr_task').update(${args});\n${after}`);

  it.each([
    ['unbound', ''],
    ['an id path', 'const recordId = ctx.recordId;'],
    ['no semicolon', 'const recordId = ctx.record.id'],
    ['a fallback', "let recordId = ctx.recordId || ctx.input?.leave_id || '';"],
    ['an id literal', "var recordId = 'rec_1';"],
    ['another such name', 'const taskId = ctx.recordId; const recordId = taskId;'],
    ['read elsewhere', "const recordId = ctx.recordId; if (!recordId) { throw new Error('none'); } log(recordId, { recordId }, [recordId]); if (recordId === ctx.user.id) {}"],
    ['a member of the same name', 'const row = {}; row.recordId = {};'],
    ['a member of the same name, two levels under `this`', 'this.row.recordId = {}; row.this.recordId = {};'],
    ['read in parentheses and as a global', 'const recordId = ctx.recordId; log((recordId)); if (globalThis.recordId === (recordId)) {}'],
  ])('reports a bare name: %s', (_label, before) => {
    expect(given(before)).toEqual([['note']]);
  });

  it('is silent on the data object held in a name spelled like an id', () => {
    const source =
      "const withId = { id: ctx.recordId, decision: 'approved' }; await ctx.api.object('bufo_leave').update(withId, { note: ctx.input.note });";
    expect(bodyUpdatesWithFieldsAsOptions(source)).toEqual([]);
    // The first proof does not read the name, so a value that is never null still reports.
    expect(bodyUpdatesWithFieldsAsOptions(source.replace('ctx.input.note', "'x'"))).toEqual([['note']]);
  });

  it.each([
    ['an object literal', "const recordId = { id: ctx.recordId, decision: 'x' };"],
    ['an array literal', 'const recordId = [ctx.recordId];'],
    ['an object after a fallback', 'const recordId = ctx.input.leave_id || { id: 1 };'],
    ['an object on the line after an operator', 'const recordId = ctx.recordId\n  && { id: 1 };'],
    ['a call', 'const recordId = await pick();'],
    ['a path that is no id', 'const recordId = ctx.input.leave;'],
    ['another name bound to an object', 'const rowId = { id: 1 }; const recordId = rowId;'],
    ['names bound to each other', 'const recordId = rowId; const rowId = recordId;'],
    ['a later assignment', 'let recordId = ctx.recordId; recordId = { id: recordId };'],
    ['a logical assignment', 'let recordId = ctx.recordId; recordId ??= { id: 1 };'],
    ['an assignment in parentheses', "let recordId = ctx.recordId; (recordId) = { id: ctx.recordId, decision: 'x' };"],
    ['an assignment in nested parentheses', 'let recordId = ctx.recordId; ( (recordId) ) = { id: 1 };'],
    ['a logical assignment in parentheses', 'let recordId = ctx.recordId; (recordId) ??= { id: 1 };'],
    ['a step in parentheses', 'let recordId = 1; ++(recordId);'],
    ['a write to `globalThis`', "globalThis.recordId = { id: ctx.recordId, decision: 'x' };"],
    ['a write to `this`', "this.recordId = { id: ctx.recordId, decision: 'x' };"],
    ['a write to the global in parentheses', 'globalThis.recordId = 1; (globalThis /* the global object */ . recordId) = { id: 1 };'],
    ['a write to the global in a pattern', '[globalThis.recordId] = ctx.input.rows;'],
    ['a declaration with no value', 'let recordId; recordId = ctx.recordId;'],
    ['a step', 'let recordId = 1; recordId++;'],
    ['an object pattern', 'const { recordId } = ctx.input;'],
    ['a nested, renamed pattern', 'const { row: { x: recordId = 1 } } = ctx.input;'],
    ['an array pattern', 'const [recordId] = ctx.input.rows;'],
    ['a destructuring assignment', 'const recordId = ctx.recordId; ({ recordId } = ctx.input);'],
    ['a loop head', 'for (const recordId of ctx.input.rows) {}'],
    ['a loop head with a pattern', 'for (const { recordId } of ctx.input.rows) {}'],
    ['a loop head over an outer name', 'const recordId = ctx.recordId; for (recordId of ctx.input.rows) {}'],
    ['a second declaration in a block', 'const recordId = ctx.recordId; { const recordId = { id: 1 }; }'],
    ['a catch binding', 'const recordId = ctx.recordId; try {} catch (recordId) {}'],
    ['a function of the name', 'function recordId() {}'],
  ])('is silent on a bare name: %s', (_label, before) => {
    expect(given(before)).toEqual([]);
  });

  it.each([
    ['an arrow parameter', 'const recordId = ctx.recordId; const f = async (recordId) => {', '};'],
    ['an arrow parameter with no brackets', 'rows.forEach(async recordId => {', '});'],
    ['a function parameter', 'async function f(a, recordId) {', '}'],
    ['a destructured parameter', 'const f = async ({ recordId }) => {', '};'],
    ['a default parameter', 'const f = async (recordId = { id: 1 }) => {', '};'],
    ['a method parameter', 'const o = { async f(recordId) {', '} };'],
  ])('is silent on a bare name: %s', (_label, before, after) => {
    expect(given(before, undefined, after)).toEqual([]);
  });

  it('checks each bare name of a fallback, and takes a path at its last name', () => {
    const bound = 'const rowId = { id: 1 };';
    expect(given(bound, 'ctx.recordId || rowId, { note }')).toEqual([]);
    expect(given(bound, 'ctx.recordId || taskId, { note }')).toEqual([['note']]);
    expect(given(bound, 'row.id, { note }')).toEqual([['note']]);
  });

  // The receiver is the capability rule's reading; one case per shape it knows.
  it.each([
    ['a dynamic object name', "await ctx.api.object(name).update(id, { a: 1 });", 1],
    ['optional chaining', "await ctx.api?.object('t')?.update(id, { a: 1 });", 1],
    ['an alias of ctx.api', "const api = ctx.api; await api.object('t').update(id, { a: 1 });", 1],
    ['a destructured alias', "const { api } = ctx; await api.object('t').update(id, { a: 1 });", 1],
    ['a bound handle', "const repo = ctx.api.object('t');\nawait repo.update(id, { a: 1 });", 1],
    ['a body that also upserts', "await ctx.api.object('t').upsert({ a: 1 }); await other.update(id, { a: 1 });", 0],
    ['another object of the body', "const api = ctx.api; await store.update(id, { a: 1 });", 0],
    ['a call spelled in a string', "const s = \"ctx.api.object('t').update(id, { a: 1 })\"; return s;", 0],
    ['a call in a comment', "// ctx.api.object('t').update(id, { a: 1 })\nreturn 1;", 0],
    ['updateById and updateMany', "await ctx.api.object('t').updateById(id, { a: 1 }); await ctx.api.object('t').updateMany({}, { a: 1 });", 0],
    ['an unclosed call', "await ctx.api.object('t').update(id, { a: 1 }", 0],
  ])('receiver: %s', (_label, source, count) => {
    expect(bodyUpdatesWithFieldsAsOptions(source)).toHaveLength(count);
  });
});

describe('the doors', () => {
  it.each(['validate', 'build', 'lint'] as const)('`os %s` reports both bodies at error, and nothing on the right forms', (command) => {
    const run = (source: string) => {
      const stack = { objects: [TASK], actions: [action(source)], hooks: [hook(source)] };
      return splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
    };
    expect(ours(run(WRONG).errors).map((f) => f.path)).toEqual(['actions[0].body.source', 'hooks[0].body.source']);
    for (const source of RIGHT) expect(ours(run(source).errors), source).toEqual([]);
  });

  it.each([
    ['action', (source: string) => action(source), 'actions[0].body.source'],
    ['hook', (source: string) => hook(source), 'hooks[0].body.source'],
    ['object', (source: string) => ({ ...TASK, actions: [action(source)] }), 'objects.pr_task.actions[0].body.source'],
  ] as const)('the %s publish gate, which the draft verdict reads, refuses the call and takes the right forms', (type, item, path) => {
    expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateBodyUpdateOptions');
    const errors = (source: string) =>
      runRuntimeAuthoringRules({ type, item: item(source), context: { objects: type === 'object' ? [] : [TASK] } }).errors;
    expect(errors(WRONG).map((e) => [e.rule, e.path])).toEqual([[BODY_UPDATE_FIELDS_AS_OPTIONS, path]]);
    for (const source of RIGHT) expect(errors(source), source).toEqual([]);
  });

  it('`os explain` has an entry that names both right forms', () => {
    const text = explainRule(BODY_UPDATE_FIELDS_AS_OPTIONS)?.paragraphs.join('\n') ?? '';
    expect(text).toContain("update({ id, status: 'won' })");
    expect(text).toContain("updateById(id, { status: 'won' })");
  });
});
