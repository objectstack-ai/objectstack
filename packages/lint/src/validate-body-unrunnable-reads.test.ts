// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `body-unrunnable-read`: which reads of a body are reported, what each finding
 * tells the author to write, which bodies are left alone, and through which
 * doors the finding reaches an author. Whether each reported form really
 * throws, and each form left alone really runs, is measured in
 * `@objectstack/runtime`'s `sandbox/body-unrunnable-reads.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { SANDBOX_API_READ_METHODS } from './validate-action-body-capabilities.js';
import {
  BODY_UNRUNNABLE_READ,
  UNRUNNABLE_API_CALLS,
  UNRUNNABLE_READ_METHODS,
  validateBodyUnrunnableReads,
} from './validate-body-unrunnable-reads.js';

const TASK = { name: 'pr_task', label: 'Task', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } };
const body = (source: string) => ({ language: 'js', source, capabilities: ['api.read', 'api.write'] });
const action = (source: string) => ({ name: 'pr_sync', label: 'Sync', objectName: 'pr_task', type: 'script', body: body(source) });
const hook = (source: string) => ({ name: 'pr_sweep', object: 'pr_task', events: ['afterInsert'], body: body(source) });
const findings = (source: string) => validateBodyUnrunnableReads({ actions: [action(source)] });
/** The reported calls of a body, as each message spells them. */
const reported = (source: string) => findings(source).map((f) => /^body calls (.+?), but /.exec(f.message)?.[1]);
const repo = (call: string) => `const id = ctx.recordId;\nconst repo = ctx.api.object('pr_task');\nreturn await repo.${call};`;

/** One call of each kind, and the form its hint names. */
const CALLS: ReadonlyArray<readonly [label: string, source: string, form: string]> = [
  ['a read on ctx.api', "return await ctx.api.findOne('pr_task', { where: { name: 'A' } });", "ctx.api.object('NAME').findOne({ where: { … } })"],
  ['a method that is not there', repo('get(id)'), 'findOne({ where: { id } })'],
  ['a findOne by a bare id key', repo('findOne({ id })'), 'findOne({ where: { id } })'],
  ['a field beside where', repo("find({ name: 'A' })"), 'find({ where: { name: … } })'],
  ['a findOne of nothing', repo('findOne()'), 'findOne({ where: { … } })'],
];
/** What the hint of each query says. */
const HINTS: ReadonlyArray<readonly [call: string, says: string]> = [
  ["find({ sort: '-name' })", "Write `orderBy: [{ field: 'FIELD', order: 'asc' }]` in place of `sort`: order is 'asc' or 'desc'."],
  ["find({ select: ['name'] })", "Write `fields: ['FIELD']` in place of `select`."],
  ['find({ skip: 5 })', 'Write `offset: 10` in place of `skip`.'],
  ["find({ status: 'open', id: 'a', limit: 3 })", 'write find({ where: { status: …, id: … } }).'],
  ["find({ where: { id }, status: 'open', sort: 'name' })", 'write find({ where: { …, status: … } }).'],
  // A word another API uses for a key of this one.
  ["find({ filters: { name: 'A' } })", "Write `where: { FIELD: 'VALUE' }` in place of `filters`."],
  ["find({ where: { id }, filters: { name: 'A' } })", 'Move the conditions of `filters` into `where`.'],
  ['find({ take: 5 })', 'Write `limit: 10` in place of `take`. If `take` is a field of the object, put it inside `where` instead.'],
  ['find({ take: 5, limit: 3 })', 'Remove `take`: `limit` is there already.'],
  ['find({ page: 2 })', 'Write `limit: 10, offset: 10` in place of `page`: offset is the number of records to skip, (page - 1) * limit when the first page is 1.'],
  ['find({ page: 2, pageSize: 5 })', 'Write `offset: 10` in place of `page`: offset is the number of records to skip, (page - 1) * limit when the first page is 1. Write `limit: 10` in place of `pageSize`.'],
  ["find({ sortBy: 'name', order: 'desc' })", "Write `orderBy: [{ field: 'FIELD', order: 'asc' }]` in place of `sortBy` and `order`: order is 'asc' or 'desc'."],
  ["find({ include: ['owner'] })", 'Write `expand: { LOOKUP_FIELD: {} }` in place of `include`.'],
  ["find({ columns: ['name'] })", "Write `fields: ['FIELD']` in place of `columns`."],
  // Any other word: both halves, with what this method takes.
  ["find({ foo: 'x' })", 'If `foo` is no field of the object, remove it: find takes where, fields, orderBy, limit, offset, search, searchFields, expand, lockRows.'],
  ["count({ foo: 'x' })", 'If `foo` is no field of the object, remove it: count takes where, search, searchFields.'],
  ["aggregate({ foo: 'x' })", 'remove it: aggregate takes where, groupBy, aggregations, having, timezone, search, searchFields.'],
  // A stray whose value may be empty is moved with the others.
  ["find({ id, foo: 'x' })", 'write find({ where: { id, foo: … } }). If `foo` is no field'],
  ['findOne({ take: 1 })', 'With nothing left that names a record, write findOne({ where: { … } })'],
  ['count({ limit: 10 })', 'Remove limit: count takes no such option.'],
  ["aggregate({ groupBy: ['name'], sort: 'name' })", 'Remove sort: aggregate takes no such option.'],
  ["find({ groupBy: ['name'] })", 'Remove groupBy: find takes no such option. To group and total, call aggregate({'],
  ["findOne('abc')", 'findOne({ where: { id } })'],
  ["find('abc')", 'find({ where: { … } })'],
];
const RIGHT = [
  "return await ctx.api.object('pr_task').findOne({ where: { id: ctx.recordId } });",
  "return await ctx.api.object('pr_task').find({ where: { name: 'A' }, orderBy: [{ field: 'name', order: 'asc' }], fields: ['name'], limit: 5 });",
  "return await ctx.api.object('pr_task').count();",
];
const ours = <T extends { rule?: string }>(all: readonly T[]): T[] => all.filter((f) => f.rule === BODY_UNRUNNABLE_READ);

describe('the finding', () => {
  it.each(CALLS)('%s: an action body and a hook body at error, with the form that works', (_label, source, form) => {
    const all = validateBodyUnrunnableReads({ actions: [action(source)], hooks: [hook(source)] });
    expect(all.map((f) => [f.severity, f.rule, f.where, f.path])).toEqual([
      ['error', BODY_UNRUNNABLE_READ, 'action "pr_sync" › body', 'actions[0].body.source'],
      ['error', BODY_UNRUNNABLE_READ, 'hook "pr_sweep" › body', 'hooks[0].body.source'],
    ]);
    for (const f of all) expect(f.hint).toContain(form);
  });

  it('judges the reads of the sandbox on ctx.api, and names what is not there on the object', () => {
    expect(UNRUNNABLE_API_CALLS).toEqual([...SANDBOX_API_READ_METHODS, 'query', 'insert']);
    for (const method of UNRUNNABLE_API_CALLS) {
      const [finding, ...more] = findings(`await ctx.api.${method}('pr_task', {});`);
      expect(more, method).toEqual([]);
      expect(finding.message, method).toContain(`ctx.api.${method} is not a function`);
      expect(finding.hint, method).toContain("ctx.api.object('NAME').");
    }
    for (const method of UNRUNNABLE_READ_METHODS) {
      expect(findings(repo(`${method}(id)`)).map((f) => f.message), method).toEqual([expect.stringContaining(`${method} is not a function`)]);
    }
  });

  it.each(HINTS)('the hint of %s', (call, form) => {
    const all = findings(repo(call));
    expect(all).toHaveLength(1);
    expect(all[0].hint).toContain(form);
  });

  it('says that a findOne with an empty key selects nothing, as the engine does', () => {
    const why = (call: string) => findings(repo(call))[0].message;
    for (const call of ['findOne({ id: null })', 'findOne({ where: {}, id: undefined })']) expect(why(call), call).toContain('selects no particular record');
    for (const call of ['findOne({ id })', "findOne({ id: null, name: 'A' })"]) expect(why(call), call).toContain("does not recognise option");
  });

  it('no hint names a call the rule refuses', () => {
    const calls = [...CALLS.map(([, source]) => source), ...HINTS.map(([call]) => repo(call)), ...UNRUNNABLE_API_CALLS.map((m) => `ctx.api.${m}('t')`), ...UNRUNNABLE_READ_METHODS.map((m) => repo(`${m}(id)`))];
    for (const source of calls) {
      for (const { hint } of findings(source)) {
        // Each call a hint spells, asked of a real handle.
        for (const [form] of hint.matchAll(/(?<![\w.])(?:find|findOne|count|aggregate)\(\{.*?\}\)/g)) {
          expect(reported(`await ctx.api.object('t').${form};`), form).toEqual([]);
        }
        // Each key a hint gives in place of another, and each it says the method takes.
        for (const [, form] of hint.matchAll(/Write `(.+?)` in place of/g)) expect(reported(repo(`find({ ${form} })`)), form).toEqual([]);
        for (const [, method, keys] of hint.matchAll(/(\w+) takes (where, [\w, ]+)\./g)) {
          expect(reported(repo(`${method}({ ${keys.split(', ').map((key) => `${key}: 1`).join(', ')} })`)), hint).toEqual([]);
        }
      }
    }
  });

  it('gives one finding for each distinct call, in an object\'s inline action too', () => {
    const source = "const t = ctx.api.object('pr_task');\nawait t.get(1);\nawait t.get(2);\nawait t.findOne();\nawait ctx.api.find('pr_task');";
    expect(reported(source)).toEqual(['ctx.api.find(…)', 'ctx.api.object(…).get(…)', 'ctx.api.object(…).findOne()']);
    expect(validateBodyUnrunnableReads({ objects: [{ ...TASK, actions: [action(CALLS[1][1])] }] }).map((f) => f.path)).toEqual([
      'objects[0].actions[0].body.source',
    ]);
  });

  it('leaves the right forms alone, and a stack with nothing to read', () => {
    for (const source of RIGHT) expect(reported(source), source).toEqual([]);
    expect(validateBodyUnrunnableReads({ hooks: [{ ...hook(''), body: { language: 'expression', source: CALLS[0][1] } }, { name: 'h' }] })).toEqual([]);
    expect(validateBodyUnrunnableReads(null as never)).toEqual([]);
  });
});

describe('which queries are read', () => {
  it.each([
    'findOne()', 'findOne({})', 'findOne({ })', 'findOne({ id })', 'findOne({ id: x.id, })', 'findOne({ limit: 1 })', "findOne({ fields: ['name'] })",
    'findOne({ where: {} })', 'findOne({ filter: {} })', 'findOne({ where: { }, limit: 1 })', "findOne({ where: { id }, name: 'A' })",
    'findOne({ lockRows: true })', "findOne('abc')", 'findOne([id])', 'findOne(5)',
    "find({ name: 'A' })", "find({ 'name': 'A' })", 'find({ where: { id }, open: true })', "find({ sort: { name: 'asc' } })", "find({ select: ['name'] })",
    "find({ populate: ['a'] })", "find({ cursor: 'x' })", "find('abc')", "find(['a'])",
    "count({ status: 'open' })", 'count({ limit: 10 })', 'count({ top: 10 })', "count({ fields: ['name'] })", 'count({ lockRows: true })', "count({ tenantId: 'x' })",
    "aggregate({ sort: 'name' })", "aggregate({ groupBy: ['name'], limit: 5 })", "aggregate({ orderBy: [{ field: 'name' }] })",
    "find /* all */ ({ // one\n name: 'A' })", 'findOne({ where: { /* all */ } })', "find({ where: { name: raw.replace(/[)}\\]]/g, '') }, open: true })",
  ])('reported: %s', (call) => {
    expect(reported(repo(call))).toHaveLength(1);
  });

  it.each([
    // Legal queries.
    'find()', 'find({})', 'count()', 'aggregate()', "find({ filter: { name: 'A' } })", "findOne({ filter: { name: 'A' } })", 'find({ top: 5 })',
    'find({ lockRows: true })', 'findOne({ where: { id }, lockRows: true })', 'findOne({ where: { id }, context: {} })', "find({ search: 'A', searchFields: ['name'] })",
    "findOne({ orderBy: [{ field: 'name' }] })", "findOne({ where: {}, orderBy: [{ field: 'name' }] })", "findOne({ where: {}, search: 'A' })", "findOne({ search: 'A' })",
    "aggregate({ where: { id }, groupBy: ['name'], aggregations: [{ function: 'count', alias: 'n' }], having: { n: 1 }, timezone: 'UTC' })",
    // It may run: the value may be empty, or is not known.
    'find({ id })', 'count({ id })', 'find({ name })', 'find({ name: ctx.input.name })', 'find({ where: { id }, name: null })', 'find({ sort })', 'count({ limit: ctx.input.max })',
    'findOne({ where })', 'findOne({ where: { id }, note })', 'findOne({ where: { ...filter } })', 'findOne({ where: where || {} })',
    // A bracket in a regular expression closes nothing.
    ...['find', 'findOne', 'count'].flatMap((m) => [')', ']', '}'].map((c) => `${m}({ where: { name: raw.replace(/\\${c}/g, ''), stage: 'won' } })`)),
    // Not a literal, or one that is not known whole.
    "find({ name: 'A' } && query)", 'findOne({ where: {}.none })',
    'findOne(query)', 'findOne(id)', 'find(id)', 'findOne(...args)', 'findOne({ ...query })', "find({ ...query, name: 'A' })", "find({ [key]: 'A' })",
    'findOne({ id() { return 1; } })', 'find(`${id}`)', "find('')", 'find([])', 'find([id])', 'find(5)', 'findOne(cond ? {} : query)',
    // What a filter names is another question.
    "find({ where: { no_such_field: 'A', sort: 1 } })",
  ])('not reported: %s', (call) => {
    expect(reported(repo(call))).toEqual([]);
  });
});

describe('which receivers are read', () => {
  it.each([
    ['optional chaining', "await ctx.api?.object('t')?.get(1);"],
    ['a computed object name', 'await ctx.api.object(name).findOne({ id });'],
    ['an alias of ctx.api', "const api = ctx.api; await api.findOne('t', { where: { id } });"],
    ['api destructured from ctx', "const { api } = ctx; await api.object('t').findById(id);"],
    ['a renamed context', "var c = ctx; await c.api.object('t').list();"],
    ['a call that is caught', "try { await ctx.api.find('t'); } catch (e) { return null; }"],
    ['a call that is guarded', "if (ctx.api.query) await ctx.api.query('t');"],
    ['inside a callback', "const rows = await Promise.all(ids.map((id) => ctx.api.object('t').findOne({ id })));"],
    ['inside a function of the body', "async function read(id) { return ctx.api.object('t').get(id); } return read(1);"],
    ['the body the build lowers a renamed handler to', "var hook = ctx; await hook.api.count('t');"],
    ['a handle in a loop head', "const t = ctx.api.object('t'); for await (const row of t.list()) { ctx.log.info(row); }"],
    ['a member of that name in a parameter', "const t = ctx.api.object('t'); const f = (a = row.t) => a; await t.get(1);"],
    ['in the default of a parameter', "const t = ctx.api.object('t'); const f = (a = t.get(1)) => a; await f();"],
    // A use of the api or of a handle that adds nothing to it.
    ['behind a test of the api', "if (!ctx.api) return null; await ctx.api.findOne('t');"],
    ['behind a test in a list', "if (ctx.user && ctx.api) await ctx.api.findOne('t');"],
    ['behind a comparison', "const has = typeof ctx.api === 'object' && ctx.api !== null; if (has) await ctx.api.findOne('t');"],
    ['behind a negation, a kind and a short cut', "const off = !ctx.api; const kind = typeof ctx.api; const row = ctx.api && await ctx.api.object('t').get(1);"],
    ['in a condition', "const t = ctx.api.object('t'); return t ? await t.get(1) : null;"],
    ['a context, an api and a handle in lists', "const a = 1, c = ctx; const { input, api } = c, { user } = ctx; const t = api.object('t'); await t.get(input.id);"],
    ['a key of the same name', "const t = ctx.api.object('t'); await t.get(1); return { n: 1, t: 2 };"],
    ['a member of another object', "const out = {}; out.get = 1; out.object = 'x'; ctx.result = out; await ctx.api.object('t').get(1);"],
    ['a call of what every object has', "const t = ctx.api.object('t'); if (Object.prototype.hasOwnProperty.call(ctx.input, 'a')) await t.get(1);"],
    ['a read in a list', "const t = ctx.api.object('t'); const [a] = await Promise.all([t.get(1), t.find()]);"],
    ['beside a parameter of another name', "const t = ctx.api.object('t'); const f = (row) => row.id; await t.get(1);"],
  ])('reported: %s', (_label, source) => {
    expect(reported(source)).toHaveLength(1);
  });

  it.each([
    ['ctx as a parameter', "const read = (ctx) => ctx.api.findOne('t'); return read({ api: mine });"],
    ['ctx as a parameter in a list', "function read(a, ctx) { return ctx.api.object('t').get(a); } return read(1, mine);"],
    ['ctx in a parameter pattern', "const read = ({ ctx }) => ctx.api.object('t').get(1); return read(mine);"],
    ['ctx declared in a block', "{ const ctx = mine; await ctx.api.findOne('t'); }"],
    ['ctx assigned', "ctx = mine; await ctx.api.findOne('t');"],
    ['ctx declared by a pattern', "{ const { ctx } = mine; await ctx.api.findOne('t'); }"],
    ['ctx as a loop variable', "for (const ctx of mine) await ctx.api.findOne('t');"],
    ['ctx as a caught error', "try { go(); } catch (ctx) { ctx.api.findOne('t'); }"],
    ['the handle as a parameter', "const t = ctx.api.object('t'); const read = (t) => t.get(1); return read(new Map());"],
    ['the handle as a lone parameter', "const t = ctx.api.object('t'); return maps.map(t => t.get(1));"],
    ['the handle as the name of a function', "const t = ctx.api.object('t'); { function t() {} Object.assign(t, mine); t.get(1); }"],
    ['the handle as the name of a class', "const t = ctx.api.object('t'); { class t { static get(id) { return id; } } t.get(1); }"],
    ['the handle as a rest parameter', "const t = ctx.api.object('t'); const read = (...t) => t.get(1); read(mine);"],
    ['the handle as a function', "const t = ctx.api.object('t'); { function t() {} t.get = go; t.get(1); }"],
    ['the api as a parameter of a transaction', "const api = ctx.api; await ctx.api.transaction(async (api) => { await api.object('t').get(1); });"],
    ['a handle declared twice', "let t = ctx.api.object('t'); t = new Map(); t.get(1);"],
    ['a Map', "const seen = new Map(); seen.get(1); await ctx.api.object('t').find();"],
    ['a member the body sets itself', "const t = ctx.api.object('t'); t.get = (id) => t.findOne({ where: { id } }); await t.get(1);"],
    ['a member set on a handle in a list', "const t = ctx.api.object('t'); [t.a, ctx.api.findOne] = mine; await ctx.api.findOne('t');"],
    ['a member set in a nested pattern', "[[ctx.api.findOne]] = mine; await ctx.api.findOne('t');"],
    ['a member set by a loop', "for (ctx.api.findOne of mine) await ctx.api.findOne('t');"],
    ['a member set where there is none', "ctx.api.findOne ??= go; await ctx.api.findOne('t');"],
    ['a getter of its own', "ctx.api.__defineGetter__('findOne', go); await ctx.api.findOne('t');"],
    ['a member given to every object', "const t = ctx.api.object('t'); Object.prototype.get = go; await t.get(1);"],
    ['members copied to every object', "const t = ctx.api.object('t'); Object.assign(Object.prototype, mine); await t.get(1);"],
    ['an api put on the context', "Object.assign(ctx, { api: mine }); await ctx.api.findOne('t');"],
    ['an api read into another object', "({ api: box.api } = ctx); box.api['findOne'] = go; await ctx.api.findOne('t');"],
    ['a member set by a loop over a pattern', "for ([ctx.api.findOne] of mine) await ctx.api.findOne('t');"],
    ['a method of its own on the class of a handle', "const t = ctx.api.object('t'); Object.assign(Object.getPrototypeOf(t), mine); await t.get(1);"],
    ['an api that may be another', "const api = ctx.api || mine; api['findOne'] = go; await ctx.api.findOne('t');"],
    ['a handle in a condition', "const t = ctx.api.object('t'); const u = a ? t : mine; u['get'] = go; await t.get(1);"],
    ['a handle under a shorthand key', "const t = ctx.api.object('t'); extend({ t }); await t.get(1);"],
    ['an api the body sets itself', "ctx.api = mine; await ctx.api.findOne('t'); await ctx.api.object('t').get(1);"],
    ['sudo()', "await ctx.api.sudo().object('t').findOne({ id });"],
    ['withRunAs', "await withRunAs(ctx, 'system').object('t').findOne();"],
    ['a handle of sudo()', "const sys = ctx.api.sudo(); await sys.object('t').get(1);"],
    ['the engine of an action handler', "await ctx.engine.find('t', { sort: 'name' }); return ctx.api;"],
    ['another api', "await other.api.findOne('t');"],
    ['an optional call', "await ctx.api.findOne?.('t'); await ctx.api.object('t').get?.(1);"],
    ['a comment', "// ctx.api.findOne('t')\n/* ctx.api.object('t').get(1) */ return 1;"],
    ['a string', "return \"ctx.api.findOne('t')\";"],
    ['a longer name', "await ctx.api.findOneBy('t'); await ctx.api.object('t').getAll();"],
    ['a read of the member', "return typeof ctx.api.findOne;"],
  ])('not reported: %s', (_label, source) => {
    expect(reported(source)).toEqual([]);
  });

  // A name blanked for one scope takes nothing away from a query that spells it.
  it('reads a query whose key is also a parameter', () => {
    expect(reported("const by = (name) => name; await ctx.api.object('t').findOne({ name });")).toEqual(['ctx.api.object(…).findOne({ name })']);
    expect(reported("const by = (where) => where; await ctx.api.object('t').findOne({ where });")).toEqual([]);
  });

  it('answers for a long body in time', () => {
    const source = `const t = ctx.api.object('t');\n${'if (a) { const b = [1, { c: (d) => d + 1 }]; await t.find({ where: { b } }); }\n'.repeat(1500)}await t.get(1);`;
    expect(reported(source)).toEqual(['ctx.api.object(…).get(…)']);
    // One object of many keys, and a long way to what stands behind it.
    const keys = Array.from({ length: 5000 }, (_, i) => `k${i}: ${i}`).join(', ');
    expect(reported(`const t = ctx.api.object('t'); const map = { ${keys} } /* ${' '.repeat(200_000)} */ ;\nawait t.get(1);`)).toEqual(['ctx.api.object(…).get(…)']);
  });
});

describe('the doors', () => {
  it.each(['validate', 'build', 'lint'] as const)('`os %s` reports both bodies at error, and nothing on the right forms', (command) => {
    const run = (source: string) => {
      const stack = { objects: [TASK], actions: [action(source)], hooks: [hook(source)] };
      return splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
    };
    for (const [label, source] of CALLS) {
      expect(ours(run(source).errors).map((f) => f.path), label).toEqual(['actions[0].body.source', 'hooks[0].body.source']);
    }
    for (const source of RIGHT) expect(ours(run(source).errors), source).toEqual([]);
  });

  it.each([
    ['action', (source: string) => action(source), 'actions[0].body.source'],
    ['hook', (source: string) => hook(source), 'hooks[0].body.source'],
    ['object', (source: string) => ({ ...TASK, actions: [action(source)] }), 'objects.pr_task.actions[0].body.source'],
  ] as const)('the %s publish gate, which the draft verdict reads, refuses the call and takes the right forms', (type, item, path) => {
    expect(runtimeAuthoringRulesFor(type).map((r) => r.name)).toContain('validateBodyUnrunnableReads');
    const errors = (source: string) => runRuntimeAuthoringRules({ type, item: item(source), context: { objects: type === 'object' ? [] : [TASK] } }).errors;
    // The body is told of this rule alone: no other rule reports the same call.
    for (const [label, source] of CALLS) expect(errors(source).map((e) => [e.rule, e.path]), label).toEqual([[BODY_UNRUNNABLE_READ, path]]);
    for (const source of RIGHT) expect(errors(source), source).toEqual([]);
  });

  it('`os explain` names what is refused and what to write', () => {
    const text = explainRule(BODY_UNRUNNABLE_READ)?.paragraphs.join('\n') ?? '';
    for (const method of UNRUNNABLE_READ_METHODS) expect(text).toContain(`\`${method}\``);
    for (const form of ['findOne({ where: { id } })', 'orderBy', 'api.read', "find('abc')", 'whose query is a text, a number or a list']) expect(text).toContain(form);
  });
});
