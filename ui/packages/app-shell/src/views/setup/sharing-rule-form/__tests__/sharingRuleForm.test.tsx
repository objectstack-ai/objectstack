// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's sharing-rule form, whole: the real form over the object's own field
 * definitions, what it offers for each answer of the shareable-objects door, and
 * what it sends. The door's answer is the only thing that says which fields hold a
 * business unit, so every case changes the answer and never the fields.
 */

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { MePermissionsProvider } from '@object-ui/permissions';
import { SchemaRendererProvider } from '@object-ui/react';
import '../register';
// What the registration loads lazily, paid at collection.
import '../RecipientKindField';
import '../RecordUnitField';
import '../SharingAccessLevelField';

registerAllFields();

const KINDS = [
  ['user', 'User'], ['team', 'Team'], ['business_unit', 'Business unit'], ['position', 'Position'],
  ['unit_and_subordinates', 'Business unit and subordinates'], ['queue', 'Queue'], ['field', 'User on the record'],
].map(([value, label]) => ({ value, label }));

const RULE = {
  name: 'sys_sharing_rule',
  label: 'Sharing Rule',
  fields: {
    label: { type: 'text', label: 'Display Label' },
    object_name: { type: 'text', label: 'Object' },
    recipient_type: { type: 'select', label: 'Recipient Type', required: true, defaultValue: 'business_unit', options: KINDS, widget: 'recipient-kind' },
    recipient_id: {
      type: 'text', label: 'Recipient', required: true, widget: 'recipient-picker',
      dependsOn: ['recipient_type', 'object_name', 'recipient_expand_as', 'within_record_company'], description: 'Who receives access.',
    },
    recipient_expand_as: { type: 'text', label: 'Business unit reach', hidden: true },
    within_record_company: { type: 'boolean', label: 'Within the company', hidden: true, defaultValue: false, visibleWhen: "record.recipient_type == 'position'" },
    access_level: {
      type: 'select', label: 'Access Level', required: true, defaultValue: 'read', widget: 'sharing-access-level',
      options: [{ value: 'read', label: 'Read' }, { value: 'edit', label: 'Edit' }],
    },
  },
};

const CONTRACT = {
  name: 'crm_contract',
  label: 'Contract',
  fields: {
    signer: { type: 'user', label: 'Signer' },
    owning_unit: { type: 'lookup', reference: 'sys_business_unit', label: 'Owning unit' },
    old_unit: { type: 'lookup', reference: 'sys_business_unit', multiple: true, label: 'Old unit' },
    signing_unit: { type: 'lookup', reference: 'sys_business_unit', label: 'Signing unit' },
    owning_business_unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Business Unit' },
  },
};

const SERVED = {
  objects: [
    { name: 'crm_contract', label: 'Contract', unitFields: ['owning_unit', 'signing_unit'] },
    { name: 'crm_note', label: 'Note', unitFields: [], unitFieldsMissing: { message: 'This object has no field that holds a business unit.', remedy: 'Come back here to choose it.' } },
    { name: 'sys_team', label: 'Team', unitFields: [], unitFieldsMissing: { message: 'This object belongs to the platform.' } },
  ],
  recordUnits: { served: true },
};
const NOT_SERVED = {
  objects: [{ name: 'crm_contract', label: 'Contract' }],
  recordUnits: { served: false, because: 'This environment cannot share with a business unit on the record yet.' },
};

const EVERYTHING = {
  authenticated: true as const, userId: 'u1', tenantId: null, positions: [], permissionSets: ['admin'], fields: {},
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};

interface Opened {
  door?: unknown;
  record?: Record<string, unknown>;
  values?: Record<string, unknown>;
  mode?: 'create' | 'edit' | 'view';
  formType?: string;
  /** The rule's object as the server serves it. */
  rule?: Record<string, unknown>;
  /** The capabilities the server reported for the reader. */
  capabilities?: string[];
}

function open({ door = SERVED, record, values, mode = record ? 'edit' : 'create', formType, rule = RULE, capabilities = [] }: Opened = {}) {
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => (name === RULE.name ? rule : name === CONTRACT.name ? CONTRACT : { name, fields: {} })),
    find: vi.fn(async () => ({ data: [{ id: 'bu_east', name: 'East' }], total: 1 })),
    findOne: vi.fn(async () => (record ? { ...record } : null)),
    create: vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 'r1', ...data })),
    update: vi.fn(async (_object: string, _id: string, data: Record<string, unknown>) => ({ ...record, ...data })),
  };
  const apiFetch = vi.fn(async () => (door === null
    ? new Response('{}', { status: 404 })
    : new Response(JSON.stringify({ success: true, data: door }), { status: 200 })));
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <MePermissionsProvider initialPermissions={{ ...EVERYTHING, systemPermissions: capabilities } as never}>
          <SchemaRendererProvider dataSource={dataSource as never} apiFetch={apiFetch as never}>
            <ObjectForm
              schema={{
                type: 'object-form', objectName: RULE.name, mode, submitText: 'Save',
                ...(formType ? { formType, open: true, title: 'Rule' } : {}),
                ...(record ? { recordId: String(record.id) } : {}),
                ...(values ? { initialValues: values } : {}),
              } as never}
              dataSource={dataSource as never}
            />
          </SchemaRendererProvider>
        </MePermissionsProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { dataSource, apiFetch };
}

const trigger = () => screen.findByTestId('select-trigger-recipient_type');

async function openKinds(): Promise<HTMLElement> {
  const control = await trigger();
  await waitFor(() => expect(control).toBeEnabled());
  fireEvent.keyDown(control, { key: 'ArrowDown' });
  return screen.findByRole('listbox');
}

async function pickKind(value: string): Promise<void> {
  const list = await openKinds();
  await act(async () => {
    fireEvent.keyDown(within(list).getByTestId(`select-option-${value}`), { key: 'Enter' });
  });
}

const fieldRow = (name: string) => document.querySelector(`[data-field="${name}"]`) as HTMLElement;

async function openFields(): Promise<HTMLElement[]> {
  const control = await within(fieldRow('recipient_id')).findByRole('combobox');
  await waitFor(() => expect(control).toHaveTextContent('Choose a field'));
  fireEvent.click(control);
  return screen.findAllByRole('option');
}

async function save(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  });
}

const NEW = { label: 'Contracts', object_name: 'crm_contract' };

afterEach(cleanup);

describe("Setup's sharing-rule form: the business unit on the record", () => {
  it('offers one list in two groups, the two new kinds last', async () => {
    open({ values: NEW });
    const list = await openKinds();
    await waitFor(() => expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'User', 'Team', 'Business unit', 'Position', 'Business unit and subordinates', 'Queue',
      'User on the record', 'Business unit on the record', 'Business unit on the record and subordinates',
    ]));
    expect(within(list).getAllByRole('group')).toHaveLength(2);
    expect(within(list).getByText('Whoever each record names')).toBeInTheDocument();
  });

  it.each([
    ['record_unit', 'business_unit', undefined],
    ['record_unit_and_below', 'unit_and_subordinates', 'modal'],
    ['record_unit_and_below', 'unit_and_subordinates', 'drawer'],
  ])('%s sends the type, the width and the field (%s, %s)', async (kind, width, formType) => {
    const { dataSource } = open({ values: NEW, formType });
    await pickKind(kind);
    expect(await screen.findByText('Which field on the record')).toBeInTheDocument();
    expect(fieldRow('recipient_id')).toHaveTextContent('Only the fields of this object that hold a business unit are listed.');
    // The door's fields, by their labels: neither the user field, nor the one that holds several units, nor the platform's own column.
    const options = await openFields();
    expect(options.map((o) => o.textContent)).toEqual(['Owning unit', 'Signing unit']);
    fireEvent.click(options[0]);
    const effect = await screen.findByTestId('sharing-rule-effect');
    expect(effect).toHaveTextContent('“Owning unit”');
    expect(effect.textContent?.includes('every unit below it')).toBe(kind === 'record_unit_and_below');
    await save();
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
    expect(dataSource.create.mock.calls[0][1]).toMatchObject({
      ...NEW, recipient_type: 'field', recipient_expand_as: width, recipient_id: 'owning_unit', access_level: 'read',
    });
  });

  it('changing the kind clears the field and the width, and the limit to one company', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'field', recipient_expand_as: 'business_unit', recipient_id: 'owning_unit', access_level: 'edit' };
    const { dataSource } = open({ record });
    expect(await trigger()).toHaveTextContent('Business unit on the record');
    await waitFor(() => expect(screen.getByTestId('sharing-rule-effect')).toHaveTextContent('can read and edit the Contract records'));
    await pickKind('user');
    expect(screen.queryByTestId('sharing-rule-effect')).toBeNull();
    expect(screen.queryByText('Which field on the record')).toBeNull();
    await save();
    // The recipient is empty and required, so nothing was sent.
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('a stored width is cleared in what is sent when the kind no longer takes one', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'field', recipient_expand_as: 'business_unit', recipient_id: 'owning_unit', access_level: 'read' };
    const { dataSource } = open({ record });
    await pickKind('field');
    fireEvent.click(await within(fieldRow('recipient_id')).findByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: /Signer/ }));
    await save();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toMatchObject({ recipient_expand_as: null, recipient_id: 'signer' });
  });

  it('a kind that is limited to one company gives the limit up with the kind', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'position', recipient_id: 'manager', within_record_company: true, access_level: 'read' };
    const { dataSource } = open({ record });
    await pickKind('record_unit');
    fireEvent.click((await openFields())[0]);
    await save();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0][2]).toMatchObject({
      recipient_type: 'field', recipient_expand_as: 'business_unit', recipient_id: 'owning_unit', within_record_company: false,
    });
  });

  it('where the form shows that limit, it stands beside a position only, and is not sent beside a unit', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'position', recipient_id: 'manager', within_record_company: true, access_level: 'read' };
    const rule = { ...RULE, fields: { ...RULE.fields, within_record_company: { ...RULE.fields.within_record_company, hidden: false } } };
    const { dataSource } = open({ record, rule });
    expect(await screen.findByText('Within the company')).toBeInTheDocument();
    await pickKind('record_unit_and_below');
    await waitFor(() => expect(screen.queryByText('Within the company')).toBeNull());
    fireEvent.click((await openFields())[0]);
    await save();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    const sent = dataSource.update.mock.calls[0][2];
    expect(sent).toMatchObject({ recipient_type: 'field', recipient_expand_as: 'unit_and_subordinates', recipient_id: 'owning_unit' });
    expect(sent).toHaveProperty('within_record_company');
    expect(sent.within_record_company).toBeFalsy();
  });

  describe('a rule by position that is limited to the record\'s company, with one company (objectstack#46941)', () => {
    const LIMITED = { ...NEW, recipient_type: 'position', recipient_id: 'manager', within_record_company: true, access_level: 'read' };
    const box = () => screen.findByRole('checkbox', { name: 'Within the company' });
    const pickManager = async () => {
      // No position catalogue here, so the picker is a text box.
      fireEvent.change(await within(fieldRow('recipient_id')).findByRole('textbox'), { target: { value: 'manager' } });
    };

    it('shows the limit, and a tick taken off can be put back', async () => {
      const { dataSource } = open({ record: { id: 'r1', ...LIMITED } });
      expect(await box()).toBeChecked();
      fireEvent.click(await box());
      expect(await box()).not.toBeChecked();
      fireEvent.click(await box());
      expect(await box()).toBeChecked();
      fireEvent.click(await box());
      await save();
      await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
      expect(dataSource.update.mock.calls[0][2]).toEqual({ within_record_company: false });
    });

    it('keeps it when the kind is turned away and back', async () => {
      const { dataSource } = open({ record: { id: 'r1', ...LIMITED } });
      await box();
      await pickKind('team');
      await pickKind('user');
      expect(screen.queryByTestId('company-limit')).toBeNull();
      await pickKind('position');
      expect(await box()).toBeChecked();
      await pickManager();
      fireEvent.change(screen.getByDisplayValue(NEW.label), { target: { value: 'Renamed' } });
      await save();
      await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
      expect(dataSource.update.mock.calls[0][2]).toEqual({ label: 'Renamed' });
    });

    it('a copy of it that is turned to another kind is saved without the limit', async () => {
      const { dataSource } = open({ values: LIMITED });
      expect(await box()).toBeChecked();
      await pickKind('record_unit');
      fireEvent.click((await openFields())[0]);
      await save();
      await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
      expect(dataSource.create.mock.calls[0][1]).toMatchObject({ recipient_type: 'field', recipient_id: 'owning_unit', within_record_company: false });
    });

    it('says nothing for a rule without the limit, and one box where the form draws it', async () => {
      open({ record: { id: 'r1', ...LIMITED, within_record_company: false } });
      await trigger();
      expect(screen.queryByText('Within the company')).toBeNull();
      cleanup();
      const rule = { ...RULE, fields: { ...RULE.fields, within_record_company: { ...RULE.fields.within_record_company, hidden: false } } };
      open({ record: { id: 'r1', ...LIMITED }, rule });
      await box();
      expect(screen.getAllByRole('checkbox')).toHaveLength(1);
      await pickKind('user');
      await pickKind('position');
      expect(await box()).toBeChecked();
    });
  });

  it('an object without such a field gets the sentence, and the rule cannot be saved', async () => {
    const { dataSource } = open({ values: { ...NEW, object_name: 'crm_note' } });
    await pickKind('record_unit');
    const notice = await screen.findByTestId('record-unit-no-field');
    expect(notice).toHaveTextContent('This object has no field that holds a business unit.');
    expect(notice).toHaveTextContent('Come back here to choose it.');
    await save();
    expect(dataSource.create).not.toHaveBeenCalled();
  });

  it('an object of the platform gets its own sentence', async () => {
    open({ values: { ...NEW, object_name: 'sys_team' } });
    await pickKind('record_unit_and_below');
    await waitFor(() => expect(screen.getByTestId('record-unit-no-field')).toHaveTextContent('This object belongs to the platform.'));
  });

  it('where the environment serves no such rule, the two kinds are absent and the server says why', async () => {
    open({ door: NOT_SERVED, values: NEW });
    await waitFor(() => expect(screen.getByTestId('record-unit-not-served')).toHaveTextContent('This environment cannot share with a business unit on the record yet.'));
    const list = await openKinds();
    expect(within(list).getAllByRole('option')).toHaveLength(7);
    expect(within(list).queryByText('Business unit on the record')).toBeNull();
  });

  it('where the server gives no answer, the two kinds are absent and nothing is claimed', async () => {
    const { apiFetch } = open({ door: null, values: NEW });
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    const list = await openKinds();
    expect(within(list).getAllByRole('option')).toHaveLength(7);
    expect(screen.queryByTestId('record-unit-not-served')).toBeNull();
  });

  it('a stored rule keeps its kind and its field on screen when the server no longer accepts them', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'field', recipient_expand_as: 'unit_and_subordinates', recipient_id: 'old_unit', access_level: 'read' };
    open({ door: NOT_SERVED, record });
    expect(await trigger()).toHaveTextContent('Business unit on the record and subordinates');
    await waitFor(() => expect(fieldRow('recipient_id')).toHaveTextContent('Old unit (cannot be used'));
    expect(screen.queryByTestId('sharing-rule-effect')).toBeNull();
  });

  it('a stored field is not called unusable where the server gives no answer', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'field', recipient_expand_as: 'business_unit', recipient_id: 'owning_unit', access_level: 'read' };
    const { apiFetch } = open({ door: null, record });
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    await waitFor(() => expect(fieldRow('recipient_id')).toHaveTextContent('Owning unit'));
    expect(fieldRow('recipient_id')).not.toHaveTextContent('cannot be used');
  });

  it('a stored field whose object no longer has one keeps its place, with the reason under it', async () => {
    const record = { id: 'r1', ...NEW, object_name: 'crm_note', recipient_type: 'field', recipient_expand_as: 'business_unit', recipient_id: 'old_unit', access_level: 'read' };
    open({ record });
    await waitFor(() => expect(fieldRow('recipient_id')).toHaveTextContent('old_unit (cannot be used)'));
    expect(screen.getByTestId('record-unit-no-field')).toHaveTextContent('This object has no field that holds a business unit.');
  });

  it('a change of the object clears a field the new one lacks, says why, and nothing is sent', async () => {
    const { dataSource } = open({ values: NEW });
    await pickKind('record_unit');
    fireEvent.click((await openFields())[0]);
    await waitFor(() => expect(fieldRow('recipient_id')).toHaveTextContent('Owning unit'));
    fireEvent.change(screen.getByDisplayValue('crm_contract'), { target: { value: 'crm_note' } });
    await waitFor(() => expect(screen.getByTestId('record-unit-no-field')).toHaveTextContent('This object has no field that holds a business unit.'));
    expect(fieldRow('recipient_id')).not.toHaveTextContent('Owning unit');
    await save();
    expect(dataSource.create).not.toHaveBeenCalled();
  });

  it('the link to the edit rights is for a person who may open the page', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'field', recipient_expand_as: 'business_unit', recipient_id: 'owning_unit', access_level: 'read' };
    open({ record });
    expect(within(await screen.findByTestId('sharing-rule-effect')).queryByRole('link')).toBeNull();
    cleanup();
    open({ record, capabilities: ['setup.access', 'studio.access'] });
    expect(within(await screen.findByTestId('sharing-rule-effect')).getByRole('link', { name: /edit permissions of this field/ })).toBeInTheDocument();
  });
});

describe("Setup's sharing-rule form: the rules it already had", () => {
  it('a rule for a user on the record opens with its field and saves without a width', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'field', recipient_expand_as: null, recipient_id: 'signer', access_level: 'read' };
    const { dataSource } = open({ record });
    expect(await trigger()).toHaveTextContent('User on the record');
    await waitFor(() => expect(fieldRow('recipient_id')).toHaveTextContent('Signer'));
    expect(screen.queryByTestId('sharing-rule-effect')).toBeNull();
    fireEvent.change(screen.getByDisplayValue('Contracts'), { target: { value: 'Contracts 2' } });
    await save();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    const sent = dataSource.update.mock.calls[0][2];
    expect(sent).toMatchObject({ label: 'Contracts 2' });
    expect(sent.recipient_expand_as ?? null).toBeNull();
    expect(sent.recipient_type ?? 'field').toBe('field');
    expect(sent.recipient_id ?? 'signer').toBe('signer');
  });

  it('a rule for one business unit opens with it, and a new one starts there', async () => {
    const record = { id: 'r1', ...NEW, recipient_type: 'business_unit', recipient_id: 'bu_east', access_level: 'read' };
    open({ record });
    expect(await trigger()).toHaveTextContent('Business unit');
    await waitFor(() => expect(fieldRow('recipient_id')).toHaveTextContent('East'));
    cleanup();
    const { dataSource } = open({ values: { ...NEW, recipient_id: 'bu_east' } });
    await trigger();
    await save();
    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
    const sent = dataSource.create.mock.calls[0][1];
    expect(sent).toMatchObject({ recipient_type: 'business_unit', recipient_id: 'bu_east' });
    expect(sent.recipient_expand_as ?? null).toBeNull();
  });
});
