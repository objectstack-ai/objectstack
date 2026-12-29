/**
 * What the chart hands to its host is what the person edited, on the task as
 * they saw it, and an edit the host did not write leaves no Undo behind
 * (objectstack#46693).
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GanttView, type GanttTask } from './GanttView';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  window.localStorage.clear();
});

const seen: GanttTask = { id: 'a', title: 'Survey', start: new Date(2024, 5, 10), end: new Date(2024, 5, 15), progress: 10 };
/** What a colleague saved, as a later read brings it. */
const theirs: GanttTask = { ...seen, start: new Date(2024, 5, 12), progress: 40 };

const chart = (task: GanttTask, onTaskUpdate: React.ComponentProps<typeof GanttView>['onTaskUpdate']) => (
  <div style={{ width: 1280, height: 600 }}>
    <GanttView tasks={[task]} startDate={new Date(2024, 5, 1)} endDate={new Date(2024, 5, 30)} inlineEdit onTaskUpdate={onTaskUpdate} />
  </div>
);
const pointer = (type: string, clientX: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 100, pointerType: 'mouse', button: 0, isPrimary: true });
const grab = () => act(() => { screen.getByTestId('gantt-task-bar-a').dispatchEvent(pointer('pointerdown', 500)); });
const letGo = async () => {
  act(() => { window.dispatchEvent(pointer('pointermove', 720)); });
  await act(async () => { window.dispatchEvent(pointer('pointerup', 720)); });
};
const drag = async () => { grab(); await letGo(); };
const openEditor = () => {
  fireEvent.doubleClick(screen.getByTestId('gantt-task-row-a'));
  return screen.getByTestId('gantt-task-row-a').querySelector('input') as HTMLInputElement;
};
const enter = (input: HTMLElement) => act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
const button = (name: 'undo' | 'redo') => screen.getByTestId(`gantt-${name}`) as HTMLButtonElement;
const press = (name: 'undo' | 'redo') => act(async () => { fireEvent.click(button(name)); });

describe('GanttView edits on what the person saw', () => {
  it('the row editor hands on only the edited title, with the task it was opened from', async () => {
    const update = vi.fn();
    const view = render(chart(seen, update));
    const input = openEditor();
    view.rerender(chart(theirs, update));
    fireEvent.change(input, { target: { value: 'Site survey' } });
    await enter(input);
    expect(update.mock.calls).toEqual([[seen, { title: 'Site survey' }]]);
  });

  it('the row editor writes nothing when nothing was edited', async () => {
    const update = vi.fn();
    const view = render(chart(seen, update));
    const input = openEditor();
    view.rerender(chart(theirs, update));
    await enter(input);
    expect(update).not.toHaveBeenCalled();
    expect(button('undo')).toBeDisabled();
  });

  it('a drag hands on the bar as it was grabbed', async () => {
    const update = vi.fn();
    const view = render(chart(seen, update));
    grab();
    view.rerender(chart(theirs, update));
    await letGo();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe(seen);
  });

  it('a progress drag hands on the bar as it was grabbed', async () => {
    const update = vi.fn();
    const view = render(chart(seen, update));
    act(() => { screen.getByTestId('gantt-progress-handle-a').dispatchEvent(pointer('pointerdown', 500)); });
    view.rerender(chart(theirs, update));
    await letGo();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe(seen);
    expect(Object.keys(update.mock.calls[0][1])).toEqual(['progress']);
  });

  it('the auto-schedule hands on each task as it was when its dialog opened', async () => {
    const update = vi.fn();
    const after: GanttTask = { ...seen, id: 'b', start: new Date(2024, 5, 12), end: new Date(2024, 5, 14), dependencies: ['a'] };
    const plan = (second: GanttTask) => (
      <div style={{ width: 1280, height: 600 }}>
        <GanttView tasks={[seen, second]} startDate={new Date(2024, 5, 1)} endDate={new Date(2024, 5, 30)} autoSchedule onTaskUpdate={update} />
      </div>
    );
    const view = render(plan(after));
    fireEvent.click(screen.getByTestId('gantt-auto-schedule'));
    view.rerender(plan({ ...after, start: new Date(2024, 5, 20), end: new Date(2024, 5, 22) }));
    await act(async () => { fireEvent.click(screen.getByTestId('gantt-autoschedule-confirm')); });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe(after);
  });

  it.each([
    ['one', ['c1'], ['d2']],
    ['every', ['p', 'c1', 'c2'], null],
  ])('a group drag asks only about what its moved bars push when %s bar was refused', async (_name, refused, pushed) => {
    const day = (id: string, from: number, to: number, extra: Partial<GanttTask> = {}): GanttTask =>
      ({ id, title: id, start: new Date(2024, 5, from), end: new Date(2024, 5, to), progress: 0, ...extra });
    const update = vi.fn(async (task: GanttTask) => !refused.includes(String(task.id)));
    const tasks = [
      day('p', 5, 8), day('c1', 5, 8, { parent: 'p' }), day('c2', 5, 8, { parent: 'p' }),
      day('d1', 9, 11, { dependencies: ['c1'] }), day('d2', 9, 11, { dependencies: ['c2'] }),
    ];
    render(
      <div style={{ width: 1280, height: 600 }}>
        <GanttView tasks={tasks} startDate={new Date(2024, 5, 1)} endDate={new Date(2024, 5, 30)} rescheduleOnConflict onTaskUpdate={update} />
      </div>,
    );
    act(() => { screen.getByTestId('gantt-summary-bar-p').dispatchEvent(pointer('pointerdown', 500)); });
    await letGo();
    expect(update).toHaveBeenCalledTimes(3);
    update.mockClear();
    if (!pushed) {
      expect(screen.queryByTestId('gantt-conflict-dialog')).toBeNull();
      return;
    }
    await act(async () => { fireEvent.click(screen.getByTestId('gantt-conflict-confirm')); });
    expect(update.mock.calls.map(([task]) => task.id)).toEqual(pushed);
  });

  it('takes a host that answers its saved record', () => {
    const save = async (id: string | number) => ({ id });
    render(chart(seen, (task) => save(task.id)));
    expect(screen.getByTestId('gantt-task-bar-a')).toBeTruthy();
  });
});

describe('GanttView Undo of an edit that was not written', () => {
  it.each([
    ['answered nothing', undefined, true],
    ['wrote it', true, true],
    ['did not write it', false, false],
  ])('when the host %s', async (_name, answer, offered) => {
    render(chart(seen, vi.fn(async () => answer)));
    await drag();
    expect(button('undo').disabled).toBe(!offered);
  });

  it('also drops the earlier edits of the same dates, and keeps those of other fields', async () => {
    const update = vi.fn(async (): Promise<boolean> => true);
    render(chart(seen, update));
    const input = openEditor();
    fireEvent.change(input, { target: { value: 'Site survey' } });
    await enter(input);
    await drag();
    update.mockResolvedValueOnce(false);
    await drag();
    update.mockClear();
    await press('undo');
    expect(update.mock.calls).toEqual([[seen, { title: 'Survey' }]]);
    expect(button('undo')).toBeDisabled();
  });

  it('offers no Redo after an Undo that was not written', async () => {
    const update = vi.fn(async (): Promise<boolean> => true);
    render(chart(seen, update));
    await drag();
    update.mockResolvedValueOnce(false);
    await press('undo');
    expect(button('undo')).toBeDisabled();
    expect(button('redo')).toBeDisabled();
  });
});
