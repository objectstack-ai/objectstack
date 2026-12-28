// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#44083 — the record header names the company the record belongs to. */

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { ComponentRegistry, applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
import '../renderers';
// The renderers import this one on demand; load it during collection, not inside a timed case.
import '@object-ui/react-runtime';

function PageHeader() {
  const Component = ComponentRegistry.get('page:header');
  if (!Component) throw new Error('page:header not registered');
  // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered component (stable), not one created during render
  return <Component schema={{ type: 'page:header' }} />;
}

const EAST = { id: 'bu_east', name: 'East Ltd' };

function header(company: unknown): HTMLElement {
  const objectSchema = applyOwningCompanyOffer({
    name: 'deal',
    label: 'Deal',
    nameField: 'title',
    fields: {
      title: { type: 'text', label: 'Title' },
      owning_company_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Owning Company', system: true, hidden: true },
    },
  });
  const data = { id: 'rec-1', title: 'Big deal', owning_company_id: company };
  return render(
    <ActionProvider>
      <RecordContextProvider objectName="deal" recordId="rec-1" data={data} objectSchema={objectSchema as any}>
        <PageHeader />
      </RecordContextProvider>
    </ActionProvider>,
  ).container;
}
const tagOf = (container: HTMLElement) => container.querySelector('[data-record-company-tag]');

afterEach(() => { cleanup(); setSeveralCompanies(undefined); });

describe('the company in the record header', () => {
  it('is named, with the column\'s own label for a reader who cannot see the icon', () => {
    setSeveralCompanies(true);
    const tag = tagOf(header(EAST));
    expect(tag?.textContent).toBe('Owning Company: East Ltd');
    expect(tag?.getAttribute('title')).toBe('Owning Company: East Ltd');
  });

  it('is a readout: no link and no control', () => {
    setSeveralCompanies(true);
    expect(tagOf(header(EAST))?.querySelector('a, button')).toBeNull();
  });

  it('is absent for a record without a company, or one whose name did not come with it', () => {
    setSeveralCompanies(true);
    for (const value of [null, undefined, 'bu_east']) {
      const container = header(value);
      expect(container.textContent).toContain('Big deal');
      expect(tagOf(container)).toBeNull();
      expect(container.textContent).not.toContain('bu_east');
      cleanup();
    }
  });

  it('is absent, with its row, in an organization without a second company', () => {
    for (const answer of [undefined, false]) {
      setSeveralCompanies(answer);
      const container = header(EAST);
      expect(tagOf(container)).toBeNull();
      expect(container.querySelector('[data-record-header-tags]')).toBeNull();
      cleanup();
    }
  });
});
