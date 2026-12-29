/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46271: the two create forms a copied sharing rule can end in, with
 * the real form and what it sends. A rule may share each record only within its
 * company (`within_record_company`), a field the form does not draw. A copy that
 * lost it here would share with more people than its original.
 *
 *  - the New page, with the values in its address: Clone of an app's rule the
 *    server serves no criteria for;
 *  - the New dialog, with the values handed over: Duplicate of a rule's record.
 *
 * The company a webhook is limited to travels the second way too, while the form
 * does not draw it.
 *
 * From the second company on the form draws the option, beside a position alone.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { recordFormFieldNames } from '../utils/recordFormFields';
import { RecordFormPage } from './RecordFormPage';
// The source's own dynamic imports, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

registerAllFields();

const RULE = {
  name: 'sys_sharing_rule',
  label: 'Sharing Rule',
  pluralLabel: 'Sharing Rules',
  fields: {
    name: { type: 'text', label: 'Name' },
    label: { type: 'text', label: 'Display Label' },
    recipient_type: { type: 'text', label: 'Recipient Type' },
    recipient_id: { type: 'text', label: 'Recipient' },
    recipient_expand_as: { type: 'text', label: 'Business unit reach', hidden: true },
    within_record_company: { type: 'boolean', label: "Only within the record's company", hidden: true, defaultValue: false, visibleWhen: "record.recipient_type == 'position'" },
  },
};

const WEBHOOK = {
  name: 'sys_webhook',
  label: 'Webhook',
  pluralLabel: 'Webhooks',
  fields: {
    label: { type: 'text', label: 'Display Label' },
    record_company_id: { type: 'lookup', label: 'Company', reference: 'sys_business_unit', hidden: true },
  },
};

const { create, dataSource } = vi.hoisted(() => {
  const create = vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 'r1', ...data }));
  return { create, dataSource: { current: null as any } };
});
dataSource.current = {
  getObjectSchema: async (name: string) => (name === WEBHOOK.name ? WEBHOOK : RULE),
  find: async () => ({ data: [], total: 0 }),
  findOne: async () => null,
  create,
};

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, getAuthConfig: async () => ({ features: {} }), activeOrganization: null }),
}));
vi.mock('../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ objects: [RULE], loading: false }),
}));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => dataSource.current }));

afterEach(() => {
  cleanup();
  create.mockClear();
  setSeveralCompanies(undefined);
  applyOwningCompanyOffer(RULE);
});

const VALUES = { name: 'deals_copy', label: 'Deals (copy)', recipient_type: 'position', recipient_id: 'manager' };

async function save(object = RULE.name): Promise<Record<string, unknown>> {
  await waitFor(() => expect(screen.getByDisplayValue('Deals (copy)')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: /^(save|create)/i }));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[0][0]).toBe(object);
  return create.mock.calls[0][1];
}

function openPage(values: Record<string, string>) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={[`/apps/setup/sys_sharing_rule/new?${new URLSearchParams(values)}`]}>
        <Routes>
          <Route path="/apps/:appName/:objectName/new" element={<RecordFormPage mode="create" />} />
          <Route path="*" element={null} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

function openDialog(initialValues: Record<string, unknown>, object: typeof RULE | typeof WEBHOOK = RULE) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <ObjectForm
        schema={{
          type: 'object-form',
          formType: 'modal',
          open: true,
          mode: 'create',
          objectName: object.name,
          title: `Duplicate ${object.label}`,
          submitText: 'Save',
          fields: recordFormFieldNames(object.fields, 'create'),
          initialValues,
        } as any}
        dataSource={dataSource.current}
      />
    </I18nProvider>,
  );
}

describe('a copied sharing rule keeps the option its create form does not draw (objectstack#46271)', () => {
  it('on the New page, from its address', async () => {
    openPage({ ...VALUES, within_record_company: 'true' });
    // The address holds text; the server reads this text as the switch being on.
    expect(await save()).toMatchObject({ ...VALUES, within_record_company: 'true' });
    expect(screen.queryByText("Only within the record's company")).toBeNull();
  });

  it('in the New dialog, from the values handed over', async () => {
    openDialog({ ...VALUES, within_record_company: true });
    expect(await save()).toMatchObject({ ...VALUES, within_record_company: true });
  });

  it('and how far a rule reaches into the business unit its records name, both ways', async () => {
    const values = { ...VALUES, recipient_type: 'field', recipient_id: 'owning_unit', recipient_expand_as: 'unit_and_subordinates' };
    openPage(values);
    expect(await save()).toMatchObject(values);
    cleanup();
    create.mockClear();
    openDialog(values);
    expect(await save()).toMatchObject(values);
  });

  it('and the company of a copied webhook, in the New dialog', async () => {
    openDialog({ label: 'Deals (copy)', record_company_id: 'bu_east' }, WEBHOOK);
    expect(await save(WEBHOOK.name)).toMatchObject({ label: 'Deals (copy)', record_company_id: 'bu_east' });
    expect(screen.queryByText('Company')).toBeNull();
  });

  it('CONTROL: a copy of a rule without the option does not switch it on', async () => {
    openPage(VALUES);
    expect([undefined, false]).toContain((await save()).within_record_company);
  });
});

describe('the form offers the option from the second company on (objectstack#46271)', () => {
  const OPTION = "Only within the record's company";
  const recipientType = () => screen.getByDisplayValue(/^(position|user)$/);

  it('beside a position, and what is ticked is saved', async () => {
    setSeveralCompanies(true);
    applyOwningCompanyOffer(RULE);
    openPage(VALUES);
    fireEvent.click(await screen.findByRole('checkbox', { name: OPTION }));
    expect(await save()).toMatchObject({ ...VALUES, within_record_company: true });
  });

  it('goes with the position: another recipient type takes the option off the form and out of the rule', async () => {
    setSeveralCompanies(true);
    applyOwningCompanyOffer(RULE);
    openPage({ ...VALUES, within_record_company: 'true' });
    expect(await screen.findByRole('checkbox', { name: OPTION })).toBeInTheDocument();
    fireEvent.change(recipientType(), { target: { value: 'user' } });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: OPTION })).toBeNull());
    const sent = await save();
    expect(sent.recipient_type).toBe('user');
    expect(sent.within_record_company ?? false).toBe(false);
  });
});
