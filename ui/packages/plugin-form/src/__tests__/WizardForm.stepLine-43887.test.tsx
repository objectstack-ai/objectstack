/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The line that joins two steps of the wizard form runs beside the step's name,
 * not behind it (objectstack#43887). jsdom has no layout engine, so this file
 * pins the order the row is laid out in: the step's button, then its line.
 * `ui/e2e/form-controls-phone-touch.spec.ts` builds the same order and measures it.
 */

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { registerAllFields } from '@object-ui/fields';
import { WizardForm } from '../WizardForm';

registerAllFields();

const dataSource = {
  getObjectSchema: vi.fn().mockResolvedValue({
    name: 'wiz_obj',
    fields: { a: { type: 'text', label: 'A' }, b: { type: 'text', label: 'B' }, c: { type: 'text', label: 'C' } },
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
    { name: 'one', label: 'Company', fields: ['a'] },
    { name: 'two', label: 'Location', fields: ['b'] },
    { name: 'three', label: 'Labels', fields: ['c'] },
  ],
};

describe('WizardForm step lines (objectstack#43887)', () => {
  it('each step but the last has its line after its button, coloured once the step is done', async () => {
    const { container } = render(<WizardForm schema={schema as any} dataSource={dataSource as any} />);
    await screen.findByLabelText('A');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await screen.findByLabelText('B');

    const steps = within(screen.getByRole('navigation', { name: 'Progress' })).getAllByRole('listitem');
    expect(steps.map((step) => Array.from(step.children, (part) => part.tagName))).toEqual([
      ['BUTTON', 'DIV'],
      ['BUTTON', 'DIV'],
      ['BUTTON'],
    ]);
    const lines = steps.slice(0, 2).map((step) => step.querySelector('[aria-hidden="true"] > div'));
    expect(lines[0]).toHaveClass('bg-primary');
    expect(lines[1]).toHaveClass('bg-muted');
  });
});
