/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44279 — a record form gives focus back to the control that opened
 * it, as a dialog and as a side drawer. The form has no trigger for Radix to
 * return to, so focus fell to the page body.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { registerAllFields } from '@object-ui/fields';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@object-ui/components';
import type { DataSource } from '@object-ui/types';
import type { ObjectForm } from '../ObjectForm';
import { ObjectFormContainer } from '../ObjectFormContainer';

registerAllFields();
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const dataSource = () =>
  ({
    getObjectSchema: vi.fn().mockResolvedValue({ name: 'task', fields: { title: { type: 'text', label: 'Title' } } }),
    find: vi.fn().mockResolvedValue({ data: [] }),
    findOne: vi.fn(),
    create: vi.fn().mockResolvedValue({ id: 'T1', title: 'Ship it' }),
    update: vi.fn(),
  }) as unknown as DataSource;

type Shape = 'modal' | 'drawer';
const SHAPES: Array<[string, Shape]> = [['the dialog', 'modal'], ['the drawer', 'drawer']];

interface HostProps {
  shape: Shape;
  /** What the page draws around the form; `ask` asks for the form. */
  page: (ask: () => void, at: { asked: boolean; saved: boolean }) => React.ReactNode;
  /** The form's code, still on its way when it is asked for. */
  loaded?: Promise<void>;
  onSaved?: () => void;
}

function Host({ shape, page, loaded, onSaved }: HostProps) {
  const [ds] = React.useState(dataSource);
  const [asked, setAsked] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const ask = async () => {
    setAsked(true);
    await loaded;
    setOpen(true);
  };
  return (
    <>
      {page(() => void ask(), { asked, saved })}
      {open && (
        <ObjectFormContainer
          schema={{
            type: 'object-form',
            objectName: 'task',
            mode: 'create',
            formType: shape,
            title: 'New task',
            open: true,
            onOpenChange: (next: boolean) => { if (!next) setOpen(false); },
            onSuccess: () => { onSaved?.(); setSaved(true); setOpen(false); },
          } as unknown as React.ComponentProps<typeof ObjectForm>['schema']}
          dataSource={ds}
        />
      )}
    </>
  );
}

const button = (name: string) => screen.getByRole('button', { name });
const toolbar: HostProps['page'] = (ask) => (
  <>
    <button>Before</button>
    <span><button onClick={ask}>New</button></span>
    <button>After</button>
  </>
);

type User = ReturnType<typeof userEvent.setup>;

async function press(user: User, name: string) {
  act(() => button(name).focus());
  await user.keyboard('{Enter}');
}
/** The form is open, and its first field has focus (objectui#13130, objectui#13219). */
async function opened() {
  const title = await screen.findByLabelText('Title');
  await waitFor(() => expect(document.activeElement).toBe(title));
}
async function closed(name = 'New task') {
  await waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull());
}
const holdsFocus = (name: string) => waitFor(() => expect(document.activeElement).toBe(button(name)));

const escape = (user: User) => user.keyboard('{Escape}');

describe.each(SHAPES)('%s of a record form returns focus to its opener (objectstack#44279)', (_name, shape) => {
  it.each<[string, (user: User) => Promise<void>]>([
    ['Escape', escape],
    ['the close button', (user) => user.click(button('Close'))],
    ['Cancel', (user) => user.click(button('Cancel'))],
    ['a save', async (user) => {
      await user.keyboard('Ship it');
      await user.click(button('Create'));
    }],
  ])('%s', async (_way, close) => {
    const user = userEvent.setup();
    render(<Host shape={shape} page={toolbar} />);
    // Twice: the opener is read at each opening.
    for (let round = 0; round < 2; round += 1) {
      await press(user, 'New');
      await opened();
      await close(user);
      await closed();
      await holdsFocus('New');
    }
  });

  it('the opener is gone: the control after it has focus', async () => {
    const user = userEvent.setup();
    render(<Host shape={shape} page={(ask, { asked }) => (
      <>
        <button>Before</button>
        {!asked && <span><button onClick={ask}>New</button></span>}
        <button>After</button>
      </>
    )} />);
    await press(user, 'New');
    await opened();
    await escape(user);
    await closed();
    await holdsFocus('After');
  });

  it('a row’s menu: its button has focus', async () => {
    const user = userEvent.setup();
    render(<Host shape={shape} page={(ask) => (
      <>
        <button>Before</button>
        <DropdownMenu>
          <DropdownMenuTrigger>Row actions</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>View</DropdownMenuItem>
            <DropdownMenuItem onSelect={ask}>Edit</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button>After</button>
      </>
    )} />);
    await press(user, 'Row actions');
    await screen.findByRole('menuitem', { name: 'Edit' });
    await user.keyboard('{ArrowDown}{Enter}');
    await opened();
    await escape(user);
    await closed();
    await holdsFocus('Row actions');
  });
});

describe('a record form that opens after its press (objectstack#44279)', () => {
  /** The console's first form of a session: the page is drawn anew before the form opens. */
  it('the page was drawn anew meanwhile: the same button has focus, not another of its name', async () => {
    const user = userEvent.setup();
    let arrive!: () => void;
    const loaded = new Promise<void>((resolve) => { arrive = resolve; });
    render(<Host shape="modal" loaded={loaded} page={(ask, { asked }) => (
      <ul key={String(asked)}>
        {['one', 'two', 'three'].map((row) => <li key={row} data-row={row}><button onClick={ask}>Edit</button></li>)}
      </ul>
    )} />);
    const edit = () => document.querySelector<HTMLElement>('[data-row="two"] button')!;
    const pressed = edit();
    act(() => pressed.focus());
    await user.keyboard('{Enter}');
    expect(pressed.isConnected).toBe(false);
    await act(async () => arrive());
    await opened();
    await escape(user);
    await closed();
    await waitFor(() => expect(document.activeElement).toBe(edit()));
  });

  it('the user moved on by Tab while it loaded: the button that was pressed has focus', async () => {
    const user = userEvent.setup();
    let arrive!: () => void;
    const loaded = new Promise<void>((resolve) => { arrive = resolve; });
    render(<Host shape="modal" loaded={loaded} page={toolbar} />);
    await press(user, 'New');
    await user.tab();
    expect(document.activeElement).toBe(button('After'));
    await act(async () => arrive());
    await opened();
    await escape(user);
    await closed();
    await holdsFocus('New');
  });

  it('opened from inside a dialog that closes with it: that dialog’s own trigger has focus', async () => {
    const user = userEvent.setup();
    render(<Host shape="modal" page={(ask) => <Picker onCreate={ask} />} />);
    await press(user, 'Choose');
    await screen.findByRole('dialog', { name: 'Picker' });
    await user.click(button('Create new'));
    await opened();
    await escape(user);
    await closed();
    await holdsFocus('Choose');
  });
});

/** A phone's lookup: the choices are a dialog, and creating one closes it. */
function Picker({ onCreate }: { onCreate: () => void }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <>
      <button aria-controls={open ? id : undefined} onClick={() => setOpen(true)}>Choose</button>
      <button>After</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent id={id} aria-describedby={undefined}>
          <DialogTitle>Picker</DialogTitle>
          <button onClick={() => { setOpen(false); onCreate(); }}>Create new</button>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe('a save that leads somewhere keeps the user there (objectstack#44279)', () => {
  async function save(host: Pick<HostProps, 'page' | 'onSaved'>) {
    const user = userEvent.setup();
    render(<Host shape="modal" {...host} />);
    const opener = button('New');
    await press(user, 'New');
    await opened();
    const asked = vi.spyOn(opener, 'focus');
    await user.keyboard('Ship it');
    await user.click(button('Create'));
    await closed();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing happens: Radix returns focus in a timer set as the content left, and this one runs after it
    await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
    return asked;
  }

  it('the new record’s drawer opened, and takes no focus of its own: the button behind it is left alone', async () => {
    const asked = await save({ page: (ask, at) => (
      <>
        {toolbar(ask, at)}
        {at.saved && <div role="dialog" aria-label="The new record" data-state="open" />}
      </>
    ) });
    expect(asked).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it('another page opened: a control that is still drawn is left alone', async () => {
    const asked = await save({ page: toolbar, onSaved: () => window.history.replaceState(null, '', '/task/T1') });
    expect(asked).not.toHaveBeenCalled();
  });
});
