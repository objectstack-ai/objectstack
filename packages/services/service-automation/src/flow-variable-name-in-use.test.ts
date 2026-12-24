// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43647 — a flow already stored with a variable name no `{{ }}` hole reads
 * (`金额`, `a b`) keeps loading, running and resuming.
 *
 * The authoring doors refuse such a name (`flow-variable-name-unreadable`,
 * `@objectstack/lint`); `FlowSchema` and `registerFlow` do not, because the name
 * is not a dead one: an expression reads it as `vars["金额"]`. Each case binds it
 * at one position, and the text after it renders the value through that reading.
 */

import { describe, expect, it } from 'vitest';
import { FlowSchema } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { registerLogicNodes } from './builtin/logic-nodes.js';
import { registerLoopNode } from './builtin/loop-node.js';
import { registerScreenNodes } from './builtin/screen-nodes.js';
import { registerTryCatchNode } from './builtin/try-catch-node.js';

const quiet: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => quiet };
const VALUE = 7;

type Node = Record<string, unknown>;

/** Runs `nodes` in a line, resuming a pause with `resume`; answers what `vars[name]` read. */
async function readBack(name: string, nodes: Node[], over: Record<string, unknown> = {}, resume?: Record<string, unknown>) {
  const engine = new AutomationEngine(quiet);
  for (const register of [registerScreenNodes, registerLogicNodes, registerLoopNode, registerTryCatchNode]) {
    register(engine, { logger: quiet } as never);
  }
  engine.setFunctionResolver((fn: string) => (fn === 'give' ? () => VALUE : undefined) as never);
  engine.registerNodeExecutor({ type: 'boom', async execute() { return { success: false, error: 'boom' }; } } as never);
  let read: unknown;
  engine.registerNodeExecutor({
    type: 'probe',
    async execute(_node: unknown, variables: Map<string, unknown>, context: unknown) {
      read = (engine as any).evaluateValueEnvelope({ dialect: 'cel', source: `vars[${JSON.stringify(name)}]` }, variables, context);
      return { success: true };
    },
  } as never);
  const all = [{ id: 'start', type: 'start', label: 'Start' }, ...nodes];
  const flow = {
    name: 'pay', label: 'Pay', type: 'autolaunched', nodes: all,
    edges: all.slice(1).map((node, i) => ({ id: `e${i}`, source: all[i]!.id, target: (node as { id: string }).id })),
    ...over,
  };
  engine.registerFlow('pay', FlowSchema.parse(flow));
  let result: any = await engine.execute('pay');
  if (resume) {
    expect(result.status).toBe('paused');
    result = await engine.resume(result.runId, { variables: resume } as never);
  }
  expect(result.success, JSON.stringify(result)).toBe(true);
  return read;
}

const probe: Node = { id: 'probe', type: 'probe', label: 'Probe' };
const step = (type: string, config: unknown): Node => ({ id: 'step', type, label: 'Step', config });
const region = (...nodes: Node[]) => ({ nodes, edges: [] });

describe.each(['金额', 'a b'])('#43647 — a stored flow that binds %j still runs', (name) => {
  it('a declared variable', async () => {
    expect(await readBack(name, [probe], { variables: [{ name, type: 'number', defaultValue: VALUE }] })).toBe(VALUE);
  });

  it('an assignment target', async () => {
    expect(await readBack(name, [step('assignment', { assignments: { [name]: VALUE } }), probe])).toBe(VALUE);
  });

  it('a loop item', async () => {
    expect(await readBack(name, [step('loop', { collection: [VALUE], iteratorVariable: name, body: region(probe) })])).toBe(VALUE);
  });

  it('a loop index', async () => {
    const config = { collection: Array(VALUE + 1).fill(0), iteratorVariable: 'item', indexVariable: name, body: region(probe) };
    expect(await readBack(name, [step('loop', config)])).toBe(VALUE);
  });

  it('a script output', async () => {
    expect(await readBack(name, [step('script', { function: 'give', outputVariable: name }), probe])).toBe(VALUE);
  });

  it('a caught error', async () => {
    const config = { try: region({ id: 'boom', type: 'boom', label: 'Boom' }), catch: region(probe), errorVariable: name };
    expect(await readBack(name, [step('try_catch', config)])).toMatchObject({ message: expect.stringContaining('boom') });
  });

  it('a screen field, over a pause and its resume', async () => {
    expect(await readBack(name, [step('screen', { fields: [{ name, label: 'Amount', type: 'number' }] }), probe], {}, { [name]: VALUE })).toBe(VALUE);
  });

  it('a screen\'s saved record id, over a pause and its resume', async () => {
    expect(await readBack(name, [step('screen', { objectName: 'account', idVariable: name }), probe], {}, { [name]: VALUE })).toBe(VALUE);
  });
});
