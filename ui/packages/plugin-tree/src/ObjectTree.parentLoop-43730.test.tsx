import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { describe, it, expect, afterEach } from 'vitest';
import { ObjectTree } from './ObjectTree';

/**
 * Stored data can hold a parent loop (A under B while B is under A). No root
 * leads to one, so its records and everything below them were drawn nowhere
 * while the footer still counted them. Every record is drawn, exactly once,
 * and each stays editable from its row.
 */
afterEach(cleanup);

type Row = { id: string; parent?: string | { id: string } | null };

async function drawn(rows: Row[], extra: Record<string, unknown> = {}): Promise<string[]> {
  const data = rows.map((r) => ({ ...r, name: `rec-${r.id}` }));
  const schema: any = {
    type: 'object-tree', objectName: 'area', parentField: 'parent', labelField: 'name', fields: ['name'], data, ...extra,
  };
  render(<ObjectTree schema={schema} data={data} />);
  await waitFor(() => expect(screen.getByTestId('object-tree')).toBeTruthy());
  return rowsNow();
}

/** Each drawn row as `id@depth`, top to bottom. */
const rowsNow = (): string[] =>
  screen.getAllByTestId('object-tree-row').map(
    (row) => `${/rec-(\w+)/.exec(row.textContent ?? '')?.[1]}@${row.getAttribute('data-depth')}`,
  );

describe('a stored parent loop in the tree view (#43730)', () => {
  it('draws two records that are each other\'s parent, from the first in list order', async () => {
    expect(await drawn([{ id: 'x' }, { id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }])).toEqual(['x@0', 'a@0', 'b@1']);
  });

  it('keeps a record below the loop under its own parent, also when it comes first in the list', async () => {
    expect(await drawn([{ id: 'k', parent: 'b' }, { id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }]))
      .toEqual(['a@0', 'b@1', 'k@2']);
  });

  it('draws a longer loop and two separate loops, each record once', async () => {
    expect(await drawn([
      { id: 'a', parent: 'c' }, { id: 'b', parent: 'a' }, { id: 'c', parent: 'b' },
      { id: 'm', parent: 'n' }, { id: 'n', parent: 'm' },
    ])).toEqual(['a@0', 'b@1', 'c@2', 'm@0', 'n@1']);
  });

  it('reads an expanded parent the same way', async () => {
    expect(await drawn([{ id: 'a', parent: { id: 'b' } }, { id: 'b', parent: { id: 'a' } }])).toEqual(['a@0', 'b@1']);
  });

  it('a record under itself stays a root, with its children below it', async () => {
    expect(await drawn([{ id: 'a', parent: 'a' }, { id: 'k', parent: 'a' }])).toEqual(['a@0', 'k@1']);
  });

  it('a loop member opens and closes like any other row', async () => {
    expect(await drawn([{ id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }], { defaultExpandedDepth: 0 })).toEqual(['a@0']);
    fireEvent.click(screen.getAllByTestId('object-tree-row')[0].querySelector('button')!);
    await waitFor(() => expect(rowsNow()).toEqual(['a@0', 'b@1']));
  });

  it('a tree with no loop is drawn as before', async () => {
    expect(await drawn([{ id: 'b', parent: 'a' }, { id: 'a' }, { id: 'o', parent: 'gone' }])).toEqual(['a@0', 'b@1', 'o@0']);
  });
});
