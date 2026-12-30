import { describe, it, expect } from 'vitest';

import { validateStackExpressions } from './validate-expressions.js';

// [#39598 N1] A non-start node's `config.condition` on a record-triggered flow
// is inert (no runtime reads it, #29926), so the date-family verdicts the
// formula validator gives it must grade like that site's type mismatch: a
// warning, never an error. The start node keeps the error.
const objects = [{
  name: 'crm_loan',
  fields: {
    title: { type: 'text', required: true },
    due_date: { type: 'date' },
    copies: { type: 'number' },
  },
}];

function flowWith(startCondition: string | undefined, midCondition: string | undefined) {
  return {
    name: 'rt_flow',
    nodes: [
      { id: 'start', type: 'start', config: { objectName: 'crm_loan', triggerType: 'record-after-update', ...(startCondition ? { condition: startCondition } : {}) } },
      { id: 'mid', type: 'assignment', config: { ...(midCondition ? { condition: midCondition } : {}) } },
      { id: 'end', type: 'end' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'mid' }, { id: 'e2', source: 'mid', target: 'end' }],
  };
}

const atNode = (issues: ReturnType<typeof validateStackExpressions>, node: string) =>
  issues.filter(i => i.where === `flow 'rt_flow' · node '${node}' (${node === 'start' ? 'start' : 'assignment'}) condition`);

describe('inert node date verdicts on a record-triggered flow (#39598 N1)', () => {
  const cases: Array<[string, string]> = [
    ['due_date > 5', 'date ordered against a number'],
    ['due_date + copies > 5', 'date arithmetic'],
    ['now() - due_date < now()', 'date operands that do not fit'],
  ];
  for (const [src, lead] of cases) {
    it(`grades \`${src}\` a warning on an inert node and an error on the start node`, () => {
      const issues = validateStackExpressions({ objects, flows: [flowWith(src, src)] });
      const mid = atNode(issues, 'mid');
      expect(mid.map(i => [i.severity, i.message.startsWith(lead)])).toEqual([['warning', true]]);
      const start = atNode(issues, 'start').filter(i => i.message.startsWith(lead));
      expect(start.map(i => i.severity)).toEqual(['error']);
    });
  }

  it('says nothing on an inert node whose condition is sound', () => {
    const issues = validateStackExpressions({ objects, flows: [flowWith(undefined, 'copies > 5')] });
    expect(atNode(issues, 'mid')).toEqual([]);
  });
});
