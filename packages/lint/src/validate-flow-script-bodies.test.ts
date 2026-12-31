// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import {
  FLOW_SCRIPT_BODY_DOES_NOT_COMPILE,
  FLOW_SCRIPT_CAPABILITY_UNDECLARED,
  validateFlowScriptBodies,
} from './validate-flow-script-bodies.js';
import { validateStackExpressions } from './validate-expressions.js';

const step = (body: unknown, id = 'compute') => ({ id, type: 'script', label: 'Compute', config: { body, outputVariable: 'x' } });
const stackOf = (...nodes: unknown[]) => ({
  flows: [{ name: 'count_days', type: 'autolaunched', nodes: [{ id: 'start', type: 'start' }, ...nodes], edges: [] }],
});
const js = (source: string, capabilities: string[] = []) => ({ language: 'js', source, capabilities });

describe('validateFlowScriptBodies (#47329)', () => {
  it('says nothing about a script that runs', () => {
    expect(validateFlowScriptBodies(stackOf(step(js('ctx.log.info("x"); return ctx.input.a * 2;', ['log']))))).toEqual([]);
    expect(validateFlowScriptBodies(stackOf({ id: 'n', type: 'script', config: { function: 'f' } }))).toEqual([]);
  });

  it('refuses a script that does not compile in the wrapper, at its source', () => {
    const [finding, ...rest] = validateFlowScriptBodies(stackOf(step(js('const ctx = 1; return ctx;'))));
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({
      severity: 'error',
      rule: FLOW_SCRIPT_BODY_DOES_NOT_COMPILE,
      where: 'flow "count_days" · node "Compute" › body',
      path: 'flows[0].nodes[1].config.body.source',
    });
  });

  it('refuses a call that is not granted: grantable ones with the grant, the others with the flow step to use', () => {
    const found = validateFlowScriptBodies(stackOf(step(js(
      'ctx.log.info("x"); const r = await ctx.api.object("leave").findOne({ where: { id: ctx.input.id } }); return r.days;',
    ))));
    expect(found.map((f) => [f.rule, f.path])).toEqual([
      [FLOW_SCRIPT_CAPABILITY_UNDECLARED, 'flows[0].nodes[1].config.body.capabilities'],
      [FLOW_SCRIPT_CAPABILITY_UNDECLARED, 'flows[0].nodes[1].config.body.capabilities'],
    ]);
    expect(found[0].hint).toContain('get_record');
    expect(found[1].hint).toBe("Add 'log' to the step's body.capabilities, or remove the call.");
  });

  it('reads a step inside a loop', () => {
    const loop = { id: 'each', type: 'loop', config: { collection: [], body: { nodes: [step(js('let a = 1; let a = 2;'), 'inner')], edges: [] } } };
    expect(validateFlowScriptBodies(stackOf(loop)).map((f) => f.path)).toEqual(['flows[0].nodes[1].config.body.nodes[0].config.body.source']);
  });

  it('a step with a body names no callable, and the expression pass asks for none', () => {
    const errors = (stack: unknown) => validateStackExpressions(stack as never).filter((i) => i.severity !== 'warning').map((i) => i.message);
    expect(errors(stackOf(step(js('return 1;'))))).toEqual([]);
    expect(errors(stackOf({ id: 'n', type: 'script', label: 'N', config: {} }))[0]).toContain('no `function` and no `body`');
    expect(errors(stackOf({ id: 'n', type: 'script', label: 'N', config: { function: 'f', body: js('return 1;') } }))[0]).toContain('not both');
  });
});
