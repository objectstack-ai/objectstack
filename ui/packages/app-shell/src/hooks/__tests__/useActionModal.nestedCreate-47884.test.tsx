/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47884: a record made from a lookup inside another lookup's create
 * window. The second window took the place of the first one, which was lost
 * with everything typed in it, while a message said that it had worked.
 *
 * Real: the record forms, the lookup fields, the action runner and the hook.
 * The new ticket's own form is drawn by the page, as the console draws it; the
 * windows opened from it are the hook's.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
// The first load of these modules is paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { ActionProvider, MetadataCtx } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ModalForm } from '@object-ui/plugin-form';
import { useActionModal } from '../useActionModal';

registerAllFields();

const text = (label: string) => ({ type: 'text', label });
const lookup = (label: string, reference: string) => ({ type: 'lookup', label, reference });
const OBJECTS = [
  { name: 'ticket', label: 'Ticket', nameField: 'subject', fields: { subject: text('Subject'), contact: lookup('Contact', 'contact') } },
  { name: 'contact', label: 'Contact', nameField: 'name', fields: { name: text('Contact name'), phone: text('Phone'), company: lookup('Company', 'company') } },
  { name: 'company', label: 'Company', nameField: 'name', fields: { name: text('Company name'), country: lookup('Country', 'country') } },
  { name: 'country', label: 'Country', nameField: 'name', fields: { name: text('Country name') } },
];

const create = vi.fn();
const rows: Record<string, Record<string, unknown>[]> = {};
const dataSource: any = {
  getObjectSchema: async (name: string) => OBJECTS.find((o) => o.name === name),
  find: async (name: string) => ({ data: rows[name] ?? [], total: rows[name]?.length ?? 0 }),
  findOne: async (name: string, id: string) => rows[name]?.find((row) => row.id === id) ?? null,
  create,
};
const metadata: any = {
  apps: [], objects: OBJECTS, dashboards: [], reports: [], pages: [],
  loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
  getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
};

beforeEach(() => {
  create.mockReset().mockImplementation(async (name: string, values: Record<string, unknown>) => {
    const row = { id: `${name}_1`, ...values };
    (rows[name] ??= []).push(row);
    return row;
  });
});
afterEach(() => {
  cleanup();
  for (const name of Object.keys(rows)) delete rows[name];
});

let openWindow: ReturnType<typeof useActionModal>['modalHandler'];
const ticketSaved = vi.fn();

function Console({ ticket = true }: { ticket?: boolean }) {
  const { modalHandler, modalElement } = useActionModal(dataSource);
  React.useEffect(() => { openWindow = modalHandler; });
  return (
    <ActionProvider onModal={modalHandler}>
      {ticket && (
        <ModalForm
          schema={{
            type: 'object-form', formType: 'modal', objectName: 'ticket', mode: 'create', title: 'Create Ticket',
            fields: ['subject', 'contact'], open: true, onSuccess: ticketSaved,
          }}
          dataSource={dataSource}
        />
      )}
      {modalElement}
    </ActionProvider>
  );
}
const draw = (props?: React.ComponentProps<typeof Console>) => render(
  <MetadataCtx.Provider value={metadata}><Console {...props} /></MetadataCtx.Provider>,
);

/** One press of Back, until the document has moved. */
const back = () => act(async () => {
  const moved = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true, capture: true }); });
  window.history.back();
  await moved;
});

type User = ReturnType<typeof userEvent.setup>;

/** Every window on the page, the covered ones too, from the lowest to the top one. */
const windows = () => screen.queryAllByRole('dialog', { hidden: true }).map((dialog) =>
  within(dialog).queryAllByRole('heading', { hidden: true })[0]?.textContent);
/** The window a person can use: the others are hidden from assistive technology. */
const top = (name: string) => screen.findByRole('dialog', { name });
const box = (dialog: HTMLElement, label: string) => within(dialog).findByRole('textbox', { name: label });

/** In `from`'s window, opens the lookup `field` and presses `Create new`. */
async function createFrom(user: User, from: string, field: string) {
  const dialog = await top(from);
  await user.click(await within(dialog).findByTestId(`lookup-trigger-${field}`));
  await user.click(await screen.findByText(/^Create new/));
}
const save = async (user: User, name: string) =>
  user.click(within(await top(name)).getByRole('button', { name: /^(Create|Save)/ }));

/** The ticket's form, with the contact's window over it, filled in, and the company's over that. */
async function threeDeep(user: User) {
  draw();
  await createFrom(user, 'Create Ticket', 'contact');
  const contact = await top('Create Contact');
  await user.type(await box(contact, 'Contact name'), 'Ana');
  await user.type(await box(contact, 'Phone'), '555 01');
  await createFrom(user, 'Create Contact', 'company');
  await box(await top('Create Company'), 'Company name');
}

/** The contact's window is the top one, and holds what was typed in it. */
async function contactIsBack() {
  const contact = await top('Create Contact');
  expect(windows()).toEqual(['Create Ticket', 'Create Contact']);
  expect(await box(contact, 'Contact name')).toHaveValue('Ana');
  expect(await box(contact, 'Phone')).toHaveValue('555 01');
  return contact;
}

describe('a create window opened from another create window (objectstack#47884)', () => {
  it('closes alone: the first window keeps what was typed, the new record is chosen in it, and so on outwards', async () => {
    const user = userEvent.setup();
    await threeDeep(user);
    expect(windows()).toEqual(['Create Ticket', 'Create Contact', 'Create Company']);

    await user.type(await box(await top('Create Company'), 'Company name'), 'ACME');
    await save(user, 'Create Company');
    const contact = await contactIsBack();
    await waitFor(() => expect(within(contact).getByTestId('lookup-trigger-company')).toHaveTextContent('ACME'));

    await save(user, 'Create Contact');
    const ticket = await top('Create Ticket');
    await waitFor(() => expect(within(ticket).getByTestId('lookup-trigger-contact')).toHaveTextContent('Ana'));
    expect(windows()).toEqual(['Create Ticket']);
    expect(create.mock.calls.map(([name, values]) => [name, values])).toEqual([
      ['company', expect.objectContaining({ name: 'ACME' })],
      ['contact', expect.objectContaining({ name: 'Ana', phone: '555 01', company: 'company_1' })],
    ]);
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ['Cancel', async (user) => user.click(within(await top('Create Company')).getByRole('button', { name: 'Cancel' }))],
    ['Escape', async (user) => user.keyboard('{Escape}')],
    ['a press outside it', async (user) => {
      const overlay = (await top('Create Company')).previousElementSibling as HTMLElement;
      expect(overlay).toHaveAttribute('data-state', 'open');
      await user.click(overlay);
    }],
  ])('%s closes the top window only, and focus goes back to the field it was opened from', async (_way, close) => {
    const user = userEvent.setup();
    await threeDeep(user);
    await close(user);
    const contact = await contactIsBack();
    await waitFor(() => expect(within(contact).getByTestId('lookup-trigger-company')).toHaveFocus());

    // The first window still asks before it drops what was typed.
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(windows()).toContain('Create Contact');
  });

  it('Back closes the top window, then the next one; closing a window by itself takes its history entry with it', async () => {
    const user = userEvent.setup();
    const address = window.location.href;
    // What a reload with windows open leaves in the entry, whose ids start again at 1.
    window.history.replaceState({ __osOpenWindows: Array.from({ length: 200 }, (_, i) => i + 1) }, '');
    await threeDeep(user);
    await back();
    await contactIsBack();

    await createFrom(user, 'Create Contact', 'company');
    await box(await top('Create Company'), 'Company name');
    const left = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); });
    await user.keyboard('{Escape}');
    await left;
    await contactIsBack();

    // The contact's window holds typed input, so it asks first (below).
    await back();
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await top('Create Ticket');
    expect(windows()).toEqual(['Create Ticket']);
    expect(window.location.href).toBe(address);
    window.history.replaceState(null, '');
  });

  it('Back asks about the top window alone when both hold typed input, and takes one step (objectstack#48066)', async () => {
    const user = userEvent.setup();
    await threeDeep(user);
    const company = await top('Create Company');
    await user.type(await box(company, 'Company name'), 'ACME');
    const entry = window.history.state;

    for (const answer of ['Keep editing', 'Keep editing', 'Discard']) {
      await back();
      const question = await screen.findByRole('alertdialog');
      await waitFor(() => expect(window.history.state).toEqual(entry));
      expect(screen.getAllByRole('alertdialog', { hidden: true })).toHaveLength(1);
      if (answer === 'Keep editing') {
        await user.click(within(question).getByRole('button', { name: answer }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(windows()).toEqual(['Create Ticket', 'Create Contact', 'Create Company']);
        expect(await box(await top('Create Company'), 'Company name')).toHaveValue('ACME');
      } else {
        const left = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); });
        await user.click(within(question).getByRole('button', { name: answer }));
        await left;
      }
    }
    await contactIsBack();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // The next Back is about the window that is the top one now.
    await back();
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    await contactIsBack();
  });

  it('a window that saved leaves no question behind, and the record it made counts as input of the one below (objectstack#48066)', async () => {
    const user = userEvent.setup();
    draw();
    await createFrom(user, 'Create Ticket', 'contact');
    await createFrom(user, 'Create Contact', 'company');
    await user.type(await box(await top('Create Company'), 'Company name'), 'ACME');
    const left = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); });
    await save(user, 'Create Company');
    await left;
    const contact = await top('Create Contact');
    await waitFor(() => expect(within(contact).getByTestId('lookup-trigger-company')).toHaveTextContent('ACME'));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await back();
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(within(contact).getByTestId('lookup-trigger-company')).toHaveTextContent('ACME'));
    expect(windows()).toEqual(['Create Ticket', 'Create Contact']);
  });

  it('a save that fails leaves both windows as they are', async () => {
    const user = userEvent.setup();
    await threeDeep(user);
    create.mockRejectedValueOnce(new Error('The company was refused'));
    await user.type(await box(await top('Create Company'), 'Company name'), 'ACME');
    await save(user, 'Create Company');
    expect((await screen.findAllByText(/The company was refused/)).length).toBeGreaterThan(0);
    expect(windows()).toEqual(['Create Ticket', 'Create Contact', 'Create Company']);
    expect(await box(await top('Create Company'), 'Company name')).toHaveValue('ACME');

    await save(user, 'Create Company');
    const contact = await contactIsBack();
    await waitFor(() => expect(within(contact).getByTestId('lookup-trigger-company')).toHaveTextContent('ACME'));
  });

  it('one level deeper: a country made for the company of the contact of the ticket', async () => {
    const user = userEvent.setup();
    await threeDeep(user);
    await user.type(await box(await top('Create Company'), 'Company name'), 'ACME');
    await createFrom(user, 'Create Company', 'country');
    await user.type(await box(await top('Create Country'), 'Country name'), 'Peru');
    expect(windows()).toEqual(['Create Ticket', 'Create Contact', 'Create Company', 'Create Country']);

    await save(user, 'Create Country');
    const company = await top('Create Company');
    await waitFor(() => expect(within(company).getByTestId('lookup-trigger-country')).toHaveTextContent('Peru'));
    expect(await box(company, 'Company name')).toHaveValue('ACME');
    await save(user, 'Create Company');
    const contact = await contactIsBack();
    await waitFor(() => expect(within(contact).getByTestId('lookup-trigger-company')).toHaveTextContent('ACME'));
  });
});

describe('which window a new one goes over (objectstack#47884)', () => {
  const page = (title: string) => ({ title, content: { type: 'text', content: `${title} text` } });
  const settled = (run: Promise<unknown>) => {
    const done = vi.fn();
    void run.then(done);
    return done;
  };

  it('a page in a window holds no history entry: a record form alone does', async () => {
    draw({ ticket: false });
    const push = vi.spyOn(window.history, 'pushState');
    await act(async () => { void openWindow(page('One')); });
    await top('One');
    expect(push).not.toHaveBeenCalled();
    push.mockRestore();
  });

  it('asked for twice before the first is drawn, as a double press does: one window, and the first ask is answered', async () => {
    draw({ ticket: false });
    let first!: ReturnType<typeof settled>;
    await act(async () => {
      first = settled(openWindow({ objectName: 'contact', mode: 'create' }));
      void openWindow({ objectName: 'contact', mode: 'create' });
    });
    await box(await top('Create Contact'), 'Contact name');
    expect(windows()).toEqual(['Create Contact']);
    expect(first).toHaveBeenCalledWith({ success: false });
  });

  it('a page opened from a page takes its place, as before, and the first ask is answered', async () => {
    draw({ ticket: false });
    let first!: ReturnType<typeof settled>;
    await act(async () => { first = settled(openWindow(page('One'))); });
    await top('One');
    expect(first).not.toHaveBeenCalled();
    await act(async () => { void openWindow(page('Two')); });
    await top('Two');
    expect(windows()).toEqual(['Two']);
    expect(first).toHaveBeenCalledWith({ success: false });
  });

  it('a create form opened from a page, and a page opened from a create form, leave the lower one in place', async () => {
    const user = userEvent.setup();
    draw({ ticket: false });
    await act(async () => { void openWindow(page('One')); });
    await top('One');
    await act(async () => { void openWindow({ objectName: 'contact', mode: 'create' }); });
    await user.type(await box(await top('Create Contact'), 'Contact name'), 'Ana');
    await act(async () => { void openWindow(page('Two')); });
    await top('Two');
    expect(windows()).toEqual(['One', 'Create Contact', 'Two']);
    await user.keyboard('{Escape}');
    expect(await box(await top('Create Contact'), 'Contact name')).toHaveValue('Ana');
  });
});

describe('a create window with nothing under it (objectstack#48322)', () => {
  const address = () => window.location.pathname;

  /** The list, then the page over it, both the real router's; and on the page the contact's window alone. */
  async function aloneOnPage() {
    window.history.pushState(null, '', '/list');
    window.history.pushState(null, '', '/page');
    render(
      <MetadataCtx.Provider value={metadata}>
        <BrowserRouter>
          <Routes>
            <Route path="/list" element={<p>The list</p>} />
            <Route path="/page" element={<><p>The page</p><Console ticket={false} /></>} />
          </Routes>
        </BrowserRouter>
      </MetadataCtx.Provider>,
    );
    await act(async () => { void openWindow({ objectName: 'contact', mode: 'create' }); });
    return box(await top('Create Contact'), 'Contact name');
  }
  /** The window is gone, the page is not, and one Back from here leaves the page, as if the window had never been. */
  async function pageStaysThenBackLeavesIt() {
    await waitFor(() => expect(windows()).toEqual([]));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('The page')).toBeInTheDocument();
    expect(address()).toBe('/page');
    await back();
    expect(await screen.findByText('The list')).toBeInTheDocument();
    expect(address()).toBe('/list');
  }
  afterEach(() => { window.history.replaceState(null, '', '/'); });

  it('untouched: Back closes it, and the page stays', async () => {
    await aloneOnPage();
    await back();
    await pageStaysThenBackLeavesIt();
  });

  it('with typed input: Back asks each time, staying keeps the input, and Discard closes the window alone', async () => {
    const user = userEvent.setup();
    const name = await aloneOnPage();
    await user.type(name, 'Ana');
    const entry = window.history.state;

    for (let press = 0; press < 2; press += 1) {
      await back();
      const question = await screen.findByRole('alertdialog');
      await waitFor(() => expect(window.history.state).toEqual(entry));
      await user.click(within(question).getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(name).toBeInTheDocument();
      expect(name).toHaveValue('Ana');
      expect(address()).toBe('/page');
    }

    await back();
    const question = await screen.findByRole('alertdialog');
    await waitFor(() => expect(window.history.state).toEqual(entry));
    const left = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); });
    await user.click(within(question).getByRole('button', { name: 'Discard' }));
    await left;
    await pageStaysThenBackLeavesIt();
  });

  it.each<[string, (user: User) => Promise<void>]>([
    ['Cancel', async (user) => user.click(within(await top('Create Contact')).getByRole('button', { name: 'Cancel' }))],
    ['a save', async (user) => {
      await user.type(await box(await top('Create Contact'), 'Contact name'), 'Ana');
      await save(user, 'Create Contact');
    }],
  ])('%s takes its history entry with it', async (_way, close) => {
    const user = userEvent.setup();
    await aloneOnPage();
    const left = new Promise((resolve) => { window.addEventListener('popstate', resolve, { once: true }); });
    await close(user);
    await left;
    await pageStaysThenBackLeavesIt();
  });
});
