/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44330 — a `record:related_list` over a related object a DISABLED
 * package contributes a field to. The served object read names the field under
 * `_withheldFields`, and the data door refuses any read naming it. The
 * relationship this list is BUILT AROUND (`relationshipField`, the parent-scope
 * filter) is a field of that object; a withheld relationship field has no list
 * to draw, so the block shows the shared withheld-fields notice sentence in
 * place of the list. A withheld display column is left out, and a withheld
 * field named only in the list's own filter is left out of the read; the notice
 * names what was left out.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import * as React from 'react';
import { RecordContextProvider } from '@object-ui/react';
import { RecordRelatedListRenderer } from '../renderers/record-related-list';

// Capture what the renderer passes down to RelatedList.
const h = vi.hoisted(() => ({ captured: null as any }));
vi.mock('../RelatedList', () => ({
  RelatedList: (props: any) => {
    h.captured = props;
    return <div data-testid="related-list" />;
  },
}));

const CHILD = 'contact';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    account_id: { type: 'lookup', reference: 'account', label: 'Account' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'lookup', reference: 'account', label: 'Project' };
  const def: Record<string, unknown> = { name: CHILD, label: 'Contact', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

function renderRelated(schema: Record<string, any>, ds: any) {
  return render(
    <RecordContextProvider objectName="account" recordId="ACC-1" dataSource={ds}>
      <RecordRelatedListRenderer schema={{ objectName: CHILD, relationshipField: 'account_id', ...schema }} />
    </RecordContextProvider>,
  );
}

const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

beforeEach(() => {
  h.captured = null;
});
afterEach(() => cleanup());

describe('record:related_list whose relationship field a disabled package withholds (objectstack#44330)', () => {
  it('shows the notice sentence in place of the list and never renders RelatedList', async () => {
    const ds = makeDataSource(true);
    renderRelated({ relationshipField: WITHHELD }, ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
    expect(document.querySelector('[data-testid="related-list"]')).toBeNull();
  });
});

describe('record:related_list whose column a disabled package withholds (objectstack#44330)', () => {
  it('leaves the withheld column out of the list and names it in the notice', async () => {
    const ds = makeDataSource(true);
    renderRelated({ columns: ['name', WITHHELD] }, ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
    await waitFor(() => expect(h.captured).toBeTruthy());
    expect(JSON.stringify(h.captured.columns)).not.toContain(WITHHELD);
    expect(JSON.stringify(h.captured.columns)).toContain('name');
  });

  it('control: with the package on, the column reaches the list and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    renderRelated({ columns: ['name', WITHHELD] }, ds);
    await waitFor(() => expect(h.captured).toBeTruthy());
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
    expect(JSON.stringify(h.captured.columns)).toContain(WITHHELD);
    expect(notice()).toBeNull();
  });
});

describe('record:related_list whose filter names a withheld field (objectstack#44330)', () => {
  it('leaves the withheld clause out of the filter it passes down', async () => {
    const ds = makeDataSource(true);
    renderRelated({ filter: [[WITHHELD, '=', 'p1'], ['name', '=', 'Ada']] }, ds);
    await waitFor(() => expect(notice()).not.toBeNull());
    await waitFor(() => expect(h.captured).toBeTruthy());
    const passedFilter = JSON.stringify(h.captured.filter);
    expect(passedFilter).not.toContain(WITHHELD);
    expect(passedFilter).toContain('Ada');
  });
});
