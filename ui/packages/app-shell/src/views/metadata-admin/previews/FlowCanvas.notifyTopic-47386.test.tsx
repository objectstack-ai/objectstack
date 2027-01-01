// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `notify` step added in the designer starts with a topic of its own, so a
 * template or a preference can choose that one notification.
 *
 * Seeded where the node is CREATED (`defaultNodeExtras`, spread by
 * `FlowCanvas.addNode` / `insertOnEdge`), from the flow's name: the steps that
 * exist come back from the patch as they went in, and a flow with no name yet
 * seeds none, which sends under `notify` as before.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { NotifyConfigSchema } from '@objectstack/spec/automation';
// The first load of what the canvas reaches lazily, paid here and not in a case's window.
import '@objectstack/formula/eval-permissions';
import { FlowCanvas } from './FlowCanvas';
import { defaultNodeExtras } from './flow-canvas-parts';
import { newNotifyStepTopic } from './flow-notify-topic';

afterEach(cleanup);

// The palette hook's GET of the engine's action list, answered "engine absent".
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

type Rec = Record<string, unknown>;

const START = { id: 'start', type: 'start', label: 'Start', config: { triggerType: 'record-after-create', objectName: 'visit' } };
const notify = (id: string, config: Rec) => ({ id, type: 'notify', label: 'Notify', config });

/** Press the "+" named `button`, pick Notify, and answer the nodes of the one patch. */
function addNotify(nodes: Rec[], edges: Rec[], button: string, flowName?: string): Rec[] {
  const patches: Rec[] = [];
  render(
    <FlowCanvas
      nodes={nodes as never}
      edges={edges as never}
      editable
      designMode
      selectedId={null}
      onSelect={() => {}}
      onPatch={(partial) => patches.push(partial)}
      flowName={flowName}
    />,
  );
  fireEvent.click(screen.getAllByRole('button', { name: button })[0]!);
  fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.startsWith('Notify'))!);
  expect(patches).toHaveLength(1);
  return patches[0]!.nodes as Rec[];
}
const topicOf = (node: Rec | undefined) => (node?.config as Rec | undefined)?.topic;

describe('a new notify step starts with a topic', () => {
  it("the first step takes the flow's name, and the config is the contract's once it has a title", () => {
    const added = addNotify([START], [], 'Add connected node', 'visitor_arrived').find((n) => n.type === 'notify');
    expect(added?.config).toEqual({ channels: ['inbox'], recipients: [], topic: 'visitor_arrived' });
    const complete = { ...(added!.config as Rec), title: 'Arrived', recipients: ['usr_1'] };
    expect(NotifyConfigSchema.safeParse(complete).success).toBe(true);
  });

  it('a step put on a line gets the next free topic, and the steps that exist are not touched', () => {
    const bare = notify('n1', { title: 'Old', recipients: ['a'] });
    const own = notify('n2', { title: 'Arrived', recipients: ['a'], topic: 'visitor_arrived' });
    const nodes = [START, bare, own];
    const next = addNotify(
      nodes,
      [{ id: 'e1', source: 'start', target: 'n1' }, { id: 'e2', source: 'n1', target: 'n2' }],
      'Insert node here',
      'visitor_arrived',
    );
    expect(next.slice(0, 3)).toEqual(nodes);
    expect(topicOf(next[3])).toBe('visitor_arrived.2');
  });

  it.each([undefined, ''])('a flow with no name yet (%j) seeds no topic', (flowName) => {
    const added = addNotify([START], [], 'Add connected node', flowName).find((n) => n.type === 'notify');
    expect(added?.config).toEqual({ channels: ['inbox'], recipients: [] });
  });
});

describe('newNotifyStepTopic', () => {
  it('counts a step inside a loop, skips every used topic, and takes a freed one again', () => {
    const loop = { id: 'l', type: 'loop', label: 'Loop', config: { body: { nodes: [notify('in', { topic: 'f.2' })], edges: [] } } };
    expect(newNotifyStepTopic('f', [notify('a', { topic: 'f' }), loop])).toBe('f.3');
    expect(newNotifyStepTopic('f', [loop])).toBe('f');
  });

  it('reads a half-written draft', () => {
    expect(newNotifyStepTopic('f', [null, 'x', { type: 'notify' }])).toBe('f');
  });

  it('seeds none where the event could not store it (200 characters)', () => {
    expect(newNotifyStepTopic('f'.repeat(200))).toHaveLength(200);
    expect(newNotifyStepTopic('f'.repeat(201))).toBeUndefined();
  });

  it('control: no other step type reads the flow name', () => {
    for (const type of ['http', 'approval', 'update_record', 'wait', 'script']) {
      expect(defaultNodeExtras(type, [START], 'f'), type).toEqual(defaultNodeExtras(type, [START]));
    }
  });
});
