/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import { FocusedDrawerContent } from '../custom/focused-drawer-content';
import { Drawer, DrawerTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui';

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

describe('a bottom drawer drawn by a host (objectstack#44179)', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  const drawer = (name: string) => screen.findByRole('dialog', { name });

  /** By keyboard: the primitive's own drag reads a transform this environment does not compute. */
  async function press(user: ReturnType<typeof userEvent.setup>, name: string) {
    act(() => button(name).focus());
    await user.keyboard('{Enter}');
  }

  /** Closes the drawer and ends its slide out, which no animation does here. */
  async function escape(user: ReturnType<typeof userEvent.setup>, open: HTMLElement) {
    await user.keyboard('{Escape}');
    expect(open).toHaveAttribute('data-state', 'closed');
    const slideOut = Object.assign(new Event('animationend'), { animationName: getComputedStyle(open).animationName });
    act(() => { open.dispatchEvent(slideOut); });
    await waitFor(() => expect(open).not.toBeInTheDocument());
  }

  /** A drawer with no trigger of its own: the host's button opens it. */
  function Host({ title, opener, children }: { title: string; opener: (open: () => void) => React.ReactNode; children?: React.ReactNode }) {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        {opener(() => setOpen(true))}
        <Drawer open={open} onOpenChange={setOpen}>
          <FocusedDrawerContent aria-describedby={undefined} data-testid={title} className="max-h-96">
            <DrawerTitle>{title}</DrawerTitle>
            {children}
          </FocusedDrawerContent>
        </Drawer>
      </>
    );
  }
  const plain = (label: string) => (open: () => void) => <button type="button" onClick={open}>{label}</button>;

  it('takes the focus, keeps what the host puts on it, and gives the focus back to the button', async () => {
    const user = userEvent.setup();
    render(<><button type="button">Before</button><Host title="Panel" opener={plain('Open')}><input aria-label="Name" /></Host></>);
    // Twice: the opener is read at each opening.
    for (let round = 0; round < 2; round += 1) {
      await press(user, 'Open');
      const panel = await drawer('Panel');
      await waitFor(() => expect(panel).toHaveFocus());
      expect(panel).toHaveClass('outline-none', 'max-h-96');
      expect(panel).toHaveAttribute('data-testid', 'Panel');
      await escape(user, panel);
      await waitFor(() => expect(button('Open')).toHaveFocus());
    }
  });

  it('a control in it that focuses itself keeps the focus, and Escape still gives it back', async () => {
    const user = userEvent.setup();
    render(<Host title="Panel" opener={plain('Open')}><input aria-label="Name" autoFocus /><button type="button">Save</button></Host>);
    await press(user, 'Open');
    const panel = await drawer('Panel');
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(button('Save')).toHaveFocus();
    await escape(user, panel);
    await waitFor(() => expect(button('Open')).toHaveFocus());
  });

  it('the button that opened it is gone, so its neighbour has the focus', async () => {
    const user = userEvent.setup();
    const Rows = () => {
      const [rows, setRows] = React.useState(['Row 1', 'Row 2', 'Row 3']);
      return (
        <>
          <button type="button">Top</button>
          <Host title="Panel" opener={(open) => <ul>{rows.map((row) => <li key={row}><button type="button" onClick={open}>{row}</button></li>)}</ul>}>
            <button type="button" onClick={() => setRows(['Row 1', 'Row 3'])}>Delete</button>
          </Host>
        </>
      );
    };
    render(<Rows />);
    await press(user, 'Row 2');
    const panel = await drawer('Panel');
    await press(user, 'Delete');
    await escape(user, panel);
    await waitFor(() => expect(button('Row 3')).toHaveFocus());
  });

  it('opened from a menu item, it gives the focus back to the button of the menu', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Host
          title="Panel"
          opener={(open) => (
            <DropdownMenu>
              <DropdownMenuTrigger>More</DropdownMenuTrigger>
              <DropdownMenuContent><DropdownMenuItem onSelect={open}>Edit</DropdownMenuItem></DropdownMenuContent>
            </DropdownMenu>
          )}
        />
        <button type="button">Last</button>
      </>,
    );
    await press(user, 'More');
    await screen.findByRole('menuitem', { name: 'Edit' });
    await user.keyboard('{Enter}');
    const panel = await drawer('Panel');
    await waitFor(() => expect(panel).toHaveFocus());
    await escape(user, panel);
    await waitFor(() => expect(button('More')).toHaveFocus());
  });

  it('opened from inside another drawer, each gives the focus back to its own button', async () => {
    const user = userEvent.setup();
    render(<Host title="Outer" opener={plain('Open')}><Host title="Inner" opener={plain('Pick')} /></Host>);
    await press(user, 'Open');
    const outer = await drawer('Outer');
    await waitFor(() => expect(outer).toHaveFocus());
    await press(user, 'Pick');
    const inner = await drawer('Inner');
    await waitFor(() => expect(inner).toHaveFocus());
    await escape(user, inner);
    await waitFor(() => expect(button('Pick')).toHaveFocus());
    await escape(user, outer);
    await waitFor(() => expect(button('Open')).toHaveFocus());
  });
});
