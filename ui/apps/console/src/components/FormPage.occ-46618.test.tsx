// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46618: an edit saved from `/forms/:name?recordId=` never writes
 * over another person's change without asking.
 *
 * The page used to `PATCH` every field it draws and no version, so a save of
 * the title alone put back the priority as first read. `server()` below stands
 * in for the data API as it answers a versioned write: an `If-Match` naming
 * another version is refused `409 CONCURRENT_UPDATE` with the current one, an
 * accepted write stamps a later `updated_at` and answers the whole record, and
 * a write with no `If-Match` is accepted, which is what the defect relied on.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { createI18n } from '@object-ui/i18n';
import { FormPage, type FormPageMode } from './FormPage';
import { resolveSubmitRedirect } from './submitRedirect';
// `readThankYouAnswerFields` loads this module with `import()`; importing it
// here pays that load at collection, outside every case's wait.
import '../specApiSchemas';

/** Holds the check of a redirect's target while a case sets it. */
let redirectCheck: Promise<void> | undefined;
vi.mock('./submitRedirect', async (importOriginal) => {
  const real = await importOriginal<typeof import('./submitRedirect')>();
  return {
    ...real,
    resolveSubmitRedirect: vi.fn(async (...args: Parameters<typeof real.resolveSubmitRedirect>) => {
      await redirectCheck;
      return real.resolveSubmitRedirect(...args);
    }),
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), dismiss: vi.fn() } }));

type Row = Record<string, unknown>;
interface Write { method: string; url: string; ifMatch: string | null; contentType: string | null; body: Row }

const FORM = {
  name: 'showcase_task.edit',
  object: 'showcase_task',
  label: 'Edit Task',
  type: 'simple',
  sections: [{ label: 'Task', fields: ['title', 'priority', 'notes', 'hours'] }],
};
const OBJECT = {
  name: 'showcase_task',
  label: 'Task',
  fields: {
    title: { type: 'text', label: 'Title' },
    priority: { type: 'text', label: 'Priority' },
    notes: { type: 'text', label: 'Notes' },
    // Never on the stored row below: the page draws the default for it.
    hours: { type: 'text', label: 'Hours', defaultValue: '1' },
  },
};

let row: Row;
/** What the server itself changes on the next save, as a record hook does. */
let hook: Row;
let writes: Write[];

const version = (n: number) => `2026-12-28T16:00:0${n}.000Z`;
/** Another session saves the record: its values and its version move on. */
const elsewhere = (change: Row, n: number) => { row = { ...row, ...change, updated_at: version(n) }; };

function server(form: Row = FORM) {
  let own = 5;
  return vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const answer = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (method === 'GET') {
      if (url.includes('/meta/form/')) return answer(200, form);
      if (url.includes('/meta/object/')) return answer(200, OBJECT);
      if (url.includes('/api/v1/forms/')) return answer(200, { slug: 'contact', object: 'showcase_task', form, objectSchema: OBJECT });
      return answer(200, { object: 'showcase_task', id: 'task-42', record: row });
    }
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as Row;
    const ifMatch = headers.get('If-Match');
    writes.push({ method, url, ifMatch, contentType: headers.get('Content-Type'), body });
    if (method === 'POST') return answer(201, { object: 'showcase_task', id: 'task-43', record: { id: 'task-43', ...body } });
    if (ifMatch && ifMatch !== row.updated_at) {
      return answer(409, {
        error: 'Record was modified by another user',
        code: 'CONCURRENT_UPDATE',
        currentVersion: row.updated_at,
        currentRecord: row,
      });
    }
    row = { ...row, ...body, ...hook, updated_at: version(own++) };
    return answer(200, { object: 'showcase_task', id: 'task-42', record: row });
  });
}

function open(query = '?recordId=task-42', mode: FormPageMode = 'internal') {
  return render(
    <MemoryRouter initialEntries={[mode === 'public' ? `/f/contact${query}` : `/forms/showcase_task.edit${query}`]}>
      <Routes>
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
        <Route
          path="/forms/:name"
          element={<FormPage mode="internal" recordPath={(object, id) => `/record/${object}/${id}`} />}
        />
        <Route path="/record/:object/:id" element={<div data-testid="record-page" />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function retype(label: RegExp, text: string) {
  const input = await screen.findByLabelText(label);
  await userEvent.clear(input);
  await userEvent.type(input, text);
}
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Submit' }));

/** Opens the form, lets another session raise the priority, saves a new title. */
async function staleSave() {
  open();
  await retype(/Title/, 'Mine');
  elsewhere({ priority: 'high' }, 2);
  await submit();
  return screen.findByRole('alertdialog');
}

beforeEach(() => {
  writes = [];
  hook = {};
  row = { id: 'task-42', title: 'Theirs', priority: 'medium', notes: null, updated_at: version(1) };
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  vi.stubGlobal('fetch', server());
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.info).mockClear();
  vi.mocked(toast.error).mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); redirectCheck = undefined; });

describe('objectstack#46618: a stale save from the form page', () => {
  it('is refused, writes nothing and opens the conflict dialog', async () => {
    const dialog = await staleSave();

    expect(within(dialog).getByText('Save conflict')).toBeInTheDocument();
    expect(writes).toHaveLength(1);
    expect(writes[0].ifMatch).toBe(version(1));
    expect(writes[0].contentType).toBe('application/json');
    expect(row).toMatchObject({ title: 'Theirs', priority: 'high' });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('Overwrite retries on the version the refusal named, and keeps the other change', async () => {
    const dialog = await staleSave();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Overwrite' }));

    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
    expect(writes.map((w) => [w.ifMatch, w.body])).toEqual([
      [version(1), { title: 'Mine' }],
      [version(2), { title: 'Mine' }],
    ]);
    expect(row).toMatchObject({ title: 'Mine', priority: 'high' });
  });

  it('Keep editing leaves the form open with what was typed, and nothing written', async () => {
    const dialog = await staleSave();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText(/Title/)).toHaveValue('Mine');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());
    expect(writes).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('reloading the page shows the other change, and the next save is not refused', async () => {
    await staleSave();
    cleanup();
    open();

    await waitFor(() => expect(screen.getByLabelText(/Priority/)).toHaveValue('high'));
    await retype(/Title/, 'Mine');
    await submit();
    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
    expect(writes[1]).toMatchObject({ ifMatch: version(2), body: { title: 'Mine' } });
  });
});

describe('objectstack#46618: what an edit sends', () => {
  it('only the field that was changed: no untouched value, no drawn default', async () => {
    open();
    await waitFor(() => expect(screen.getByLabelText(/Hours/)).toHaveValue('1'));
    await retype(/Title/, 'Mine');
    await submit();

    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
    expect(writes).toMatchObject([{ method: 'PATCH', ifMatch: version(1) }]);
    expect(writes[0].body).toEqual({ title: 'Mine' });
  });

  it('a prefill_ value the link staged, and nothing for one already stored', async () => {
    open('?recordId=task-42&prefill_priority=low&prefill_title=Theirs');
    await screen.findByLabelText(/Title/);
    await submit();

    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
    expect(writes.map((w) => w.body)).toEqual([{ priority: 'low' }]);
  });

  it('nothing at all when nothing was changed, and claims no save', async () => {
    open();
    await screen.findByLabelText(/Title/);
    await submit();

    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
    expect(writes).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['continue', 'next-record'])('a form that stays open (%s) says that nothing was changed', async (kind) => {
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior: { kind } }));
    open();
    await screen.findByLabelText(/Title/);
    await submit();

    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1));
    expect(writes).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each(['continue', 'next-record'])('a form that stays open (%s) saves again on its own last version, also back to the first value', async (kind) => {
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior: { kind } }));
    open();
    await retype(/Title/, 'Mine');
    await submit();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());
    expect(screen.getByLabelText(/Title/)).toHaveValue('Mine');

    await retype(/Title/, 'Theirs');
    await submit();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toMatchObject({ ifMatch: version(5), body: { title: 'Theirs' } });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each(['continue', 'next-record'])('a form that stays open (%s) after Overwrite draws the other change and never takes it back', async (kind) => {
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior: { kind } }));
    const dialog = await staleSave();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Overwrite' }));
    await waitFor(() => expect(screen.getByLabelText(/Priority/)).toHaveValue('high'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());

    await retype(/Title/, 'Mine again');
    await submit();
    await waitFor(() => expect(writes).toHaveLength(3));
    expect(writes[2].body).toEqual({ title: 'Mine again' });
    expect(row.priority).toBe('high');
  });

  it('a value the server set during the save is not a change of the next submit', async () => {
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior: { kind: 'next-record' } }));
    hook = { notes: 'Set by a hook' };
    open();
    await retype(/Title/, 'Mine');
    await submit();
    await waitFor(() => expect(screen.getByLabelText(/Notes/)).toHaveValue('Set by a hook'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());

    await submit();
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1));
    expect(writes).toHaveLength(1);
    expect(row.notes).toBe('Set by a hook');
  });

  it('a prefill_ value is staged once, so a later choice of another value stands', async () => {
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior: { kind: 'continue' } }));
    open('?recordId=task-42&prefill_priority=low');
    await retype(/Priority/, 'high');
    await submit();
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());

    await retype(/Title/, 'Mine');
    await submit();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1].body).toEqual({ title: 'Mine' });
  });

  it.each([
    ['thank-you', { kind: 'thank-you' }],
    ['a refused redirect', { kind: 'redirect', url: 'https://elsewhere.example/' }],
  ])('nothing changed never reads as a submission (%s)', async (_name, submitBehavior) => {
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior }));
    open();
    await screen.findByLabelText(/Title/);
    await submit();

    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText(/Title/)).toHaveValue('Theirs');
    expect(writes).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('nothing changed says so where the page knows no record page to open', async () => {
    render(
      <MemoryRouter initialEntries={['/forms/showcase_task.edit?recordId=task-42']}>
        <Routes><Route path="/forms/:name" element={<FormPage mode="internal" />} /></Routes>
      </MemoryRouter>,
    );
    await screen.findByLabelText(/Title/);
    await submit();

    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText(/Title/)).toHaveValue('Theirs');
    expect(writes).toEqual([]);
  });

  it('what is typed while a save runs stays, and is the next change', async () => {
    const release = hold({ ...FORM, submitBehavior: { kind: 'next-record' } });
    open();
    await retype(/Title/, 'Mine');
    await submit();
    await retype(/Notes/, 'Typed meanwhile');
    release();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());
    expect(screen.getByLabelText(/Notes/)).toHaveValue('Typed meanwhile');

    await submit();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1].body).toEqual({ notes: 'Typed meanwhile' });
  });
});

/** Holds every write until the returned function lets it through. */
function hold(form: Row = FORM) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const answer = server(form);
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method && init.method !== 'GET') await gate;
    return answer(input, init);
  }));
  return () => release();
}

/** Holds the write until the returned function refuses it for its title. */
function holdRefusal() {
  let refuse: () => void = () => {};
  const gate = new Promise<void>((resolve) => { refuse = resolve; });
  const answer = server();
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method !== 'PATCH') return answer(input, init);
    await gate;
    return new Response(JSON.stringify({
      error: 'Title is taken', code: 'VALIDATION_FAILED', fields: [{ field: 'title', message: 'Title is taken' }],
    }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }));
  return () => refuse();
}

describe('objectstack#46618: the address changes around a save', () => {
  let go: (to: string) => void = () => {};
  const Go = () => { go = useNavigate(); return null; };
  const at = (query: string) => `/forms/showcase_task.edit${query}`;
  /** Opens the form of task-42 with a new title typed. */
  async function edit(query = '?recordId=task-42') {
    render(
      <MemoryRouter initialEntries={[at(query)]}>
        <Go />
        <Routes>
          <Route
            path="/forms/:name"
            element={<FormPage mode="internal" recordPath={(object, id) => `/record/${object}/${id}`} />}
          />
          <Route path="/record/:object/:id" element={<div data-testid="record-page" />} />
          <Route path="/elsewhere" element={<div data-testid="elsewhere" />} />
        </Routes>
      </MemoryRouter>,
    );
    await retype(/Title/, 'Mine');
  }
  /** Moves to another record and waits until its form is drawn. */
  async function another() {
    act(() => go(at('?recordId=task-43')));
    await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue('Theirs'));
  }
  const settled = () => waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());

  it('another record settles an open dialog: nothing is overwritten', async () => {
    await edit();
    elsewhere({ priority: 'high' }, 2);
    await submit();
    await screen.findByRole('alertdialog');

    await another();
    // The page draws no dialog while it loads, so this asks once the form is back.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it('a conflict answered after the move opens no dialog over the other record', async () => {
    const release = hold();
    await edit();
    elsewhere({ priority: 'high' }, 2);
    await submit();
    await another();
    release();

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await settled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it('a save answered after the move reports itself and leaves the other form alone', async () => {
    const release = hold();
    await edit();
    await submit();
    await another();
    release();

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await settled();
    expect(screen.queryByTestId('record-page')).toBeNull();
    expect(screen.getByLabelText(/Title/)).toHaveValue('Theirs');
  });

  it('a refusal answered after the move marks nothing on the other form', async () => {
    const refuse = holdRefusal();
    await edit();
    await submit();
    await another();
    refuse();

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await settled();
    expect(screen.queryByText(/Title is taken/)).toBeNull();
    expect(screen.getByLabelText(/Title/)).not.toHaveAttribute('aria-invalid', 'true');
  });

  /** objectstack#46694: to another record and back, so the address is the first one again. */
  async function awayAndBack() {
    await another();
    act(() => go(at('?recordId=task-42')));
    await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue('Theirs'));
  }

  it('away and back: a late save leaves the new form alone, and its next save keeps the title', async () => {
    const release = hold({ ...FORM, submitBehavior: { kind: 'next-record' } });
    await edit();
    await submit();
    await awayAndBack();
    release();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    await settled();
    expect(screen.getByLabelText(/Title/)).toBeInTheDocument();

    await retype(/Notes/, 'Second');
    await submit();
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1].body).toEqual({ notes: 'Second' });
    await waitFor(() => expect(row).toMatchObject({ title: 'Mine', notes: 'Second' }));
  });

  it('away and back: a late conflict opens no dialog and says that nothing was saved', async () => {
    const release = hold();
    await edit();
    elsewhere({ priority: 'high' }, 2);
    await submit();
    await awayAndBack();
    release();

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith('Could not save. Please try again.', expect.objectContaining({
      description: 'Theirs · This record was modified by someone else',
    }));
    await settled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it('away and back: a late refusal marks nothing on the new form', async () => {
    const refuse = holdRefusal();
    await edit();
    await submit();
    await awayAndBack();
    refuse();

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await settled();
    expect(screen.queryByText(/Title is taken/)).toBeNull();
    expect(screen.getByLabelText(/Title/)).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('a redirect whose target is checked after the move leaves the other form open', async () => {
    let checked: () => void = () => {};
    redirectCheck = new Promise<void>((resolve) => { checked = resolve; });
    vi.mocked(resolveSubmitRedirect).mockClear();
    vi.stubGlobal('fetch', server({ ...FORM, submitBehavior: { kind: 'redirect', url: '/elsewhere' } }));
    await edit();
    await submit();
    await waitFor(() => expect(resolveSubmitRedirect).toHaveBeenCalledTimes(1));
    act(() => go(at('?recordId=task-43')));
    await waitFor(() => expect(screen.getByLabelText(/Title/)).toHaveValue('Mine'));
    await waitFor(() => expect(screen.getByLabelText(/Hours/)).toHaveValue('1'));
    checked();

    await settled();
    expect(screen.queryByText(/Redirecting/)).toBeNull();
    expect(screen.queryByTestId('elsewhere')).toBeNull();
    expect(screen.getByLabelText(/Title/)).toBeInTheDocument();
  });

  it('left altogether: a late conflict says that nothing was saved', async () => {
    const release = hold();
    await edit();
    elsewhere({ priority: 'high' }, 2);
    await submit();
    act(() => go('/elsewhere'));
    await screen.findByTestId('elsewhere');
    release();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not save. Please try again.', expect.objectContaining({
      description: 'Theirs · This record was modified by someone else',
    })));
    expect(writes).toHaveLength(1);
    expect(row).toMatchObject({ title: 'Theirs', priority: 'high' });
  });

  it.each([['an edit', '?recordId=task-42'], ['a create', '']])('left altogether: %s saved late is said and takes nobody away', async (_name, query) => {
    const release = hold();
    await edit(query);
    await submit();
    act(() => go('/elsewhere'));
    release();

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no navigation follows
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(screen.getByTestId('elsewhere')).toBeInTheDocument();
  });

  it("the shell's own parameters are no other record: the save goes where it goes", async () => {
    const release = hold();
    await edit();
    await submit();
    act(() => go(at('?recordId=task-42&palette=1')));
    release();
    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
  });

  it("the shell's own parameters leave a conflict open and the typed text in place", async () => {
    await edit();
    elsewhere({ priority: 'high' }, 2);
    await submit();
    const dialog = await screen.findByRole('alertdialog');
    act(() => go(at('?recordId=task-42&palette=1')));

    expect(screen.getByRole('alertdialog')).toBe(dialog);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByLabelText(/Title/)).toHaveValue('Mine');
  });
});

describe('controls: the doors that write no version', () => {
  it('a create still posts every value it holds', async () => {
    open('');
    await retype(/Title/, 'New');
    await submit();

    expect(await screen.findByTestId('record-page')).toBeInTheDocument();
    expect(writes).toMatchObject([{ method: 'POST', ifMatch: null, body: { title: 'New', hours: '1' } }]);
  });

  it('the public form ignores ?recordId=, reads no record and sends no version', async () => {
    open('?recordId=task-42', 'public');
    await retype(/Title/, 'Anon');
    await submit();

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ method: 'POST', ifMatch: null });
    expect(writes[0].url).toContain('/api/v1/forms/contact/submit');
    expect(JSON.stringify(writes[0].body)).not.toMatch(/task-42|updated_at/);
    const read = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
    expect(read.some((url) => url.includes('/data/'))).toBe(false);
  });
});
