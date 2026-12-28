// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46172 — a related list decides whether it is a document's lines
 * from its own child's definition, and never starts the read of the whole
 * object registry to do it (`metadata.objects` is a getter that does).
 *
 * CONTROL: a reader of `metadata.objects` under the same provider starts it,
 * so an `idle` here is the list's doing, not a provider that never reads.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { AdapterCtx, RecordContextProvider, SchemaRenderer, useMetadataSelector } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-detail';
import { MetadataProvider } from '../MetadataProvider';

const CHILD: Record<string, any> = {
  order_line: { name: 'order_line', fields: { product: { type: 'text', label: 'Product' }, order: { type: 'master_detail', reference: 'sales_order' } } },
  payment: { name: 'payment', fields: { product: { type: 'text', label: 'Product' }, order: { type: 'lookup', reference: 'sales_order' } } },
};

function makeAdapter() {
  const listed: string[] = [];
  return {
    listed,
    adapter: {
      find: async () => [{ id: 'r1', product: 'Anvil' }],
      aggregate: async () => [],
      getObjectSchema: async (name: string) => CHILD[name],
      getClient: () => ({
        meta: {
          getItems: async (type: string) => {
            listed.push(type);
            return { items: type === 'object' ? Object.values(CHILD) : [] };
          },
        },
      }),
    },
  };
}

const Status = () => <output data-testid="object-status">{useMetadataSelector((metadata) => metadata.getTypeStatus!('object'))}</output>;
const RegistryReader = () => <output data-testid="registry">{useMetadataSelector((metadata) => metadata.objects.length)}</output>;

function mount(objectName: string, extra?: React.ReactNode) {
  const { adapter, listed } = makeAdapter();
  const { container } = render(
    <AdapterCtx.Provider value={adapter as never}>
      <MetadataProvider adapter={adapter as never}>
        <RecordContextProvider objectName="sales_order" recordId="o1" data={{ id: 'o1' }} dataSource={adapter as never}>
          <SchemaRenderer schema={{ type: 'record:related_list', properties: { objectName, relationshipField: 'order', columns: ['product'] } } as never} />
        </RecordContextProvider>
        <Status />
        {extra}
      </MetadataProvider>
    </AdapterCtx.Provider>,
  );
  return { listed, list: () => container.querySelector('[data-related-list-head]')?.parentElement };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('a mounted related list leaves the object registry unread (objectstack#46172)', () => {
  it.each([
    ['a master-detail child, drawn as lines', 'order_line', 'border-0'],
    ['a lookup child, drawn as a card', 'payment', 'border'],
  ])('%s', async (_name, objectName, root) => {
    const { list, listed } = mount(objectName);
    await screen.findByText('Anvil');
    await waitFor(() => expect(list()?.className.split(/\s+/)).toContain(root));
    expect(screen.getByTestId('object-status')).toHaveTextContent('idle');
    expect(listed).not.toContain('object');
  });

  it('CONTROL — a reader of the registry starts that read', async () => {
    const { listed } = mount('payment', <RegistryReader />);
    await waitFor(() => expect(screen.getByTestId('registry')).toHaveTextContent('2'));
    expect(listed).toContain('object');
  });
});
