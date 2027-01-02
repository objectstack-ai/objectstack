// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47752 — every field of a form section is withheld from the reader.
 *
 * The form page kept the section's tab or step, with nothing in it. It leaves
 * the section out now, as the record forms do (`readableSections.ts` in
 * `@object-ui/plugin-form`), and keeps one that is empty for its author's reason.
 */

import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { createI18n } from '@object-ui/i18n';
import { FormPage } from './FormPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const OBJECT = 'visit';
/** A field of the object the reader may not read: the definition they are given lacks it. */
const WITHHELD = 'budget';

const FIELDS: Record<string, unknown> = {
  title: { type: 'text', label: 'Title' },
  place: { type: 'text', label: 'Place', group: 'where' },
};
const FIELD_GROUPS = [{ key: 'where', label: 'Where' }, { key: 'costs', label: 'Costs' }];

let writes: unknown[] = [];

function serve(form: Record<string, unknown>) {
  const answer = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const definition = { name: OBJECT, label: 'Visit', fields: FIELDS, fieldGroups: FIELD_GROUPS };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? 'GET') !== 'GET') {
        writes.push(JSON.parse(String(init?.body)));
        return answer({ object: OBJECT, id: 'v1', record: { id: 'v1' } });
      }
      if (url.includes('/meta/form/')) return answer({ name: `${OBJECT}.form`, object: OBJECT, label: 'Plan a visit', ...form });
      if (url.includes('/meta/object/')) return answer(definition);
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
      <Link to={url}>Plan a visit again</Link>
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

const MAIN = { name: 'main', label: 'Main', fields: ['title'] };
const MONEY = { name: 'money', label: 'Money', fields: [WITHHELD, { field: 'spent' }] };
const PLACE = { name: 'place', label: 'Place', fields: ['place'] };
/** The group is wholly withheld, so the definition served has no field of it. */
const COSTS = { group: 'costs' };

const tabs = () => screen.queryAllByRole('tab').map((tab) => tab.textContent);
const steps = () => screen.queryAllByTestId(/^form-step:/).map((step) => step.dataset.testid);

beforeEach(() => {
  writes = [];
  createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a section whose every field is withheld from the reader (objectstack#47752)', () => {
  it('has no tab; the others keep their order and the form its default tab', async () => {
    serve({ type: 'tabbed', defaultTab: 'place', sections: [MAIN, MONEY, PLACE] });
    open(INTERNAL);
    expect(await screen.findByLabelText('Title')).toBeInTheDocument();
    expect(tabs()).toEqual(['Main', 'Place']);
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Place');
  });

  it('opens on the first tab left when the first one or the default one goes', async () => {
    serve({ type: 'tabbed', defaultTab: 'money', sections: [MONEY, MAIN, PLACE] });
    open(INTERNAL);
    await waitFor(() => expect(tabs()).toEqual(['Main', 'Place']));
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Main');
  });

  it('is no step between two others: Next goes past it and the count leaves it out', async () => {
    const user = userEvent.setup();
    serve({ type: 'wizard', sections: [MAIN, MONEY, PLACE] });
    open(INTERNAL);
    await user.type(await screen.findByLabelText('Title'), 'Oslo trip');
    expect(steps()).toEqual(['form-step:main', 'form-step:place']);
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Next/ }));
    expect(await screen.findByText('Step 2 of 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Place')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(writes).toEqual([{ title: 'Oslo trip' }]));
  });

  it('as the first step: the wizard opens on the next one, and again when it is opened again', async () => {
    const user = userEvent.setup();
    serve({ type: 'wizard', sections: [MONEY, MAIN, PLACE], submitBehavior: { kind: 'thank-you', title: 'Planned!' } });
    open(INTERNAL);
    await waitFor(() => expect(screen.getByLabelText('Title')).toBeVisible());
    expect(steps()).toEqual(['form-step:main', 'form-step:place']);
    await user.click(screen.getByRole('button', { name: /Next/ }));
    await user.click(await screen.findByRole('button', { name: /Submit/ }));
    expect(await screen.findByText('Planned!')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Plan a visit again' }));
    expect(await screen.findByText('Step 1 of 2')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeVisible();
  });

  it.each(['wizard', 'tabbed'])('leaves a %s form with one section: no strip, no Next, and it saves', async (type) => {
    const user = userEvent.setup();
    serve({ type, sections: [MAIN, MONEY] });
    open(INTERNAL);
    await user.type(await screen.findByLabelText('Title'), 'Oslo trip');
    expect([...tabs(), ...steps()]).toEqual([]);
    expect(screen.queryByText('Money')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Next/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Submit/ }));
    await waitFor(() => expect(writes).toEqual([{ title: 'Oslo trip' }]));
  });

  it('that names it by its field group has no tab and no card', async () => {
    serve({ type: 'tabbed', sections: [MAIN, COSTS, { group: 'where' }] });
    open(INTERNAL);
    await waitFor(() => expect(tabs()).toEqual(['Main', 'Where']));
    cleanup();

    serve({ type: 'simple', sections: [MAIN, COSTS, { group: 'where' }] });
    const { container } = open(INTERNAL);
    expect(await screen.findByLabelText('Title')).toBeInTheDocument();
    expect(container.querySelectorAll('form section')).toHaveLength(2);
  });
});

describe('an empty section that stays (objectstack#47752)', () => {
  it('one its author left empty, as a tab and as a step', async () => {
    const review = { name: 'review', label: 'Review', fields: [] };
    serve({ type: 'tabbed', sections: [MAIN, review] });
    open(INTERNAL);
    await waitFor(() => expect(tabs()).toEqual(['Main', 'Review']));
    cleanup();

    serve({ type: 'wizard', sections: [MAIN, review] });
    open(INTERNAL);
    await waitFor(() => expect(steps()).toEqual(['form-step:main', 'form-step:review']));
  });

  it('a wrong field name or group, for an author', async () => {
    serve({ type: 'tabbed', sections: [MAIN, MONEY, { group: 'wehre' }] });
    open(INTERNAL, ['studio.access']);
    await waitFor(() => expect(tabs()).toEqual(['Main', 'Money', '3']));
    expect(screen.getByLabelText(WITHHELD)).toBeInTheDocument();
  });

  it('whatever the server sent to a public form', async () => {
    serve({ type: 'tabbed', sections: [MAIN, { name: 'review', label: 'Review', fields: [] }] });
    open('/f/visit');
    await waitFor(() => expect(tabs()).toEqual(['Main', 'Review']));
  });
});
