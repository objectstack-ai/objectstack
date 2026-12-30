// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `body-delete-options-invalid`: which `ctx.api` `delete` calls of a body can
 * never delete, and through which doors the finding reaches an author. Whether
 * each reported shape really never deletes, and each shape left alone can, is
 * measured in `@objectstack/runtime`'s
 * `sandbox/body-delete-options-invalid.integration.test.ts`. How a bare name is
 * read is the sibling's, pinned in `validate-body-update-options.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { BODY_DELETE_OPTIONS_INVALID, bodyDeletesThatNeverDelete, validateBodyDeleteOptions } from './validate-body-delete-options.js';

const TASK = { name: 'pr_task', label: 'Task', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
const body = (source: string) => ({ language: 'js', source, capabilities: ['api.write'] });
const action = (source: string) => ({ name: 'pr_drop', label: 'Drop', objectName: 'pr_task', type: 'script', body: body(source) });
const hook = (source: string) => ({ name: 'pr_sweep', object: 'pr_task', events: ['afterInsert'], body: body(source) });

/** The card's three calls. */
const WRONG = [
  "await ctx.api.object('pr_task').delete(ctx.recordId);",
  "await ctx.api.object('pr_task').delete(ctx.recordId, { reason: 'x' });",
  "const id = ctx.recordId; await ctx.api.object('pr_task').delete({ id });",
];
const RIGHT = [
  "await ctx.api.object('pr_task').delete({ where: { id: ctx.recordId } });",
  "await ctx.api.object('pr_task').delete({ where: { id: { $in: ctx.input.ids } }, multi: true });",
  "await ctx.api.object('pr_task').delete({ where: { name: 'late' }, multi: true });",
];
const ours = <T extends { rule?: string }>(findings: readonly T[]): T[] => findings.filter((f) => f.rule === BODY_DELETE_OPTIONS_INVALID);

describe('the finding', () => {
  it('reports an action body and a hook body at error, naming the refusal and both right forms', () => {
    for (const source of WRONG) {
      const findings = validateBodyDeleteOptions({ actions: [action(source)], hooks: [hook(source)] });
      expect(findings.map((f) => [f.severity, f.rule, f.where, f.path]), source).toEqual([
        ['error', BODY_DELETE_OPTIONS_INVALID, 'action "pr_drop" › body', 'actions[0].body.source'],
        ['error', BODY_DELETE_OPTIONS_INVALID, 'hook "pr_sweep" › body', 'hooks[0].body.source'],
      ]);
      for (const f of findings) {
        expect(f.hint).toContain('delete({ where: { id } })');
        expect(f.hint).toContain('delete({ where: { id: { $in: ids } }, multi: true })');
        expect(f.message + f.hint).not.toContain('deleteById'); // the sandbox runs no such method
      }
    }
  });

  it('reads an inline action of an object, and gives one finding per distinct call', () => {
    expect(validateBodyDeleteOptions({ objects: [{ ...TASK, actions: [action(WRONG[0])] }] }).map((f) => f.path)).toEqual([
      'objects[0].actions[0].body.source',
    ]);
    expect(validateBodyDeleteOptions({ actions: [action([WRONG[0], WRONG[0], WRONG[2]].join('\n'))] })).toHaveLength(2);
  });

  it('leaves the right forms alone, and a stack with nothing to read', () => {
    for (const source of RIGHT) expect(validateBodyDeleteOptions({ actions: [action(source)], hooks: [hook(source)] }), source).toEqual([]);
    expect(validateBodyDeleteOptions({ hooks: [{ ...hook(''), body: { language: 'expression', source: WRONG[0] } }, { name: 'h' }] })).toEqual([]);
    expect(validateBodyDeleteOptions(null as never)).toEqual([]);
  });
});

/** The calls reported for `delete(ARGS)` on the direct receiver, after `before`. */
const calls = (args: string, before = '') =>
  bodyDeletesThatNeverDelete(`${before}\nawait ctx.api.object('pr_task').delete(${args});`).map((c) => c.call);

describe('which calls are reported', () => {
  it.each([
    ['an unbound id', 'id', 'delete(id)'],
    ['an id path', 'ctx.record?.id', 'delete(id)'],
    ['a snake_case id', 'row.leave_id', 'delete(id)'],
    ['an id fallback', 'ctx.recordId || ctx.record.id', 'delete(id)'],
    ['an id literal', "'rec_1'", 'delete(id)'],
    ['an id template', '`rec_${n}`', 'delete(id)'],
    ['a number', '5', 'delete(id)'],
    ['an id, whatever follows it', 'id, { where: { id }, multi: true }', 'delete(id)'],
    ['a list', '[a, b]', 'delete([…])'],
    ['a list with a spread', '[...ids]', 'delete([…])'],
    ['nothing', '', 'delete()'],
    ['a comment', '/* the id */', 'delete()'],
    ['an empty bag', '{}', 'delete({})'],
    ['the id as an option', '{ id }', 'delete({ id })'],
    ['the same, spelled out and quoted', "{ 'id': ctx.recordId, }", 'delete({ id })'],
    ['fields that may be null', '{ name, owner: ctx.user.id }', 'delete({ name, owner })'],
    ['an option that names no record', '{ timezone: tz }', 'delete({ timezone })'],
    ['a value that is never null, beside `where`', "{ where: { id }, reason: 'x' }", 'delete({ where, reason })'],
    ['a value that is never null, beside `multi`', "{ multi: true, status: 'x' }", 'delete({ multi, status })'],
    ['a filter with no id', '{ where: { status } }', 'delete({ where })'],
  ])('%s', (_label, args, call) => {
    expect(calls(args)).toEqual([call]);
  });

  it.each([
    ['the id in `where`', '{ where: { id } }'],
    ['the `filter` alias', '{ filter: { id } }'],
    ['every option beside `where`', '{ where: { id }, multi: false, permanent, expect, transaction: tx }'],
    ['a stray key that may be null', '{ where: { id }, note }'],
    ['the id beside `multi`, which the engine refuses when it runs', '{ id, multi: true }'],
    ['every row in scope', '{ multi: true }'],
    ['a filter with no id, beside `multi`', '{ where: { status }, multi }'],
    ['a filter with more keys beside the id', '{ where: { id, status } }'],
    ['a filter in a variable', '{ where }'],
    ['a filter with a spread', '{ where: { ...scope } }'],
    ['a filter as a list of conditions', "{ where: [['id', '=', id]] }"],
    ['two filters', '{ where: maybe, filter: { status } }'],
    ['options in a variable', 'opts'],
    ['a spread argument', '...args'],
    ['a spread', '{ ...opts }'],
    ['a computed key', '{ [key]: 1 }'],
    ['a method', '{ where() {} }'],
    ['an accessor', '{ get where() { return { id }; } }'],
    ['an expression over a literal', '{ id }.options'],
    ['an expression over a list', '[a, b].find(pick)'],
    ['a fallback to options', 'id || { where: { id: 1 } }'],
    ['a name that only ends like an id', 'paid'],
    ...[')', ']', '}'].map((c): [string, string] => [`a regular expression that holds a ${c}`, `{ where: { code: raw.replace(/\\${c}/g, ''), id: 'rec_1' } }`]),
  ])('is silent on %s', (_label, args) => {
    expect(calls(args)).toEqual([]);
  });

  it.each([
    ['bound to options', 'const byId = { where: { id: ctx.recordId } };', 'byId'],
    ['reassigned to options', 'let rowId = ctx.recordId; rowId = { where: { id: rowId } };', 'rowId'],
    ['a loop variable, which the reading does not follow', 'for (const id of ctx.input.ids)', 'id'],
  ])('is silent on a bare name: %s', (_label, before, args) => {
    expect(calls(args, before)).toEqual([]);
  });

  // A path is an id by its last name, unless the body puts something else in a member of that name.
  it.each([
    ['a key bound to options', 'const filters = { byId: { where: { id: ctx.recordId } } };'],
    ['a shorthand of a name bound to options', 'const byId = { where: { id: ctx.recordId } }; const filters = { byId };'],
    ['a member assigned options', 'const filters = {}; filters.byId = { where: { id: ctx.recordId } };'],
    ['a member assigned by default', 'filters.byId ??= { where: { id: ctx.recordId } };'],
    ['a member of a pattern', '[filters.byId] = ctx.input.filters;'],
    ['a member set from another that holds options', 'const a = { rowId: { where: {} } }; filters.byId = a.rowId;'],
    ['a member set twice', 'filters.byId = ctx.recordId; filters.byId = pick();'],
    ['a method', 'const filters = { byId() {} };'],
    ['an accessor', 'const filters = { get byId() { return { where: { id: ctx.recordId } }; } };'],
  ])('is silent on a path: %s', (_label, before) => {
    expect(calls('filters.byId', before)).toEqual([]);
    // Asked again through a name bound to the path, and in the other order.
    expect(calls('rowId', `${before} const rowId = filters.byId;`)).toEqual([]);
    expect(calls('filters.byId', `${before} const rowId = filters.byId; await ctx.api.object('t').delete(rowId);`)).toEqual([]);
  });

  it.each([
    ['set by nobody', ''],
    ['set to an id', 'const row = { leave_id: ctx.recordId }; row.leave_id = ctx.input.leave_id;'],
    ['set to itself elsewhere', "log({ leave_id: row.leave_id });"],
    ['set to a name bound to it', 'const leaveId = row.leave_id; log({ leave_id: leaveId });'],
    ['set by shorthand to a name bound to it', 'const leave_id = row.leave_id; log({ leave_id });'],
    ['taken out by a pattern', 'const { leave_id } = ctx.input;'],
    ['read and compared', 'if (row.leave_id === ctx.input.leave_id) { log([row.leave_id]); }'],
  ])('reports a path: %s', (_label, before) => {
    expect(calls('row.leave_id', before)).toEqual(['delete(id)']);
  });

  it('reports a name bound to a path the body writes back under the same name', () => {
    expect(calls('leaveId', 'const leaveId = row.leaveId; log({ leaveId });')).toEqual(['delete(id)']);
  });

  it('takes a member named id as an id, whatever a filter puts under that key', () => {
    expect(calls('row.id', "const rows = await ctx.api.object('t').find({ where: { id: { $in: ids } } });")).toEqual(['delete(id)']);
  });

  // The receiver is the capability rule's reading, shared with the sibling rule.
  it.each([
    ['optional chaining', "await ctx.api?.object('t')?.delete(id);", 1],
    ['an alias of ctx.api', "const api = ctx.api; await api.object('t').delete(id);", 1],
    ['a bound handle', "const repo = ctx.api.object('t');\nawait repo.delete(id);", 1],
    ['another object of the body', "const api = ctx.api; const seen = new Map(); seen.delete(id);", 0],
    ['a body that also deletes elsewhere', "await ctx.api.object('t').delete({ where: { id } }); seen.delete(id);", 0],
    ['a body that also upserts', "await ctx.api.object('t').upsert({ a: 1 }); seen.delete(id);", 0],
    ['the delete operator', 'const api = ctx.api; delete row.id; delete (row.id);', 0],
    ['a call in a string or a comment', "// ctx.api.object('t').delete(id)\nreturn \"ctx.api.object('t').delete(id)\";", 0],
    ['deleteById and deleteMany', "await ctx.api.object('t').deleteById(id); await ctx.api.object('t').deleteMany([id]);", 0],
    ['an unclosed call', "await ctx.api.object('t').delete(id", 0],
  ])('receiver: %s', (_label, source, count) => {
    expect(bodyDeletesThatNeverDelete(source)).toHaveLength(count);
  });
});

describe('the doors', () => {
  it.each(['validate', 'build', 'lint'] as const)('`os %s` reports both bodies at error, and nothing on the right forms', (command) => {
    const run = (source: string) => {
      const stack = { objects: [TASK], actions: [action(source)], hooks: [hook(source)] };
      return splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
    };
    for (const source of WRONG) {
      expect(ours(run(source).errors).map((f) => f.path), source).toEqual(['actions[0].body.source', 'hooks[0].body.source']);
    }
    for (const source of RIGHT) expect(ours(run(source).errors), source).toEqual([]);
  });

  it.each([
    ['action', (source: string) => action(source), 'actions[0].body.source'],
    ['hook', (source: string) => hook(source), 'hooks[0].body.source'],
    ['object', (source: string) => ({ ...TASK, actions: [action(source)] }), 'objects.pr_task.actions[0].body.source'],
  ] as const)('the %s publish gate, which the draft verdict reads, refuses the call and takes the right forms', (type, item, path) => {
    expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateBodyDeleteOptions');
    const errors = (source: string) =>
      ours(runRuntimeAuthoringRules({ type, item: item(source), context: { objects: type === 'object' ? [] : [TASK] } }).errors);
    for (const source of WRONG) expect(errors(source).map((e) => e.path), source).toEqual([path]);
    for (const source of RIGHT) expect(errors(source), source).toEqual([]);
  });

  it('`os explain` has an entry that names both right forms, and no method the sandbox lacks', () => {
    const text = explainRule(BODY_DELETE_OPTIONS_INVALID)?.paragraphs.join('\n') ?? '';
    expect(text).toContain('delete({ where: { id } })');
    expect(text).toContain('delete({ where: { id: { $in: ids } }, multi: true })');
    expect(text).not.toContain('deleteById');
  });
});
