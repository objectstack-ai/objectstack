// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43602: a record route reads the objects of the record page it
 * DRAWS, also when the object lists a print page before its other pages.
 *
 * With no page of the app's own and no default page, `usePageAssignment` draws
 * the first record page that declares no `print`, and `RecordDetailView` leaves
 * out a related list of an object the route did not read. So the route's scope
 * has to skip the print page too: reading the print page's objects drops the
 * related list of the page that is drawn.
 *
 * Harness: `readAppObjectScope` with a settled page list and a scope reader
 * that records the names it is asked. Each page binds one marker object, so
 * the names asked say which page the scope was read for. The same pages are
 * given to `usePageAssignment`, and the two must agree.
 */

import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { MetadataCtx, usePageAssignment, type MetadataContextValue } from '@object-ui/react';
import { readAppObjectScope } from '../appObjectScope';

type Page = Record<string, unknown>;

const OBJECT = 'crm_invoice';
const APP = { name: 'crm', _packageId: 'com.acme.crm', navigation: [] };

/** A full record page of the invoice whose related list shows `marker_<name>`. */
const invoicePage = (name: string, extra: Page = {}): Page => ({
  name,
  label: name,
  type: 'record',
  object: OBJECT,
  ...extra,
  regions: [{ name: 'main', components: [{ type: 'record:related_list', properties: { objectName: `marker_${name}` } }] }],
});

const DOCUMENT = invoicePage('document', { print: { paperSize: 'A4' } });
const DETAIL = invoicePage('detail');
const SUMMARY = invoicePage('summary');

/** What the route reads: the marker objects it asks for, and whether it stops at a declared page's objects at all. */
function scopeOf(pages: Page[], subPath = `${OBJECT}/record/r1`) {
  const asked = new Set<string>();
  const readObjectScope = ((q: { names?: readonly string[] }) => {
    for (const n of q.names ?? []) asked.add(n);
    return { objects: [], served: [], missing: [], settled: true };
  }) as never;
  const read = readAppObjectScope(readObjectScope, APP, subPath, '', [], undefined, () => ({ pages, settled: true }));
  return { markers: [...asked].filter((n) => n.startsWith('marker_')), wholeRegistry: read.scope === null };
}

/** The page `usePageAssignment` draws from the same list, or `null` for the synthesized page. */
async function drawnPage(pages: Page[]): Promise<string | null> {
  const ctx = {
    apps: [], objects: [], dashboards: [], reports: [], pages, loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => pages,
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready' as const,
  } as unknown as MetadataContextValue;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MetadataCtx.Provider value={ctx}>{children}</MetadataCtx.Provider>
  );
  const { result } = renderHook(() => usePageAssignment(OBJECT, { app: APP.name }), { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result.current.page?.name ?? null;
}

describe('appObjectScope: a print page is never the page a record route reads objects for (objectstack#43602)', () => {
  for (const [title, pages, drawn] of [
    ['a print page listed first', [DOCUMENT, DETAIL, SUMMARY], 'detail'],
    ['a print page listed between', [SUMMARY, DOCUMENT, DETAIL], 'summary'],
    ['two print pages listed first', [DOCUMENT, invoicePage('letter', { print: {} }), DETAIL], 'detail'],
    ['a default page listed after the print page', [DOCUMENT, SUMMARY, { ...DETAIL, isDefault: true }], 'detail'],
    ['a page of the app listed after the print page', [DOCUMENT, SUMMARY, { ...DETAIL, apps: ['crm'] }], 'detail'],
    ['CONTROL: no print page', [DETAIL, SUMMARY], 'detail'],
  ] as const) {
    it(`${title}: the related list's object of the page that is drawn is read`, async () => {
      expect(await drawnPage([...pages])).toBe(drawn);
      expect(scopeOf([...pages])).toEqual({ markers: [`marker_${drawn}`], wholeRegistry: false });
    });
  }

  it('only a print page: the synthesized page is drawn, so the objects that point at the record are not cut to the print page\'s', async () => {
    expect(await drawnPage([DOCUMENT])).toBeNull();
    expect(scopeOf([DOCUMENT])).toEqual({ markers: [], wholeRegistry: true });
  });

  it('CONTROL: a route that names the print page still reads the print page\'s objects', () => {
    expect(scopeOf([DOCUMENT, DETAIL], `${OBJECT}/record/r1/page/document`).markers).toEqual(['marker_document']);
  });
});
