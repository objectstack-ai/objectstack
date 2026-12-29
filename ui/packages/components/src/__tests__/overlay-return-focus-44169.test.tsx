/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44169 — an authored `dialog`, `sheet` or `alert-dialog` gives
 * focus back to the control that opened it, and to that control's neighbour
 * when it is gone. Before, focus fell to the page body, and the next Tab
 * started at the top of the page.
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
// The first load of this module is paid here, during collection, and not inside a case's clock.
import '@object-ui/react-runtime';
import '../renderers';
import { SchemaRenderer } from '@object-ui/react';

afterEach(cleanup);

const OPEN = '[role="dialog"], [role="alertdialog"]';
const button = (name: string) => screen.getByRole('button', { name });
const node = (type: string, extra: Record<string, unknown> = {}) =>
  ({ type, title: 'Renew', cancelText: 'Keep', actionText: 'Go on', trigger: [{ type: 'button', label: 'Open' }], ...extra }) as never;

async function opened() {
  await waitFor(() => expect(document.querySelector(OPEN)).not.toBeNull());
  await waitFor(() => expect(document.querySelector(OPEN)).toContainElement(document.activeElement as HTMLElement));
}
async function closed() {
  await waitFor(() => expect(document.querySelector(OPEN)).toBeNull());
}

type User = ReturnType<typeof userEvent.setup>;
const escape = (user: User) => user.keyboard('{Escape}');
/** The corner X is the last button of a `dialog` or `sheet`; an `alert-dialog` has named buttons only. */
const corner = (user: User) => user.click([...document.querySelector(OPEN)!.querySelectorAll('button')].pop()!);
const named = (name: string) => (user: User) => user.click(button(name));

const CLOSES: Array<[string, string, (user: User) => Promise<void>]> = [
  ['dialog', 'Escape', escape],
  ['dialog', 'the close button', corner],
  ['sheet', 'Escape', escape],
  ['sheet', 'the close button', corner],
  ['alert-dialog', 'Escape', escape],
  ['alert-dialog', 'cancel', named('Keep')],
  ['alert-dialog', 'confirm', named('Go on')],
];

describe('an authored overlay returns focus to its opener (objectstack#44169)', () => {
  it.each(CLOSES)('%s: %s', async (type, _how, close) => {
    const user = userEvent.setup();
    render(<><button>Before</button><SchemaRenderer schema={node(type)} /><button>After</button></>);
    // Twice: the opener is read at each opening.
    for (let round = 0; round < 2; round += 1) {
      act(() => button('Open').focus());
      await user.keyboard('{Enter}');
      await opened();
      await close(user);
      await closed();
      await waitFor(() => expect(button('Open')).toHaveFocus());
    }
  });

  it('a click that leaves the button unfocused, as Safari does, still returns to it', async () => {
    const user = userEvent.setup();
    render(<SchemaRenderer schema={node('dialog')} />);
    act(() => button('Open').click());
    await opened();
    await escape(user);
    await closed();
    await waitFor(() => expect(button('Open')).toHaveFocus());
  });

  it('an overlay that starts open (`defaultOpen`) returns to its trigger', async () => {
    const user = userEvent.setup();
    render(<SchemaRenderer schema={node('dialog', { defaultOpen: true })} />);
    await opened();
    await escape(user);
    await closed();
    await waitFor(() => expect(button('Open')).toHaveFocus());
  });

  it('a trigger that wraps two buttons returns to the one that was pressed', async () => {
    const user = userEvent.setup();
    const trigger = [{ type: 'flex', children: [{ type: 'button', label: 'First' }, { type: 'button', label: 'Second' }] }];
    render(<SchemaRenderer schema={node('dialog', { trigger })} />);
    act(() => button('Second').focus());
    await user.keyboard('{Enter}');
    await opened();
    await escape(user);
    await closed();
    await waitFor(() => expect(button('Second')).toHaveFocus());
  });

  it('a dialog inside a dialog returns to its own opener, then the outer one to its own', async () => {
    const user = userEvent.setup();
    render(<SchemaRenderer schema={node('dialog', { content: [node('sheet', { title: 'Inner', trigger: [{ type: 'button', label: 'More' }] })] })} />);
    await user.click(button('Open'));
    await opened();
    await user.click(button('More'));
    await screen.findByText('Inner');
    await waitFor(() => expect(screen.getByText('Inner').closest(OPEN)).toContainElement(document.activeElement as HTMLElement));
    await escape(user);
    await waitFor(() => expect(screen.queryByText('Inner')).toBeNull());
    await waitFor(() => expect(button('More')).toHaveFocus());
    await escape(user);
    await closed();
    await waitFor(() => expect(button('Open')).toHaveFocus());
  });
});

it('a dialog and the one inside it close together: focus returns to the outer opener (objectstack#44169)', async () => {
  const user = userEvent.setup();
  const inner = node('sheet', { title: 'Inner', trigger: [{ type: 'button', label: 'More' }] });
  const Host = () => {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Start</button>
        <button>After</button>
        <SchemaRenderer schema={node('dialog', { trigger: undefined, content: [inner] })} open={open} onOpenChange={setOpen} />
        <div data-testid="finish" onClick={() => setOpen(false)} />
      </>
    );
  };
  render(<Host />);
  await user.click(button('Start'));
  await opened();
  await user.click(button('More'));
  await screen.findByText('Inner');
  act(() => screen.getByTestId('finish').click());
  await closed();
  await waitFor(() => expect(button('Start')).toHaveFocus());
});

describe('the opener is gone when the overlay closes (objectstack#44169)', () => {
  const rows = (gone: 'none' | 'row', last: boolean) => (
    <main>
      <button>Top</button>
      <ul>
        <li><button>Row 1</button></li>
        {gone !== 'row' && (
          <li><button>Edit</button></li>
        )}
        {!last && <li><button>Row 3</button></li>}
      </ul>
    </main>
  );

  /** Opened by the host's own button: the overlay outlives the control that opened it. */
  async function openFromEdit(type: string, last: boolean, gone: 'opener' | 'row') {
    const user = userEvent.setup();
    const Host = ({ state }: { state: 'none' | 'row' }) => {
      const [open, setOpen] = React.useState(false);
      return (
        <div onClick={(event) => { if ((event.target as Element).textContent === 'Edit') setOpen(true); }}>
          {rows(state, last)}
          <SchemaRenderer schema={node(type, { trigger: undefined })} open={open} onOpenChange={setOpen} />
        </div>
      );
    };
    const view = render(<Host state="none" />);
    act(() => button('Edit').focus());
    await user.keyboard('{Enter}');
    await opened();
    if (gone === 'row') view.rerender(<Host state="row" />);
    else act(() => screen.getByText('Edit').setAttribute('disabled', ''));
    await escape(user);
    await closed();
  }

  it.each(['dialog', 'sheet', 'alert-dialog'])('%s: its row left, so the next row\'s control has focus', async (type) => {
    await openFromEdit(type, false, 'row');
    await waitFor(() => expect(button('Row 3')).toHaveFocus());
  });

  it('it was the last row, so the row before it has focus', async () => {
    await openFromEdit('dialog', true, 'row');
    await waitFor(() => expect(button('Row 1')).toHaveFocus());
  });

  it('it is still drawn but takes no focus, so its neighbour has focus', async () => {
    await openFromEdit('dialog', false, 'opener');
    await waitFor(() => expect(button('Row 3')).toHaveFocus());
  });
});
