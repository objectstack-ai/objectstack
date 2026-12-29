/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46763 — where the page's reader may only read its record, no
 * block draws an action that runs on it. What opens an address stays, and so
 * does what the host draws for itself.
 */

import * as React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, RecordContextProvider, RecordWritesWithheldContext } from '@object-ui/react';
// Registers the blocks at module scope, not in a hook (objectui#3010).
import '../renderers';
// Paid at collection: `react-page` reaches it through a dynamic import
// (`pnpm check:test-source-alias`).
import '@object-ui/react-runtime';

const SUBMIT = { name: 'submit', label: 'Submit', type: 'script', target: '1', icon: 'check', locations: ['record_page'] };
const PRINT = { name: 'print', label: 'Print', type: 'url', target: '/print', icon: 'printer', locations: ['record_page'] };
const HOST_SHARE = { name: 'sys_share', label: 'Share', type: 'script', locations: ['record_page'], onClick: () => {} };

function Block({ schema }: { schema: Record<string, unknown> }) {
  const Component = ComponentRegistry.get(String(schema.type));
  if (!Component) throw new Error(`${schema.type} not registered`);
  // eslint-disable-next-line react-hooks/static-components -- a registered component (stable), not one created during render
  return <Component schema={schema} />;
}
const page = (schema: Record<string, unknown>, withheld: boolean) => (
  <ActionProvider>
    <RecordContextProvider objectName="order" recordId="o-1" data={{ id: 'o-1' }} objectSchema={{ name: 'order', label: 'Order' }} headerSystemActions={[HOST_SHARE]}>
      <RecordWritesWithheldContext.Provider value={withheld}>
        <Block schema={schema} />
      </RecordWritesWithheldContext.Provider>
    </RecordContextProvider>
  </ActionProvider>
);
const single = (type: string, action: Record<string, unknown>) =>
  type === 'element:button'
    ? { type, properties: { label: action.label, action } }
    : { ...action, type, actionType: action.type };

describe('a reader who may only read the record is offered no action on it (objectstack#46763)', () => {
  it.each(['action:button', 'action:icon', 'element:button'])('%s: not drawn; one that opens an address is', (type) => {
    const { rerender, container } = render(page(single(type, SUBMIT), false));
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
    rerender(page(single(type, SUBMIT), true));
    expect(container.querySelector('button')).toBeNull();
    rerender(page(single(type, PRINT), true));
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
  });

  it.each([
    ['page:header', { type: 'page:header', title: 'Order' }],
    ['action:bar', { type: 'action:bar', location: 'record_page' }],
    ['action:group', { type: 'action:group', display: 'inline' }],
  ])('%s: draws the others alone', (_type, block) => {
    const { rerender } = render(page({ ...block, actions: [SUBMIT, PRINT] }, false));
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
    rerender(page({ ...block, actions: [SUBMIT, PRINT] }, true));
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
  });

  it('page:header: the host\'s own entry stays', async () => {
    render(page({ type: 'page:header', title: 'Order', actions: [SUBMIT] }, true));
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    const more = screen.queryByRole('button', { name: 'More actions' });
    if (more) await userEvent.setup().click(more);
    expect(await screen.findByText('Share')).toBeInTheDocument();
  });

  it.each([
    ['action:menu', { type: 'action:menu', label: 'More' }],
    ['action:group', { type: 'action:group', label: 'More', display: 'dropdown' }],
  ])('%s: its menu lists the others, and with none left it is not drawn', async (_type, block) => {
    const { rerender, container } = render(page({ ...block, actions: [SUBMIT, PRINT] }, true));
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    await waitFor(() => expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Print']));
    rerender(page({ ...block, actions: [SUBMIT] }, true));
    expect(container.querySelector('button')).toBeNull();
  });

  it('action:bar: the place a withheld action would take goes to the next one', () => {
    const more = ['a', 'b', 'c'].map((name) => ({ ...PRINT, name, label: `Open ${name}` }));
    render(page({ type: 'action:bar', location: 'record_page', maxVisible: 3, actions: [SUBMIT, ...more] }, true));
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Open a', 'Open b', 'Open c']);
  });
});
