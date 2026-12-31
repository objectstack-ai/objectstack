/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Every host that draws its Save bar outside the form says there how many
 * fields a refused submit left to fix, once (objectstack#47368).
 */
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import { ModalForm } from './ModalForm';
import { DrawerForm } from './DrawerForm';
import { WizardForm } from './WizardForm';
import { MasterDetailForm } from './MasterDetailForm';
import { ObjectForm } from './ObjectForm';

registerAllFields();
afterEach(cleanup);

const SCHEMAS: Record<string, unknown> = {
  deal: {
    name: 'deal',
    fields: {
      name: { type: 'text', label: 'Name', required: true },
      email: { type: 'email', label: 'Email' },
    },
  },
  deal_line: {
    name: 'deal_line',
    fields: { label: { type: 'text', label: 'Line' }, deal: { type: 'master_detail', label: 'Deal', reference: 'deal' } },
  },
};
const dataSource = () => ({
  getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name] ?? null),
  create: vi.fn(async (_o: string, data: object) => ({ id: 'r1', ...data })),
  update: vi.fn(),
  findOne: vi.fn(),
  find: vi.fn(async () => ({ data: [] })),
  batchTransaction: vi.fn(async () => ({ results: [] })),
}) as any;

const BASE = { objectName: 'deal', mode: 'create', fields: ['name', 'email'] };
const HOSTS: Array<[string, (ds: any) => React.ReactElement, RegExp]> = [
  ['page', (ds) => <ObjectForm schema={{ type: 'object-form', ...BASE } as any} dataSource={ds} />, /^create$/i],
  ['dialog', (ds) => <ModalForm schema={{ ...BASE, open: true } as any} dataSource={ds} />, /^create/i],
  ['drawer', (ds) => <DrawerForm schema={{ ...BASE, open: true } as any} dataSource={ds} />, /^create$/i],
  ['wizard', (ds) => (
    <WizardForm
      schema={{ type: 'object-form', formType: 'wizard', objectName: 'deal', mode: 'create', sections: [{ label: 'One', fields: ['name', 'email'] }, { label: 'Two', fields: [] }] } as any}
      dataSource={ds}
    />
  ), /^next$/i],
  ['master-detail', (ds) => (
    <MasterDetailForm
      schema={{
        type: 'object-master-detail-form', ...BASE,
        details: [{ childObject: 'deal_line', relationshipField: 'deal', title: 'Lines', columns: [{ name: 'label', label: 'Line', type: 'text' }] }],
      } as any}
      dataSource={ds}
    />
  ), /^create$/i],
];

it.each(HOSTS)('%s: two errors in one submit, one count outside or under the form', async (_name, host, button) => {
  const ds = dataSource();
  render(host(ds));
  const box = (name: string) => document.querySelector<HTMLInputElement>(`[data-field="${name}"] input`)!;
  await waitFor(() => expect(box('email')).not.toBeNull());
  fireEvent.change(box('email'), { target: { value: 'abc' } });
  fireEvent.click(screen.getByRole('button', { name: button }));

  await waitFor(() => expect(screen.getAllByTestId('form-error-count').map((el) => el.textContent)).toEqual(['Fields to fix: 2']));
  expect(document.querySelector('[data-field="name"]')!.textContent).toContain('Name is required');
  expect(document.querySelector('[data-field="email"]')!.textContent).toContain('valid email');

  fireEvent.change(box('email'), { target: { value: 'a@b.co' } });
  await waitFor(() => expect(screen.getByTestId('form-error-count').textContent).toBe('Fields to fix: 1'));
  expect(ds.create).not.toHaveBeenCalled();
  expect(ds.batchTransaction).not.toHaveBeenCalled();
});
