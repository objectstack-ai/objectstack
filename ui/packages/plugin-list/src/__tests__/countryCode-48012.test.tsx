/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48012: the filters of a list offer the country list for a text
 * field that holds a country code, name each country in the reader's language
 * and store its code.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import type { FilterBuilderRowGroup } from '@object-ui/components';
import { conditionCandidatesOf, relatedConditionFieldOf } from '../ListView';
import { ListConditionsBlock } from '../conditions/ListConditionsBlock';
import { FilterValuePanel } from '../conditions/FilterValuePanel';
import { ObjectGallery } from '../ObjectGallery';
import { UserFilters } from '../UserFilters';

registerAllFields();
afterEach(cleanup);

const DEF = {
  name: 'site',
  fields: {
    name: { type: 'text', label: 'Name' },
    country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' },
  },
};
const inChinese = (element: React.ReactElement) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false }} persistLanguage={false}>
      {element}
    </I18nProvider>,
  );
const candidate = (locale?: string) => conditionCandidatesOf(DEF.fields, (_f, l) => l, () => undefined, locale)[1];

describe('the condition fields of a list', () => {
  it("carry the country list in the reader's language; another text field carries none", () => {
    expect(candidate('zh-Hans').options).toHaveLength(249);
    expect(candidate('zh-Hans').options).toContainEqual({ value: 'FR', label: '法国' });
    expect(conditionCandidatesOf(DEF.fields, (_f, l) => l, () => undefined, 'en')[0].options).toBeUndefined();
    const related = relatedConditionFieldOf({ path: 'site.country', label: 'Site > Country', def: DEF.fields.country }, 'en');
    expect(related.options).toContainEqual({ value: 'FR', label: 'France' });
  });

  it('the quick filter finds a country by its name, its English name or its code, and stores the code', () => {
    const onChange = vi.fn();
    inChinese(<FilterValuePanel field={candidate('zh-Hans')} row={{ id: 'r', field: 'country', operator: 'in', value: ['DE'] }} onChange={onChange} />);
    expect(screen.getByTestId('filter-values-option-DE')).toHaveAttribute('data-checked', 'true');
    for (const query of ['法国', 'france', 'fr']) {
      fireEvent.change(screen.getByTestId('filter-values-option-search'), { target: { value: query } });
      expect(within(screen.getByRole('listbox')).getAllByRole('listitem')[0]).toHaveTextContent('法国');
    }
    fireEvent.click(within(screen.getByTestId('filter-values-option-FR')).getByRole('checkbox'));
    expect(onChange.mock.calls[0][0].value).toEqual(['DE', 'FR']);
  });

  it('a saved text search keeps its text box, and its text is no country on a list operator', () => {
    const onChange = vi.fn();
    const panel = (value: string) =>
      inChinese(<FilterValuePanel field={candidate('zh-Hans')} row={{ id: 'r', field: 'country', operator: 'contains', value }} onChange={onChange} />);
    const toList = () => {
      fireEvent.keyDown(screen.getByTestId('filter-values-operator'), { key: 'ArrowDown' });
      fireEvent.click(screen.getByRole('option', { name: '是其中之一' }));
    };
    panel('F');
    expect(screen.getByTestId('filter-values-text')).toHaveValue('F');
    expect(screen.queryByTestId('filter-values-option-FR')).toBeNull();
    toList();
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ operator: 'in', value: [] }));
    cleanup();
    panel('FR');
    toList();
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ operator: 'in', value: ['FR'] }));
  });

  it('a held condition reads by the names on its chip', () => {
    const filters: FilterBuilderRowGroup = {
      id: 'root',
      logic: 'and',
      conditions: [{ id: 'r1', field: 'country', operator: 'in', value: ['FR', 'ZZ'] }],
    };
    inChinese(
      <ListConditionsBlock objectName="site" objectDef={DEF} shownFields={['name', 'country']} sort={[]} onSortChange={() => {}} filters={filters} onFiltersChange={() => {}} />,
    );
    const chips = screen.getByTestId('condition-chips').textContent;
    expect(chips).toContain('法国');
    expect(chips).toContain('ZZ');
    expect(chips).not.toContain('FR');
  });
});

describe('the filter bar of a list', () => {
  it('offers the searched country list and filters by the code', () => {
    const onFilterChange = vi.fn();
    inChinese(
      <UserFilters config={{ element: 'dropdown', fields: [{ field: 'country' }] } as never} objectDef={DEF} data={[]} onFilterChange={onFilterChange} />,
    );
    fireEvent.click(screen.getByTestId('filter-badge-country'));
    fireEvent.change(screen.getByTestId('filter-options-search-country'), { target: { value: 'france' } });
    fireEvent.click(within(screen.getByTestId('filter-options-country')).getAllByRole('checkbox')[0]);
    expect(onFilterChange.mock.calls[onFilterChange.mock.calls.length - 1][0]).toEqual([['country', 'in', ['FR']]]);
  });
});

describe('a gallery card', () => {
  it("shows the country's name", async () => {
    const dataSource = {
      find: vi.fn(async () => ({ data: [{ id: '1', name: 'Paris office', country: 'FR' }], total: 1 })),
      getObjectSchema: vi.fn(async () => DEF),
    };
    const { container } = inChinese(
      <SchemaRendererProvider dataSource={dataSource as never}>
        <ObjectGallery
          schema={{ type: 'object-gallery', objectName: 'site', gallery: { titleField: 'name', visibleFields: ['country'] } } as never}
          dataSource={dataSource as never}
        />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(container.textContent).toContain('法国'));
  });
});
