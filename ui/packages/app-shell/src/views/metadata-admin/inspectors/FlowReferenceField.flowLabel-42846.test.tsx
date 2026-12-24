// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42846 — a subflow node's *Flow* shows the flow it calls by its
 * label, not by the machine name it stores.
 *
 * The whole inspector over a real subflow node; only the engine palette hook
 * and the metadata client are doubled. Pinned:
 *  - at rest the box reads the flow's label, its machine name on hover;
 *  - while it has the focus it holds the stored name, and leaving it writes
 *    nothing: the stored value stays the name;
 *  - a flow without a label, and one the list does not hold, read as stored.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
// The inspector reaches these dynamic imports: their first load is paid here,
// at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

vi.mock('../previews/useFlowNodePalette', () => ({
  useActionConfigSchemas: () => ({}),
  useFlowNodePalette: () => [],
}));

const client = vi.hoisted(() => {
  const flows = [{ name: 'escalate_overdue', label: 'Escalate overdue tickets' }, { name: 'unlabelled_flow' }];
  const list = async (type: string) => (type === 'flow' ? flows : []);
  const get = async () => null;
  return { list, get, listDrafts: async () => [], withPreviewDrafts: () => ({ list, get }) };
});
vi.mock('../useMetadata', () => ({ useMetadataClient: () => client }));

import { FlowNodeInspector } from './FlowNodeInspector';

afterEach(cleanup);

const onPatch = vi.fn();

function Harness({ flowName }: { flowName: string }) {
  const [draft, setDraft] = React.useState<Record<string, unknown>>({
    nodes: [{ id: 'call', type: 'subflow', label: 'Escalate', config: { flowName } }],
    edges: [],
  });
  return (
    <FlowNodeInspector
      type="flow"
      name="nightly"
      draft={draft}
      selection={{ kind: 'node', id: 'call' }}
      onPatch={(p) => {
        onPatch(p);
        setDraft((d) => ({ ...d, ...p }));
      }}
      onClearSelection={() => {}}
      readOnly={false}
      locale="en-US"
    />
  );
}

/** The *Flow* box, once the flow list has answered: only then does it offer suggestions. */
async function flowBox(flowName: string): Promise<HTMLInputElement> {
  onPatch.mockClear();
  render(<Harness flowName={flowName} />);
  return waitFor(() => {
    const box = document.querySelector<HTMLInputElement>('input[placeholder="escalation_flow"]');
    expect(box).toHaveAttribute('list');
    return box!;
  });
}

const storedName = () =>
  (onPatch.mock.calls.at(-1)?.[0] as { nodes: Array<{ config: { flowName: string } }> }).nodes[0].config.flowName;

describe('a subflow node shows the flow it calls by its label (objectstack#42846)', () => {
  it('at rest it reads the label, with the machine name on hover', async () => {
    const box = await flowBox('escalate_overdue');
    expect(box).toHaveValue('Escalate overdue tickets');
    expect(box).toHaveAttribute('title', 'escalate_overdue');
  });

  it('focused it holds the stored name, and only a typed name is written', async () => {
    const box = await flowBox('escalate_overdue');
    act(() => box.focus());
    expect(box).toHaveValue('escalate_overdue');
    act(() => box.blur());
    expect(box).toHaveValue('Escalate overdue tickets');
    expect(onPatch).not.toHaveBeenCalled();

    act(() => box.focus());
    fireEvent.change(box, { target: { value: 'unlabelled_flow' } });
    act(() => box.blur());
    expect(storedName()).toBe('unlabelled_flow');
    expect(box).toHaveValue('unlabelled_flow');
  });

  it.each(['unlabelled_flow', 'not_in_the_list'])('CONTROL: %s has no label to show and reads as stored', async (name) => {
    const box = await flowBox(name);
    expect(box).toHaveValue(name);
    expect(box).not.toHaveAttribute('title');
    expect(screen.queryByDisplayValue('Escalate overdue tickets')).toBeNull();
  });
});
