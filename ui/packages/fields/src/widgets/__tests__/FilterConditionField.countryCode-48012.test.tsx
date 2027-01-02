/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48012: a sharing rule's condition on a text field that holds a
 * country code is picked from the country list and read by the country's name.
 * The stored criteria holds the code.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '../../index';
import { FilterConditionField } from '../FilterConditionField';
// The registered text widget is lazy: its load is paid here, not in a case.
import '../TextField';

beforeAll(() => registerAllFields());

const dataSource = {
  getObjectSchema: async () => ({
    name: 'site',
    fields: { country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' } },
  }),
  find: async () => ({ data: [], total: 0 }),
};

function mount(initial: string, readonly = false) {
  const emitted: unknown[] = [];
  function Harness() {
    const [value, setValue] = React.useState<string | object>(initial);
    return (
      <FilterConditionField
        value={value}
        readonly={readonly}
        onChange={(next: string | object) => {
          emitted.push(next);
          setValue(next);
        }}
        dataSource={dataSource}
        dependentValues={{ object_name: 'site' }}
        field={{ name: 'criteria_json', type: 'textarea' }}
      />
    );
  }
  render(
    <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false }} persistLanguage={false}>
      <Harness />
    </I18nProvider>,
  );
  return emitted;
}
const last = (emitted: unknown[]) => {
  const value = emitted[emitted.length - 1];
  return typeof value === 'string' ? JSON.parse(value) : value;
};
function pick(trigger: HTMLElement, query: string, name: RegExp) {
  fireEvent.click(trigger);
  const root = screen.getByRole('listbox').closest('[cmdk-root]') as HTMLElement;
  fireEvent.change(root.querySelector('input')!, { target: { value: query } });
  fireEvent.click(within(root).getByRole('option', { name }));
}

describe('a criteria row on a country code field', () => {
  it("names the stored country in the reader's language, and writes the code of another one", async () => {
    const emitted = mount('{"country":"FR"}');
    pick(await screen.findByText('法国 (FR)'), 'germany', /德国/);
    expect(last(emitted)).toEqual({ country: 'DE' });
  });

  it('a list of countries shows each by name and adds the next', async () => {
    const emitted = mount('{"country":{"$in":["FR","ZZ"]}}');
    const editor = await screen.findByTestId('filter-value-country');
    await waitFor(() => expect(within(editor).getByRole('combobox')).toBeInTheDocument());
    expect(within(editor).getByText('法国')).toBeInTheDocument();
    expect(within(editor).getByText('ZZ')).toBeInTheDocument();
    pick(within(editor).getByRole('combobox'), 'jp', /日本/);
    expect(last(emitted)).toEqual({ country: { $in: ['FR', 'ZZ', 'JP'] } });
    fireEvent.click(within(editor).getAllByRole('button').find((b) => b.getAttribute('aria-label')?.includes('ZZ'))!);
    expect(last(emitted)).toEqual({ country: { $in: ['FR', 'JP'] } });
  });

  it('the read-only sentence says the name', async () => {
    mount('{"country":"FR"}', true);
    expect(await screen.findByText(/法国/)).toBeInTheDocument();
  });
});
