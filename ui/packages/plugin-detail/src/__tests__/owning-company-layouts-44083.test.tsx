// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44083 — a second company moves no field of a layout nobody wrote:
 * the default record body, the rest-of-the-fields section, the quick-look panel
 * and a related list's own choice of columns stay as they are with one company.
 * An author who lists the column in a field group gets it there.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import React from 'react';
import { injectedSystemColumnDefs } from '@objectstack/spec/data';
import { applyOwningCompanyOffer, setSeveralCompanies } from '@object-ui/core';
import { RelatedList } from '../RelatedList';
import { buildRecordDetailFields } from '../RecordDetailPanel';
import { deriveFieldGroupDetailSections } from '../synth/buildDefaultPageSchema';
import { deriveRemainderEntries } from '../synth/remainderSections';

const COLUMN = 'owning_company_id';

const drawn = vi.hoisted(() => ({ schema: null as { columns?: Array<{ accessorKey: string }> } | null }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SchemaRenderer: (props: { schema: typeof drawn.schema }) => {
    drawn.schema = props.schema;
    return null;
  },
}));

/** An object as the data source hands it on: the platform's columns, under the session's answer. */
const served = (extra: Record<string, unknown> = {}, fields: Record<string, unknown> = {}): any =>
  applyOwningCompanyOffer({
    name: 'deal',
    fields: {
      ...structuredClone(injectedSystemColumnDefs({ name: 'deal', fields: {} })),
      title: { type: 'text', label: 'Title' },
      stage: { type: 'text', label: 'Stage' },
      ...fields,
    },
    ...extra,
  });
const oneAndTwo = <T,>(read: () => T): [T, T] => {
  setSeveralCompanies(false);
  const one = read();
  setSeveralCompanies(true);
  return [one, read()];
};

const nameOf = (field: string | { name: string }) => (typeof field === 'string' ? field : field.name);
const sectionsOf = (def: any) => (deriveFieldGroupDetailSections(def) ?? []).map((s: any) => [s.name, s.fields.map(nameOf)]);
const restOf = (def: any) =>
  deriveRemainderEntries(def, { groups: new Set(), fields: new Set() } as any).map((e) => [e.key, e.section.fields.map(nameOf)]);

beforeAll(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 }); });
beforeEach(() => { drawn.schema = null; });
afterEach(() => { cleanup(); setSeveralCompanies(undefined); });

describe('[objectstack#44083] layouts nobody wrote do not gain the company', () => {
  it('CONTROL: the definition itself does offer the column with a second company', () => {
    const [one, two] = oneAndTwo(() => served().fields[COLUMN].hidden);
    expect([one, two]).toEqual([true, false]);
  });

  it('the grouped record body: no line in the bucket of the ungrouped fields', () => {
    const [one, two] = oneAndTwo(() => sectionsOf(served(
      { fieldGroups: [{ key: 'main', label: 'Main' }] }, { amount: { type: 'number', group: 'main' } },
    )));
    expect(one.map(([name]) => name)).toEqual(['main', undefined]);
    expect(two).toEqual(one);
  });

  it('the rest of the fields, with field groups and without', () => {
    for (const extra of [{}, { fieldGroups: [{ key: 'main', label: 'Main' }] }]) {
      const [one, two] = oneAndTwo(() => restOf(served(extra, { amount: { type: 'number', group: 'main' } })));
      expect(one.flatMap(([, names]) => names)).toContain('title');
      expect(two).toEqual(one);
    }
  });

  it('a field group that lists the column draws it, there and nowhere else', () => {
    setSeveralCompanies(true);
    const def = served({ fieldGroups: [{ key: 'main', label: 'Main', fields: ['amount', COLUMN] }] }, { amount: { type: 'number' } });
    const holding = sectionsOf(def).filter(([, names]) => (names as string[]).includes(COLUMN));
    expect(holding).toEqual([['main', ['amount', COLUMN]]]);
  });

  it('the quick-look panel', () => {
    const record = { id: 'd1', title: 'A', stage: 'won', [COLUMN]: { id: 'bu_east', name: 'East Ltd' } };
    const [one, two] = oneAndTwo(() => buildRecordDetailFields(record, served(), new Set(['id'])).map((f) => f.name));
    expect(one).toEqual(['title', 'stage']);
    expect(two).toEqual(one);
  });

  it('a related list that declares no columns', async () => {
    setSeveralCompanies(true);
    const rows = [{ id: 'd1', title: 'A', stage: 'won', [COLUMN]: { id: 'bu_east', name: 'East Ltd' } }];
    const source = { find: vi.fn(async () => rows), getObjectSchema: vi.fn(async () => served()) };
    render(<RelatedList title="Deals" type="table" api="deal" objectName="deal" referenceField="account" dataSource={source as any} data={rows} />);
    await waitFor(() => expect(drawn.schema?.columns?.map((c) => c.accessorKey)).toContain('title'));
    expect(drawn.schema?.columns?.map((c) => c.accessorKey)).not.toContain(COLUMN);
  });
});
