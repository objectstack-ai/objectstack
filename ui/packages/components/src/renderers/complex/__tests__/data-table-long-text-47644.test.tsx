/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47644 — a long-text column a host named gives its width to the
 * other columns and shows at most two lines; every other table is unchanged.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { TableColumn } from '@object-ui/types';
import { GridLongTextProvider } from '../../../context/gridLongText';
import { LONG_TEXT_MIN_WIDTH } from '../longTextColumnWidth';
import '../data-table';

afterEach(cleanup);

const LONG = 'The lid of the large container is broken on one side and we need it for an event on Saturday.';
const ROWS = [{ id: '1', body: LONG, note: LONG, channel: 'Email' }];
const BODY: TableColumn = { header: 'Text', accessorKey: 'body' };
const NOTE: TableColumn = { header: 'Note', accessorKey: 'note' };
const CHANNEL: TableColumn = { header: 'Channel', accessorKey: 'channel' };

function draw(columns: TableColumn[], named?: string[]) {
  const Table = ComponentRegistry.get('data-table') as React.ComponentType<{ schema: unknown }>;
  const table = <Table schema={{ type: 'data-table', data: ROWS, columns, pagination: false, searchable: false }} />;
  render(named ? <GridLongTextProvider columns={named}>{table}</GridLongTextProvider> : table);
}
const head = (key: string) => document.querySelector<HTMLElement>(`thead th[data-column-key="${key}"]`)!;
const cellOf = (key: string) => {
  const index = Array.from(head(key).parentElement!.children).indexOf(head(key));
  return document.querySelectorAll('tbody tr')[0].children[index] as HTMLElement;
};
const drawn = (key: string) => cellOf(key).querySelector<HTMLElement>('[data-slot="cell-display"]')!;
const FLOOR = `${LONG_TEXT_MIN_WIDTH}px`;

describe('data-table long-text columns (objectstack#47644)', () => {
  it('outside a provider a long text keeps its estimated width and its one line', () => {
    draw([BODY, CHANNEL]);
    expect(head('body').style.width).toBe('400px');
    expect(cellOf('body').style.maxWidth).toBe('400px');
    expect(drawn('body')).toHaveClass('truncate');
  });

  it('a named column takes what the others leave, over a floor, on at most two lines', () => {
    draw([BODY, CHANNEL], ['body']);
    for (const cell of [head('body'), cellOf('body')]) {
      expect(cell.style.width).toBe('100%');
      expect(cell.style.minWidth).toBe(FLOOR);
    }
    expect(drawn('body')).toHaveClass('line-clamp-2');
    expect(drawn('body')).not.toHaveClass('truncate');
    // The other column keeps its own width and line.
    expect(head('channel').style.width).toMatch(/^\d+px$/);
    expect(drawn('channel')).toHaveClass('truncate');
  });

  it('short values keep the floor at the width estimated for them, long ones at 200', () => {
    draw([{ header: 'Memo', accessorKey: 'channel' }, BODY], ['channel', 'body']);
    // 'Email' over ~8px a character and 48px of padding.
    for (const cell of [head('channel'), cellOf('channel')]) {
      expect(cell.style.width).toBe('50%');
      expect(cell.style.minWidth).toBe('88px');
    }
    expect(head('body').style.minWidth).toBe('200px');
  });

  it('two named columns share what is left', () => {
    draw([BODY, NOTE, CHANNEL], ['body', 'note']);
    expect(head('body').style.width).toBe('50%');
    expect(head('note').style.width).toBe('50%');
  });

  it('an authored width wins, and leaves the rest to the other long text', () => {
    draw([{ ...BODY, width: 320 }, NOTE, CHANNEL], ['body', 'note']);
    expect(head('body').style.width).toBe('320px');
    expect(head('note').style.width).toBe('100%');
  });

  it('a width the reader dragged wins', () => {
    draw([BODY, CHANNEL], ['body']);
    Object.defineProperty(head('body'), 'offsetWidth', { configurable: true, value: 500 });
    fireEvent.mouseDown(head('body').querySelector('.cursor-col-resize')!, { clientX: 500 });
    fireEvent.mouseMove(document, { clientX: 350 });
    fireEvent.mouseUp(document);
    expect(head('body').style.width).toBe('350px');
    expect(cellOf('body').style.minWidth).toBe('350px');
  });

  it('an authored wrap wins, either way', () => {
    draw([{ ...BODY, wrap: true }, { ...NOTE, wrap: false }, CHANNEL], ['body', 'note']);
    expect(drawn('body')).toHaveClass('whitespace-normal', 'break-words');
    expect(drawn('body')).not.toHaveClass('line-clamp-2');
    expect(drawn('note')).toHaveClass('truncate');
  });

  it('a masked column is never drawn as a long text', () => {
    draw([{ ...BODY, masked: true }, CHANNEL], ['body']);
    expect(head('body').style.width).toMatch(/px$/);
    expect(drawn('body')).toHaveClass('truncate');
  });
});
