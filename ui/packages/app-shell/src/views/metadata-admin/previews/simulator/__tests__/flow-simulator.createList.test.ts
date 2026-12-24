// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Debug run of a `create_record` over a list (`collection`): it answers the
 * result a run with no refusal answers, so the steps after it can be debugged,
 * and it stops where the runtime fails the node.
 *
 * Every run goes through the real `FlowSimulator`.
 */

import { describe, it, expect } from 'vitest';
// Paid while the file loads: the source under test imports it inside a function.
import '@objectstack/formula/eval-permissions';
import { FlowSimulator } from '../flow-simulator';
import type { SimNode } from '../flow-sim-types';

const cel = (source: string) => ({ dialect: 'cel', source });

function run(config: Record<string, unknown>, seed: Record<string, unknown> = {}, mock?: unknown) {
  const nodes: SimNode[] = [
    { id: 's', type: 'start' },
    { id: 'enroll', type: 'create_record', config: { objectName: 'crm_member', outputVariable: 'enrolled', ...config } },
    { id: 'e', type: 'end' },
  ];
  const sim = new FlowSimulator(nodes, [{ source: 's', target: 'enroll' }, { source: 'enroll', target: 'e' }]);
  sim.reset(seed, mock === undefined ? undefined : { enroll: mock });
  sim.runToEnd();
  return { sim, step: sim.state.steps.find((st) => st.nodeId === 'enroll'), enrolled: sim.state.variables.enrolled };
}

describe('create_record over a list in the Debug run', () => {
  const people = [{ name: 'a' }, { name: 'b' }];

  it('answers one created record per item, for a formula and for an inline list', () => {
    const answer = { total: 2, created: 2, refused: 0, ids: ['enroll-1', 'enroll-2'], refusals: [] };
    expect(run({ collection: cel('people') }, { people }).enrolled).toEqual(answer);
    expect(run({ collection: people }).enrolled).toEqual(answer);
    expect(run({ collection: [] }).enrolled).toMatchObject({ total: 0, created: 0, ids: [] });
  });

  it("answers the author's own mock when there is one", () => {
    const mock = { total: 2, created: 1, refused: 1 };
    expect(run({ collection: cel('people') }, { people }, mock).enrolled).toEqual(mock);
  });

  it('stops where the runtime fails the node', () => {
    for (const [config, seed, text] of [
      [{ collection: cel('people') }, { people: 'x' }, 'creates nothing'],
      [{ collection: cel('missing.rows') }, {}, 'collection: '],
    ] as const) {
      const { step, sim } = run(config, seed);
      expect(step?.status, text).toBe('error');
      expect(step?.error).toContain(text);
      expect(sim.state.variables).not.toHaveProperty('enrolled');
    }
  });

  it('leaves the form that creates one record as it was', () => {
    expect(run({}).enrolled).toEqual({});
  });
});
