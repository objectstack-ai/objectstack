/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#41400 — a long-text field gets a tab of its own on the laid-out
 * record page only where the object declares one (`fieldTabs` naming the
 * field's own group); its type alone makes no tab (reverses
 * objectstack#40473).
 *
 * The page is the REAL synthesized one (`buildDefaultPageSchema` →
 * `buildDefaultPageColumns`) drawn through the REAL registry. What it pins,
 * each beside its control:
 *
 * - no `fieldTabs`: the markdown field is a row of its group in the details,
 *   pinned (the left column) and narrow (「Details」, first and open); the tab
 *   row holds no tab for it;
 * - the same object with the field's group in `fieldTabs`: the field draws in
 *   that field tab, right after the overview, and no longer in the details.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider } from '@object-ui/react';
// The registry must hold the record renderers and the field widgets before the
// first render (ui/AGENTS.md, flaky-test discipline).
import '@object-ui/components';
import '@object-ui/fields';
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
const fieldTab = (container: HTMLElement, id: string) => container.querySelector(`[data-record-field-tab="${id}"]`) as HTMLElement | null;

/** The author's declaration: the body in a group of its own, that group drawn as a tab. */
const declared = {
  ...article,
  fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'content', label: 'Content' }],
  fields: { ...article.fields, body: { ...article.fields.body, group: 'content' } },
  fieldTabs: [{ key: 'content', groups: ['content'] }],
};

const BODY_TEXT = 'Open the sign-in page first';

describe('RecordPageColumns — a long-text field draws in its group unless a tab is declared (objectstack#41400)', () => {
  it('pinned: the markdown field is a row of the left column, and the tab row holds no tab for it', () => {
    width = 1600;
    const { container } = draw(article);
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    expect(tabIds()).toEqual(['task.article_id']);
    expect(container.querySelector('[data-record-tab^="field:"]')).toBeNull();
    const left = detailsColumn(container)!.textContent ?? '';
    expect(left).toContain('Category');
    expect(left).toContain(BODY_TEXT);
  });

  it('narrow: Details is first and open, and draws the field in its group', () => {
    const { container } = draw(article);
    expect(container.querySelector('[data-record-page-pinned]')).toBeNull();
    expect(tabIds()).toEqual(['overview', 'task.article_id']);
    expect(selectedTab()).toBe('overview');
    expect(detailsColumn(container)!.textContent).toContain(BODY_TEXT);
  });

  it('declared, pinned: the field draws in its field tab, open beside the details, and not in the left column', () => {
    width = 1600;
    const { container } = draw(declared);
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    expect(tabIds()).toEqual(['fields:content', 'task.article_id']);
    expect(selectedTab()).toBe('fields:content');
    expect(fieldTab(container, 'fields:content')?.textContent).toContain(BODY_TEXT);
    const left = detailsColumn(container)!.textContent ?? '';
    expect(left).toContain('Category');
    expect(left).not.toContain(BODY_TEXT);
  });

  it('declared, narrow: the field tab sits right after Details, which stays first and open', () => {
    const { container } = draw(declared);
    expect(tabIds()).toEqual(['overview', 'fields:content', 'task.article_id']);
    expect(selectedTab()).toBe('overview');
    expect(detailsColumn(container)!.textContent).not.toContain(BODY_TEXT);
    cleanup();
    const opened = draw(declared, { open: 'fields:content' });
    expect(selectedTab()).toBe('fields:content');
    expect(fieldTab(opened.container, 'fields:content')?.textContent).toContain(BODY_TEXT);
  });

  // A stored address from the 19.0.0 window names the retired derived tab
  // (`field:body`). The page has no such tab, so the address opens none: the
  // overview on a narrow page, the first tab of a pinned row. The control is a
  // declared tab's address, which does open.
  it('an address naming a retired field:FIELD tab falls back to the overview (narrow) and the first tab (pinned)', () => {
    const narrow = draw(article, { open: 'field:body' });
    expect(tabIds()).toEqual(['overview', 'task.article_id']);
    expect(selectedTab()).toBe('overview');
    expect(detailsColumn(narrow.container)!.textContent).toContain(BODY_TEXT);
    expect(narrow.container.querySelector('[data-related-enlarged]')).toBeNull();
    cleanup();
    width = 1600;
    const pinned = draw(article, { open: 'field:body' });
    expect(selectedTab()).toBe('task.article_id');
    // The row's highlight alone falls back to its first tab whatever the page
    // opened; the face drawn beside the details is what the address decided.
    expect(pinned.container.querySelector('[data-related-enlarged="task.article_id"]')).not.toBeNull();
    cleanup();
    draw(declared, { open: 'fields:content' });
    expect(selectedTab()).toBe('fields:content');
  });
});
