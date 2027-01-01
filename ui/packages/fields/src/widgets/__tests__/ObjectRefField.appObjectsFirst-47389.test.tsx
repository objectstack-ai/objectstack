/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `object-ref` picker lists the apps' own objects before the platform's
 * (objectstack#47389). Sorted by label alone, Setup's assignment-rule form
 * opened on "Write receipt" and "Note", with the app's object further down.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ObjectRefField } from '../ObjectRefField';

const OBJECTS = [
  { name: 'sys_write_receipt', label: 'A receipt', isSystem: true },
  // A platform object that carries no `isSystem` mark: its name says it.
  { name: 'sys_note', label: 'B note' },
  // A platform object with no `sys_` name: its mark says it.
  { name: 'ai_conversation', label: 'C conversation', isSystem: true },
  { name: 'crm_visitor', label: 'Visitor' },
  { name: 'crm_badge', label: 'Badge' },
];

async function optionsOf(value = '') {
  const dataSource = { getObjects: vi.fn(async () => OBJECTS) };
  render(
    <ObjectRefField
      field={{ name: 'object_name', label: 'Object', type: 'text' } as never}
      value={value}
      onChange={() => {}}
      dataSource={dataSource as never}
    />,
  );
  fireEvent.click(screen.getByRole('combobox'));
  await screen.findByText('Visitor (crm_visitor)', { selector: '[role="option"]' });
  return screen.getAllByRole('option').map((o) => o.textContent);
}

describe('object-ref lists the app objects first', () => {
  it('the apps’ objects by label, then the platform’s by label', async () => {
    expect(await optionsOf()).toEqual([
      'Badge (crm_badge)',
      'Visitor (crm_visitor)',
      'A receipt (sys_write_receipt)',
      'B note (sys_note)',
      'C conversation (ai_conversation)',
    ]);
  });

  it('a stored name the catalog does not list stays selectable, in its own half', async () => {
    expect(await optionsOf('crm_gone')).toEqual([
      'Badge (crm_badge)',
      'crm_gone',
      'Visitor (crm_visitor)',
      'A receipt (sys_write_receipt)',
      'B note (sys_note)',
      'C conversation (ai_conversation)',
    ]);
  });
});
