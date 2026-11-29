// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 PR-A2 — the move's confirm step (`LooseMoveDialog`). The
 * door is handed in, so each answer is the door's own shape. Pinned, each with
 * its control:
 *
 *  - a dry run that passes draws each item and what its addresses become, the
 *    dry-run caveat and what undoing the move means; Move is offered;
 *  - a refused dry run draws each refused item with the door's code and
 *    sentence, offers no Move, and for `REFERENCE_LEFT_BEHIND` offers to add
 *    the loose items left behind: the next check carries them (another type
 *    included) and, when it passes, Move moves them all;
 *  - control: a refusal with no `references` offers nothing to add;
 *  - a refusal on the real move (a save-door judge the dry run does not run)
 *    is drawn as nothing moved, and `onMoved` is not called;
 *  - a failure that is not an answer is drawn with the door's sentence and a
 *    retry.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
// The source reaches `celAuthoring`'s dynamic `@objectstack/lint` import; its
// first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/lint';
import type { MoveIntoPackageResponse } from '@objectstack/spec/api';
import { LooseMoveDialog } from './LooseMoveDialog';
import type { LooseItem } from './looseMove';

afterEach(cleanup);

const TARGET = { id: 'app.alpha', label: 'Alpha' };
const FLOW: LooseItem = { type: 'flow', name: 'probe_loose_flow' };
const DATASET: LooseItem = { type: 'dataset', name: 'probe_env_ds' };

const wouldMove = (items: readonly LooseItem[]): MoveIntoPackageResponse => ({
  outcome: 'would_move',
  targetPackageId: TARGET.id,
  moved: items.map((i) => ({ type: i.type, name: i.name, states: ['active'] })),
  refused: [],
});

function mount(move: (id: string, items: readonly LooseItem[], dryRun: boolean) => Promise<MoveIntoPackageResponse>, onMoved = vi.fn()) {
  render(<LooseMoveDialog target={TARGET} items={[FLOW]} locale="en-US" onClose={vi.fn()} onMoved={onMoved} move={move} />);
  return { onMoved };
}

describe('the confirm step (objectstack#38150)', () => {
  it('a dry run that passes draws the address change, the caveat and the undo note, and Move moves', async () => {
    const move = vi.fn(async (_id: string, items: readonly LooseItem[], dryRun: boolean): Promise<MoveIntoPackageResponse> =>
      dryRun
        ? {
            ...wouldMove(items),
            moved: [
              {
                type: 'flow',
                name: FLOW.name,
                states: ['active', 'draft'],
                environmentAddress: `_env/${FLOW.name}`,
                qualifiedAddress: `zeta/${FLOW.name}`,
              },
            ],
          }
        : { ...wouldMove(items), outcome: 'moved', commitId: 'c1' },
    );
    const { onMoved } = mount(move);
    const items = await screen.findByTestId('loose-move-items');
    expect(within(items).getByText(`_env/${FLOW.name}`)).toBeInTheDocument();
    expect(within(items).getByText(`zeta/${FLOW.name}`)).toBeInTheDocument();
    const notes = screen.getByTestId('loose-move-notes');
    expect(notes).toHaveTextContent('This is a check, not the move');
    expect(notes).toHaveTextContent('reverting its package commit takes these items out of the package');
    expect(move).toHaveBeenCalledWith(TARGET.id, [FLOW], true);

    fireEvent.click(screen.getByTestId('loose-move-confirm'));
    await waitFor(() => expect(onMoved).toHaveBeenCalledTimes(1));
    expect(move).toHaveBeenLastCalledWith(TARGET.id, [FLOW], false);
    expect(onMoved.mock.calls[0][0].outcome).toBe('moved');
  });

  it('a set refused for a loose item left behind offers to add it; the next check carries it and Move moves both', async () => {
    const move = vi.fn(async (_id: string, items: readonly LooseItem[], dryRun: boolean): Promise<MoveIntoPackageResponse> => {
      const holdsDataset = items.some((i) => i.name === DATASET.name);
      if (!holdsDataset) {
        return {
          outcome: 'refused',
          targetPackageId: TARGET.id,
          moved: [],
          refused: [
            {
              type: 'flow',
              name: FLOW.name,
              code: 'REFERENCE_LEFT_BEHIND',
              error: `flow '${FLOW.name}' names dataset '${DATASET.name}', a loose item this move leaves behind.`,
              references: [{ type: DATASET.type, name: DATASET.name }],
            },
          ],
        };
      }
      return dryRun ? wouldMove(items) : { ...wouldMove(items), outcome: 'moved' };
    });
    const { onMoved } = mount(move);
    const refused = await screen.findByTestId('loose-move-refused');
    expect(within(refused).getByText('REFERENCE_LEFT_BEHIND')).toBeInTheDocument();
    expect(within(refused).getByText(/a loose item this move leaves behind/)).toBeInTheDocument();
    expect(screen.getByTestId('loose-move-confirm')).toBeDisabled();

    fireEvent.click(screen.getByTestId('loose-move-add-references'));
    await screen.findByTestId('loose-move-items');
    expect(move).toHaveBeenLastCalledWith(TARGET.id, [FLOW, DATASET], true);
    fireEvent.click(screen.getByTestId('loose-move-confirm'));
    await waitFor(() => expect(onMoved).toHaveBeenCalledTimes(1));
    expect(move).toHaveBeenLastCalledWith(TARGET.id, [FLOW, DATASET], false);
  });

  it('control: a refusal naming no references offers nothing to add', async () => {
    mount(async () => ({
      outcome: 'refused',
      targetPackageId: TARGET.id,
      moved: [],
      refused: [{ type: 'object', name: 'probe_widget', code: 'NAMESPACE_PREFIX', error: "Object 'probe_widget' needs the prefix 'zeta__'." }],
    }));
    const refused = await screen.findByTestId('loose-move-refused');
    expect(within(refused).getByText('NAMESPACE_PREFIX')).toBeInTheDocument();
    expect(screen.queryByTestId('loose-move-add-references')).toBeNull();
    expect(screen.getByTestId('loose-move-confirm')).toBeDisabled();
  });

  it('a refusal on the real move is drawn as nothing moved, and onMoved is not called', async () => {
    const move = vi.fn(async (_id: string, items: readonly LooseItem[], dryRun: boolean): Promise<MoveIntoPackageResponse> =>
      dryRun
        ? wouldMove(items)
        : {
            outcome: 'refused',
            targetPackageId: TARGET.id,
            moved: [],
            refused: [{ type: 'flow', name: FLOW.name, code: 'NOT_OVERRIDABLE', error: 'The save door refused it.' }],
          },
    );
    const { onMoved } = mount(move);
    await screen.findByTestId('loose-move-items');
    fireEvent.click(screen.getByTestId('loose-move-confirm'));
    const refused = await screen.findByTestId('loose-move-refused');
    expect(refused).toHaveTextContent('The move was refused, and nothing moved');
    expect(within(refused).getByText('The save door refused it.')).toBeInTheDocument();
    expect(onMoved).not.toHaveBeenCalled();
  });

  it('a failure that is not an answer is drawn with its sentence, and Try again checks again', async () => {
    let fail = true;
    const move = vi.fn(async (_id: string, items: readonly LooseItem[]) => {
      if (fail) throw new Error('Moving loose metadata into package "app.alpha" is the platform operator\'s.');
      return wouldMove(items);
    });
    mount(move);
    expect(await screen.findByTestId('loose-move-failed')).toHaveTextContent("is the platform operator's");
    fail = false;
    fireEvent.click(screen.getByTestId('loose-move-retry'));
    await screen.findByTestId('loose-move-items');
    expect(move).toHaveBeenCalledTimes(2);
  });
});
