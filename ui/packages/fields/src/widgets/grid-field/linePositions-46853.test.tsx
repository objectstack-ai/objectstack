/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46853: the numbers people type in a grid's position column stay
 * theirs. The real grid over a fake server that reads the lines by position,
 * the record id breaking ties and empty numbers first, and is sent only what
 * differs from that read, as a master-detail form does it.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type { GridFieldMetadata } from '@object-ui/types';
import type { GridColumn, LineFieldAccess } from '../GridField.js';
import { GridFieldWidget } from './GridFieldWidget.js';
import { positionOfAdded, positionOfCopy, positionsAfterMove } from './linePositions.js';

type Line = Record<string, unknown>;
type Sent = { action: 'create' | 'update' | 'delete'; id?: unknown; data?: Line };

const STEP: GridColumn = { name: 'step', label: 'Step', type: 'text' };
const NO: GridColumn = { name: 'position', label: 'No.', type: 'number' };

const placeOf = (line: Line) => (line.position == null ? -Infinity : Number(line.position));
const inOrder = (table: readonly Line[]) =>
  [...table].sort((a, b) => {
    const [x, y] = [placeOf(a), placeOf(b)];
    return x === y ? (String(a.id) < String(b.id) ? -1 : 1) : x - y;
  });

/** Lines A, B, C, … holding `positions`, their ids in that order. */
const lines = (...positions: unknown[]): Line[] =>
  positions.map((position, i) => ({ id: `l${i + 1}`, step: String.fromCharCode(65 + i), position }));

/** Open the grid on `start`; `save` answers what is sent, `reload` opens it again on what the server then holds. */
function open(start: Line[], { columns = [STEP, NO], ...props }: { columns?: GridColumn[] } & Partial<React.ComponentProps<typeof GridFieldWidget>> = {}) {
  let table = start.map((line) => ({ ...line }));
  let read = inOrder(table);
  let rows: Line[] = read.map((line) => ({ ...line }));
  let made = 0;
  const field: GridFieldMetadata = { type: 'grid', name: 'lines', columns, sortField: 'position' };
  function Host() {
    const [value, setValue] = React.useState(rows);
    rows = value;
    return <GridFieldWidget {...props} field={field} value={value} onChange={setValue} />;
  }
  let view = render(<Host />);
  const grid = {
    drawn: () => rows.map((line) => [line.step, line.position]),
    steps: () => rows.map((line) => line.step),
    type: (label: string, at: number, value: string) => fireEvent.change(screen.getAllByLabelText(label)[at], { target: { value } }),
    add: () => fireEvent.click(screen.getByTestId('line-items-add')),
    remove: (at: number) => fireEvent.click(screen.getByTestId(`line-items-remove-${at}`)),
    copy: (at: number) => fireEvent.click(screen.getByTestId(`line-items-duplicate-${at}`)),
    drag: (from: number, to: number) => {
      const target = screen.getByTestId(`line-items-drag-${to}`).closest('tr')!;
      fireEvent.dragStart(screen.getByTestId(`line-items-drag-${from}`));
      fireEvent.dragOver(target);
      fireEvent.drop(target);
    },
    save: (): Sent[] => {
      const sent: Sent[] = [];
      for (const was of read) if (!rows.some((line) => line.id === was.id)) sent.push({ action: 'delete', id: was.id });
      for (const { id, ...line } of rows) {
        const was = read.find((stored) => stored.id === id);
        const data = Object.fromEntries(Object.entries(line).filter(([name, value]) => !was || !Object.is(value, was[name])));
        if (!was) sent.push({ action: 'create', data });
        else if (Object.keys(data).length > 0) sent.push({ action: 'update', id, data });
      }
      for (const { action, id, data } of sent) {
        if (action === 'create') table.push({ id: `n${(made += 1)}`, ...data });
        else table = table.flatMap((line) => (line.id !== id ? [line] : action === 'delete' ? [] : [{ ...line, ...data }]));
      }
      return sent;
    },
    reload: () => {
      act(() => view.unmount());
      read = inOrder(table);
      rows = read.map((line) => ({ ...line }));
      view = render(<Host />);
    },
  };
  return grid;
}

/** What the grid shows is what a save and a reload show. */
function expectKept(grid: ReturnType<typeof open>) {
  const shown = grid.drawn();
  grid.save();
  grid.reload();
  expect(grid.drawn()).toEqual(shown);
}

describe('the position column people type in keeps their numbers', () => {
  it('a typed number is sent as it is', () => {
    const grid = open(lines(10, 20, 30));
    grid.type('No.', 1, '15');
    expect(grid.save()).toEqual([{ action: 'update', id: 'l2', data: { position: 15 } }]);
  });

  it('removing a line sends the removal and writes no other line', () => {
    const grid = open(lines(10, 20, 30));
    grid.remove(0);
    expect(grid.drawn()).toEqual([['B', 20], ['C', 30]]);
    expect(grid.save()).toEqual([{ action: 'delete', id: 'l1' }]);
  });

  it('a number typed before a line is removed is the only one sent', () => {
    const grid = open(lines(10, 20, 30));
    grid.type('No.', 1, '15');
    grid.remove(0);
    expect(grid.save()).toEqual([{ action: 'delete', id: 'l1' }, { action: 'update', id: 'l2', data: { position: 15 } }]);
  });

  it('a moved line: 10, 20, 30 stay 10, 20, 30 from the top', () => {
    const grid = open(lines(10, 20, 30));
    grid.drag(2, 0);
    expect(grid.drawn()).toEqual([['C', 10], ['A', 20], ['B', 30]]);
    expectKept(grid);
  });

  it('a move sends only the lines it passed', () => {
    const grid = open(lines(10, 20, 30, 40));
    grid.drag(1, 2);
    expect(grid.save()).toEqual([
      { action: 'update', id: 'l3', data: { position: 20 } },
      { action: 'update', id: 'l2', data: { position: 30 } },
    ]);
  });

  it.each([
    ['equal', [10, 10, 10, 20]],
    ['empty', [null, null, null, null]],
    ['some empty', [null, null, 10, 20]],
    ['unordered, a number typed since the read', [10, 20, 30, 40]],
  ])('a moved line stays where it was dropped after a reload: %s numbers', (name, positions) => {
    for (const [from, to] of [[3, 0], [0, 3], [1, 2]]) {
      const grid = open(lines(...positions));
      if (name.startsWith('unordered')) grid.type('No.', 3, '5');
      grid.drag(from, to);
      expectKept(grid);
      act(() => document.body.replaceChildren());
    }
  });

  it('an added line goes on from the highest number, and no other line is written', () => {
    const grid = open(lines(10, 20, 30));
    grid.add();
    grid.type('Step', 3, 'D');
    expect(grid.save()).toEqual([{ action: 'create', data: { step: 'D', position: 40 } }]);
  });

  it('a number typed on the new line before the save stays when other lines change', () => {
    const grid = open(lines(10, 20, 30));
    grid.add();
    grid.type('Step', 3, 'D');
    grid.type('No.', 3, '25');
    grid.remove(0);
    expect(grid.save()).toEqual([{ action: 'delete', id: 'l1' }, { action: 'create', data: { step: 'D', position: 25 } }]);
    grid.reload();
    expect(grid.steps()).toEqual(['B', 'D', 'C']);
  });

  it('the first number typed in an empty grid is kept', () => {
    const grid = open([], { error: 'Required' });
    grid.type('No.', 0, '10');
    grid.type('Step', 0, 'A');
    grid.add();
    expect(grid.drawn()).toEqual([['A', 10], [null, 20]]);
  });

  it('a copy stands between its line and the next one, and no other line is written', () => {
    const grid = open(lines(10, 20, 30));
    grid.copy(0);
    expect(grid.save()).toEqual([{ action: 'create', data: { step: 'A', position: 15 } }]);
    grid.reload();
    expect(grid.steps()).toEqual(['A', 'A', 'B', 'C']);
  });

  it('holds for a column behind the chooser, and where a rule locks the number of the stored lines', () => {
    for (const over of [{ defaultHidden: true }, { readonlyWhen: "record.step != ''" }] as Array<Partial<GridColumn>>) {
      const grid = open(lines(10, 20, 30), { columns: [STEP, { ...NO, ...over }] });
      grid.remove(0);
      expect(grid.drawn()).toEqual([['B', 20], ['C', 30]]);
      act(() => document.body.replaceChildren());
    }
  });
});

describe('a grid in which nobody types the position numbers its lines itself, as before', () => {
  const refused: LineFieldAccess = { mayWrite: (name) => name !== 'position', serverComputes: () => false };
  it.each<[string, Parameters<typeof open>[1]]>([
    ['the field is no column', { columns: [STEP] }],
    ['its column is locked by hand', { columns: [STEP, { ...NO, uiReadonly: true } as GridColumn] }],
    ['its column is worked out', { columns: [STEP, { ...NO, computed: true }] }],
    ['the person may not write it', { fieldAccess: refused }],
  ])('%s', (_name, over) => {
    const grid = open(lines(10, 20, 30), over);
    grid.remove(0);
    expect(grid.drawn()).toEqual([['B', 0], ['C', 1]]);
    grid.drag(1, 0);
    expect(grid.drawn()).toEqual([['C', 0], ['B', 1]]);
    grid.add();
    grid.copy(0);
    expect(grid.drawn().map(([, position]) => position)).toEqual([0, 1, 2, 3]);
  });
});

describe('the rule', () => {
  it.each([
    ['the gap there is most', [10, 15, 20, 30, 40], 50],
    ['the smaller of two gaps', [10, 20, 40], 50],
    ['the highest number, wherever it stands', [10, 40, 20, 30], 50],
    ['one number: its round step', [30], 40],
    ['one number that is not round', [7], 8],
    ['equal numbers have no gap', [0, 0], 1],
    ['negative numbers', [-20, -10], 0],
    ['decimals', [1.1, 1.2], 1.3],
    ['numbers read as text', ['10', '20'], 30],
    ['no number: the count of lines', [null, ''], 2],
    ['no line', [], 0],
  ])('an added line: %s', (_name, positions, next) => {
    expect(positionOfAdded(positions)).toBe(next);
  });

  it('the first number of a grid is the default of its field', () => {
    expect(positionOfAdded([], 10)).toBe(10);
    expect(positionOfAdded([10], 10)).toBe(20);
  });

  it.each([
    ['half way to the next', [10, 20], 0, 15],
    ['a whole number where there is one', [10, 12], 0, 11],
    ['no room: the number it was copied with', [10, 11], 0, 10],
    ['the last line: as an added one', [10, 20], 1, 30],
    ['no number to copy', [null, 10], 0, null],
    ['negative numbers', [-20, -10], 0, -15],
    ['between decimals', [1.2, 2.5], 0, 2],
  ])('a copy: %s', (_name, positions, at, next) => {
    expect(positionOfCopy(positions, at)).toBe(next);
  });

  it.each([
    ['the numbers there are, lowest first', [10, 20, 30], 2, 0, [10, 20, 30]],
    ['unordered ones too', [30, 10, 20], 0, 1, [10, 20, 30]],
    ['the second of two equal ones takes the next whole number', [10, 10, 20], 1, 0, [10, 11, 20]],
    ['two equal ones the move did not pass stay', [10, 10, 20, 30], 3, 2, [10, 10, 20, 30]],
    ['but not a pair the numbers only fall on', [20, 10, 10, 30, 40], 4, 3, [10, 11, 20, 30, 40]],
    ['a number pushes the next one only as far as it must', [10, 10, 11, 20], 1, 0, [10, 11, 12, 20]],
    ['no number at all: 0, 1, 2', [null, null, null], 2, 0, [0, 1, 2]],
    ['empty at the top', [null, null, 10, 20], 3, 2, [0, 1, 10, 20]],
    ['empty between two', [10, null, 20], 2, 1, [10, 20, 30]],
    ['empty at the end', [10, 20, null], 1, 0, [10, 20, 30]],
    ['negative and decimal numbers', [-1.5, -1.5, 0.5], 0, 1, [-1.5, -1, 0.5]],
  ])('a move: %s', (_name, positions, from, to, next) => {
    expect(positionsAfterMove(positions, from, to)).toEqual(next);
  });

  it('a line that keeps its number keeps the value it holds', () => {
    expect(positionsAfterMove(['10', '20', '30'], 2, 1)).toEqual(['10', 20, 30]);
  });
});
