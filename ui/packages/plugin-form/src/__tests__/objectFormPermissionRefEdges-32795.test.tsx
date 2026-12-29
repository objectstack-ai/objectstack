/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#32795 — the record form's half of the `permission-ref` edges
 * after objectstack#32770 (ADR-0150 D3/D4/D8).
 *
 *  - item 2: the form stamps the object it edits on a `permission-ref` field
 *    (`withFormObject`), on both field builders (`ObjectForm`'s generated
 *    fields and `sectionFields`, which the tabbed and wizard arms read), so the
 *    widget offers a package's pick on the grant's create form only — a
 *    `permission_set` column on another object lists it disabled;
 *  - item 3: a grant's CREATE form never opens with a seeded package column
 *    (`withoutSeededHolderPackage`, from `formOpeningValues` and
 *    `seedCreateValues`), so a seed is not shown as a pick the save would not
 *    write; the screen and the payload agree. `createHolderPackagePayload` is
 *    unchanged: a value equal to the seed is still not sent.
 *
 * objectstack#32833 — after those edges:
 *
 *  - item 1: the tabbed and wizard forms' seed drop, by a rendered save;
 *  - item 2: a create's values and its baseline come from one call, so a
 *    package an unnamed definition's seed keeps is no pick and is not sent;
 *  - item 6: the modal and drawer record forms write a picked holder's package
 *    through the record form's create step (`createWritePayload`); one holder
 *    writes the name alone (CONTROL).
 *
 * objectstack#33077 — two pins that could not see their regression: item 6
 * now lists two packages beside the environment, in both orders, so a pick
 * resolved by list order fails on the modal and drawer; item 2's rendered
 * one-call pin now covers the modal and drawer too.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, screen, act } from '@testing-library/react';
import React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import { PERMISSION_SET_GRANT_COLUMNS } from '@object-ui/fields';

import { ObjectForm } from '../ObjectForm';
import { TabbedForm } from '../TabbedForm';
import { WizardForm } from '../WizardForm';
import { ModalForm } from '../ModalForm';
import { DrawerForm } from '../DrawerForm';
import { formWritePayload } from '../writePayload';
import { withoutSeededHolderPackage } from '../sanitize';
import { seedCreateValues } from '../schemaDefaults';

const FIELDS = {
  permission_set: { type: 'text', label: 'Permission Set', required: true, maxLength: 100, widget: 'permission-ref' },
  permission_set_package: { type: 'text', label: 'Permission Set Package', required: false, readonly: true, maxLength: 255 },
  note: { type: 'text', label: 'Note' },
};
const GRANT_SCHEMA = { name: 'sys_user_permission_set', fields: FIELDS };
const OTHER_SCHEMA = { name: 'crm_deal', fields: FIELDS };

const PERMISSION_ITEMS = [
  { name: 'sales_user', label: 'Sales User', packageId: 'sys_metadata' },
  { name: 'sales_user', label: 'Sales User', packageId: 'com.acme.crm' },
];
const ENV = 'Sales User (sales_user) · defined in this system';
const CRM = 'Sales User (sales_user) · package com.acme.crm';
const HR = 'Sales User (sales_user) · package com.acme.hr';

function dataSourceFor(objectSchema: Record<string, unknown>) {
  return {
    getObjectSchema: vi.fn().mockResolvedValue(objectSchema),
    listMetadataItems: vi.fn(async (_type: string) => PERMISSION_ITEMS),
    create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'g1', ...d })),
    update: vi.fn(async (_o: string, id: string, d: Record<string, unknown>) => ({ id, ...d })),
    findOne: vi.fn(async () => null),
    find: vi.fn(async () => ({ data: [] })),
  };
}

function mountObjectForm(objectSchema: { name: string }, schema: Record<string, unknown> = {}) {
  const ds = dataSourceFor(objectSchema);
  const view = render(
    <SchemaRendererProvider dataSource={ds as any}>
      <ObjectForm schema={{ type: 'object-form', objectName: objectSchema.name, mode: 'create', ...schema } as any} dataSource={ds as any} />
    </SchemaRendererProvider>,
  );
  return { ds, ...view };
}

async function openPicker() {
  const trigger = await screen.findByRole('combobox');
  await waitFor(() => expect(trigger).toBeEnabled());
  await waitFor(() => expect(trigger).not.toHaveTextContent(/^$/));
  await act(async () => {
    fireEvent.click(trigger);
  });
  return trigger;
}

async function optionOf(text: string): Promise<HTMLElement> {
  const item = (await screen.findByText(text, { selector: '[cmdk-item] *, [cmdk-item]' })).closest('[cmdk-item]');
  if (!item) throw new Error(`no option renders ${text}`);
  return item as HTMLElement;
}

async function submit(container: HTMLElement) {
  await act(async () => {
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
  });
}

afterEach(() => cleanup());

describe('objectstack#32795 item 2 — the form stamps its object, so the pairing is read by object and column', () => {
  it('the grant create form (generated fields): a package option is pickable', async () => {
    mountObjectForm(GRANT_SCHEMA);
    await openPicker();
    expect(await optionOf(CRM)).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('another object with a `permission_set` permission-ref column: the package option is disabled, with the note', async () => {
    const { ds, container } = mountObjectForm(OTHER_SCHEMA);
    await openPicker();
    const crm = await optionOf(CRM);
    expect(crm).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('registry-ref-permission-holder-needs-package')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(crm);
    });
    await act(async () => {
      fireEvent.click(await optionOf(ENV));
    });
    await submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user' });
    expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
  });

  const SECTIONS = [{ name: 'main', label: 'Main', fields: ['permission_set', 'note'] }];
  const ARMS: Array<[string, React.ComponentType<any>, string]> = [
    ['ObjectForm (authored sections)', ObjectForm as any, 'simple'],
    ['TabbedForm', TabbedForm as any, 'tabbed'],
    ['WizardForm', WizardForm as any, 'wizard'],
  ];
  describe.each(ARMS)('%s — `sectionFields` stamps the object too', (_name, Container, formType) => {
    for (const [objectSchema, pickable] of [
      [GRANT_SCHEMA, true],
      [OTHER_SCHEMA, false],
    ] as const) {
      it(`${objectSchema.name}: the package option is ${pickable ? 'pickable' : 'disabled'}`, async () => {
        const ds = dataSourceFor(objectSchema);
        render(
          <SchemaRendererProvider dataSource={ds as any}>
            <Container
              schema={{ type: 'object-form', formType, objectName: objectSchema.name, mode: 'create', sections: SECTIONS } as any}
              dataSource={ds as any}
            />
          </SchemaRendererProvider>,
        );
        await openPicker();
        const crm = await optionOf(CRM);
        if (pickable) expect(crm).not.toHaveAttribute('aria-disabled', 'true');
        else expect(crm).toHaveAttribute('aria-disabled', 'true');
      });
    }
  });
});

describe('objectstack#32795 item 3 — a seeded package is not shown as a pick', () => {
  it('a grant create form opened with a package seeded shows the name as the server reads it, and saves the name alone', async () => {
    const { ds, container } = mountObjectForm(GRANT_SCHEMA, {
      initialData: { permission_set: 'sales_user', permission_set_package: 'com.acme.crm', note: 'n' },
    });
    const trigger = await screen.findByRole('combobox');
    await waitFor(() => expect(trigger).toHaveTextContent(ENV));
    expect(trigger).not.toHaveTextContent(CRM);

    await submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user', note: 'n' });
    expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
  });

  it('a package the user then picks is a change, and is saved beside the name', async () => {
    const { ds, container } = mountObjectForm(GRANT_SCHEMA, {
      initialData: { permission_set: 'sales_user', permission_set_package: 'com.acme.crm' },
    });
    const trigger = await openPicker();
    await act(async () => {
      fireEvent.click(await optionOf(CRM));
    });
    await waitFor(() => expect(trigger).toHaveTextContent(CRM));
    await submit(container);
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({
      permission_set: 'sales_user',
      permission_set_package: 'com.acme.crm',
    });
  });

  it('drops the one key, on the grant object, on a create only', () => {
    const seed = { permission_set: 'sales_user', permission_set_package: 'com.acme.crm', note: 'n' };
    expect(withoutSeededHolderPackage(seed, 'sys_user_permission_set', PERMISSION_SET_GRANT_COLUMNS)).toStrictEqual({
      permission_set: 'sales_user',
      note: 'n',
    });
    // An edit (no create object), another object: untouched, the same object.
    expect(withoutSeededHolderPackage(seed, null, PERMISSION_SET_GRANT_COLUMNS)).toBe(seed);
    expect(withoutSeededHolderPackage(seed, 'crm_deal', PERMISSION_SET_GRANT_COLUMNS)).toBe(seed);
    const unseeded = { permission_set: 'sales_user' };
    expect(withoutSeededHolderPackage(unseeded, 'sys_user_permission_set', PERMISSION_SET_GRANT_COLUMNS)).toBe(unseeded);
  });

  it('`seedCreateValues` (the modal, drawer, tabbed and wizard create seed) drops it for the grant object only', () => {
    const initial = { permission_set: 'sales_user', permission_set_package: 'com.acme.crm' };
    expect(seedCreateValues(GRANT_SCHEMA as any, initial)).toStrictEqual({ permission_set: 'sales_user' });
    expect(seedCreateValues(OTHER_SCHEMA as any, initial)).toStrictEqual(initial);
    expect(seedCreateValues({ fields: FIELDS } as any, initial)).toStrictEqual(initial);
  });

  it('the create payload is unchanged: a package equal to the baseline is still not sent, a changed one is', () => {
    const values = { permission_set: 'sales_user', permission_set_package: 'com.acme.crm' };
    const save = (createBaseline: Record<string, unknown> | null) =>
      formWritePayload(values, { mode: 'create', objectName: 'sys_user_permission_set' }, {
        objectSchema: GRANT_SCHEMA as any,
        canEdit: undefined,
        snapshot: null,
        createBaseline,
      }).writePayload;
    expect(save({ permission_set_package: 'com.acme.crm' })).toStrictEqual({ permission_set: 'sales_user' });
    expect(save(null)).toStrictEqual({ permission_set: 'sales_user' });
    expect(save({})).toStrictEqual(values);
  });
});

describe('objectstack#32833 item 6 — the modal and drawer record forms carry a picked holder the record form way', () => {
  const SECTIONS = [{ name: 'main', label: 'Main', fields: ['permission_set', 'note'] }];
  const CONTAINERS: Array<[string, React.ComponentType<any>, string]> = [
    ['ModalForm', ModalForm as any, 'modal'],
    ['DrawerForm', DrawerForm as any, 'drawer'],
  ];
  function mountContainer(
    Container: React.ComponentType<any>,
    formType: string,
    schema: Record<string, unknown> = {},
    items: Array<Record<string, unknown>> = PERMISSION_ITEMS,
  ) {
    const ds = { ...dataSourceFor(GRANT_SCHEMA), listMetadataItems: vi.fn(async (_type: string) => items) };
    render(
      <SchemaRendererProvider dataSource={ds as any}>
        <Container
          schema={{ type: 'object-form', formType, objectName: GRANT_SCHEMA.name, mode: 'create', open: true, sections: SECTIONS, ...schema } as any}
          dataSource={ds as any}
        />
      </SchemaRendererProvider>,
    );
    return ds;
  }
  const submitOpen = async () => {
    await act(async () => {
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    });
  };
  const HR_ITEM = { name: 'sales_user', label: 'Sales User', packageId: 'com.acme.hr' };
  const ENV_CRM_HR = [...PERMISSION_ITEMS, HR_ITEM];
  const HR_CRM_ENV = [...ENV_CRM_HR].reverse();
  const TWO_PACKAGE_CASES: Array<[string, string, Array<Record<string, unknown>>]> = [
    ['environment, crm, hr', 'com.acme.crm', ENV_CRM_HR],
    ['environment, crm, hr', 'com.acme.hr', ENV_CRM_HR],
    ['hr, crm, environment', 'com.acme.crm', HR_CRM_ENV],
    ['hr, crm, environment', 'com.acme.hr', HR_CRM_ENV],
  ];

  describe.each(CONTAINERS)('%s (create)', (_name, Container, formType) => {
    it("a package holder is pickable, and the save writes the holder's package beside the name", async () => {
      const ds = mountContainer(Container, formType);
      const trigger = await openPicker();
      const crm = await optionOf(CRM);
      expect(crm).not.toHaveAttribute('aria-disabled', 'true');
      await act(async () => {
        fireEvent.click(crm);
      });
      await waitFor(() => expect(trigger).toHaveTextContent(CRM));
      await submitOpen();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({
        permission_set: 'sales_user',
        permission_set_package: 'com.acme.crm',
      });
    });

    it("the environment's own set is written by its name alone", async () => {
      const ds = mountContainer(Container, formType);
      await openPicker();
      await act(async () => {
        fireEvent.click(await optionOf(ENV));
      });
      await submitOpen();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user' });
      expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
    });

    it('a seeded package is not shown as a pick and not sent', async () => {
      const ds = mountContainer(Container, formType, {
        initialData: { permission_set: 'sales_user', permission_set_package: 'com.acme.crm', note: 'n' },
      });
      const trigger = await screen.findByRole('combobox');
      await waitFor(() => expect(trigger).toHaveTextContent(ENV));
      await submitOpen();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user', note: 'n' });
      expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
    });

    // objectstack#33077 — with one package beside the environment, the package
    // clicked and the first or last package served are the same one, so a pick
    // resolved by list order would pass. Two packages, served in both orders,
    // and each picked in turn: only the clicked holder's package is right.
    it.each(TWO_PACKAGE_CASES)(
      'two packages served %s: picking %s writes exactly that package',
      async (_order, picked, items) => {
        const ds = mountContainer(Container, formType, {}, items);
        const trigger = await openPicker();
        const option = await optionOf(picked === 'com.acme.crm' ? CRM : HR);
        expect(option).not.toHaveAttribute('aria-disabled', 'true');
        await act(async () => {
          fireEvent.click(option);
        });
        await waitFor(() => expect(trigger).toHaveTextContent(picked === 'com.acme.crm' ? CRM : HR));
        await submitOpen();
        await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
        expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user', permission_set_package: picked });
      },
    );

    it('CONTROL — one holder: the pick writes the name alone, as before', async () => {
      const ds = mountContainer(Container, formType, {}, [{ name: 'sales_user', label: 'Sales User', packageId: 'com.acme.crm' }]);
      const trigger = await openPicker();
      await act(async () => {
        fireEvent.click(await optionOf('Sales User (sales_user)'));
      });
      await waitFor(() => expect(trigger).toHaveTextContent('Sales User (sales_user)'));
      await submitOpen();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user' });
      expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
    });
  });
});

describe('objectstack#32833 item 1 — the tabbed and wizard forms drop a seeded package on a rendered save', () => {
  const SECTIONS = [{ name: 'main', label: 'Main', fields: ['permission_set', 'note'] }];
  const LAYOUTS: Array<[string, React.ComponentType<any>, string]> = [
    ['TabbedForm', TabbedForm as any, 'tabbed'],
    ['WizardForm', WizardForm as any, 'wizard'],
  ];
  function mountLayout(Container: React.ComponentType<any>, formType: string, objectSchema: Record<string, unknown>, schema: Record<string, unknown>) {
    const ds = dataSourceFor(objectSchema);
    const view = render(
      <SchemaRendererProvider dataSource={ds as any}>
        <Container
          schema={{ type: 'object-form', formType, objectName: GRANT_SCHEMA.name, mode: 'create', sections: SECTIONS, ...schema } as any}
          dataSource={ds as any}
        />
      </SchemaRendererProvider>,
    );
    return { ds, ...view };
  }
  const SEEDED = { initialData: { permission_set: 'sales_user', permission_set_package: 'com.acme.crm', note: 'n' } };

  describe.each(LAYOUTS)('%s', (_name, Container, formType) => {
    it('opens on the name as the server reads it, and saves the name alone', async () => {
      const { ds, container } = mountLayout(Container, formType, GRANT_SCHEMA, SEEDED);
      const trigger = await screen.findByRole('combobox');
      await waitFor(() => expect(trigger).toHaveTextContent(ENV));
      await submit(container);
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user', note: 'n' });
      expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
    });

    it('a package the user then picks is a change, and is saved beside the name', async () => {
      const { ds, container } = mountLayout(Container, formType, GRANT_SCHEMA, SEEDED);
      const trigger = await openPicker();
      await act(async () => {
        fireEvent.click(await optionOf(CRM));
      });
      await waitFor(() => expect(trigger).toHaveTextContent(CRM));
      await submit(container);
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({
        permission_set: 'sales_user',
        permission_set_package: 'com.acme.crm',
      });
    });
  });
});

describe("objectstack#32833 item 2 — a create's values and its baseline come from one call", () => {
  // A definition with no `name`: `seedCreateValues` cannot tell the grant and
  // keeps a seeded package, so the form holds it AND the baseline holds it.
  const UNNAMED_GRANT_SCHEMA = { fields: FIELDS };
  const values = { permission_set: 'sales_user', permission_set_package: 'com.acme.crm' };
  const save = (formValues: Record<string, unknown>, createBaseline: Record<string, unknown>) =>
    formWritePayload(formValues, { mode: 'create', objectName: 'sys_user_permission_set' }, {
      objectSchema: GRANT_SCHEMA as any,
      canEdit: undefined,
      snapshot: null,
      createBaseline,
    }).writePayload;

  it('a seed kept by an unnamed definition is in the values and the baseline alike, so it is no pick and is not sent', () => {
    const seed = seedCreateValues(UNNAMED_GRANT_SCHEMA as any, values);
    expect(seed).toStrictEqual(values);
    expect(save(seed, seed)).toStrictEqual({ permission_set: 'sales_user' });
  });

  it('a baseline built apart from the values (a second seed that drops the key) would turn the seed into a pick', () => {
    // Why the invariant is one call: this is the shape a seeding path outside
    // `seedCreateValues` / `formOpeningValues` would hand the save.
    const seed = seedCreateValues(UNNAMED_GRANT_SCHEMA as any, values);
    const otherBaseline = seedCreateValues(GRANT_SCHEMA as any, values);
    expect(save(seed, otherBaseline)).toStrictEqual(values);
  });

  // objectstack#33077 — the modal and drawer judge a create's package against
  // the values they opened with too, so they carry the rendered pin as well.
  it.each([
    ['TabbedForm', TabbedForm as any, { formType: 'tabbed' }],
    ['WizardForm', WizardForm as any, { formType: 'wizard' }],
    ['ModalForm', ModalForm as any, { formType: 'modal', open: true }],
    ['DrawerForm', DrawerForm as any, { formType: 'drawer', open: true }],
  ])('%s, rendered on an unnamed definition with a seeded package, saves the name alone', async (_name, Container, extra) => {
    const ds = dataSourceFor(UNNAMED_GRANT_SCHEMA);
    render(
      <SchemaRendererProvider dataSource={ds as any}>
        <Container
          schema={{
            type: 'object-form',
            ...extra,
            objectName: 'sys_user_permission_set',
            mode: 'create',
            sections: [{ name: 'main', label: 'Main', fields: ['permission_set', 'note'] }],
            initialData: { ...values, note: 'n' },
          } as any}
          dataSource={ds as any}
        />
      </SchemaRendererProvider>,
    );
    await screen.findByRole('combobox');
    // The modal and drawer render into a portal, outside `render`'s container.
    await act(async () => {
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    });
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user', note: 'n' });
    expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
  });
});

describe('objectstack#32833 M1 — a package pick does not survive a re-seed of the open create form to another name', () => {
  // `sales_user` is held by the environment and one package; `shared_set` by
  // two packages, so a name sent alone there is the server's to refuse.
  const RESEED_ITEMS = [
    ...PERMISSION_ITEMS,
    { name: 'shared_set', label: 'Shared Set', packageId: 'com.acme.crm' },
    { name: 'shared_set', label: 'Shared Set', packageId: 'com.acme.hr' },
  ];
  const SECTIONS = [{ name: 'main', label: 'Main', fields: ['permission_set', 'note'] }];
  const FORMS: Array<[string, React.ComponentType<any>, Record<string, unknown>]> = [
    ['ModalForm', ModalForm as any, { formType: 'modal', open: true, sections: SECTIONS }],
    ['DrawerForm', DrawerForm as any, { formType: 'drawer', open: true, sections: SECTIONS }],
    ['ObjectForm (full page)', ObjectForm as any, {}],
    ['TabbedForm', TabbedForm as any, { formType: 'tabbed', sections: SECTIONS }],
  ];
  function mountSeeded(Container: React.ComponentType<any>, extra: Record<string, unknown>) {
    const ds = { ...dataSourceFor(GRANT_SCHEMA), listMetadataItems: vi.fn(async (_type: string) => RESEED_ITEMS) };
    const tree = (seed: Record<string, unknown>, more: Record<string, unknown> = {}) => (
      <SchemaRendererProvider dataSource={ds as any}>
        <Container
          schema={{ type: 'object-form', objectName: GRANT_SCHEMA.name, mode: 'create', ...extra, initialData: seed, ...more } as any}
          dataSource={ds as any}
        />
      </SchemaRendererProvider>
    );
    const view = render(tree({ permission_set: 'sales_user', note: 'n' }));
    return { ds, rerender: (seed: Record<string, unknown>, more?: Record<string, unknown>) => view.rerender(tree(seed, more)) };
  }
  async function pickCrm() {
    const trigger = await openPicker();
    await act(async () => {
      fireEvent.click(await optionOf(CRM));
    });
    await waitFor(() => expect(trigger).toHaveTextContent(CRM));
  }
  const submitDoc = async () => {
    await act(async () => {
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    });
  };
  async function settle() {
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  describe.each(FORMS)('%s', (_name, Container, extra) => {
    it('after a package pick, a re-seed to another name sends the name alone and shows no stale holder', async () => {
      const { ds, rerender } = mountSeeded(Container, extra);
      await pickCrm();
      rerender({ permission_set: 'shared_set', note: 'n' });
      const trigger = await screen.findByRole('combobox');
      await waitFor(() => expect(trigger).toHaveTextContent('shared_set'));
      await settle();
      // Read before the save, asserted after it, so a stale holder and a stale
      // payload are both reported.
      const shown = trigger.textContent ?? '';
      await submitDoc();
      await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
      expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'shared_set' });
      expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
      expect(shown).not.toContain('package com.acme');
    });
  });

  it('CONTROL — the wizard ignores a re-seed of the open form: the pick and its package stay together', async () => {
    const { ds, rerender } = mountSeeded(WizardForm as any, { formType: 'wizard', sections: SECTIONS });
    await pickCrm();
    rerender({ permission_set: 'shared_set', note: 'n' });
    await submitDoc();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'sales_user', permission_set_package: 'com.acme.crm' });
  });

  it('CONTROL — closing the modal and reopening it on another name carries no pick over', async () => {
    const { ds, rerender } = mountSeeded(ModalForm as any, { formType: 'modal', open: true, sections: SECTIONS });
    await pickCrm();
    rerender({ permission_set: 'sales_user', note: 'n' }, { open: false });
    await waitFor(() => expect(document.querySelector('form')).toBeNull());
    rerender({ permission_set: 'shared_set', note: 'n' }, { open: true });
    await screen.findByRole('combobox');
    await submitDoc();
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    expect(ds.create.mock.calls[0][1]).toMatchObject({ permission_set: 'shared_set' });
    expect(ds.create.mock.calls[0][1]).not.toHaveProperty('permission_set_package');
  });
});
