// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47019: what a finished submit left on the form page (the closing
 * message, a redirect waiting for its delay) gives way to the next form when
 * the address opens another record of the same form.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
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

function serve(form: Record<string, unknown>) {
  const served = {
    name: 'showcase_task.edit',
    object: 'showcase_task',
    label: 'Edit Task',
    type: 'simple',
    sections: [{ label: 'Task', fields: ['title'] }],
    ...form,
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const id = /task-\d+/.exec(url)?.[0] ?? 'task-99';
    const body = url.includes('/meta/form/') ? served
      : url.includes('/meta/object/') ? OBJECT
      : init?.method === 'POST' && url.includes('/forms/') ? { object: 'showcase_task', id }
      : url.includes('/api/v1/forms/') ? { slug: 'contact', object: 'showcase_task', form: served, objectSchema: OBJECT }
      : { object: 'showcase_task', id, record: { id, title: `Title of ${id}`, ...JSON.parse(String(init?.body ?? '{}')) } };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
}

const at = (id: string) => `/forms/showcase_task.edit?recordId=${id}`;

/** Opens the form at `entry`, with a link to `next` beside it. */
function open({ entry = at('task-42'), next = at('task-43') } = {}) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Link to={next}>Move on</Link>
      <Routes>
        <Route path="/forms/:name" element={<FormPage mode="internal" />} />
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
        <Route path="/elsewhere" element={<div data-testid="elsewhere" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const moveOn = () => userEvent.click(screen.getByRole('link', { name: 'Move on' }));

/** Types a title and submits. */
async function save() {
  const title = await screen.findByLabelText(/Title/);
  await userEvent.clear(title);
  await userEvent.type(title, 'Mine');
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
}

beforeEach(() => { createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('objectstack#47019: another record of the form after a save', () => {
  it.each([
    ['the thank-you message', { submitBehavior: { kind: 'thank-you', title: 'All done' } }, 'All done'],
    ['the message of a save with no record page to open', {}, 'Thank you!'],
    ['a refused redirect', { submitBehavior: { kind: 'redirect', url: 'https://elsewhere.example/' } }, 'Thank you!'],
    ['a redirect waiting for its delay', { submitBehavior: { kind: 'redirect', url: '/elsewhere', delayMs: 60_000 } }, 'Redirecting…'],
  ])('%s gives way to its form', async (_name, form, closing) => {
    serve(form);
    open();
    await save();
    await screen.findByText(closing);

    await moveOn();

    await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue('Title of task-43'));
    expect(screen.queryByText(closing)).toBeNull();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled();
  });

  it('a redirect waiting for its delay does not fire after the move', async () => {
    const delayMs = 1000;
    serve({ submitBehavior: { kind: 'redirect', url: '/elsewhere', delayMs } });
    open();
    await save();
    await screen.findByText('Redirecting…');

    await moveOn();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no navigation follows
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, delayMs + 100)); });

    expect(screen.queryByTestId('elsewhere')).toBeNull();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Title of task-43');
  });

  it('the public form opened again with another prefill is drawn again', async () => {
    serve({ submitBehavior: { kind: 'thank-you', title: 'All done' } });
    open({ entry: '/f/contact', next: '/f/contact?prefill_title=Second' });
    await save();
    await screen.findByText('All done');

    await moveOn();

    await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue('Second'));
  });

  it('a wizard starts the next record from its first step', async () => {
    serve({
      type: 'wizard',
      sections: [{ label: 'One', fields: ['title'] }, { label: 'Two', fields: ['notes'] }],
      submitBehavior: { kind: 'thank-you', title: 'All done' },
    });
    open();
    await screen.findByLabelText(/Title/);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.type(await screen.findByLabelText(/Notes/), 'Mine');
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await screen.findByText('All done');

    await moveOn();

    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeVisible());
    expect(screen.getByLabelText(/Title/)).toBeVisible();
  });

  it("control: the shell's own parameters leave the closing message in place", async () => {
    serve({ submitBehavior: { kind: 'thank-you', title: 'All done' } });
    open({ next: `${at('task-42')}&palette=1` });
    await save();
    await screen.findByText('All done');

    await moveOn();

    expect(screen.getByText('All done')).toBeInTheDocument();
  });
});
