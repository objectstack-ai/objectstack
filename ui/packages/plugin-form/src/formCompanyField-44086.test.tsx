/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Choosing the company of a new record on its form (objectstack#44086).
 *
 * The form shows the company the server would give the record and lets the
 * person choose another. Only a choice is sent, so a form nobody touched leaves
 * the answer to the server. Where the server knows none, a choice is required.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, fireEvent, screen, act, cleanup } from '@testing-library/react';

import { setSeveralCompanies } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider } from '@object-ui/permissions';
import { SchemaRendererContext } from '@object-ui/react';
import { FormCompanyFieldContext, ObjectForm } from './index';
import type { FormCompanyAnswer } from './formCompanyFieldContext';

registerAllFields();

const COMPANY = { type: 'lookup', label: 'Company', reference: 'sys_business_unit', hidden: false, readonly: true, system: true };
const PROJECT = {
  name: 'project',
  fields: {
    name: { type: 'text', label: 'Name' },
    account: { type: 'lookup', label: 'Account', reference: 'account' },
    owning_company_id: COMPANY,
  },
};
const COMPANIES = [{ id: 'c_east', name: 'East' }, { id: 'c_south', name: 'South' }];
const ME = {
  authenticated: true, userId: 'u1', tenantId: 't1', roles: ['user'], permissionSets: [],
  objects: { '*': { allowCreate: true, allowRead: true, allowEdit: true } }, fields: {},
};

type Ask = (object: string, record: Record<string, unknown>) => Promise<FormCompanyAnswer>;
const known = () => vi.fn<Ask>(async () => ({ companyId: 'c_east', companies: COMPANIES }));
const unknown = () => vi.fn<Ask>(async () => ({ companyId: null, companies: COMPANIES }));

function mount(ask: Ask | null, extra: Record<string, unknown> = {}, objectSchema: unknown = PROJECT, me: unknown = ME) {
  const create = vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'n1', ...d }));
  const ds = {
    getObjectSchema: vi.fn(async () => objectSchema),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => ({ id: 'r1', name: 'Old' })),
    create,
    update: vi.fn(async () => ({ id: 'r1' })),
  };
  const form = (
    <ObjectForm
      schema={{ type: 'object-form', objectName: 'project', mode: 'create', open: true, fields: ['name'], onSuccess: vi.fn(), ...extra } as never}
      dataSource={ds as never}
    />
  );
  render(
    <MePermissionsProvider initialPermissions={me as never}>
      <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
        {ask ? <FormCompanyFieldContext.Provider value={{ ask }}>{form}</FormCompanyFieldContext.Provider> : form}
      </SchemaRendererContext.Provider>
    </MePermissionsProvider>,
  );
  return create;
}

const nameInput = () => waitFor(() => {
  const el = document.querySelector<HTMLInputElement>('input[name="name"]');
  if (!el) throw new Error('not ready');
  return el;
});
async function typeName() {
  const el = await nameInput();
  await act(async () => { fireEvent.change(el, { target: { value: 'Audit' } }); });
}
const box = () => screen.findByTestId('record-company-choice');
async function choose(name: string) {
  fireEvent.click(await box());
  await act(async () => { fireEvent.click(await screen.findByRole('option', { name })); });
}
async function save() {
  const form = document.querySelector('form')!;
  await act(async () => { fireEvent.submit(form); });
}

beforeEach(() => setSeveralCompanies(true));
afterEach(() => { cleanup(); setSeveralCompanies(false); });

describe('the company of a new record', () => {
  it('shows the company the server would give, and sends none when nobody chose', async () => {
    const ask = known();
    const create = mount(ask);
    await waitFor(async () => expect((await box()).textContent).toContain('East'));
    await typeName();
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledWith('project', { name: 'Audit' }));
  });

  it('sends the company the person chose', async () => {
    const create = mount(known());
    await waitFor(async () => expect((await box()).textContent).toContain('East'));
    await typeName();
    await choose('South');
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledWith('project', { name: 'Audit', owning_company_id: 'c_south' }));
  });

  it('sends a company the form was opened with, as it shows it, and none where it offers none', async () => {
    const opened = { initialValues: { owning_company_id: 'c_south' } };
    const create = mount(known(), opened);
    await waitFor(async () => expect((await box()).textContent).toContain('South'));
    await typeName();
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledWith('project', { name: 'Audit', owning_company_id: 'c_south' }));
    cleanup();
    setSeveralCompanies(false);
    const without = mount(known(), opened);
    await typeName();
    await save();
    await waitFor(() => expect(without).toHaveBeenCalledWith('project', { name: 'Audit' }));
  });

  it('requires a choice where the server knows no company', async () => {
    const create = mount(unknown());
    await box();
    await typeName();
    await save();
    await waitFor(() => expect(document.querySelector('[id$="-form-item-message"]')?.textContent).toBe('Choose the company this record belongs to.'));
    // The refusal says it now, so the hint does not say it a second time.
    expect(document.body.textContent?.split('Choose the company this record belongs to.')).toHaveLength(2);
    expect(create).not.toHaveBeenCalled();
    await choose('South');
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledWith('project', { name: 'Audit', owning_company_id: 'c_south' }));
  });

  // objectstack#46272: the server offers only the companies this person may name.
  it.each<[string, Omit<FormCompanyAnswer, 'companyId'>]>([
    ['there is none this person may choose', { companies: [] }],
    ['this person belongs to no company', { companies: COMPANIES, noOwnCompany: true }],
  ])('asks for none where %s: the field says so, and the record is saved without one', async (_name, answer) => {
    const create = mount(vi.fn<Ask>(async () => ({ companyId: null, ...answer })));
    await waitFor(async () => expect((await box()).textContent).toContain('No company'));
    expect(document.body.textContent).not.toContain('Choose the company');
    expect((await box() as HTMLButtonElement).disabled).toBe(answer.companies.length === 0);
    await typeName();
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledWith('project', { name: 'Audit' }));
  });

  it('shows a company the record gets and this person could not choose, and never sends it', async () => {
    const create = mount(vi.fn<Ask>(async () => ({ companyId: 'c_south', companyName: 'South', companies: [COMPANIES[0]!] })));
    await waitFor(async () => expect((await box()).textContent).toContain('South'));
    await typeName();
    await choose('East');
    await choose('South');
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![1].owning_company_id || null).toBeNull();
  });

  it('says that another company can be chosen only where one is offered', async () => {
    mount(known());
    await waitFor(() => expect(document.body.textContent).toContain('You can choose another company.'));
    cleanup();
    mount(vi.fn<Ask>(async () => ({ companyId: 'c_east', companies: [COMPANIES[0]!] })));
    await waitFor(async () => expect((await box()).textContent).toContain('East'));
    expect(document.body.textContent).not.toContain('You can choose another company.');
  });

  it('waits for the answer when the form is saved before it came', async () => {
    let answer!: (value: Awaited<ReturnType<Ask>>) => void;
    const create = mount(vi.fn<Ask>(() => new Promise((resolve) => { answer = resolve; })));
    await box();
    await typeName();
    await save();
    await act(async () => { answer({ companyId: null, companies: COMPANIES }); });
    await waitFor(() => expect(document.body.textContent).toContain('Choose the company this record belongs to.'));
    expect(create).not.toHaveBeenCalled();
  });

  it('asks again when a record the company comes from is chosen, with the references alone', async () => {
    const ask = known();
    mount(ask, { fields: ['name', 'account'], initialValues: { name: 'Audit', account: 'a1' } });
    await box();
    await waitFor(() => expect(ask).toHaveBeenCalledWith('project', { account: 'a1' }));
    await typeName();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('lets the save through when the answer could not be read', async () => {
    const create = mount(vi.fn<Ask>(async () => { throw new Error('offline'); }));
    await typeName();
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledWith('project', { name: 'Audit' }));
  });

  it.each([
    ['simple, with a field the page adds', { fields: ['name'], customFields: [{ name: 'note', label: 'Note', type: 'input' }] }],
    ['modal', { formType: 'modal' }],
    ['drawer', { formType: 'drawer' }],
    ['tabbed', { formType: 'tabbed', sections: [{ name: 'a', label: 'A', fields: ['name'] }, { name: 'b', label: 'B', fields: ['account'] }] }],
    ['wizard', { formType: 'wizard', sections: [{ name: 'a', label: 'A', fields: ['name'] }] }],
    ['sections', { sections: [{ name: 'a', label: 'A', fields: ['name'] }] }],
  ])('is on the %s form, and its choice is sent', async (_name, extra) => {
    const create = mount(known(), { fields: undefined, ...extra });
    await waitFor(async () => expect((await box()).textContent).toContain('East'));
    await typeName();
    await choose('South');
    await save();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![1]).toMatchObject({ name: 'Audit', owning_company_id: 'c_south' });
  });

  it('is on no other form', async () => {
    const absent = async () => { await nameInput(); await act(async () => {}); expect(screen.queryByTestId('record-company-choice')).toBeNull(); cleanup(); };
    mount(null);
    await absent();
    mount(known(), { mode: 'edit', recordId: 'r1' });
    await absent();
    mount(known(), { lineHeader: undefined });
    await absent();
    mount(known(), {}, { ...PROJECT, fields: { name: PROJECT.fields.name } });
    await absent();
    mount(known(), {}, PROJECT, { ...ME, fields: { 'project.owning_company_id': { readable: false, editable: false } } });
    await absent();
    setSeveralCompanies(false);
    mount(known());
    await absent();
  });
});
