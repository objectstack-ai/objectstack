// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47547 — "is false" on a yes/no field in Setup's assignment-rule form takes
 * the record whose box nobody answered, in the real record form, by what each save sends.
 */

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { act, render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { MePermissionsProvider } from '@object-ui/permissions';
import { SchemaRendererProvider } from '@object-ui/react';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import { ExpressionEngine } from '@objectstack/formula';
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
        urgent: { type: 'boolean', label: 'Urgent' },
      },
    },
  };
  const client = {
    get: vi.fn(async (_type: string, name: string) => objects[name]),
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

function open(record: Record<string, unknown>) {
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
              schema={{ type: 'object-form', objectName: RULE.name, mode: 'edit', submitText: 'Save', recordId: 'r1' } as never}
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

beforeAll(() => {
  // Radix Select probes pointer-capture APIs the test DOM lacks.
  for (const m of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    if (!Element.prototype[m]) {
      // @ts-expect-error test shim
      Element.prototype[m] = m === 'hasPointerCapture' ? () => false : () => {};
    }
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

async function save(): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
}

async function choose(control: HTMLElement, option: RegExp): Promise<void> {
  const user = userEvent.setup();
  await user.click(control);
  await user.click(await screen.findByRole('option', { name: option }));
}

const criteria = (source: ReturnType<typeof open>) => source.update.mock.calls.at(-1)?.[2]?.criteria;

const rows = async () => {
  const field = await condition();
  await waitFor(() => expect(within(field).getAllByRole('combobox').length).toBeGreaterThan(1));
  return within(field).getAllByRole('combobox');
};

function takes(source: string, record: Record<string, unknown>): unknown {
  const out = ExpressionEngine.evaluate({ dialect: 'cel', source }, { record });
  return out.ok ? out.value : out.error;
}

describe("Setup's assignment-rule form: a yes/no field that is false", () => {
  it('is stored as an expression that takes an unanswered box and a "no"', async () => {
    const source = open({ object_name: 'crm_case' });
    fireEvent.click(await within(await condition()).findByRole('button', { name: /Add condition/ }));
    await choose((await rows())[0], /Urgent/);
    await choose((await rows())[1], /^is false$/);
    await save();
    await waitFor(() => expect(criteria(source)).toBe('record.urgent != true'));
    expect([null, false, true].map((urgent) => takes(criteria(source) as string, { urgent }))).toEqual([true, true, false]);
  });

  it.each(['!record.urgent', 'record.urgent != true'])('a stored `%s` opens as "is false" and a save leaves it as it was', async (stored) => {
    const source = open({ object_name: 'crm_case', criteria: `${stored} && record.subject == 'a'` });
    await waitFor(async () => expect((await rows())[1]).toHaveTextContent(/^is false$/));
    fireEvent.change(within(await condition()).getByDisplayValue('a'), { target: { value: 'b' } });
    await save();
    await waitFor(() => expect(criteria(source)).toBe(`${stored} && record.subject == 'b'`));
  });
});
