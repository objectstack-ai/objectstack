/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48012: `valueDomain` reaches the cells through each place this
 * package copies field metadata for them, so a country code reads as the
 * country's name on the record page, its highlights, the quick look and a
 * related list.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import { DetailSection } from '../DetailSection';
import { HeaderHighlight } from '../HeaderHighlight';
import { RecordDetailPanel } from '../RecordDetailPanel';
import { RelatedList } from '../RelatedList';

vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })));
afterEach(cleanup);

const FIELDS = {
  name: { type: 'text', label: 'Name' },
  country: { type: 'text', label: 'Country', valueDomain: 'iso_3166_alpha2' },
};
const RECORD = { id: 'r1', name: 'Paris office', country: 'FR' };
const source = {
  getObjectSchema: vi.fn(async () => ({ name: 'site', fields: FIELDS })),
  find: vi.fn(async () => ({ data: [RECORD], total: 1 })),
};
const FACES: Record<string, React.ReactElement> = {
  DetailSection: <DetailSection section={{ title: 'S', fields: [{ name: 'country' }] } as never} data={RECORD} objectSchema={{ fields: FIELDS }} />,
  HeaderHighlight: <HeaderHighlight fields={[{ name: 'country' }] as never} data={RECORD} objectSchema={{ fields: FIELDS }} />,
  RecordDetailPanel: <RecordDetailPanel record={RECORD} objectName="site" recordId="r1" objectSchema={{ fields: FIELDS }} />,
  RelatedList: (
    <RelatedList
      title="Sites" type="table" api="site" objectName="site" referenceField="parent" parentId="P-1"
      columns={['name', 'country'] as never} dataSource={source as never}
    />
  ),
};

it('a currency code reads as the currency field of a form reads it', async () => {
  const fields = { currency: { type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' } };
  const { container } = render(
    <DetailSection section={{ title: 'S', fields: [{ name: 'currency' }] } as never} data={{ id: 'r1', currency: 'EUR' }} objectSchema={{ fields }} />,
  );
  await waitFor(() => expect(container.textContent).toContain('EUR — Euro'));
});

describe('a country code on the record page', () => {
  it.each(Object.keys(FACES))('%s shows the name', async (face) => {
    const { container } = render(
      <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false }} persistLanguage={false}>
        <SchemaRendererProvider dataSource={source as never}>{FACES[face]}</SchemaRendererProvider>
      </I18nProvider>,
    );
    await waitFor(() => expect(container.textContent).toContain('法国'));
    // The body of the record page is the form's own read face, which adds the code.
    expect(container.textContent?.replace('法国 (FR)', '法国')).not.toContain('FR');
  });
});
