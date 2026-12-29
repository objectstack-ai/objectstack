/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43804: `ModalForm`'s `notice`, the host's one line over the
 * fields, in both dialog arms.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import type { DataSource } from '@object-ui/types';
import { ModalForm, type ModalFormSchema } from '../ModalForm';

registerAllFields();
afterEach(() => cleanup());

const DEFS: Record<string, unknown> = {
  thing: { name: 'thing', fields: { name: { type: 'text', label: 'Name' } } },
  part: {
    name: 'part',
    fields: { title: { type: 'text', label: 'Title' }, thing: { type: 'master_detail', reference: 'thing' } },
  },
};
const dataSource = {
  getObjectSchema: vi.fn(async (name: string) => DEFS[name]),
  findOne: vi.fn(async () => ({})),
  find: vi.fn(async () => ({ data: [] })),
  create: vi.fn(),
  update: vi.fn(),
} as unknown as DataSource;

const open = (over: Partial<ModalFormSchema> & { subforms?: unknown[] }) =>
  render(
    <ModalForm
      dataSource={dataSource}
      schema={{ type: 'object-form', formType: 'modal', objectName: 'thing', mode: 'create', title: 'T', open: true, fields: ['name'], ...over } as ModalFormSchema}
    />,
  );

describe('ModalForm notice', () => {
  it.each([
    ['the flat form', {}],
    ['the master-detail form', { subforms: [{ childObject: 'part', relationshipField: 'thing' }] }],
  ])('is drawn once, ahead of the fields, in %s', async (_arm, over) => {
    open({ notice: 'Copied from A.', ...over });
    const name = await screen.findByRole('textbox', { name: /^Name/ }, { timeout: 5000 });
    const notice = screen.getByRole('note');
    expect(notice.textContent).toBe('Copied from A.');
    expect(notice.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('CONTROL: without one, nothing is drawn', async () => {
    open({});
    await screen.findByRole('textbox', { name: /^Name/ }, { timeout: 5000 });
    expect(screen.queryByRole('note')).toBeNull();
  });
});
