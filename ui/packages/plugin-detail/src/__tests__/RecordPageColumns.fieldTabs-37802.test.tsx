/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37802 — the object's `fieldTabs` (`ObjectSchema.fieldTabs`,
 * ADR-0085's Note of 2026-11-27) on the laid-out record page.
 *
 * The page is the REAL synthesized one (`buildDefaultPageSchema` →
 * `buildDefaultPageColumns`) drawn through the REAL registry, so each
 * `record:details` node resolves its `{ group }` sections the way the running
 * app does. What it pins, each beside its control (the same object without
 * `fieldTabs`, or the same tab without the condition):
 *
 * - a two-group tab draws its groups in its order, and the overview no longer
 *   draws them; the related lists and attachments keep their tabs;
 * - the tab row runs overview → field tabs → the rest, and the reader's
 *   arrangement offers no move or hide on a field tab;
 * - a tab whose every group is hidden by `visibleWhen`, or missing from the
 *   object the page reads, draws no tab;
 * - each field tab counts its own empty fields in its own row;
 * - a one-group tab draws no second heading under its title;
 * - a tab carries its first group's icon before its title (none without one);
 * - inline edit is the page's one session: a draft made on a field tab's field
 *   survives switching to the overview and back, and is what Save writes; a
 *   server refusal naming a field in a tab not open is still listed by the
 *   save bar.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, within, fireEvent, waitFor } from '@testing-library/react';
import { InlineEditProvider, RecordContextProvider, useInlineEdit } from '@object-ui/react';
// The registry must hold the record renderers and the field widgets before the
// first render (AGENTS.md 测试纪律).
import '@object-ui/components';
import '@object-ui/fields';
import '../index';
import { RecordPageColumns } from '../RecordPageColumns';
import { InlineEditSaveBar } from '../InlineEditSaveBar';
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

const policy = {
  name: 'policy',
  label: 'Policy',
  enable: { files: true },
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'content', label: 'Content' },
    { key: 'import', label: 'Original' },
    { key: 'review', label: 'Review', visibleWhen: "record.status == 'in_review'" },
  ],
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' },
    owner: { name: 'owner', label: 'Owner', type: 'text', group: 'basic' },
    body: { name: 'body', label: 'Body text', type: 'textarea', group: 'content' },
    summary: { name: 'summary', label: 'Summary', type: 'text', group: 'content' },
    source_file: { name: 'source_file', label: 'Source file', type: 'text', group: 'import' },
    checksum: { name: 'checksum', label: 'Checksum', type: 'text', group: 'import' },
    imported_by: { name: 'imported_by', label: 'Imported by', type: 'text', group: 'import' },
    reviewer: { name: 'reviewer', label: 'Reviewer', type: 'text', group: 'review' },
    status: { name: 'status', label: 'Status', type: 'text' },
  },
};

/** A policy with its body and source written; `summary`, `checksum`, `imported_by` left empty. */
const RECORD = { id: 'p1', name: 'Travel policy', owner: 'Ada', body: 'Long body text', source_file: 'travel.pdf', status: 'active', reviewer: 'Lin' };

const related = [{ objectName: 'task', relationshipField: 'policy_id', title: 'Tasks' }];

function draw(
  def: Record<string, unknown>,
  {
    open,
    schema = def,
    data = RECORD,
  }: { open?: string; schema?: Record<string, unknown>; data?: Record<string, unknown> } = {},
) {
  const page = buildDefaultPageSchema(def as ObjectDefLike, { related, hideDiscussion: true });
  const columns = buildDefaultPageColumns(page)!;
  expect(columns, 'the synthesized page lays out').not.toBeNull();
  const onEnlargeRelated = vi.fn();
  const utils = render(
    <RecordContextProvider objectName="policy" recordId="p1" data={data} objectSchema={schema}>
      <RecordPageColumns
        tier="wide"
        columns={columns}
        fullPage
        onEnlargeRelated={onEnlargeRelated}
        enlargedRelated={open}
      />
    </RecordContextProvider>,
  );
  return { ...utils, onEnlargeRelated };
}

const tabIds = () => screen.queryAllByRole('tab').map((tab) => tab.getAttribute('data-record-tab'));
const detailsColumn = (container: HTMLElement) =>
  container.querySelector('[data-record-column="details"]') as HTMLElement | null;
const fieldTab = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-record-field-tab="${id}"]`) as HTMLElement | null;
const labelsIn = (el: HTMLElement | null) => (el?.textContent ?? '');
const order = (text: string, ...words: string[]) => words.map((w) => text.indexOf(w));

const withTabs = (fieldTabs: unknown) => ({ ...policy, fieldTabs });

describe('RecordPageColumns — the object\'s field tabs (objectstack#37802)', () => {
  it('CONTROL: without fieldTabs the overview draws every group; the tabs are the related ones', () => {
    const { container } = draw(policy);
    expect(tabIds()).toEqual(['overview', 'task.policy_id', 'attachments']);
    const overview = labelsIn(detailsColumn(container));
    expect(overview).toContain('Body text');
    expect(overview).toContain('Source file');
  });

  it('a two-group tab draws its groups in its order; the overview no longer draws them; related and attachments keep their tabs', () => {
    const def = withTabs([{ key: 'content', groups: ['import', 'content'] }]);
    const first = draw(def);
    expect(tabIds()).toEqual(['overview', 'fields:content', 'task.policy_id', 'attachments']);
    const overview = labelsIn(detailsColumn(first.container));
    expect(overview).toContain('Owner');
    expect(overview).not.toContain('Body text');
    expect(overview).not.toContain('Source file');
    first.unmount();

    const { container } = draw(def, { open: 'fields:content' });
    const body = fieldTab(container, 'fields:content');
    expect(body).not.toBeNull();
    const text = labelsIn(body);
    const [original, content, source, bodyText] = order(text, 'Original', 'Content', 'Source file', 'Body text');
    expect(original).toBeGreaterThanOrEqual(0);
    expect(content).toBeGreaterThan(original);
    expect(source).toBeGreaterThan(original);
    expect(bodyText).toBeGreaterThan(content);
    expect(text).not.toContain('Owner');
    // The tab's title is its first group's label.
    expect(screen.getByRole('tab', { name: /Original/ }).getAttribute('data-record-tab')).toBe('fields:content');
  });

  it("the tab draws its first group's icon before its title; a group with no icon draws none", () => {
    const iconed = { ...policy, fieldGroups: policy.fieldGroups.map((g) => (g.key === 'content' ? { ...g, icon: 'file-text' } : g)) };
    const { container } = draw({ ...iconed, fieldTabs: [{ key: 'content', groups: ['content'] }, { key: 'original', groups: ['import'] }] });
    const contentTab = container.querySelector('[data-record-tab="fields:content"]')!;
    const icon = contentTab.querySelector('[data-record-tab-icon]');
    expect(icon?.getAttribute('data-record-tab-icon')).toBe('file-text');
    // The icon comes before the title on the tab's face.
    expect(icon!.compareDocumentPosition(contentTab.querySelector('[data-record-tab-label]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // CONTROL: `import` declares no icon, and no other tab draws one.
    expect(container.querySelector('[data-record-tab="fields:original"] [data-record-tab-icon]')).toBeNull();
    expect(screen.getAllByRole('tab').filter((tab) => tab.querySelector('[data-record-tab-icon]'))).toHaveLength(1);
  });

  it("the reader's arrangement offers no move or hide on a field tab; a related tab carries it", () => {
    const { container } = draw(withTabs([{ key: 'content', groups: ['content'] }]), { open: 'fields:content' });
    // The open field tab is no menu trigger (no chevron); the related tab, opened, is.
    const fieldTabButton = container.querySelector('[data-record-tab="fields:content"]')!;
    expect(fieldTabButton.getAttribute('aria-selected')).toBe('true');
    expect(fieldTabButton.querySelector('[data-record-tab-menu-chevron]')).toBeNull();
    cleanup();
    const control = draw(withTabs([{ key: 'content', groups: ['content'] }]), { open: 'task.policy_id' });
    const relatedButton = control.container.querySelector('[data-record-tab="task.policy_id"]')!;
    expect(relatedButton.querySelector('[data-record-tab-menu-chevron]')).not.toBeNull();
  });

  it('a tab whose every group visibleWhen hides draws no tab; shown, it does', () => {
    const def = withTabs([{ key: 'review', groups: ['review'] }]);
    draw(def);
    expect(tabIds()).not.toContain('fields:review');
    cleanup();
    draw(def, { data: { ...RECORD, status: 'in_review' } });
    expect(tabIds()).toContain('fields:review');
  });

  it('a group missing from the object the page reads is skipped; a tab left with none draws no tab', () => {
    const def = withTabs([{ key: 'content', groups: ['content'] }, { key: 'original', groups: ['import'] }]);
    // The served object lost `import` (a `.custom` package replaced `fieldGroups`).
    const served = { ...policy, fieldGroups: policy.fieldGroups.filter((g) => g.key !== 'import') };
    draw(def, { schema: served });
    expect(tabIds()).toEqual(['overview', 'fields:content', 'task.policy_id', 'attachments']);
    cleanup();
    // CONTROL: the object as declared draws both.
    draw(def);
    expect(tabIds()).toEqual(['overview', 'fields:content', 'fields:original', 'task.policy_id', 'attachments']);
  });

  it('each field tab counts its own empty fields in its own row', () => {
    const def = withTabs([{ key: 'content', groups: ['content'] }, { key: 'original', groups: ['import'] }]);
    const content = draw(def, { open: 'fields:content' });
    const row = fieldTab(content.container, 'fields:content')!.querySelector('[data-empty-fields-row]');
    expect(row?.getAttribute('data-empty-fields-count')).toBe('1');
    content.unmount();
    const original = draw(def, { open: 'fields:original' });
    const row2 = fieldTab(original.container, 'fields:original')!.querySelector('[data-empty-fields-row]');
    expect(row2?.getAttribute('data-empty-fields-count')).toBe('2');
  });

  it('pinned beside the overview, the tab and the overview each count only their own empty fields', () => {
    width = 1600;
    const def = {
      ...withTabs([{ key: 'content', groups: ['content'] }]),
      fields: { ...policy.fields, phone: { name: 'phone', label: 'Phone', type: 'text', group: 'basic' } },
    };
    const { container } = draw(def, { open: 'fields:content' });
    expect(container.querySelector('[data-record-page-pinned]')).not.toBeNull();
    const overviewRow = detailsColumn(container)!.querySelector('[data-empty-fields-row]');
    const tabRow = fieldTab(container, 'fields:content')!.querySelector('[data-empty-fields-row]');
    // The overview's empty fields are `phone`, `checksum` and `imported_by`; the tab's is `summary`.
    expect(overviewRow?.getAttribute('data-empty-fields-count')).toBe('3');
    expect(tabRow?.getAttribute('data-empty-fields-count')).toBe('1');
  });

  it('a one-group tab draws no second heading under its title; a two-group tab keeps both headings', () => {
    const one = draw(withTabs([{ key: 'original', groups: ['import'] }]), { open: 'fields:original' });
    const body = fieldTab(one.container, 'fields:original')!;
    expect(within(body).queryByText('Original')).toBeNull();
    expect(labelsIn(body)).toContain('Source file');
    one.unmount();
    const two = draw(withTabs([{ key: 'content', groups: ['import', 'content'] }]), { open: 'fields:content' });
    const both = fieldTab(two.container, 'fields:content')!;
    expect(within(both).queryByText('Original')).not.toBeNull();
    expect(within(both).queryByText('Content')).not.toBeNull();
  });
});

describe('RecordPageColumns — field tabs and the page\'s one inline-edit session (objectstack#37802)', () => {
  const def = withTabs([{ key: 'content', groups: ['content'] }]);
  const LABELS: Record<string, string> = { body: 'Body text', owner: 'Owner' };

  function Edits() {
    const inline = useInlineEdit()!;
    return (
      <>
        <button onClick={() => inline.enter('body')}>edit-enter</button>
        <button onClick={() => inline.setField('body', 'Rewritten body')}>edit-body</button>
      </>
    );
  }

  function page(open: string | undefined, update: ReturnType<typeof vi.fn>) {
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(def as ObjectDefLike, { related, hideDiscussion: true }))!;
    return (
      <InlineEditProvider canEdit>
        <RecordContextProvider objectName="policy" recordId="p1" data={RECORD} objectSchema={def}>
          <Edits />
          <RecordPageColumns tier="wide" columns={columns} fullPage onEnlargeRelated={vi.fn()} enlargedRelated={open} />
          <InlineEditSaveBar
            dataSource={{ update }}
            objectName="policy"
            recordId="p1"
            data={{ ...RECORD, updated_at: 'v1' }}
            refresh={vi.fn()}
            fieldLabelFor={(n: string) => LABELS[n]}
          />
        </RecordContextProvider>
      </InlineEditProvider>
    );
  }

  it('a draft on a field tab survives switching to the overview and back, and Save writes it', async () => {
    const update = vi.fn(async (_o: string, _id: string, patch: Record<string, unknown>) => ({ ...RECORD, ...patch }));
    const { rerender } = render(page('fields:content', update));
    fireEvent.click(screen.getByText('edit-enter'));
    fireEvent.click(screen.getByText('edit-body'));
    // To the overview: the tab's body is gone from the page, the session is not.
    rerender(page(undefined, update));
    expect(document.querySelector('[data-record-field-tab="fields:content"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    // Back on the tab: the field draws the draft.
    rerender(page('fields:content', update));
    const tabBody = document.querySelector('[data-record-field-tab="fields:content"]') as HTMLElement;
    expect((within(tabBody).getByDisplayValue('Rewritten body') as HTMLTextAreaElement).value).toBe('Rewritten body');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][2]).toMatchObject({ body: 'Rewritten body' });
  });

  it('a tab whose group the edited status admits is drawn at once, and gone when the status is changed back (objectstack#45513)', () => {
    const gated = withTabs([{ key: 'review', groups: ['review'] }]);
    const columns = buildDefaultPageColumns(buildDefaultPageSchema(gated as ObjectDefLike, { related, hideDiscussion: true }))!;
    let session: NonNullable<ReturnType<typeof useInlineEdit>>;
    const Session = () => { session = useInlineEdit()!; return null; };
    render(
      <InlineEditProvider canEdit>
        <RecordContextProvider objectName="policy" recordId="p1" data={RECORD} objectSchema={gated}>
          <Session />
          <RecordPageColumns tier="wide" columns={columns} fullPage onEnlargeRelated={vi.fn()} />
        </RecordContextProvider>
      </InlineEditProvider>,
    );
    act(() => session.enter());
    expect(tabIds()).not.toContain('fields:review');
    act(() => session.setField('status', 'in_review'));
    expect(tabIds()).toContain('fields:review');
    act(() => session.setField('status', 'active'));
    expect(tabIds()).not.toContain('fields:review');
  });

  it('a server refusal naming a field in a tab not open is still listed by the save bar', async () => {
    const update = vi.fn().mockRejectedValue({
      code: 'VALIDATION_FAILED',
      message: 'VALIDATION_FAILED: Validation failed for policy',
      details: { error: 'Validation failed', code: 'VALIDATION_FAILED', fields: [{ field: 'body', code: 'max', message: 'Body is too long' }] },
    });
    const { rerender } = render(page('fields:content', update));
    fireEvent.click(screen.getByText('edit-enter'));
    fireEvent.click(screen.getByText('edit-body'));
    // The reader went back to the overview before saving: the field's tab is not open.
    rerender(page(undefined, update));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        Array.from(document.querySelectorAll('[data-inline-field-error]')).map((li) => [
          li.getAttribute('data-inline-field-error'),
          li.textContent,
        ]),
      ).toEqual([['body', 'Body text: Body is too long']]),
    );
    expect(document.querySelector('[data-record-field-tab="fields:content"]')).toBeNull();
  });
});
