/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The decision page's "Waiting on" row draws a pending PERSON as a user
 * reference (objectstack#39559), the way the record's approvals panel draws
 * the same chip: through the `lookup` cell renderer on a `sys_user` reference,
 * so the server's name links to the user, an id the server left unnamed is
 * named by the renderer's own lookup, and the raw id shows only when nothing
 * names it, inside the `unresolved-reference` mark. A position seat keeps its
 * label and is no link.
 *
 * The served shape is the approvals get's: a bare `sys_user` id in
 * `pending_approvers`, its name in `pending_approver_names`. The declared
 * actions bar is doubled: what is under test is the "Waiting on" row.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../DeclaredActionsBar.js', () => ({
  DeclaredActionsBar: () => <div data-testid="declared-actions-probe" />,
}));

import {
  AdapterCtx,
  RecordContextProvider,
  RelatedRecordActionsProvider,
  SchemaRendererProvider,
} from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { ApprovalDecisionRenderer } from './ApprovalDecisionPanel';
import { resetApproverDirectoryCache } from '../../hooks/useApproverDirectory';
// The submitted record's detail surfaces load `@object-ui/plugin-detail` lazily;
// pay that load at collection, never inside a clocked case.
import '@object-ui/plugin-detail';
// The same for the permission functions the actions bar's source loads on first use.
import '@objectstack/formula/eval-permissions';

const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });

const DEV_ADMIN = 'NtuycZI8vm72eGLktSsTzUPmGWkWk8To';

function requestRow(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'areq_39559',
    process_name: 'flow:showcase_dynamic_approval',
    object_name: 'showcase_announcement',
    record_id: 'rec_1',
    status: 'pending',
    viewer: { can_act: true, is_submitter: false, can_override: false },
    ...over,
  };
}

beforeEach(() => resetApproverDirectoryCache());

afterEach(() => {
  cleanup();
});

function mount(
  data: Record<string, unknown>,
  opts: { findOne?: (object: string, id: string) => unknown } = {},
) {
  const recordHref = vi.fn((objectName: string, id: string | number) => `/apps/x/${objectName}/record/${id}`);
  const openRecord = vi.fn();
  const page = (
    <I18nProvider instance={i18n}>
      <RelatedRecordActionsProvider value={{ resolve: () => ({}) as never, recordHref, openRecord }}>
        <RecordContextProvider objectName="sys_approval_request" recordId={data.id as string} data={data}>
          <ApprovalDecisionRenderer />
        </RecordContextProvider>
      </RelatedRecordActionsProvider>
    </I18nProvider>
  );
  render(
    opts.findOne
      ? <SchemaRendererProvider dataSource={{ findOne: opts.findOne, find: vi.fn(async () => []) } as never}>{page}</SchemaRendererProvider>
      : page,
  );
  const row = screen.getByTestId('approval-decision-pending-approvers');
  return { row, recordHref, openRecord };
}

describe('ApprovalDecisionPanel — "Waiting on" draws a pending person as a user reference (objectstack#39559)', () => {
  it('draws the server-named approver as a link to the user, never the raw id', async () => {
    const { row, recordHref, openRecord } = mount(requestRow({
      pending_approvers: [DEV_ADMIN],
      pending_approver_names: { [DEV_ADMIN]: 'Dev Admin' },
    }));
    const chip = await within(row).findByTestId('approver-chip');
    const link = chip.querySelector('a[data-record-link]') as HTMLAnchorElement | null;
    expect(link).not.toBeNull();
    expect(link!.textContent).toBe('Dev Admin');
    expect(link!.getAttribute('href')).toBe(`/apps/x/sys_user/record/${DEV_ADMIN}`);
    expect(recordHref).toHaveBeenCalledWith('sys_user', DEV_ADMIN);
    expect(chip.textContent).not.toContain(DEV_ADMIN.slice(0, 6));
    fireEvent.click(link!);
    expect(openRecord).toHaveBeenCalledWith('sys_user', DEV_ADMIN);
  });

  it("names an approver the server left unnamed through the user reference's own lookup", async () => {
    const id = 'u_unnamed_by_server';
    const findOne = vi.fn(async (object: string, _id: string) =>
      object === 'sys_user' ? { id, name: 'Wu Gang' } : null,
    );
    const { row } = mount(requestRow({ pending_approvers: [id], pending_approver_names: undefined }), { findOne });
    const chip = await within(row).findByTestId('approver-chip');
    await waitFor(() => expect(chip.querySelector('a[data-record-link]')?.textContent).toBe('Wu Gang'));
    expect(findOne).toHaveBeenCalledWith('sys_user', id);
    expect(chip.querySelector('[data-slot="unresolved-reference"]')).toBeNull();
  });

  it('shows the raw id only when nothing names the person, and marks it unresolved', async () => {
    const id = 'u_gone_7f3a9c2e5d1b';
    const { row } = mount(requestRow({ pending_approvers: [id], pending_approver_names: undefined }));
    const chip = await within(row).findByTestId('approver-chip');
    const mark = await waitFor(() => {
      const m = chip.querySelector('[data-slot="unresolved-reference"]') as HTMLElement | null;
      expect(m).not.toBeNull();
      return m!;
    });
    expect(mark.textContent).toBe(id);
    expect(chip.querySelector('a[data-record-link]')?.getAttribute('href')).toBe(`/apps/x/sys_user/record/${id}`);
  });

  it('keeps a position seat on its label: only a person slot is a user reference', async () => {
    const { row } = mount(requestRow({
      pending_approvers: ['position:sales_manager'],
      pending_approver_names: { 'position:sales_manager': 'Sales Manager' },
    }));
    const chip = await within(row).findByTestId('approver-chip');
    expect(chip.textContent).toBe('Sales Manager');
    expect(chip.querySelector('a')).toBeNull();
    expect(chip.querySelector('[data-slot="unresolved-reference"]')).toBeNull();
  });
});

describe('ApprovalDecisionPanel — two approvers of one name (objectstack#47141)', () => {
  const USERS = [
    { id: 'u_q1', name: 'QA Contributor', email: 'qa.one@example.com' },
    { id: 'u_q2', name: 'QA Contributor', email: 'qa.two@example.com' },
  ];
  const slate = (pending: string[]) => requestRow({
    pending_approvers: pending,
    pending_approver_names: { u_q1: 'QA Contributor', u_q2: 'QA Contributor' },
  });
  function mountWith(data: Record<string, unknown>, thread: unknown[] = []) {
    const adapter = {
      find: vi.fn(async (object: string) => ({ data: object === 'sys_user' ? USERS : thread })),
      findOne: vi.fn(async () => null),
    };
    render(
      <I18nProvider instance={i18n}>
        <AdapterCtx.Provider value={adapter as never}>
          <RecordContextProvider objectName="sys_approval_request" recordId={data.id as string} data={data}>
            <ApprovalDecisionRenderer />
          </RecordContextProvider>
        </AdapterCtx.Provider>
      </I18nProvider>,
    );
    return adapter;
  }
  const chipTexts = () => screen.getAllByTestId('approver-chip').map((c) => c.textContent);

  it('draws two people, told apart by their email', async () => {
    mountWith(slate(['u_q1', 'u_q2']));
    await waitFor(() => expect(chipTexts()).toEqual([
      'QA Contributor· qa.one@example.com',
      'QA Contributor· qa.two@example.com',
    ]));
  });

  it('draws one person who fills several slots once, with the count', () => {
    mountWith(slate(['u_q1', 'u_q1']));
    expect(chipTexts()).toEqual(['QA Contributor· holds 2 approver slots']);
  });

  it('says which of the two approved and which is still waited on', async () => {
    mountWith(slate(['u_q2']), [
      { id: 'n1', request_id: 'areq_39559', action: 'approve', actor_id: 'u_q1', actor_name: 'QA Contributor', created_at: '2026-11-01T09:00:00Z' },
    ]);
    await waitFor(() => expect(chipTexts()).toEqual(['QA Contributor· qa.two@example.com']));
    expect(screen.getByTestId('approval-action-actor-email').textContent).toBe('· qa.one@example.com');
  });
});
