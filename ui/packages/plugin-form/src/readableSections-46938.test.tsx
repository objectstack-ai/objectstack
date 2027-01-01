/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A tabbed or wizard form has no tab and no step for a section this reader may
 * use no field of (objectstack#46938), and keeps every section that is empty
 * for another reason.
 *
 * `cost` is guarded by its own `requiredPermissions`. A member is served the
 * definition without it, and `/auth/me/permissions` names nothing for it; a
 * reader with `setup.access` is served the whole definition, and the answer
 * refuses the field by name.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import React from 'react';

import { MePermissionsProvider } from '@object-ui/permissions';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';

registerAllFields();
afterEach(cleanup);

const OBJ = 'asset';
const LINE = 'asset_line';
const LINE_DEF = {
  name: LINE,
  fields: {
    asset: { name: 'asset', type: 'master_detail', label: 'Asset', reference: OBJ },
    item: { name: 'item', type: 'text', label: 'Item' },
  },
};
const OPEN = {
  title: { name: 'title', type: 'text', label: 'Title' },
  note: { name: 'note', type: 'text', label: 'Note' },
  place: { name: 'place', type: 'text', label: 'Place', required: true },
};
const MEMBER_DEF = { name: OBJ, fields: OPEN };
const WHOLE_DEF = { name: OBJ, fields: { ...OPEN, cost: { name: 'cost', type: 'text', label: 'Cost' } } };

const principal = (systemPermissions: string[], fields: Record<string, unknown> = {}): any => ({
  authenticated: true,
  userId: 'u1',
  tenantId: null,
  roles: [],
  permissionSets: [],
  systemPermissions,
  objects: Object.fromEntries(
    [OBJ, LINE].map((name) => [name, { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true }]),
  ),
  fields,
});
const MEMBER = { served: MEMBER_DEF, perms: principal([]) };
const HOLDER = { served: WHOLE_DEF, perms: principal(['asset.cost']) };
const ADMIN = {
  served: WHOLE_DEF,
  perms: principal(['setup.access'], { [`${OBJ}.cost`]: { readable: false, editable: false } }),
};

const MAIN = { name: 'main', label: 'Main', fields: ['title'] };
const COST = { name: 'cost', label: 'Costs', fields: [{ field: 'cost', required: true }] };
const NOTES = { name: 'notes', label: 'Notes', fields: ['note'] };
const PLACE = { name: 'place', label: 'Where', fields: ['place'] };
const WRONG = { name: 'wrong', label: 'Wrong', fields: ['titel'] };
const REVIEW = { name: 'review', label: 'Review', fields: [] };

async function show(
  formType: 'tabbed' | 'wizard',
  reader: { served: unknown; perms: any },
  sections: unknown[],
  extra: Record<string, unknown> = {},
) {
  const dataSource: any = {
    getObjectSchema: vi.fn(async (name: string) => (name === LINE ? LINE_DEF : reader.served)),
    create: vi.fn().mockResolvedValue({ id: 'A1' }),
    update: vi.fn(),
    findOne: vi.fn(),
  };
  render(
    <MePermissionsProvider initialPermissions={reader.perms}>
      <ObjectForm
        schema={{ type: 'object-form', formType, objectName: OBJ, mode: 'create', sections, ...extra } as any}
        dataSource={dataSource}
      />
    </MePermissionsProvider>,
  );
  await screen.findByRole('button', { name: /^(Create|Next)$/ });
  return dataSource;
}

const tabs = () => screen.queryAllByRole('tab').map((tab) => tab.textContent?.trim());
/** The indicator's entries: the number in the circle, then the name. */
const steps = () =>
  [...document.querySelectorAll('nav[aria-label="Progress"] button')].map((b) => b.textContent?.trim());
const input = (name: string) => document.querySelector<HTMLInputElement>(`[data-field="${name}"] input`);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
async function fill(name: string, value: string) {
  await waitFor(() => expect(input(name)).toBeTruthy());
  fireEvent.change(input(name)!, { target: { value } });
}

describe('a section this reader may use no field of (objectstack#46938)', () => {
  it.each([['a member', MEMBER], ['an administrator without the capability', ADMIN]])(
    'has no tab and no step for %s',
    async (_who, reader) => {
      await show('tabbed', reader, [MAIN, COST, NOTES]);
      expect(tabs()).toEqual(['Main', 'Notes']);
      cleanup();
      await show('wizard', reader, [MAIN, COST, NOTES]);
      expect(steps()).toEqual(['1Main', '2Notes']);
      expect(screen.getByText('Step 1 of 2')).toBeTruthy();
    },
  );

  it('CONTROL: a reader who holds the capability has all three', async () => {
    await show('tabbed', HOLDER, [MAIN, COST, NOTES]);
    expect(tabs()).toEqual(['Main', 'Costs', 'Notes']);
    cleanup();
    await show('wizard', HOLDER, [MAIN, COST, NOTES]);
    expect(steps()).toEqual(['1Main', '2Costs', '3Notes']);
  });

  it('keeps a section its author left empty', async () => {
    await show('tabbed', MEMBER, [MAIN, NOTES, REVIEW]);
    expect(tabs()).toEqual(['Main', 'Notes', 'Review']);
    cleanup();
    await show('wizard', MEMBER, [REVIEW, MAIN]);
    expect(steps()).toEqual(['1Review', '2Main']);
    expect(screen.getByText('No fields configured for this step')).toBeTruthy();
  });

  it('shows a wrong field name to a reader served the whole definition, beside a refused one too', async () => {
    const both = { ...WRONG, fields: ['titel', 'cost'] };
    await show('tabbed', ADMIN, [MAIN, WRONG, both, NOTES]);
    expect(tabs()).toEqual(['Main', 'Wrong', 'Wrong', 'Notes']);
    cleanup();
    await show('wizard', ADMIN, [both, MAIN]);
    expect(steps()).toEqual(['1Wrong', '2Main']);
    expect(screen.getByText('No fields configured for this step')).toBeTruthy();
  });

  it('keeps a section whose field an inline member defines', async () => {
    const customFields = [{ name: 'code', type: 'text', label: 'Code' }];
    const inline = { name: 'inline', label: 'Inline', fields: ['code'] };
    await show('tabbed', MEMBER, [MAIN, inline], { customFields });
    expect(tabs()).toEqual(['Main', 'Inline']);
    cleanup();
    await show('wizard', MEMBER, [MAIN, inline], { customFields });
    expect(steps()).toEqual(['1Main', '2Inline']);
  });

  it('opens on the first tab left when `defaultTab` names the one left out', async () => {
    await show('tabbed', MEMBER, [COST, MAIN, NOTES], { defaultTab: 'cost' });
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Main');
  });
});

describe('a wizard walks the steps that are left (objectstack#46938)', () => {
  it('starts past a first step left out, skips one in between, and submits on the last one left', async () => {
    const onStepChange = vi.fn();
    const dataSource = await show('wizard', MEMBER, [COST, MAIN, COST, NOTES, COST], { onStepChange });
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    await fill('title', 'Pump');
    press('Next');
    await fill('note', 'Spare');
    expect(screen.getByText('Step 2 of 2')).toBeTruthy();
    // A step is told to the host by its place in the authored sections.
    expect(onStepChange).toHaveBeenLastCalledWith(3);
    press('Back');
    await waitFor(() => expect(input('title')?.value).toBe('Pump'));
    press('Next');
    await waitFor(() => expect(input('note')?.value).toBe('Spare'));
    press('Create');
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith(OBJ, { title: 'Pump', note: 'Spare' }));
  });

  it('leads a refused submit to the step that is short of a field', async () => {
    const dataSource = await show('wizard', MEMBER, [COST, MAIN, PLACE, NOTES], { allowSkip: true });
    await fill('title', 'Pump');
    fireEvent.click(screen.getByTestId('wizard-step:notes'));
    await fill('note', 'Spare');
    press('Create');
    await waitFor(() => expect(input('place')).toBeTruthy());
    expect(screen.getByTestId('wizard-step:place').hasAttribute('data-error')).toBe(true);
    expect(dataSource.create).not.toHaveBeenCalled();
  });
});

describe('every section left out (objectstack#46938)', () => {
  it.each(['simple', 'tabbed', 'wizard'] as const)('a %s form shows its buttons and nothing else', async (formType) => {
    const dataSource = await show(formType as 'tabbed', MEMBER, [COST, COST], { initialValues: { title: 'Pump' } });
    expect(tabs()).toEqual([]);
    expect(steps()).toEqual([]);
    expect(document.querySelector('[data-field]')).toBeNull();
    expect(screen.queryByText(/No fields configured|Step \d/)).toBeNull();
    press('Create');
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledWith(OBJ, { title: 'Pump' }));
  });
});

describe('a tab that names a field group (objectstack#46938)', () => {
  const grouped = ({ served, perms }: typeof MEMBER) => ({
    served: {
      ...served,
      fieldGroups: [{ key: 'basics', label: 'Basics' }, { key: 'costs', label: 'Costs' }],
      fields: Object.fromEntries(
        Object.entries(served.fields).map(([name, def]) => [
          name,
          { ...def, group: name === 'title' ? 'basics' : name === 'cost' ? 'costs' : undefined },
        ]),
      ),
    } as any,
    perms,
  });
  const sections = [{ group: 'basics' }, { group: 'costs' }, NOTES];

  it('has no tab for a group this reader may use no field of', async () => {
    await show('tabbed', grouped(MEMBER), sections);
    await waitFor(() => expect(tabs()).toEqual(['Basics', 'Notes']));
    cleanup();
    await show('tabbed', grouped(ADMIN), sections);
    await waitFor(() => expect(tabs()).toEqual(['Basics', 'Notes']));
    cleanup();
    await show('tabbed', grouped(HOLDER), sections);
    await waitFor(() => expect(tabs()).toEqual(['Basics', 'Costs', 'Notes']));
  });

  it('shows a wrong group key to a reader served the whole definition', async () => {
    await show('tabbed', grouped(ADMIN), [{ group: 'basics' }, { group: 'bassics' }, NOTES]);
    await waitFor(() => expect(tabs()).toEqual(['Basics', 'Tab 2', 'Notes']));
  });

  // The child lines route the form through `MasterDetailForm`, which prepares
  // the sections a second time (objectstack#47751).
  describe('on a form with child lines', () => {
    const lines = {
      subforms: [{ childObject: LINE, relationshipField: 'asset', title: 'Lines', columns: [{ field: 'item', label: 'Item' }] }],
    };

    it('has no tab for a group this reader may use no field of', async () => {
      await show('tabbed', grouped(MEMBER), sections, lines);
      await waitFor(() => expect(tabs()).toEqual(['Basics', 'Notes']));
      cleanup();
      await show('tabbed', grouped(ADMIN), sections, lines);
      await waitFor(() => expect(tabs()).toEqual(['Basics', 'Notes']));
      cleanup();
      await show('tabbed', grouped(HOLDER), sections, lines);
      await waitFor(() => expect(tabs()).toEqual(['Basics', 'Costs', 'Notes']));
      expect(screen.getByText('Lines')).toBeTruthy();
    });

    it('shows a wrong group key to a reader served the whole definition', async () => {
      await show('tabbed', grouped(ADMIN), [{ group: 'basics' }, { group: 'bassics' }, NOTES], lines);
      await waitFor(() => expect(tabs()).toEqual(['Basics', 'Tab 2', 'Notes']));
    });
  });
});
