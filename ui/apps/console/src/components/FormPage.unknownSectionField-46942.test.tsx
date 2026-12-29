// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46942 — a form section names a field that the object definition
 * given to the page does not have (`zz_missing` here).
 *
 * The page drew a text input under the raw name for it. It leaves the field out
 * now, by the rule page blocks ask (`servedFieldTest`), sends nothing for it,
 * and draws no card for a section with nothing else in it. What that rule keeps
 * is pinned here too: an author, the public route and a definition that failed
 * to load are drawn as before.
 */

import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const OBJECT = 'visit';
const MISSING = 'zz_missing';

const FIELDS: Record<string, unknown> = {
  title: { type: 'text', label: 'Title' },
  place: { type: 'text', label: 'Place', group: 'where' },
};
const FIELD_GROUPS = [{ key: 'where', label: 'Where' }];

interface Setup {
  form: Record<string, unknown>;
  fields?: Record<string, unknown>;
  /** The object read answers 500. */
  definitionFails?: boolean;
}

let writes: Array<{ method: string; url: string; body: unknown }> = [];

function serve({ form, fields = FIELDS, definitionFails = false }: Setup) {
  const answer = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const definition = { name: OBJECT, label: 'Visit', fields, fieldGroups: FIELD_GROUPS };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method !== 'GET') {
        writes.push({ method, url, body: JSON.parse(String(init?.body)) });
        return answer({ object: OBJECT, id: 'v1', record: { id: 'v1' } });
      }
      if (url.includes('/meta/form/')) return answer({ name: `${OBJECT}.form`, object: OBJECT, label: 'Plan a visit', ...form });
      if (url.includes('/meta/object/')) return definitionFails ? answer({ error: 'down' }, 500) : answer(definition);
      if (url.includes(`/data/${OBJECT}/v1`)) {
        return answer({ object: OBJECT, id: 'v1', record: { id: 'v1', title: 'First', place: 'Oslo' } });
      }
      if (url.includes('/forms/visit')) return answer({ slug: 'visit', object: OBJECT, form, objectSchema: definition });
      throw new Error(`unstubbed fetch: ${url}`);
    }),
  );
}

function open(url: string, systemPermissions: string[] = []) {
  const permissions = {
    authenticated: true,
    userId: 'u1',
    tenantId: null,
    positions: [],
    hasAnyQueue: false,
    objectsUsingQueues: [],
    permissionSets: [],
    systemPermissions,
    objects: { [OBJECT]: { allowRead: true, allowCreate: true, allowEdit: true } },
    fields: {},
  } as MePermissionsAuthenticatedResponse;
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/forms/:name"
          element={
            <MePermissionsProvider initialPermissions={permissions}>
              <FormPage mode="internal" />
            </MePermissionsProvider>
          }
        />
        <Route path="/f/:slug" element={<FormPage mode="public" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const INTERNAL = `/forms/${OBJECT}.form`;
const simple = (...sections: unknown[]) => ({ type: 'simple', sections });

beforeEach(() => {
  writes = [];
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a section names a field that the object definition does not have (objectstack#46942)', () => {
  it('leaves the field out, whatever label or type the entry carries', async () => {
    serve({ form: simple({ fields: ['title', MISSING, { field: 'zz_other', label: 'Other', type: 'number' }] }) });
    open(INTERNAL);
    expect(await screen.findByLabelText('Title')).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
  });

  it('sends nothing for it on a create, not a default of the form and not a value of the link', async () => {
    const user = userEvent.setup();
    serve({
      form: {
        ...simple({ fields: ['title', MISSING, 'zz_other'] }),
        defaults: { title: 'Drafted', [MISSING]: 'from the form' },
        submitBehavior: { kind: 'continue' },
      },
    });
    open(`${INTERNAL}?prefill_zz_other=linked`);
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('Drafted'));
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    // The form starts over with its defaults: the second record is as clean.
    await waitFor(() => expect(screen.getByRole('button', { name: /Submit/ })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((w) => w.body)).toEqual([{ title: 'Drafted' }, { title: 'Drafted' }]);
  });

  it('leaves it out of an edit and saves the change alone', async () => {
    const user = userEvent.setup();
    serve({ form: simple({ fields: ['title', MISSING] }) });
    open(`${INTERNAL}?recordId=v1&prefill_${MISSING}=linked`);
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveValue('First'));
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    await user.type(screen.getByLabelText('Title'), ' visit');
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ method: 'PATCH', body: { title: 'First visit' } });
    expect(writes[0].body).not.toHaveProperty(MISSING);
  });

  it('draws no card for a section left with nothing, and keeps one its author left empty', async () => {
    serve({
      form: simple(
        { label: 'Main', fields: ['title'] },
        { label: 'Hidden part', description: 'Fill this in too.', fields: [MISSING] },
        { label: 'To be written', fields: [] },
      ),
    });
    open(INTERNAL);
    expect(await screen.findByRole('heading', { name: 'Main' })).toBeInTheDocument();
    expect(screen.queryByText('Hidden part')).not.toBeInTheDocument();
    expect(screen.queryByText('Fill this in too.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'To be written' })).toBeInTheDocument();
  });

  it('keeps the number and order of tabs and of wizard steps', async () => {
    const sections = [
      { name: 'one', label: 'One', fields: ['title'] },
      { name: 'two', label: 'Two', fields: [MISSING] },
      { name: 'three', label: 'Three', fields: ['place'] },
    ];
    serve({ form: { type: 'tabbed', sections } });
    open(INTERNAL);
    expect(await screen.findByLabelText('Title')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['One', 'Two', 'Three']);
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
    cleanup();

    serve({ form: { type: 'wizard', sections } });
    open(INTERNAL);
    expect(await screen.findByLabelText('Title')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^form-step:/).map((step) => step.dataset.testid)).toEqual([
      'form-step:one', 'form-step:two', 'form-step:three',
    ]);
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
  });

  it('draws a section that points at a field group as before', async () => {
    serve({ form: simple({ fields: ['title'] }, { group: 'where' }) });
    open(INTERNAL);
    expect(await screen.findByLabelText('Place')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Where' })).toBeInTheDocument();
  });

  it('keeps a value of the left-out field readable to another field rule', async () => {
    const user = userEvent.setup();
    const place = { ...(FIELDS.place as object), visibleWhen: `record.${MISSING} == 'yes'` };
    serve({
      form: { ...simple({ fields: ['title', MISSING, 'place'] }), defaults: { title: 'T', [MISSING]: 'yes' } },
      fields: { ...FIELDS, place },
    });
    open(INTERNAL);
    expect(await screen.findByLabelText('Place')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(writes.map((w) => w.body)).toEqual([{ title: 'T' }]));
  });
});

describe('what the rule keeps is drawn as before (objectstack#46942)', () => {
  const form = simple({ fields: ['title', MISSING] });

  it('an author still sees a mistyped name', async () => {
    serve({ form });
    open(INTERNAL, ['studio.access']);
    expect(await screen.findByLabelText(MISSING)).toBeInTheDocument();
  });

  it('the public route draws every field the server sent', async () => {
    serve({ form });
    open('/f/visit');
    expect(await screen.findByLabelText(MISSING)).toBeInTheDocument();
  });

  it('a definition that failed to load judges no field', async () => {
    serve({ form, definitionFails: true });
    open(INTERNAL);
    expect(await screen.findByLabelText('title')).toBeInTheDocument();
    expect(screen.getByLabelText(MISSING)).toBeInTheDocument();
  });
});
