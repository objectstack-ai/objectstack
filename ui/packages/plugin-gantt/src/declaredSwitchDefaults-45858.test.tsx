/**
 * objectstack#45858 — each Gantt switch that is on while it is unset declares
 * it in `GanttConfigSchema` (`.meta({ default: true })`), and Studio draws the
 * unset switch by that value. These cases hold the declaration equal to what
 * the chart does without the key, so neither can move alone.
 * `autoZoomToFilter` is held in `ObjectGantt.quickfilter.test.tsx`, beside the
 * filter bar it needs.
 */
import React from 'react';
import { render, act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { GanttConfigSchema } from '@objectstack/spec/ui';
import { GanttView, type GanttTask } from './GanttView';
import { normalizeShiftSegments } from './shifts';

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
});
afterEach(cleanup);

/** The default a key of the published Gantt block declares. */
function declared(...path: string[]): unknown {
  let node: any = GanttConfigSchema;
  for (const key of path) node = (node.shape ? node : node.unwrap()).shape[key];
  return node.meta()?.default;
}

const TASKS: GanttTask[] = [
  { id: 'a', title: 'A', start: new Date('2024-06-05'), end: new Date('2024-06-08'), progress: 40 },
  { id: 'b', title: 'B', start: new Date('2024-06-10'), end: new Date('2024-06-15'), progress: 0, dependencies: ['a'] },
];

function chart(props: Record<string, unknown>) {
  return render(
    <div style={{ width: 1280, height: 600 }}>
      <GanttView
        tasks={TASKS}
        startDate={new Date('2024-06-01')}
        endDate={new Date('2024-06-30')}
        onTaskUpdate={vi.fn()}
        onDependencyCreate={vi.fn()}
        onDependencyDelete={vi.fn()}
        {...props}
      />
    </div>,
  ).container;
}

const pointer = (type: string, clientX: number) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 100, pointerType: 'mouse', button: 0, isPrimary: true });

function barMoves(interactions: Record<string, boolean>): boolean {
  const onTaskUpdate = vi.fn();
  const bar = chart({ interactions, onTaskUpdate }).querySelector('[data-testid="gantt-task-bar-a"]') as HTMLElement;
  act(() => { bar.dispatchEvent(pointer('pointerdown', 300)); });
  act(() => { window.dispatchEvent(pointer('pointermove', 630)); });
  act(() => { window.dispatchEvent(pointer('pointerup', 630)); });
  return onTaskUpdate.mock.calls.length > 0;
}

function linkKindsOffered(dependencyTypes: boolean | undefined): boolean {
  const container = chart({ dependencyTypes });
  fireEvent.contextMenu(container.querySelector('[data-testid="gantt-link-hit-a-b"]') as Element);
  return !!document.querySelector('[data-testid="gantt-link-menu-type-ss"]');
}

const drawn = (interactions: Record<string, boolean>, testId: string) =>
  !!chart({ interactions }).querySelector(`[data-testid="${testId}"]`);
const block = (key: string, value: boolean | undefined) => (value === undefined ? {} : { [key]: value });
const BANDS = [
  { key: 'day', label: 'Day', start: '08:00', end: '20:00' },
  { key: 'night', label: 'Night', start: '20:00', end: '08:00' },
];

/** Whether the chart does what the switch names, with the key at `value`. */
const CASES: ReadonlyArray<[string, string[], (value: boolean | undefined) => boolean]> = [
  ['interactions.move', ['interactions', 'move'], (v) => barMoves(block('move', v))],
  ['interactions.resize', ['interactions', 'resize'], (v) => drawn(block('resize', v), 'gantt-task-resize-left-a')],
  ['interactions.progress', ['interactions', 'progress'], (v) => drawn(block('progress', v), 'gantt-progress-handle-a')],
  ['interactions.link', ['interactions', 'link'], (v) => drawn(block('link', v), 'gantt-link-dot-end-a')],
  ['dependencyTypes', ['dependencyTypes'], linkKindsOffered],
  [
    'timeSegments.showMidnight',
    ['timeSegments', 'showMidnight'],
    (v) => normalizeShiftSegments({ dayStart: '08:00', bands: BANDS, ...block('showMidnight', v) })!.showMidnight,
  ],
];

describe('the declared default of a Gantt switch is what the chart does without the key', () => {
  it.each(CASES)('%s', (_name, path, does) => {
    const without = does(undefined);
    cleanup();
    expect(declared(...path)).toBe(without);
    expect(does(!without)).toBe(!without);
  });
});
