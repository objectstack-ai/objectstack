/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:related_list.variant` (objectstack#41482): `bare` drops the list's
 * own card (outline, fill, side inset) for a list already inside a
 * `page:card`. Absent or `card` keeps it. Every state of the list follows the
 * key: rows, empty, load failed, filter refused.
 *
 * Every case mounts the authored document through the real `SchemaRenderer`,
 * a real `page:card` around the list.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { RecordContextProvider, SchemaRenderer } from '@object-ui/react';
// Registers `page:card` and `record:related_list`.
import '@object-ui/components';
import '../index';

/** Desktop, pinned (objectui#8399): under 768px a table related list is a card gallery. */
beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => cleanup());

const ROWS = [{ id: 'c1', name: 'Alice' }, { id: 'c2', name: 'Bob' }];

function mount(props: Record<string, unknown>, find: () => Promise<unknown> = async () => ROWS) {
  const dataSource = {
    find: vi.fn(find),
    getObjectSchema: vi.fn(async (name: string) => ({ name, fields: { name: { type: 'text', label: 'Name' } } })),
  };
  const page = {
    type: 'page:card',
    properties: {
      title: 'Contacts',
      children: [{
        type: 'record:related_list',
        properties: { objectName: 'contact', relationshipField: 'account_id', columns: ['name'], ...props },
      }],
    },
  };
  return render(
    <RecordContextProvider objectName="account" recordId="ACC-1" dataSource={dataSource as never}>
      <SchemaRenderer schema={page as never} />
    </RecordContextProvider>,
  );
}

/** The list's own card: the nearest card root around its header. */
const parts = (container: HTMLElement) => {
  const head = container.querySelector<HTMLElement>('[data-related-list-head]')!;
  const root = head.parentElement!;
  return { head, root, content: head.nextElementSibling as HTMLElement | null };
};

const expectCard = ({ root, head }: { root: HTMLElement; head: HTMLElement }) => {
  expect(root).toHaveClass('border', 'border-border/60');
  expect(root).not.toHaveClass('border-0');
  expect(head).toHaveClass('px-4');
};
const expectBare = ({ root, head }: { root: HTMLElement; head: HTMLElement }) => {
  expect(root).toHaveClass('border-0', 'bg-transparent', 'shadow-none');
  expect(root).not.toHaveClass('border-border/60');
  expect(head).toHaveClass('px-0');
  expect(head).not.toHaveClass('px-4');
};

describe('record:related_list.variant inside a page:card (objectstack#41482)', () => {
  it.each([undefined, 'card'])('%s: the list draws its own card', async (variant) => {
    const { container } = mount(variant ? { variant } : {});
    await screen.findByText('Alice');
    const list = parts(container);
    expectCard(list);
    // The table runs to the card's edges: one box, not two (objectstack#46172).
    expect(list.content).toHaveClass('p-0');
    expect(list.content!.querySelector('[data-table-scroll-box]')).not.toHaveClass('border');
  });

  it('bare: no card of its own, the same title, count and rows', async () => {
    const { container } = mount({ variant: 'bare', title: 'People' });
    await screen.findByText('Alice');
    const list = parts(container);
    expectBare(list);
    expect(list.content).toHaveClass('p-0');
    expect(list.content).not.toHaveClass('px-4');
    expect(list.head).toHaveTextContent('People');
    expect(list.head).toHaveTextContent('2');
    expect(screen.getByText('Bob')).toBeInTheDocument();
    // The surrounding page:card keeps its own outline.
    expect(list.root.parentElement!.closest('.border')).not.toBeNull();
  });

  it('bare and empty: no card and no empty fill', async () => {
    const { container } = mount({ variant: 'bare' }, async () => []);
    await screen.findByText(/no records you can see/i);
    const list = parts(container);
    expectBare(list);
    expect(list.root).not.toHaveClass('bg-muted/10');
  });

  it('bare and load failed: the message sits on the same edge as the title', async () => {
    const { container } = mount({ variant: 'bare' }, async () => { throw new Error('boom'); });
    await screen.findByTestId('related-list-load-failed');
    const list = parts(container);
    expectBare(list);
    expect(list.content).toHaveClass('p-0');
  });

  it('bare and filter refused: the refusal draws no card either', async () => {
    mount({ variant: 'bare', filter: { name: { $nonsense: 1 } } });
    const refusal = await screen.findByTestId('related-list-malformed-filter');
    const root = refusal.closest<HTMLElement>('[data-related-list-variant]')!;
    expect(root).toHaveClass('border-0');
    expect(refusal.parentElement).toHaveClass('p-0');
  });

  // The rows are cards there, so neither draws a card round them (objectstack#46172).
  it.each(['bare', 'card'])('phone, %s: no card round the row cards, which start at the title\'s edge', async (variant) => {
    const seen = vi.fn();
    const Gallery = ({ schema }: { schema: { className?: string } }) => {
      seen(schema.className);
      return <div data-testid="gallery" />;
    };
    ComponentRegistry.register('object-gallery', Gallery as never);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const { container } = mount({ variant });
      await screen.findByTestId('gallery');
      expect(seen).toHaveBeenLastCalledWith('p-0');
      expectBare(parts(container));
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    }
  });
});
