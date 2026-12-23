/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44072 — an authored `drawer` takes the keyboard focus when it
 * opens, keeps it, closes on Escape and gives it back to its trigger.
 *
 * vaul lets a drawer take no focus unless it is told to, so Tab walked the page
 * behind it. The drawer's own element takes it, and not its first field: a
 * focused field raises a phone's keyboard over the drawer.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, render, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider } from '@object-ui/react';
// Registers the authored components these cases draw, at module scope.
import '../renderers/basic/text';
import '../renderers/form/button';
import '../renderers/form/input';
import '../renderers/overlay/drawer';

afterEach(cleanup);

const SCHEMA = {
  type: 'drawer',
  title: 'Guide',
  description: 'What the next person needs to know',
  trigger: [{ type: 'button', label: 'Open guide' }],
  content: [{ type: 'input', id: 'note', placeholder: 'Write a note' }, { type: 'button', label: 'Save note' }],
};

async function openDrawer(user: ReturnType<typeof userEvent.setup>, schema: Record<string, unknown> = SCHEMA) {
  const Drawer = ComponentRegistry.get('drawer')!;
  render(
    <ActionProvider>
      <Drawer schema={schema} className="max-h-96" />
      <button type="button">Behind the drawer</button>
    </ActionProvider>,
  );
  const trigger = screen.getByRole('button', { name: 'Open guide' });
  await user.click(trigger);
  return { trigger, drawer: await screen.findByRole('dialog', { name: 'Guide' }) };
}

describe('an authored drawer and the keyboard (objectstack#44072)', () => {
  it('takes the focus itself, not its first field', async () => {
    const { drawer } = await openDrawer(userEvent.setup());
    await waitFor(() => expect(drawer).toHaveFocus());
    expect(screen.getByPlaceholderText('Write a note')).not.toHaveFocus();
  });

  it('Tab walks its controls and stays inside, both ways', async () => {
    const user = userEvent.setup();
    const { drawer } = await openDrawer(user);
    await waitFor(() => expect(drawer).toHaveFocus());

    const note = screen.getByPlaceholderText('Write a note');
    const save = screen.getByRole('button', { name: 'Save note' });
    await user.tab();
    expect(note).toHaveFocus();
    await user.tab();
    expect(save).toHaveFocus();
    await user.tab();
    expect(note).toHaveFocus();
    await user.tab({ shift: true });
    expect(save).toHaveFocus();
  });

  it('Escape closes it and gives the focus back to its trigger', async () => {
    const user = userEvent.setup();
    const { trigger, drawer } = await openDrawer(user);
    await waitFor(() => expect(drawer).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(drawer).toHaveAttribute('data-state', 'closed');
    // jsdom runs no animation: the end of the slide out is what unmounts it.
    const slideOut = Object.assign(new Event('animationend'), { animationName: getComputedStyle(drawer).animationName });
    act(() => { drawer.dispatchEvent(slideOut); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('takes the focus with no control in it too', async () => {
    const user = userEvent.setup();
    const { drawer } = await openDrawer(user, { ...SCHEMA, content: [{ type: 'text', content: 'Read me' }] });
    await waitFor(() => expect(drawer).toHaveFocus());
    await user.tab();
    expect(drawer).toHaveFocus();
  });

  it('draws no outline around itself and keeps an authored class', async () => {
    const { drawer } = await openDrawer(userEvent.setup());
    expect(drawer).toHaveClass('outline-none', 'max-h-96');
  });
});
