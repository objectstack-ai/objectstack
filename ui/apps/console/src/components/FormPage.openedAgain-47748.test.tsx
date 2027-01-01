// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47748: a form page that ended in its closing message draws an
 * empty form when its own address is opened again, from a menu entry or a link.
 * What the console writes to that address itself, and Back, leave the message
 * in place, and a form not yet submitted keeps what was typed.
 */

import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from 'react-router-dom';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';
// `readThankYouAnswerFields` loads this module with `import()`; importing it
// here pays that load at collection, outside every case's wait.
import '../specApiSchemas';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));

const OBJECT = {
  name: 'showcase_task',
  label: 'Task',
  fields: { title: { type: 'text', label: 'Title' }, notes: { type: 'text', label: 'Notes' } },
};
const THANKS = { submitBehavior: { kind: 'thank-you', title: 'All done' } };

function serve(form: Record<string, unknown> = THANKS) {
  const served = {
    name: 'showcase_task.new',
    object: 'showcase_task',
    label: 'New Task',
    type: 'simple',
    sections: [{ label: 'Task', fields: ['title'] }],
    ...form,
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const body = url.includes('/meta/form/') ? served
      : url.includes('/meta/object/') ? OBJECT
      : init?.method === 'POST' && url.includes('/forms/') ? { object: 'showcase_task', id: 'task-1' }
      : url.includes('/api/v1/forms/') ? { slug: 'contact', object: 'showcase_task', form: served, objectSchema: OBJECT }
      : { object: 'showcase_task', id: 'task-1', record: { id: 'task-1', ...JSON.parse(String(init?.body ?? '{}')) } };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
}

const FORM = '/apps/shop/forms/showcase_task.new';

/** The router's own navigate: what a menu action, the palette and the shell call. */
let go: NavigateFunction;
function Shell() {
  const navigate = useNavigate();
  // Published after the commit, not during render (react-hooks/globals).
  useEffect(() => { go = navigate; }, [navigate]);
  return null;
}

/** Opens the form at `entry`, with a link to `to` beside it, as the app's menu draws one. */
function open({ entry = FORM, to = entry }: { entry?: string; to?: string } = {}) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Shell />
      <Link to={to}>New task</Link>
      <Routes>
        <Route path="/apps/:appName/forms/:name" element={<FormPage mode="internal" />} />
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
        <Route path="/elsewhere" element={<div data-testid="elsewhere" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const clickLink = () => userEvent.click(screen.getByRole('link', { name: 'New task' }));

async function type(text: string) {
  const title = await screen.findByLabelText(/Title/);
  await userEvent.clear(title);
  await userEvent.type(title, text);
}

async function save(closing = 'All done') {
  await type('Mine');
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
  await screen.findByText(closing);
}

async function drawnWith(value: string) {
  await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue(value));
  expect(screen.queryByText('All done')).toBeNull();
  expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
}

beforeEach(() => { createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('objectstack#47748: the form opened again at its own address', () => {
  it.each([
    ['a menu link', FORM, clickLink],
    ['a menu action, which pushes the address', FORM, () => act(async () => go(FORM))],
    ['an entry picked in the command palette', FORM, () => act(async () => {
      go(`${FORM}?palette=1`, { replace: true });
      go(FORM, { replace: true });
      go(FORM);
    })],
    ['a link written with another address of the app', FORM, () => act(async () => go('/apps/com.example.shop/forms/showcase_task.new'))],
    ['a link on a public form', '/f/contact', clickLink],
  ])('%s draws an empty form, which saves again', async (_name, entry, again) => {
    serve();
    open({ entry });
    await save();

    await again();

    await drawnWith('');
    await save();
  });

  it('the values the link carries are filled in again', async () => {
    serve();
    open({ entry: `${FORM}?prefill_title=Draft` });
    await save();

    await clickLink();

    await drawnWith('Draft');
  });

  it.each([
    ['a refused redirect', { kind: 'redirect', url: 'https://elsewhere.example/' }, 'Thank you!'],
    ['a redirect waiting for its delay', { kind: 'redirect', url: '/elsewhere', delayMs: 60_000 }, 'Redirecting…'],
  ])('%s gives way as well', async (_name, submitBehavior, closing) => {
    serve({ submitBehavior });
    open();
    await save(closing);

    await clickLink();

    await drawnWith('');
    expect(screen.queryByText(closing)).toBeNull();
  });
});

describe('objectstack#47748: what is not the form opened again', () => {
  // As `usePhoneNavDrawerHistory` and `useAreaNavigation` write them.
  const flagged = { state: { __navDrawerOpen: true } };
  it.each<[string, () => void]>([
    ['the command palette opened', () => go(`${FORM}?palette=1`, { replace: true })],
    ['a record form opened over the page', () => go(`${FORM}?form=new`)],
    ['the phone menu opened', () => go(FORM, flagged)],
    ['the menu turned to another area', () => go(FORM, { replace: true, state: { sidebarArea: 'sales' } })],
  ])('%s keeps the closing message', async (_name, write) => {
    serve();
    open();
    await save();

    await act(async () => write());

    expect(screen.getByText('All done')).toBeInTheDocument();
  });

  it('another form is loaded once', async () => {
    serve();
    open({ to: '/apps/shop/forms/showcase_task.other' });
    await save();

    await clickLink();

    await drawnWith('');
    const loads = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('showcase_task.other'));
    expect(loads).toHaveLength(1);
  });

  it('closing the palette or the phone menu, and Back, keep the closing message', async () => {
    serve();
    open();
    await save();

    await act(async () => go(`${FORM}?palette=1`, { replace: true }));
    await act(async () => go(FORM, { replace: true }));
    await act(async () => go(FORM, flagged));
    await act(async () => go(-1));

    expect(screen.getByText('All done')).toBeInTheDocument();
  });

  it.each([
    ['a menu link', clickLink],
    ['a menu action', () => act(async () => go(FORM))],
  ])('%s keeps what was typed in a form not yet submitted', async (_name, again) => {
    serve();
    open();
    await type('Half done');

    await again();

    expect(screen.getByLabelText(/Title/)).toHaveValue('Half done');
  });
});
