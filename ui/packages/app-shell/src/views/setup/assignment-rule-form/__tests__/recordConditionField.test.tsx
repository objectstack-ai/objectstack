// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's assignment-rule form: the condition built from the fields of the rule's own
 * object, in the real record form, and what each save sends.
 */

import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { MePermissionsProvider } from '@object-ui/permissions';
import { SchemaRendererProvider } from '@object-ui/react';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

const served = vi.hoisted(() => {
  const objects: Record<string, unknown> = {
    crm_case: {
      name: 'crm_case',
      fields: {
        subject: { type: 'text', label: 'Subject' },
        priority: { type: 'select', label: 'Priority', options: [{ value: 'high', label: 'High' }, { value: 'low', label: 'Low' }] },
      },
    },
    crm_lead: { name: 'crm_lead', fields: { subject: { type: 'text', label: 'Subject' }, rating: { type: 'text', label: 'Rating' } } },
  };
  const client = {
    get: vi.fn(async (_type: string, name: string) => {
      if (name === 'crm_down') throw new Error('503');
      return objects[name];
    }),
    list: vi.fn(async () => [] as unknown[]),
    withPreviewDrafts() { return client; },
  };
  return { client };
});
vi.mock('../../../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => served.client,
}));

import '../register';
// What the registration loads lazily, paid at collection.
import '../RecordConditionField';

registerAllFields();

const RULE = {
  name: 'sys_assignment_rule',
  label: 'Assignment Rule',
  fields: {
    object_name: { type: 'text', label: 'Object' },
    criteria: { type: 'textarea', label: 'Condition', widget: 'record-condition' },
  },
};

const EVERYTHING = {
  authenticated: true as const, userId: 'u1', tenantId: null, positions: [], permissionSets: ['admin'], fields: {}, systemPermissions: [],
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};

function open(record: Record<string, unknown>, mode: 'edit' | 'view' = 'edit') {
  const row = { id: 'r1', ...record };
  const dataSource = {
    getObjectSchema: vi.fn(async () => RULE),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => ({ ...row })),
    create: vi.fn(),
    update: vi.fn(async (_object: string, _id: string, data: Record<string, unknown>) => ({ ...row, ...data })),
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <MePermissionsProvider initialPermissions={EVERYTHING as never}>
          <SchemaRendererProvider dataSource={dataSource as never}>
            <ObjectForm
              schema={{ type: 'object-form', objectName: RULE.name, mode, submitText: 'Save', recordId: 'r1' } as never}
              dataSource={dataSource as never}
            />
          </SchemaRendererProvider>
        </MePermissionsProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return dataSource;
}

const condition = async () => {
  await waitFor(() => expect(document.querySelector('[data-field="criteria"]')).not.toBeNull());
  return document.querySelector('[data-field="criteria"]') as HTMLElement;
};

afterEach(cleanup);

const HIGH = "record.priority == 'high'";
/** Set membership has no row in the builder, so this text opens in the expression editor. */
const LIST = "record.priority in ['high', 'low']";

async function save(): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
}

async function choose(control: HTMLElement, option: RegExp): Promise<void> {
  await act(async () => { fireEvent.keyDown(control, { key: 'ArrowDown' }); });
  const row = await screen.findByRole('option', { name: option });
  await act(async () => { fireEvent.keyDown(row, { key: 'Enter' }); });
}

/** The field list is searched by typing: it opens by a click, and a click picks. */
async function chooseField(control: HTMLElement, option: RegExp): Promise<void> {
  await act(async () => { fireEvent.click(control); });
  const row = await screen.findByRole('option', { name: option });
  await act(async () => { fireEvent.click(row); });
}

async function changeObject(name: string): Promise<void> {
  const input = document.querySelector('[data-field="object_name"] input') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { value: name } }); });
}

const rows = async () => {
  const field = await condition();
  await waitFor(() => expect(within(field).getAllByRole('combobox').length).toBeGreaterThan(0));
  return within(field).getAllByRole('combobox');
};

describe("Setup's assignment-rule form: the condition", () => {
  it('is built from the fields of the rule’s object and stored as an expression', async () => {
    const source = open({ object_name: 'crm_case' });
    fireEvent.click(await within(await condition()).findByRole('button', { name: /Add condition/ }));
    await chooseField((await rows())[0], /Priority/);
    await choose(await within(await condition()).findByTestId('condition-option-value'), /High/);
    await save();
    await waitFor(() => expect(source.update).toHaveBeenCalled());
    expect(source.update.mock.calls[0][2]).toMatchObject({ criteria: HIGH });
  });

  it('opens a stored condition as rows, and a save that touched something else leaves it as it was', async () => {
    const source = open({ object_name: 'crm_case', criteria: HIGH });
    expect((await rows())[0]).toHaveTextContent('Priority');
    await waitFor(async () => expect(within(await condition()).getByTestId('condition-option-value')).toHaveTextContent('High'));
    await changeObject('crm_case ');
    await changeObject('crm_case');
    await save();
    for (const [, , sent] of source.update.mock.calls) expect(sent.criteria ?? HIGH).toBe(HIGH);
  });

  it('opens a condition the rows cannot show as its own text', async () => {
    open({ object_name: 'crm_case', criteria: LIST });
    const field = await condition();
    expect(await within(field).findByDisplayValue(LIST)).toBeInTheDocument();
    expect(within(field).queryByTestId('record-condition-missing-fields')).toBeNull();
  });

  it('on another object keeps the condition, names what that object lacks and offers its fields', async () => {
    const source = open({ object_name: 'crm_case', criteria: HIGH });
    await rows();
    await changeObject('crm_lead');
    const field = await condition();
    await waitFor(() => expect(within(field).getByTestId('record-condition-missing-fields')).toHaveTextContent('priority'));
    await save();
    await waitFor(() => expect(source.update).toHaveBeenCalled());
    const sent = source.update.mock.calls[0][2];
    expect(sent.object_name).toBe('crm_lead');
    expect(sent.criteria ?? HIGH).toBe(HIGH);

    await act(async () => { fireEvent.keyDown((await rows())[0], { key: 'ArrowDown' }); });
    expect(await screen.findByRole('option', { name: /Rating/ })).toBeInTheDocument();
  });

  it.each(['crm_down', 'crm_gone'])('says nothing about fields it could not read (%s)', async (object) => {
    open({ object_name: object, criteria: HIGH });
    await rows();
    await waitFor(() => expect(served.client.get).toHaveBeenCalledWith('object', object));
    expect(within(await condition()).queryByTestId('record-condition-missing-fields')).toBeNull();
    expect(await condition()).toHaveTextContent(HIGH);
  });

  it('asks for the object first, and still shows a stored condition', async () => {
    open({ criteria: HIGH });
    const field = await condition();
    expect(await within(field).findByText('Choose an object first.')).toBeInTheDocument();
    expect(field).toHaveTextContent(HIGH);
    expect(within(field).queryByRole('button', { name: /Add condition/ })).toBeNull();
  });

  it('cannot be changed where the record is only shown', async () => {
    open({ object_name: 'crm_case', criteria: HIGH }, 'view');
    for (const control of await rows()) expect(control).toBeDisabled();
    expect(await condition()).toHaveTextContent(HIGH);
  });

  it('reads as plain text where the host asks for the value alone', () => {
    const Widget = ComponentRegistry.get('field:record-condition') as React.ComponentType<Record<string, unknown>>;
    const { container } = render(<Widget value={HIGH} readonly field={{ name: 'criteria', type: 'textarea' }} onChange={() => {}} />);
    expect(container).toHaveTextContent(HIGH);
    expect(within(container).queryByRole('button')).toBeNull();
  });

  it('is kept by the Console build, which drops an import this package does not list', () => {
    const manifest = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../package.json');
    expect(JSON.parse(readFileSync(manifest, 'utf8')).sideEffects).toEqual(expect.arrayContaining([
      './dist/views/setup/assignment-rule-form/register.js',
      './src/views/setup/assignment-rule-form/register.tsx',
    ]));
  });
});
