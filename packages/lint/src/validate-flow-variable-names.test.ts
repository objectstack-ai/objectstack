// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import {
  FLOW_VARIABLE_NAME_UNREADABLE,
  flowVariableNameSites,
  validateFlowVariableNames,
} from './validate-flow-variable-names.js';

const flowWith = (nodes: unknown[], variables: unknown[] = []) => ({
  name: 'pay', label: 'Pay', type: 'autolaunched', variables,
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes], edges: [],
});
const node = (type: string, config: unknown) => ({ id: 'n', type, label: 'N', config });
const judge = (flow: unknown) => validateFlowVariableNames({ flows: [flow] });

/** Each place a flow names a variable: a flow that puts `name` there, and the path of it. */
const POSITIONS: ReadonlyArray<readonly [string, (name: string) => unknown, (name: string) => string]> = [
  ['a declared variable', (name) => flowWith([], [{ name, type: 'number' }]), () => 'variables.0.name'],
  ['outputVariable', (name) => flowWith([node('get_record', { outputVariable: name })]), () => 'nodes.1.config.outputVariable'],
  ['errorVariable', (name) => flowWith([node('try_catch', { errorVariable: name })]), () => 'nodes.1.config.errorVariable'],
  ['iteratorVariable', (name) => flowWith([node('loop', { iteratorVariable: name })]), () => 'nodes.1.config.iteratorVariable'],
  ['indexVariable', (name) => flowWith([node('map', { indexVariable: name })]), () => 'nodes.1.config.indexVariable'],
  ['idVariable', (name) => flowWith([node('screen', { idVariable: name })]), () => 'nodes.1.config.idVariable'],
  ['a screen field', (name) => flowWith([node('screen', { fields: [{ name }] })]), () => 'nodes.1.config.fields.0.name'],
  ['an assignment map key', (name) => flowWith([node('assignment', { assignments: { [name]: 1 } })]), (name) => `nodes.1.config.assignments.${name}`],
  ['an assignment list entry', (name) => flowWith([node('assignment', { assignments: [{ variable: name, value: 1 }] })]), () => 'nodes.1.config.assignments.0.variable'],
  ['a bare assignment key', (name) => flowWith([node('assignment', { [name]: 1 })]), (name) => `nodes.1.config.${name}`],
];

describe('validateFlowVariableNames', () => {
  describe.each(POSITIONS)('%s', (_label, flowOf, pathOf) => {
    it.each(['金额', 'a b', 'a-b', 'a[0]', 'ａｍｔ'])('refuses %j, naming it', (name) => {
      const findings = judge(flowOf(name));
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        severity: 'error', rule: FLOW_VARIABLE_NAME_UNREADABLE, path: `flows[0].${pathOf(name)}`,
      });
      expect(findings[0]!.message).toContain(JSON.stringify(name));
    });

    it.each(['amount', 'totalAmount', '_a', '1a', 'a.b', 'a$b', 'class', 'in'])('CONTROL: takes %j, which a hole reads', (name) => {
      expect(judge(flowOf(name))).toEqual([]);
    });

    it('CONTROL: a blank name binds nothing and is not judged', () => {
      expect(judge(flowOf(' '))).toEqual([]);
    });
  });

  it('suggests the name the text makes, or an example when nothing of it is left', () => {
    expect(judge(flowWith([], [{ name: 'a b' }]))[0]!.hint).toContain('`{{ a_b }}`');
    expect(judge(flowWith([], [{ name: '金额' }]))[0]!.hint).toContain('`{{ amount }}`');
  });

  it('judges the two trimmed keys by the name their executor binds, and no other', () => {
    expect(judge(flowWith([node('screen', { idVariable: ' saved ' })]))).toEqual([]);
    expect(judge(flowWith([node('script', { outputVariable: ' result ' })]))).toEqual([]);
    expect(judge(flowWith([node('get_record', { outputVariable: ' result ' })]))).toHaveLength(1);
  });

  it('reaches a node inside a region', () => {
    const inner = { id: 'inner', type: 'get_record', label: 'I', config: { outputVariable: '金额' } };
    const [finding, ...rest] = judge(flowWith([node('loop', { iteratorVariable: 'row', body: { nodes: [inner], edges: [] } })]));
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      where: "flow 'pay' · node 'inner'", path: 'flows[0].nodes.1.config.body.nodes.0.config.outputVariable',
    });
  });

  it('is total over malformed flows', () => {
    for (const flow of [null, 'x', {}, { variables: [null, 'x', {}], nodes: [{ id: 'a' }, { id: 'b', config: null }] }]) {
      expect(flowVariableNameSites(flow)).toEqual([]);
    }
  });

  it.each(['validate', 'build', 'lint'] as const)('runs under os %s', (command) => {
    const normalized = { flows: [flowWith([], [{ name: '金额', type: 'number' }])] };
    const findings = runAuthoringRules(command, { normalized });
    expect(findings.filter((f) => f.rule === FLOW_VARIABLE_NAME_UNREADABLE)).toHaveLength(1);
  });
});
