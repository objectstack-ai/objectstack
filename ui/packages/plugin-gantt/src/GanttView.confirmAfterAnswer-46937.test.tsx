/**
 * The reschedule a drag asks for is confirmed only after the host answered the
 * drag: a push sent before that would replace a colleague's dates, or be
 * refused as somebody else's change (objectstack#46937).
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GanttView, type GanttTask } from './GanttView';

type Props = React.ComponentProps<typeof GanttView>;

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  window.localStorage.clear();
});

const a: GanttTask = { id: 'a', title: 'Survey', start: new Date(2024, 5, 3), end: new Date(2024, 5, 7), progress: 0 };
const b: GanttTask = { id: 'b', title: 'Build', start: new Date(2024, 5, 10), end: new Date(2024, 5, 12), progress: 0, dependencies: ['a'] };
/** What a colleague saved of the same bar, as a later read brings it. */
const theirs: GanttTask = { ...b, start: new Date(2024, 5, 20), end: new Date(2024, 5, 22) };

const chart = (second: GanttTask, props: Partial<Props>) => (
  <div style={{ width: 1280, height: 600 }}>
    <GanttView tasks={[a, second]} startDate={new Date(2024, 5, 1)} endDate={new Date(2024, 5, 30)} rescheduleOnConflict {...props} />
  </div>
);
const pointer = (type: string, clientX: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 100, pointerType: 'mouse', button: 0, isPrimary: true });
const grab = () => act(() => { screen.getByTestId('gantt-task-bar-b').dispatchEvent(pointer('pointerdown', 800)); });
/** Five days earlier, over the end of A: 110 pixels are one day at this width. */
const letGo = async () => {
  act(() => { window.dispatchEvent(pointer('pointermove', 800 - 5 * 110)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', 800 - 5 * 110)); });
};
const confirm = () => screen.getByTestId('gantt-conflict-confirm');
const press = () => act(async () => { fireEvent.click(confirm()); });
/** An answer given only when `give` is called. */
function held() {
  let resolve!: (value: boolean) => void;
  const answer = new Promise<boolean>((r) => { resolve = r; });
  return { answer, give: (value: boolean) => act(async () => { resolve(value); }) };
}

describe('GanttView reschedule confirmed before the drag is answered', () => {
  it('writes no push when the drag is refused over what a colleague saved during it', async () => {
    const drop = held();
    const update = vi.fn((_task: GanttTask, _changes: unknown): unknown => drop.answer);
    const view = render(chart(b, { onTaskUpdate: update }));
    grab();
    view.rerender(chart(theirs, { onTaskUpdate: update }));
    await letGo();
    await press();
    expect(update.mock.calls.map(([task]) => task)).toEqual([b]);
    expect(confirm()).toBeDisabled();
    await drop.give(false);
    expect(screen.queryByTestId('gantt-conflict-dialog')).toBeNull();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('pushes the bar as the drag left it when the host’s own check was still waiting', async () => {
    const check = held();
    const before = vi.fn(() => check.answer);
    const update = vi.fn((_task: GanttTask, _changes: unknown): unknown => undefined);
    const props = { onTaskUpdate: update, onBeforeTaskUpdate: before };
    const view = render(chart(b, props));
    grab();
    await letGo();
    await press();
    expect(before).toHaveBeenCalledTimes(1);
    expect(confirm()).toBeDisabled();
    await check.give(true);
    expect(update.mock.calls.map(([task]) => task)).toEqual([b]);
    // The host draws the dragged bar: the version the push has to be written on.
    const dragged: GanttTask = { ...b, ...(update.mock.calls[0][1] as Partial<GanttTask>) };
    view.rerender(chart(dragged, props));
    expect(confirm()).toBeEnabled();
    await press();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][0]).toBe(dragged);
  });

  it('asks nothing more when the host’s own check stops the drag', async () => {
    const update = vi.fn();
    render(chart(b, { onTaskUpdate: update, onBeforeTaskUpdate: async () => false }));
    grab();
    await letGo();
    expect(screen.queryByTestId('gantt-conflict-dialog')).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });
});
