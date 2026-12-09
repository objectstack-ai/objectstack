/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40473 — a long-text field's own tab on the laid-out record page.
 *
 * The page is the REAL synthesized one (`buildDefaultPageSchema` →
 * `buildDefaultPageColumns`) drawn through the REAL registry. What it pins,
 * each beside its control:
 *
 * - pinned (a wide full page), the tab leads the right-side tabs and is the
 *   one open by default; the left column no longer draws the field, and its
 *   group's other fields stay there;
 * - narrow (a phone, a drawer), the same order (card items 2 and 8): the
 *   long-text tab is first, ahead of 「Details」, and the one open by default;
 *   「Details」 is then addressed by its id, and an address naming another
 *   tab still wins; an object with no long-text field keeps 「Details」 first
 *   and open, and so does one declaring `pinOverview: false`;
 * - the tab draws no field label; an empty value draws an empty state with an
 *   "Add FIELD" action where the reader may edit, none where they may not;
 * - Add and Edit open the field's own in-place editor (the long-content
 *   panel), editing that one field;
 * - a declared `relatedLists` does not move it: it stays first, ahead of the
 *   object's field tabs (ruling 7535965032, fixed at the front as field tabs
 *   are);
 * - a field its own `visibleWhen` hides on this record draws no tab.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider } from '@object-ui/react';
// The registry must hold the record renderers and the field widgets before the
// first render (ui/AGENTS.md, flaky-test discipline); the source editor loads
// behind `React.lazy`, so it is imported here too.
import '@object-ui/components';
import '@object-ui/fields';
import '../../../fields/src/widgets/RichTextField';
import '../index';
import { RecordPageColumns } from '../RecordPageColumns';
import { buildDefaultPageSchema, type ObjectDefLike } from '../synth/buildDefaultPageSchema';
import { buildDefaultPageColumns } from '../synth/recordPageColumns';

/** `useRecordEditable`'s explain probe, answered with its fail-open 501 (the binding suites do the same). */
vi.stubGlobal('fetch', (async () => new Response(null, { status: 501 })) as unknown as typeof globalThis.fetch);

let width = 0;
beforeEach(() => {
  width = 0;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const article = {
  name: 'article',
  label: 'Article',
  fieldGroups: [{ key: 'basic', label: 'Basic' }],
  fields: {
    title: { name: 'title', label: 'Title', type: 'text', group: 'basic' },
    category: { name: 'category', label: 'Category', type: 'text', group: 'basic' },
    body: { name: 'body', label: 'Body', type: 'markdown', group: 'basic' },
    status: { name: 'status', label: 'Status', type: 'text', group: 'basic' },
  },
};

const RECORD = { id: 'a1', title: 'Reset a password', category: 'Account', body: 'Open the sign-in page first', status: 'published', updated_at: 'v1' };
const related = [{ objectName: 'task', relationshipField: 'article_id', title: 'Tasks' }];

function draw(
  def: Record<string, unknown>,
  {
    open,
    data = RECORD,
    editable = false,
    onEnlarge = vi.fn(),
    pinOverview,
  }: { open?: string; data?: Record<string, unknown>; editable?: boolean; onEnlarge?: (id: string) => void; pinOverview?: boolean } = {},
) {
  const columns = buildDefaultPageColumns(buildDefaultPageSchema(def as ObjectDefLike, { related, hideDiscussion: true }))!;
  expect(columns, 'the synthesized page lays out').not.toBeNull();
  const dataSource = { update: vi.fn(async () => ({})) };
  const page = (
    <RecordContextProvider objectName="article" recordId="a1" data={data} objectSchema={def} dataSource={dataSource as any}>
      <RecordPageColumns tier="wide" columns={columns} fullPage pinOverview={pinOverview} onEnlargeRelated={onEnlarge} enlargedRelated={open} />
    </RecordContextProvider>
  );
  return render(editable ? <InlineEditProvider canEdit>{page}</InlineEditProvider> : page);
}

const tabIds = () => screen.queryAllByRole('tab').map((tab) => tab.getAttribute('data-record-tab'));
const selectedTab = () => screen.queryAllByRole('tab').find((tab) => tab.getAttribute('aria-selected') === 'true')?.getAttribute('data-record-tab');
const detailsColumn = (container: HTMLElement) => container.querySelector('[data-record-column="details"]') as HTMLElement | null;
const face = (container: HTMLElement) => container.querySelector('[data-long-text-tab-face="body"]') as HTMLElement | null;

describe('RecordPageColumns — a long-text field\'s own tab (objectstack#40473)', () => {
  it('pinned: the tab leads the right-side tabs and opens by default; the left column keeps the group\'s other fields', () => {
    width = 1600;
    const { container } = draw(article);
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    expect(tabIds()).toEqual(['field:body', 'task.article_id']);
    expect(selectedTab()).toBe('field:body');
    expect(face(container)?.textContent).toContain('Open the sign-in page first');
    const left = detailsColumn(container)!.textContent ?? '';
    expect(left).toContain('Category');
    expect(left).not.toContain('Open the sign-in page first');
  });

  it('CONTROL: a textarea stays a row of the left column and gets no tab', () => {
    width = 1600;
    const def = { ...article, fields: { ...article.fields, body: { ...article.fields.body, type: 'textarea' } } };
    const { container } = draw(def);
    expect(tabIds()).toEqual(['task.article_id']);
    expect(detailsColumn(container)!.textContent).toContain('Open the sign-in page first');
  });

  it('narrow (items 2 and 8): the long-text tab is first, ahead of Details, and open by default', () => {
    const { container } = draw(article);
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();
    expect(tabIds()).toEqual(['field:body', 'overview', 'task.article_id']);
    expect(selectedTab()).toBe('field:body');
    expect(face(container)?.textContent).toContain('Open the sign-in page first');
    expect(detailsColumn(container)).toBeNull();
  });

  it('narrow: Details is addressed by its id, and opens when the address names it', () => {
    const onEnlarge = vi.fn();
    draw(article, { onEnlarge });
    fireEvent.click(screen.getByRole('tab', { name: /Details/ }));
    expect(onEnlarge).toHaveBeenCalledWith('overview');
    cleanup();
    const { container } = draw(article, { open: 'overview' });
    expect(tabIds()).toEqual(['field:body', 'overview', 'task.article_id']);
    expect(selectedTab()).toBe('overview');
    expect(face(container)).toBeNull();
    expect(detailsColumn(container)!.textContent).toContain('Category');
  });

  it('narrow: an address naming another tab still wins over the default', () => {
    const { container } = draw(article, { open: 'task.article_id' });
    expect(selectedTab()).toBe('task.article_id');
    expect(face(container)).toBeNull();
  });

  it('CONTROL narrow: no long-text field, or pinOverview: false, keeps Details first and open', () => {
    const plain = { ...article, fields: { ...article.fields, body: { ...article.fields.body, type: 'textarea' } } };
    const { container } = draw(plain);
    expect(tabIds()).toEqual(['overview', 'task.article_id']);
    expect(selectedTab()).toBe('overview');
    expect(detailsColumn(container)!.textContent).toContain('Open the sign-in page first');
    cleanup();
    draw(article, { pinOverview: false });
    expect(tabIds()).toEqual(['overview', 'field:body', 'task.article_id']);
    expect(selectedTab()).toBe('overview');
  });

  it('a declared relatedLists does not move it: first, ahead of the field tabs, pinned and narrow', () => {
    const def = {
      ...article,
      fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'more', label: 'More' }],
      fields: { ...article.fields, lede: { name: 'lede', label: 'Lede', type: 'text', group: 'more' } },
      fieldTabs: [{ key: 'more', groups: ['more'] }],
      relatedLists: ['task'],
    };
    width = 1600;
    draw(def, { data: { ...RECORD, lede: 'Short' } });
    expect(tabIds()).toEqual(['field:body', 'fields:more', 'task.article_id']);
    expect(selectedTab()).toBe('field:body');
    cleanup();
    width = 0;
    draw(def, { data: { ...RECORD, lede: 'Short' } });
    expect(tabIds()).toEqual(['field:body', 'overview', 'fields:more', 'task.article_id']);
  });

  it('draws no field label, and its title is the field\'s label', () => {
    const { container } = draw(article, { open: 'field:body' });
    expect(screen.getByRole('tab', { name: /Body/ }).getAttribute('data-record-tab')).toBe('field:body');
    expect(face(container)!.querySelector('[data-detail-field-label]')).toBeNull();
  });

  it('an empty value draws an empty state; Add opens the field\'s own editor where the reader may edit', async () => {
    const { container } = draw(article, { open: 'field:body', data: { ...RECORD, body: '' }, editable: true });
    expect(face(container)!.querySelector('[data-long-text-tab-empty]')).not.toBeNull();
    const add = screen.getByRole('button', { name: 'Add Body' });
    fireEvent.click(add);
    await waitFor(() => expect(document.querySelector('[data-field-in-place-editor="body"]')).not.toBeNull());
  });

  it('CONTROL: read-only, the empty state offers no Add', () => {
    const { container } = draw(article, { open: 'field:body', data: { ...RECORD, body: '' } });
    expect(face(container)!.querySelector('[data-long-text-tab-empty]')).not.toBeNull();
    expect(container.querySelector('[data-long-text-tab-add]')).toBeNull();
  });

  it('a filled value the reader may edit carries Edit, which opens the field\'s own editor', async () => {
    const { container } = draw(article, { open: 'field:body', editable: true });
    expect(container.querySelector('[data-long-text-tab-add]')).toBeNull();
    fireEvent.click(container.querySelector('[data-long-text-tab-edit]') as HTMLElement);
    await waitFor(() => expect(document.querySelector('[data-field-in-place-editor="body"]')).not.toBeNull());
  });

  it('a field its own visibleWhen hides on this record draws no tab; shown, it does', () => {
    const def = { ...article, fields: { ...article.fields, body: { ...article.fields.body, visibleWhen: "record.status == 'published'" } } };
    draw(def, { data: { ...RECORD, status: 'draft' } });
    expect(tabIds()).not.toContain('field:body');
    cleanup();
    draw(def);
    expect(tabIds()).toContain('field:body');
  });
});
