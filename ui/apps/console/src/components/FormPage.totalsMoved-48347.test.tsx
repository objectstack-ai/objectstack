// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48347: an edit saved from `/forms/:name?recordId=` is not refused
 * because somebody added a child record meanwhile. The server works the roll-up
 * total out again, which moves the record's version; `server()` below answers a
 * stale `If-Match` with that record, as the data API does.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

type Row = Record<string, unknown>;

const FORM = {
  name: 'project.edit',
  object: 'project',
  label: 'Edit Project',
  type: 'simple',
  sections: [{ label: 'Project', fields: ['title', 'priority'] }],
};
const OBJECT = {
  name: 'project',
  label: 'Project',
  fields: {
    title: { type: 'text', label: 'Title' },
    priority: { type: 'text', label: 'Priority' },
    task_count: { type: 'summary', label: 'Tasks' },
  },
};
const version = (n: number) => `2027-01-02T16:00:0${n}.000Z`;

let row: Row;
let guards: Array<string | null>;

beforeEach(() => {
  guards = [];
  row = { id: 'p1', title: 'Old', priority: 'medium', task_count: 0, updated_at: version(1), updated_by: 'u1' };
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const answer = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if ((init?.method ?? 'GET').toUpperCase() === 'GET') {
      if (url.includes('/meta/form/')) return answer(200, FORM);
      if (url.includes('/meta/object/')) return answer(200, OBJECT);
      return answer(200, { object: 'project', id: 'p1', record: row });
    }
    const guard = new Headers(init?.headers).get('If-Match');
    guards.push(guard);
    if (guard !== row.updated_at) {
      return answer(409, {
        error: 'Record was modified by another user',
        code: 'CONCURRENT_UPDATE',
        currentVersion: row.updated_at,
        currentRecord: row,
      });
    }
    row = { ...row, ...(JSON.parse(String(init?.body)) as Row), updated_at: version(5), updated_by: 'u1' };
    return answer(200, { object: 'project', id: 'p1', record: row });
  }));
});
afterEach(() => vi.unstubAllGlobals());

/** Opens the form, lets the record change under it, saves a new title. */
async function saveAfter(change: Row) {
  render(
    <MemoryRouter initialEntries={['/forms/project.edit?recordId=p1']}>
      <Routes>
        <Route path="/forms/:name" element={<FormPage mode="internal" recordPath={(object, id) => `/record/${object}/${id}`} />} />
        <Route path="/record/:object/:id" element={<div data-testid="record-page" />} />
      </Routes>
    </MemoryRouter>,
  );
  const input = await screen.findByLabelText(/Title/);
  await userEvent.clear(input);
  await userEvent.type(input, 'Mine');
  row = { ...row, ...change, updated_at: version(2), updated_by: null };
  await userEvent.click(screen.getByRole('button', { name: 'Submit' }));
}

describe('objectstack#48347: the form page and a total that moved', () => {
  it('saves without asking when only the total moved', async () => {
    await saveAfter({ task_count: 1 });
    await waitFor(() => expect(screen.getByTestId('record-page')).toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(guards).toEqual([version(1), version(2)]);
    expect(row).toMatchObject({ title: 'Mine', task_count: 1 });
  });

  it('still asks when another field changed with it', async () => {
    await saveAfter({ task_count: 1, priority: 'high' });
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(guards).toEqual([version(1)]);
    expect(row).toMatchObject({ title: 'Old', priority: 'high' });
  });
});
