/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The wizard form's step buttons are 44 px high on a phone (objectstack#42965),
 * with the token the dialog, drawer and page form footers carry. jsdom has no
 * layout engine, so this file pins that each rendered button carries it;
 * `ui/e2e/form-controls-phone-touch.spec.ts` measures the sizes.
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { registerAllFields } from '@object-ui/fields';
import { WizardForm } from './WizardForm';

registerAllFields();

const dataSource = {
  getObjectSchema: vi.fn().mockResolvedValue({
    name: 'wiz_obj',
    fields: { name: { type: 'text', label: 'Name' }, note: { type: 'text', label: 'Note' } },
  }),
  create: vi.fn(),
  update: vi.fn(),
  findOne: vi.fn(),
};

const schema = {
  type: 'object-form',
  formType: 'wizard',
  objectName: 'wiz_obj',
  mode: 'create',
  sections: [
    { label: 'Step 1', fields: ['name'] },
    { label: 'Step 2', fields: ['note'] },
  ],
};

const isPhoneTarget = (name: string) =>
  expect(screen.getByRole('button', { name })).toHaveClass('h-10', 'min-h-[44px]', 'sm:min-h-0');

describe('WizardForm step buttons on a phone (objectstack#42965)', () => {
  it('Cancel, Next, Back and Create each carry the 44 px phone height', async () => {
    const { container } = render(<WizardForm schema={schema as any} dataSource={dataSource as any} />);
    await screen.findByLabelText('Name');
    ['Cancel', 'Next'].forEach(isPhoneTarget);

    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await screen.findByLabelText('Note');
    ['Cancel', 'Back', 'Create'].forEach(isPhoneTarget);
  });
});
