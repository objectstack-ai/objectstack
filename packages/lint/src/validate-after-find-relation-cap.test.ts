// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `hook-after-find-relation-cap`: which hook, on which object, behind which
 * relation is reported. What the engine does there is measured in
 * `@objectstack/dogfood`'s `after-find-hook-relation-filter-46992.dogfood.test.ts`
 * and in `@objectstack/objectql`'s `engine-nested-relation-lowering.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { AUTHORING_COMMANDS, runAuthoringRules, splitBySeverity } from './authoring-rules.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { HOOK_AFTER_FIND_RELATION_CAP, validateAfterFindRelationCap } from './validate-after-find-relation-cap.js';

type Rec = Record<string, unknown>;

const object = (name: string, fields: Rec = {}, extra: Rec = {}) => ({
  name, label: name, systemFields: false, fields: { title: { type: 'text' }, ...fields }, ...extra,
});
const lookup = (reference: string, extra: Rec = {}) => ({ type: 'lookup', reference, ...extra });
const hook = (extra: Rec = {}) => ({
  name: 'order_margin', object: 'so_order', events: ['afterFind'], body: { language: 'js', source: '' }, ...extra,
});
const ORDER = object('so_order');
const LINE = object('so_line', { order: { type: 'master_detail', reference: 'so_order' } });

const findings = (stack: Rec) => validateAfterFindRelationCap(stack);
/** Is the one hook reported, with the line pointing at the order? */
const reported = (extra: Rec, objects: unknown = [ORDER, LINE]): boolean => findings({ objects, hooks: [hook(extra)] }).length > 0;
/** Is the hook on the order reported, with this field on the line? */
const reportedThrough = (field: Rec, line: Rec = {}, order: Rec = {}): boolean =>
  reported({}, [{ ...ORDER, ...order }, object('so_line', { order: field }, line)]);

describe('hook-after-find-relation-cap', () => {
  it('names the hook, the object, the relation, the limit and the way out', () => {
    expect(findings({ objects: [ORDER, LINE], hooks: [hook()] })).toEqual([{
      severity: 'warning', rule: HOOK_AFTER_FIND_RELATION_CAP, where: 'hook "order_margin"', path: 'hooks[0]',
      message: expect.stringMatching(/`afterFind` of `so_order` and has no `condition`, and `so_line\.order` points at .* `INVALID_FILTER` .* 1,000 `so_order` records/),
      hint: expect.stringMatching(/P`!has\(record\.ast\.fields\) \|\| 'FIELD' in record\.ast\.fields`.* Give no such condition to a hook that hides records or values: it has to run on every read\. /),
    }]);
  });

  describe('the hook', () => {
    it.each<[string, Rec]>([
      ['on afterFind beside another event', { events: ['beforeFind', 'afterFind'] }],
      ['the caller does not wait for', { async: true, onError: 'log' }],
      ['written as a handler', { body: undefined, handler: 'order_margin' }],
      ['on several objects', { object: ['so_other', 'so_order'] }],
      ['on every object', { object: '*' }],
      ['on every object, in a list', { object: ['*'] }],
      ['whose condition is the literal true', { condition: 'true' }],
      ['whose condition is the literal true, as an expression', { condition: { dialect: 'cel', source: ' (true) ' } }],
      ['whose condition is blank, which is no gate', { condition: { dialect: 'cel', source: '  ' } }],
    ])('is reported: one %s', (_what, extra) => { expect(reported(extra)).toBe(true); });

    it.each<[string, Rec]>([
      ['on another event', { events: ['beforeFind', 'afterUpdate'] }],
      ['with no events', { events: undefined }],
      ['with nothing to run, which is never bound', { body: undefined }],
      ['on another object', { object: 'so_other' }],
      ['that runs where its field is asked for', { condition: { dialect: 'cel', source: "!has(record.ast.fields) || 'margin' in record.ast.fields" } }],
      ['that never runs', { condition: 'false' }],
      ['whose condition may hold on every read', { condition: 'has(record.ast.object)' }],
      ['whose condition does not parse, another rule’s finding', { condition: 'true &&' }],
      ['whose condition is no CEL', { condition: { dialect: 'other', source: 'true' } }],
    ])('is left alone: one %s', (_what, extra) => { expect(reported(extra)).toBe(false); });

    it('points at the condition where there is one, and says what is wrong with it', () => {
      const [finding] = findings({ objects: [ORDER, LINE], hooks: [hook({ condition: 'true' })] });
      expect(finding).toMatchObject({ path: 'hooks[0].condition', message: expect.stringContaining('has a `condition` that holds on every read') });
    });
  });

  describe('the relation', () => {
    it.each(['lookup', 'master_detail', 'tree'])('counts: a single-valued %s', (type) => {
      expect(reportedThrough({ type, reference: 'so_order' })).toBe(true);
    });

    it('counts: a user field, whose object the type names', () => {
      const stack = (field: Rec) => ({ objects: [object('so_line', { agent: field })], hooks: [hook({ object: 'sys_user' })] });
      expect(findings(stack({ type: 'user' }))[0]?.message).toContain('`so_line.agent` points at `sys_user`');
      expect(findings(stack({ type: 'user', multiple: true }))).toEqual([]);
    });

    it('counts: a field of the object itself', () => {
      expect(reported({}, [object('so_order', { copied_from: lookup('so_order') })])).toBe(true);
    });

    it('counts: a column the platform adds, named only where no declared field points there', () => {
      const line = { ...LINE, systemFields: undefined };
      const on = (objects: unknown[]) => findings({ objects, hooks: [hook({ object: 'sys_user' })] })[0]?.message;
      expect(on([ORDER, line])).toMatch(/`so_line\.(created_by|updated_by|owner_id)` points at `sys_user`/);
      expect(on([ORDER, line, object('so_visit', { visitor: lookup('sys_user') })])).toContain('`so_visit.visitor` points at');
      expect(on([ORDER, LINE])).toBeUndefined();
    });

    it('counts: a field an extension adds, to an object of the app or of another package', () => {
      const adds = (extend: string, field: Rec) => ({ extend, fields: { order: field } });
      const run = (...objectExtensions: Rec[]) => findings({ objects: [ORDER, object('so_line')], objectExtensions, hooks: [hook()] })[0]?.message;
      expect(run(adds('so_line', lookup('so_order')))).toContain('`so_line.order`');
      expect(run(adds('crm_task', lookup('so_order')))).toContain('`crm_task.order`');
      expect(run(adds('crm_task', lookup('so_order', { multiple: true })))).toBeUndefined();
    });

    it.each<[string, Rec, Rec, Rec]>([
      ['a field that holds several records', lookup('so_order', { multiple: true }), {}, {}],
      ['a field that is no relation', { type: 'text', reference: 'so_order' }, {}, {}],
      ['a relation to another object', lookup('so_other'), {}, {}],
      ['a federated object that points', lookup('so_order'), { external: { remoteName: 'l' } }, {}],
      ['a federated object that is pointed at', lookup('so_order'), {}, { external: { remoteName: 'o' } }],
      ['two objects on different datasources', lookup('so_order'), { datasource: 'warehouse' }, {}],
    ])('does not count: %s', (_what, field, line, order) => { expect(reportedThrough(field, line, order)).toBe(false); });

    it('counts between two objects of one datasource, the default one spelled out or not', () => {
      expect(reportedThrough(lookup('so_order'), { datasource: 'warehouse' }, { datasource: 'warehouse' })).toBe(true);
      expect(reportedThrough(lookup('so_order'), { datasource: 'default' })).toBe(true);
    });

    it('does not count a field two packages define at one priority, where the stack does not say which is served', () => {
      const body = (id: string, field: Rec) => ({ manifest: { id, objectExtensions: [{ extend: 'so_line', fields: { order: field } }] } });
      const run = (second: Rec) => findings({
        objects: [ORDER, object('so_line')], packages: [body('a', { type: 'text' }), body('b', second)], hooks: [hook()],
      });
      expect(run(lookup('so_order'))).toEqual([]);
    });

    it('nothing to report: an object nothing points at, a stack with no hooks, no objects, or neither', () => {
      expect(reported({}, [ORDER])).toBe(false);
      expect(reported({}, null)).toBe(false);
      expect(findings({ objects: [ORDER, LINE] })).toEqual([]);
      expect(findings({})).toEqual([]);
    });
  });

  it('reports a hook once for all its objects: three by name, the rest by number', () => {
    const names = ['a', 'b', 'c', 'd', 'e'].map((n) => `so_${n}`);
    const objects = [...names.map((n) => object(n)), object('so_line', Object.fromEntries(names.map((n) => [n, lookup(n)])))];
    const found = (...of: string[]) => findings({ objects, hooks: [hook({ object: of })] });
    expect(found('so_a', 'so_b')).toHaveLength(1);
    expect(found('so_a')[0].message).not.toContain('The same holds');
    expect(found('so_a', 'so_b')[0].message).toMatch(/The same holds for `so_b`\.$/);
    expect(found('*')).toHaveLength(1);
    expect(found('*')[0].message).toMatch(/The same holds for `so_b`, `so_c` and 2 more\.$/);
  });

  it('every command prints it as an advisory', () => {
    const stack = { objects: [ORDER, LINE], hooks: [hook()] };
    for (const command of AUTHORING_COMMANDS) {
      const { errors, advisories } = splitBySeverity(runAuthoringRules(command, { normalized: stack, parsed: stack }));
      expect(advisories.map((f) => f.rule), command).toContain(HOOK_AFTER_FIND_RELATION_CAP);
      expect(errors.map((f) => f.rule), command).not.toContain(HOOK_AFTER_FIND_RELATION_CAP);
    }
  });

  it('the publish door says it on the write of the hook, and refuses nothing for it', () => {
    const write = (item: Rec, objects: unknown[]) => runRuntimeAuthoringRules({ type: 'hook', item, context: { objects } });
    const ours = (f: { rule: string }) => f.rule === HOOK_AFTER_FIND_RELATION_CAP;
    const said = write(hook(), [ORDER, LINE]);
    expect(said.advisories.filter(ours)).toHaveLength(1);
    expect(said.errors.filter(ours)).toEqual([]);
    expect(write(hook(), [ORDER]).advisories.filter(ours)).toEqual([]);
    expect(write(hook({ condition: "has(record.ast.fields) && 'margin' in record.ast.fields" }), [ORDER, LINE]).advisories.filter(ours)).toEqual([]);
  });

  it('has an explanation', () => {
    expect(explainRule(HOOK_AFTER_FIND_RELATION_CAP)?.paragraphs.join('\n')).toContain('INVALID_FILTER / 400');
  });
});
