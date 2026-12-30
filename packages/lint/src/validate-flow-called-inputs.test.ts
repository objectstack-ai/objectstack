// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { FLOW_CALLED_INPUT_NOT_FOLLOWED, FLOW_CALLED_INPUT_OBJECT_MISSING, validateFlowCalledInputs } from './validate-flow-called-inputs.js';

const cel = (source: string) => ({ dialect: 'cel', source });
const flow = (name: string, nodes: unknown[], more: Record<string, unknown> = {}) => ({
  name, type: 'autolaunched', nodes: [{ id: 'start', type: 'start' }, ...nodes], edges: [], ...more,
});
const input = (name: string, more: Record<string, unknown> = {}) => ({ variables: [{ name, type: 'text', isInput: true, ...more }] });
const call = (slot: unknown, more: Record<string, unknown> = {}, type = 'subflow') =>
  ({ id: 'call', type, config: { flowName: 'settle', ...(type === 'map' ? { collection: cel('items') } : {}), input: { doc: slot }, ...more } });
const notes = { id: 'n', type: 'create_record', config: { objectName: 'note', fields: { name: cel('doc') } } };
const system = { runAs: 'system' };
const pathsOf = (...flows: unknown[]) => validateFlowCalledInputs({ flows }).map((finding) => finding.path);
const HERE = 'flows[0].nodes[1].config.input.doc';

describe('validateFlowCalledInputs: a called flow says which object a record id it is handed is of', () => {
  it('asks for objectName where a flow that runs as the system shows none', () => {
    const [finding, ...rest] = validateFlowCalledInputs({
      flows: [flow('outer', [call(cel('found.id'))]), flow('settle', [notes], { ...system, ...input('doc') })],
    });
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ severity: 'warning', rule: FLOW_CALLED_INPUT_OBJECT_MISSING, path: HERE, where: 'flow "outer" › node "call"' });
    expect(finding!.hint).toContain("objectName on the input 'doc' of flow 'settle'");
  });

  it('is content with objectName, and with a step that reads the input as a row of an object', () => {
    const outer = flow('outer', [call(cel('found.id'))]);
    expect(pathsOf(outer, flow('settle', [notes], { ...system, ...input('doc', { objectName: 'claim' }) }))).toEqual([]);
    const reads = { id: 'r', type: 'get_record', config: { objectName: 'claim', filter: { id: cel('doc') } } };
    expect(pathsOf(outer, flow('settle', [reads, notes], { ...system, ...input('doc') }))).toEqual([]);
  });

  it('asks where a flow the called one calls runs as the system, and not where none does', () => {
    const outer = flow('outer', [call(cel('found.id'))]);
    const between = flow('settle', [{ id: 'c', type: 'subflow', config: { flowName: 'last' } }], input('doc'));
    expect(pathsOf(outer, between, flow('last', [], system))).toEqual([HERE]);
    expect(pathsOf(outer, between, flow('last', []))).toEqual([]);
    expect(pathsOf(outer, between, flow('last', [{ id: 'c', type: 'subflow', config: { flowName: 'settle' } }])), 'flows that call each other').toEqual([]);
  });

  it('asks where the called flow computes the id of a row from the input', () => {
    const outer = flow('outer', [call(cel('found.ref'))]);
    const computes = (source: string) =>
      flow('settle', [{ id: 'r', type: 'update_record', config: { objectName: 'claim', filter: { id: cel(source) } } }], { ...system, ...input('doc') });
    expect(pathsOf(outer, computes('"c-" + doc'))).toEqual([HERE]);
    expect(pathsOf(outer, computes('"c-" + vars.doc'))).toEqual([HERE]);
    expect(pathsOf(outer, computes('"doc" + other.doc'))).toEqual([]);
    const filters = [{ id: { $in: [cel('"c-" + doc')] } }, { $or: [{ id: cel('"c-" + doc') }] }];
    for (const filter of filters) {
      const settle = flow('settle', [{ id: 'r', type: 'update_record', config: { objectName: 'claim', filter } }], { ...system, ...input('doc') });
      expect(pathsOf(outer, settle)).toEqual([HERE]);
    }
  });

  it('asks where the called flow computes it in an assignment, and not where the assignment names the input as it is', () => {
    const settle = (kept: string, id: string) => flow('settle', [
      { id: 's', type: 'assignment', config: { assignments: { kept: cel(kept) } } },
      { id: 'r', type: 'update_record', config: { objectName: 'claim', filter: { id: cel(id) } } },
    ], { ...system, ...input('doc') });
    for (const slot of [cel('found.ref'), cel('found.id')]) {
      const outer = flow('outer', [call(slot)]);
      expect(pathsOf(outer, settle('"c-" + doc', 'kept'))).toEqual([HERE]);
      expect(pathsOf(outer, settle('"c-" + doc', 'kept + "x"'))).toEqual([HERE]);
      expect(pathsOf(outer, settle('doc', 'kept'))).toEqual([]);
    }
    expect(pathsOf(flow('outer', [call(cel('found.ref'))]), settle('"c-" + doc', 'other'))).toEqual([]);
  });

  it.each<[string, Array<[string, string]>, string, boolean]>([
    ['text of a variable that is the input', [['x', 'doc']], 'string(x)', true],
    ['a variable made of one that is the input', [['x', 'doc'], ['y', 'x + ""']], 'y', true],
    ['a variable set from one made of the input', [['x', 'string(doc)'], ['y', 'x']], 'y', true],
    ['the same, the steps written the other way round', [['y', 'x'], ['x', 'string(doc)']], 'y', true],
    ['a name of several parts', [['kept.by', 'doc + ""']], 'kept.by', true],
    ['by keys', [['x', 'vars["doc"] + ""']], "vars['x']", true],
    ['a member of the input', [['x', 'doc.of']], 'string(x)', true],
    ['the input as it is, twice', [['x', 'doc'], ['y', 'x']], 'y', false],
    ['another variable', [['x', 'string(doc)']], 'string(z.x) + z["doc"] + "doc"', false],
  ])('asks where an id is computed from the input: %s', (_how, set, id, asks) => {
    const steps = set.map(([to, from], at) => ({ id: `s${at}`, type: 'assignment', config: { assignments: { [to]: cel(from) } } }));
    const last = { id: 'r', type: 'update_record', config: { objectName: 'claim', filter: { id: cel(id) } } };
    expect(pathsOf(flow('outer', [call(cel('found.ref'))]), flow('settle', [...steps, last], { ...system, ...input('doc') }))).toEqual(asks ? [HERE] : []);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ['a range', { id: { $gte: cel('doc'), $lte: cel('doc') } }, true],
    ['a pair', { id: { $between: [cel('doc'), cel('doc')] } }, true],
    ['a turned one', { $not: { id: { $ne: cel('doc') } } }, true],
    ['computed inside `$or`', { $or: [{ id: { $in: [cel('string(doc)')] } }] }, true],
    ['every row but it', { id: { $ne: cel('doc') } }, false],
    ['the id of another object', { owner: { id: cel('string(doc)') } }, false],
    ['a member, read as it is', { id: cel('doc.ref') }, false],
  ])('asks where a filter finds the row by the input in another way: %s', (_how, filter, asks) => {
    const step = { id: 'r', type: 'delete_record', config: { objectName: 'claim', filter } };
    expect(pathsOf(flow('outer', [call(cel('found.ref'))]), flow('settle', [step], { ...system, ...input('doc') }))).toEqual(asks ? [HERE] : []);
  });

  it('asks where a screen computes the row it edits', () => {
    const settle = flow('settle', [{ id: 'r', type: 'screen', config: { objectName: 'claim', recordId: cel('string(doc)') } }], { ...system, ...input('doc') });
    expect(pathsOf(flow('outer', [call(cel('found.ref'))]), settle)).toEqual([HERE]);
  });

  it('asks of a step nested as deep as a flow goes', () => {
    const nested = (depth: number, last: unknown): unknown => (depth === 0 ? last : { id: `l${depth}`, type: 'loop', config: { collection: cel('n'), iteratorVariable: `i${depth}`, body: { nodes: [nested(depth - 1, last)], edges: [] } } });
    const settle = flow('settle', [], { ...system, ...input('doc') });
    for (const depth of [1, 17, 40]) expect(pathsOf(flow('outer', [nested(depth, call(cel('found.id')))]), settle), `${depth}`).toHaveLength(1);
  });

  it('asks where an id is computed from an item of a list in the input', () => {
    const settle = (id: string) => flow('settle', [{ id: 'l', type: 'loop', config: { collection: cel('doc'), iteratorVariable: 'd', body: { edges: [], nodes: [
      { id: 'r', type: 'update_record', config: { objectName: 'claim', filter: { id: cel(id) } } }] } } }], { ...system, ...input('doc') });
    const outer = flow('outer', [call(cel('found.refs'))]);
    expect(pathsOf(outer, settle('string(d)'))).toEqual([HERE]);
    expect(pathsOf(outer, settle('d'))).toEqual([]);
  });

  it('says where the called flow reads an input at more places than are followed', () => {
    const up = { id: 'l', type: 'loop', config: { collection: cel('n'), iteratorVariable: 'i', body: { nodes: [{ id: 's', type: 'assignment', config: { assignments: { doc: cel('doc.parent') } } }], edges: [] } } };
    const read = { id: 'r', type: 'update_record', config: { objectName: 'claim', filter: { id: cel('doc.ref') } } };
    const outer = flow('outer', [call(cel('found'))]);
    const [finding, ...rest] = validateFlowCalledInputs({ flows: [outer, flow('settle', [up, read], { ...system, ...input('doc') })] });
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ severity: 'warning', rule: FLOW_CALLED_INPUT_NOT_FOLLOWED, path: HERE });
    expect(pathsOf(outer, flow('settle', [up, read], input('doc')))).toEqual([]);
    const nested = (depth: number): unknown => (depth === 0 ? read : { id: `l${depth}`, type: 'loop', config: { collection: cel('n'), iteratorVariable: `i${depth}`, body: { nodes: [nested(depth - 1)], edges: [] } } });
    expect(pathsOf(outer, flow('settle', [nested(32)], { ...system, ...input('doc') }))).toEqual([]);
    expect(pathsOf(outer, flow('settle', [nested(33)], { ...system, ...input('doc') }))).toEqual([HERE]);
    expect(pathsOf(outer, flow('settle', [nested(33)], input('doc'))), 'what it nests may run as the system').toEqual([HERE]);
  });

  it('does not ask for the id of an item by its place in the list, where the step names the object', () => {
    const settle = flow('settle', [notes], { ...system, ...input('doc') });
    const outer = (source: string, more: Record<string, unknown> = {}) => flow('outer', [call(cel(source), { itemObject: 'claim', indexVariable: 'i', ...more }, 'map')]);
    for (const source of ['items[i].id', 'items[0].id', 'vars["item"].id']) expect(pathsOf(outer(source), settle), source).toEqual([]);
    expect(pathsOf(outer('order.lines[i].id', { collection: cel('order.lines') }), settle)).toEqual([]);
    for (const source of ['others[i].id', 'items[i].of.id', 'items.id']) expect(pathsOf(outer(source), settle), source).toEqual([HERE]);
    expect(pathsOf(outer('items[i].id', { itemObject: undefined }), settle)).toEqual([HERE]);
  });

  it('asks of a map step inside a region, and not for the id of an item whose object the step names', () => {
    const settle = flow('settle', [notes], { ...system, ...input('doc') });
    const loop = { id: 'l', type: 'loop', config: { collection: cel('lists'), iteratorVariable: 'items', body: { nodes: [call(cel('item.id'), {}, 'map')], edges: [] } } };
    expect(pathsOf(flow('outer', [loop]), settle)).toEqual(['flows[0].nodes[1].config.body.nodes[0].config.input.doc']);
    expect(pathsOf(flow('outer', [call(cel('item.id'), { itemObject: 'claim' }, 'map')]), settle)).toEqual([]);
    expect(pathsOf(flow('outer', [call(cel('row.id'), { itemObject: 'claim', iteratorVariable: 'row' }, 'map')]), settle)).toEqual([]);
  });

  it.each([
    ['the id of the user or of the run\'s own record', [cel('current_user.id'), cel('record.id'), cel('previous.id')]],
    ['a value that is no record\'s id', [cel('found.name'), cel('id'), 'fixed', cel('found.id + "x"')]],
  ])('does not ask for %s', (_what, slots) => {
    const settle = flow('settle', [notes], { ...system, ...input('doc') });
    for (const slot of slots) expect(pathsOf(flow('outer', [call(slot)]), settle)).toEqual([]);
  });

  it('leaves a flow this stack does not define, and a broken one, alone', () => {
    expect(pathsOf(flow('outer', [call(cel('found.id'))]))).toEqual([]);
    expect(validateFlowCalledInputs({})).toEqual([]);
    expect(validateFlowCalledInputs({ flows: [null, { nodes: [null, { type: 'map' }] }] } as never)).toEqual([]);
  });
});
