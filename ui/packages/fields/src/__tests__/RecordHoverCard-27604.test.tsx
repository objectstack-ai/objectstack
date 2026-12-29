/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#27604 — every record reference shows a hover card: the target's
 * icon, name and object label, and its DECLARED `highlightFields` minus the
 * name (at most six), drawn by the target's own cell renderers. Pinned through
 * `LookupCellRenderer`, the one renderer a relation cell in a list, the
 * enlarged tab's table and a lookup chip in the details column all draw with.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { LookupCellRenderer } from '../index';
import { RelatedRecordActionsProvider, SchemaRendererProvider } from '@object-ui/react';

const LEAD = {
  name: 'lead',
  label: 'Lead',
  icon: 'user-plus',
  color: 'orange',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    company: { type: 'text', label: 'Company' },
    status: {
      type: 'select',
      label: 'Status',
      options: [
        { value: 'new', label: 'New' },
        { value: 'working', label: 'Working' },
      ],
    },
    rating: { type: 'select', label: 'Rating', options: [{ value: 'hot', label: 'Hot' }] },
    email: { type: 'email', label: 'Email' },
    annual_revenue: { type: 'currency', label: 'Annual revenue', currency: 'USD' },
    phone: { type: 'phone', label: 'Phone' },
    lead_source: { type: 'text', label: 'Lead source' },
  },
  // Eight entries, the name first: the card drops the name and stops at six.
  highlightFields: ['name', 'company', 'status', 'rating', 'email', 'annual_revenue', 'phone', 'lead_source'],
};

const CONTACT = {
  name: 'contact',
  label: 'Contact',
  icon: 'contact',
  nameField: 'name',
  // No status field anywhere on the object.
  fields: {
    name: { type: 'text', label: 'Name' },
    title: { type: 'text', label: 'Title' },
    email: { type: 'email', label: 'Email' },
    phone: { type: 'phone', label: 'Phone' },
    account: { type: 'lookup', label: 'Account', reference: 'account' },
  },
  highlightFields: ['account', 'title', 'email', 'phone'],
};

const PRODUCT = {
  name: 'product',
  label: 'Product',
  icon: 'package',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    product_code: { type: 'text', label: 'Product code' },
    family: { type: 'select', label: 'Family', options: [{ value: 'hardware', label: 'Hardware' }] },
    price: { type: 'currency', label: 'Price', currency: 'USD' },
  },
  highlightFields: ['product_code', 'family', 'price'],
};

/** Declares no `highlightFields`: nothing may be invented for it. */
const NOTE = {
  name: 'note',
  label: 'Note',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' }, body: { type: 'textarea', label: 'Body' }, status: { type: 'text' } },
};

const ACCOUNT = { name: 'account', label: 'Account', nameField: 'name', fields: { name: { type: 'text' } } };

const DEFS: Record<string, any> = { lead: LEAD, contact: CONTACT, product: PRODUCT, note: NOTE, account: ACCOUNT };

function recordOf(objectName: string, id: string): Record<string, unknown> | null {
  if (objectName === 'lead') {
    return {
      id,
      name: `Lead ${id}`,
      company: 'Analytical Engines',
      status: 'working',
      rating: 'hot',
      email: 'ada@engines.example',
      annual_revenue: 1200000,
      phone: '+1-555-0100',
      lead_source: 'Web',
    };
  }
  if (objectName === 'contact') {
    return { id, name: 'Grace Hopper', title: 'Rear Admiral', email: 'grace@navy.example', phone: '+1-555-0199', account: { id: 'acc-1', name: 'Navy' } };
  }
  if (objectName === 'product') return { id, name: 'Widget', product_code: 'W-100', family: 'hardware', price: 1200 };
  if (objectName === 'note') return { id, name: 'Kickoff notes', body: 'Long body', status: 'draft' };
  return null;
}

function makeSource(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async (objectName: string, id: string) => recordOf(objectName, id)),
    getObjectSchema: vi.fn(async (objectName: string) => DEFS[objectName]),
    ...overrides,
  };
}

function makeHost() {
  return {
    resolve: () => ({}),
    recordHref: (objectName: string, recordId: string | number) => `/apps/crm/${objectName}/record/${recordId}`,
    openRecord: vi.fn(),
  } as any;
}

function renderRefs(
  refs: Array<{ objectName: string; id: string; name: string }>,
  source = makeSource(),
  host = makeHost(),
  onRowClick = vi.fn(),
) {
  const utils = render(
    <SchemaRendererProvider dataSource={source as any}>
      <RelatedRecordActionsProvider value={host}>
        <div data-testid="host" onClick={onRowClick}>
          {refs.map((ref) => (
            <div key={`${ref.objectName}:${ref.id}`} data-row={ref.id}>
              <LookupCellRenderer value={{ id: ref.id, name: ref.name }} field={{ type: 'lookup', reference: ref.objectName } as any} />
            </div>
          ))}
        </div>
      </RelatedRecordActionsProvider>
    </SchemaRendererProvider>,
  );
  return { ...utils, source, host, onRowClick };
}

const linkOf = (id: string) => document.querySelector(`[data-row="${id}"] a`) as HTMLAnchorElement;
const cards = () => Array.from(document.querySelectorAll('[data-record-hover-card]'));
const card = () => document.querySelector('[data-record-hover-card]') as HTMLElement | null;
const shownFields = () =>
  Array.from(document.querySelectorAll('[data-record-hover-card-field]')).map((el) => el.getAttribute('data-record-hover-card-field'));

function hover(el: Element) {
  fireEvent.pointerOver(el, { pointerType: 'mouse' });
}
function unhover(el: Element) {
  fireEvent.pointerOut(el, { pointerType: 'mouse' });
}

/**
 * Let the cells' definition reads settle before the hover. The definition
 * cache is module-wide, so a later test may find its object already read.
 */
async function settled() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openCardOver(id: string) {
  hover(linkOf(id));
  await waitFor(() => expect(card()).not.toBeNull(), { timeout: 2000 });
  await waitFor(() => expect(card()).not.toHaveAttribute('aria-busy'));
}

describe('RecordHoverCard over a lookup reference (objectstack#27604)', () => {
  it('a lead: the declared highlights minus the name, six at most, in the target\'s own renderers', async () => {
    renderRefs([{ objectName: 'lead', id: 'lead-a', name: 'Lead lead-a' }]);
    await settled();
    await openCardOver('lead-a');

    expect(shownFields()).toEqual(['company', 'status', 'rating', 'email', 'annual_revenue', 'phone']);
    const c = card()!;
    expect(c.querySelector('[data-record-hover-card-title]')).toHaveTextContent('Lead lead-a');
    expect(c.querySelector('[data-record-hover-card-object-label]')).toHaveTextContent('Lead');
    // The select draws its option label, the currency its formatted amount.
    expect(c.querySelector('[data-record-hover-card-field="status"]')).toHaveTextContent('Working');
    expect(c.querySelector('[data-record-hover-card-field="annual_revenue"]')?.textContent).toMatch(/1,200,000/);
    expect(c).toHaveTextContent('Annual revenue');
  });

  it('a contact (no status field): exactly the declared four, nothing invented, one read with $expand', async () => {
    const { source } = renderRefs([{ objectName: 'contact', id: 'contact-a', name: 'Grace Hopper' }]);
    await settled();
    await openCardOver('contact-a');

    expect(shownFields()).toEqual(['account', 'title', 'email', 'phone']);
    expect(card()).not.toHaveTextContent('Status');
    expect(source.findOne).toHaveBeenCalledTimes(1);
    expect(source.findOne).toHaveBeenCalledWith('contact', 'contact-a', { $expand: ['account'] });
    // A reference inside the card is a plain link: it has no card of its own.
    const inner = card()!.querySelector('[data-record-hover-card-field="account"] a') as HTMLAnchorElement;
    expect(inner).toHaveTextContent('Navy');
    hover(inner);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(cards()).toHaveLength(1);
  });

  it('a product: its declared highlights in order', async () => {
    renderRefs([{ objectName: 'product', id: 'product-a', name: 'Widget' }]);
    await settled();
    await openCardOver('product-a');

    expect(shownFields()).toEqual(['product_code', 'family', 'price']);
    expect(card()!.querySelector('[data-record-hover-card-field="family"]')).toHaveTextContent('Hardware');
    expect(card()!.querySelector('[data-record-hover-card-field="price"]')?.textContent).toMatch(/1,200/);
  });

  it('an object that declares no highlightFields: the name and the object label only', async () => {
    renderRefs([{ objectName: 'note', id: 'note-a', name: 'Kickoff notes' }]);
    await settled();
    await openCardOver('note-a');

    expect(card()!.querySelector('[data-record-hover-card-title]')).toHaveTextContent('Kickoff notes');
    expect(card()!.querySelector('[data-record-hover-card-object-label]')).toHaveTextContent('Note');
    expect(shownFields()).toEqual([]);
    expect(card()!.querySelector('dl')).toBeNull();
  });

  it('an unreadable record: the reference\'s name and the object label, nothing else', async () => {
    const source = makeSource({ findOne: vi.fn(async () => Promise.reject(new Error('404'))) });
    renderRefs([{ objectName: 'lead', id: 'lead-gone', name: 'Old lead' }], source);
    await settled();
    await openCardOver('lead-gone');

    expect(card()!.querySelector('[data-record-hover-card-title]')).toHaveTextContent('Old lead');
    expect(card()!.querySelector('[data-record-hover-card-object-label]')).toHaveTextContent('Lead');
    expect(shownFields()).toEqual([]);
  });

  it('one request per shown card, none on row render, cached per record', async () => {
    const refs = Array.from({ length: 200 }, (_, i) => ({ objectName: 'lead', id: `lead-r${i}`, name: `Lead ${i}` }));
    const { source } = renderRefs(refs);
    await settled();
    // 200 rows drawn: not one record read.
    expect(source.findOne).not.toHaveBeenCalled();

    await openCardOver('lead-r5');
    expect(source.findOne).toHaveBeenCalledTimes(1);

    unhover(linkOf('lead-r5'));
    await waitFor(() => expect(card()).toBeNull());
    await openCardOver('lead-r5');
    // The same record again: answered from the cache.
    expect(source.findOne).toHaveBeenCalledTimes(1);

    unhover(linkOf('lead-r5'));
    await waitFor(() => expect(card()).toBeNull());
    await openCardOver('lead-r6');
    expect(source.findOne).toHaveBeenCalledTimes(2);
  });

  it('shows after the hover delay, not at once', async () => {
    renderRefs([{ objectName: 'lead', id: 'lead-delay', name: 'Lead delay' }]);
    await settled();
    hover(linkOf('lead-delay'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(card()).toBeNull();
    await waitFor(() => expect(card()).not.toBeNull(), { timeout: 2000 });
  });

  it('keyboard: focus alone shows nothing, Space shows the card, Esc hides it', async () => {
    renderRefs([{ objectName: 'lead', id: 'lead-kb', name: 'Lead kb' }]);
    await settled();
    const link = linkOf('lead-kb');
    act(() => link.focus());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(card()).toBeNull();

    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => {
      link.dispatchEvent(space);
    });
    // Space shows the card instead of scrolling the page.
    expect(space.defaultPrevented).toBe(true);
    await waitFor(() => expect(card()).not.toBeNull());

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(card()).toBeNull());
  });

  it('one card at a time', async () => {
    renderRefs([
      { objectName: 'lead', id: 'lead-one', name: 'Lead one' },
      { objectName: 'product', id: 'product-two', name: 'Widget two' },
    ]);
    await settled();
    fireEvent.keyDown(linkOf('lead-one'), { key: ' ' });
    await waitFor(() => expect(cards()).toHaveLength(1));
    fireEvent.keyDown(linkOf('product-two'), { key: ' ' });
    await waitFor(() => expect(card()).toHaveAttribute('data-record-hover-card-object', 'product'));
    expect(cards()).toHaveLength(1);
  });

  it('the card never changes the host\'s layout: it floats outside the host\'s DOM', async () => {
    renderRefs([{ objectName: 'lead', id: 'lead-layout', name: 'Lead layout' }]);
    await settled();
    const hostEl = document.querySelector('[data-testid="host"]') as HTMLElement;
    // Radix marks the trigger with attributes while the card is open; the
    // host's elements, classes and text stay as they were.
    const markup = () => hostEl.innerHTML.replace(/ data-(state|radix-[a-z-]+)="[^"]*"/g, '');
    const before = markup();

    await openCardOver('lead-layout');

    expect(hostEl.contains(card())).toBe(false);
    expect(document.body.contains(card())).toBe(true);
    expect(markup()).toBe(before);
  });

  it('the title opens the record the way the reference does, and nothing under the card hears the click', async () => {
    const { host, onRowClick } = renderRefs([{ objectName: 'lead', id: 'lead-open', name: 'Lead open' }]);
    await settled();
    await openCardOver('lead-open');

    const title = card()!.querySelector('[data-record-hover-card-title]') as HTMLAnchorElement;
    expect(title).toHaveAttribute('href', '/apps/crm/lead/record/lead-open');
    fireEvent.click(title);

    expect(host.openRecord).toHaveBeenCalledWith('lead', 'lead-open');
    expect(onRowClick).not.toHaveBeenCalled();
    await waitFor(() => expect(card()).toBeNull());
  });
});

describe('the card names the target object by its tile (objectstack#35985)', () => {
  it('in the object\'s palette colour, and the neutral gray for an object with none', async () => {
    renderRefs([
      { objectName: 'lead', id: 'lead-tile', name: 'Lead tile' },
      { objectName: 'product', id: 'product-tile', name: 'Widget tile' },
    ]);
    await settled();
    await openCardOver('lead-tile');
    expect(card()!.querySelector('[data-object-icon-tile]')).toHaveAttribute('data-object-icon-tile', 'orange');

    fireEvent.keyDown(linkOf('product-tile'), { key: ' ' });
    await waitFor(() => expect(card()).toHaveAttribute('data-record-hover-card-object', 'product'));
    expect(card()!.querySelector('[data-object-icon-tile]')).toHaveAttribute('data-object-icon-tile', 'gray');
  });
});

/*
 * objectstack#44599 (ADR-0158 R1 display) — the card draws a unit by its name,
 * as the lists do: one that declares `unitMode: 'code'`, one that is a unit
 * only because a quantity points at it, and the quantity itself.
 */
describe('a hover card draws a unit by its name (objectstack#44599)', () => {
  const LINE = {
    name: 'delivery_line',
    label: 'Delivery line',
    nameField: 'name',
    fields: {
      name: { type: 'text', label: 'Item' },
      unit: { type: 'text', label: 'Unit', unitConfig: { unitMode: 'code' } },
      weight: { type: 'number', label: 'Weight', unitConfig: { unitMode: 'record', unitField: 'weight_unit' } },
      weight_unit: { type: 'text', label: 'Weight unit' },
    },
    highlightFields: ['unit', 'weight', 'weight_unit'],
  };
  const LINES: Record<string, Record<string, unknown>> = {
    'line-a': { id: 'line-a', name: 'Tea', unit: 'BOX', weight: 15, weight_unit: 'KGM', organization_id: 'org_a' },
    'line-b': { id: 'line-b', name: 'Tea B', unit: 'BOX', weight: 8, weight_unit: 'BOX', organization_id: { id: 'org_b', name: 'B' } },
    'line-c': { id: 'line-c', name: 'Foreign', unit: 'CRATE', weight: 2, weight_unit: 'NOPE', organization_id: 'org_a' },
  };
  const UNITS = [
    { code: 'BOX', label: 'Box of 12', retired: false, organization_id: 'org_a' },
    { code: 'BOX', label: 'Box of 24', retired: false, organization_id: 'org_b' },
    { code: 'CRATE', label: 'Crate B', retired: false, organization_id: 'org_b' },
  ];

  it.each([
    ["the organization's own unit and a standard one", 'line-a', ['Box of 12', '15 kilogram', 'kilogram']],
    ['the same code in another organization, expanded', 'line-b', ['Box of 24', '8 Box of 24', 'Box of 24']],
    ['a code only another organization names, and an unknown one', 'line-c', ['CRATE', '2 NOPE', 'NOPE']],
  ])('%s', async (_case, id, expected) => {
    const source = makeSource({
      find: vi.fn(async (object: string) => ({ data: object === 'sys_unit' ? UNITS : [] })),
      findOne: vi.fn(async (_object: string, recordId: string) => LINES[recordId]),
      getObjectSchema: vi.fn(async () => LINE),
    });
    renderRefs([{ objectName: 'delivery_line', id, name: String(LINES[id].name) }], source);
    await waitFor(() => expect(linkOf(id)).toBeInTheDocument());
    await openCardOver(id);
    // The units are in, so a code that stays a code was decided, not still loading.
    await waitFor(() => expect(source.find).toHaveBeenCalledWith('sys_unit', expect.anything()));
    await act(async () => {
      await Promise.all(vi.mocked(source.find).mock.results.map((read) => read.value));
    });
    await waitFor(() =>
      expect(
        ['unit', 'weight', 'weight_unit'].map((field) =>
          (card()!.querySelector(`[data-record-hover-card-field="${field}"]`)?.textContent ?? '').replace(/\u00a0/g, ' '),
        ),
      ).toEqual(expected),
    );
  });
});
