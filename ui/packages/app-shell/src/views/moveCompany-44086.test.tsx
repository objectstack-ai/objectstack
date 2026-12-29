/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Moving records to another company in the Console (objectstack#44086): where
 * the action is offered, what the dialog shows before it changes anything, and
 * what it sends.
 *
 * The server's answers are stubbed at `@objectstack/client`'s `data`; the
 * permission verdicts are answered as the explain engine answers them.
 * `t()` answers its key followed by its options as JSON.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: (def: { label: string }) => def.label,
    fieldLabel: (_o: string, _f: string, fallback: string) => fallback,
  }),
}));

import { setSeveralCompanies } from '@object-ui/core';
import { AdapterCtx, SchemaRendererContext, subscribeDataChanges } from '@object-ui/react';
import { seedRecordVerdict } from '@object-ui/plugin-detail';
import { MoveCompanyDialog } from './MoveCompanyDialog';
import { __clearObjectTransferVerdicts } from './changeOwner';
import { moveCompanyPlan, moveInFull, previewInFull, recordsHaveCompany, useListMoveCompanyOffered, useRecordMoveCompanyOffer } from './moveCompany';

const COMPANY = { type: 'lookup', reference: 'sys_business_unit', hidden: false, readonly: true, system: true };
const PROJECT = { name: 'project', label: 'Project', nameField: 'name', fields: { name: { type: 'text' }, owner_id: { type: 'lookup' }, owning_company_id: COMPANY } };
const COMPANIES = [{ id: 'c_east', name: 'East' }, { id: 'c_hk', name: 'Hong Kong' }, { id: 'c_south', name: 'South' }];

const explained: Array<Record<string, unknown>> = [];
/** The explain engine's answer about the object (no `recordId`), and what was asked. */
const explain = (allowed: boolean) => ({ children }: { children: React.ReactNode }) => (
  <SchemaRendererContext.Provider
    value={{
      apiFetch: async (_url: string, init: RequestInit) => {
        explained.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ allowed }), { status: 200 });
      },
    } as never}
  >
    {children}
  </SchemaRendererContext.Provider>
);

let seq = 0;
beforeEach(() => {
  setSeveralCompanies(true);
  __clearObjectTransferVerdicts();
  explained.length = 0;
});
afterEach(() => {
  cleanup();
  setSeveralCompanies(false);
});

describe('where the move is offered', () => {
  const offerOf = (allowed: boolean, record: Record<string, unknown>, objectAllowed = true, objectDef: unknown = PROJECT) => {
    const id = `r44086_${(seq += 1)}`;
    seedRecordVerdict(null, 'project', id, 'transfer', Promise.resolve({ allowed, record: { recordId: id, visible: true } }));
    return renderHook(() => useRecordMoveCompanyOffer(objectDef as never, id, record), { wrapper: explain(objectAllowed) });
  };

  it('on a record the caller may transfer', async () => {
    const { result } = offerOf(true, { owner_id: 'u_amy' });
    await waitFor(() => expect(result.current.offered).toBe(true));
    expect(explained).toEqual([]);
  });

  it('not on a record the caller may not transfer', async () => {
    const { result } = offerOf(false, { owner_id: 'u_amy' });
    await act(async () => {});
    expect(result.current).toEqual({ offered: false, asks: true });
  });

  it('on a record without an owner only with the grant itself: an open claim needs none, and a move does', async () => {
    const claimOnly = offerOf(true, { owner_id: null }, false);
    await waitFor(() => expect(explained).toEqual([{ object: 'project', operation: 'transfer' }]));
    expect(claimOnly.result.current.offered).toBe(false);
    __clearObjectTransferVerdicts();
    const granted = offerOf(true, { owner_id: null }, true);
    await waitFor(() => expect(granted.result.current.offered).toBe(true));
  });

  it('nowhere in an organization with fewer than two companies, on a federated object, or without the column', () => {
    expect(recordsHaveCompany(PROJECT)).toBe(true);
    expect(recordsHaveCompany({ ...PROJECT, external: { source: 'erp' } })).toBe(false);
    expect(recordsHaveCompany({ name: 'x', fields: {} })).toBe(false);
    expect(recordsHaveCompany(undefined)).toBe(false);
    setSeveralCompanies(false);
    expect(recordsHaveCompany(PROJECT)).toBe(false);
    const { result } = offerOf(true, { owner_id: 'u_amy' });
    expect(result.current).toEqual({ offered: false, asks: false });
  });

  it('in a list, asked for the object once a selection is open', async () => {
    const { result, rerender } = renderHook(({ open }) => useListMoveCompanyOffered(PROJECT as never, open), {
      wrapper: explain(true), initialProps: { open: false },
    });
    expect(explained).toEqual([]);
    rerender({ open: true });
    await waitFor(() => expect(result.current).toBe(true));
    expect(explained).toHaveLength(1);
  });
});

const TASKS = {
  object: 'task', label: 'Task', field: 'project_id',
  byCompany: [{ companyId: 'c_east', count: 2 }, { companyId: 'c_south', count: 7 }], none: 0, other: 1, below: [],
};
const PREVIEW = {
  object: 'project', companies: COMPANIES,
  records: [{ companyId: 'c_east', count: 3 }, { companyId: 'c_south', count: 1 }], unavailable: 0, details: [TASKS],
};

describe('what a move would change', () => {
  it('counts the records of other companies, and only the ticked details under them', () => {
    expect(moveCompanyPlan(PREVIEW, 'c_south', new Set())).toEqual({ records: 3, unchanged: 1, details: [{ ...TASKS, movable: 2 }], total: 3 });
    expect(moveCompanyPlan(PREVIEW, 'c_south', new Set(['task'])).total).toBe(5);
  });
  it('leaves out a detail that has nothing to move and nothing that stays behind', () => {
    const none = { ...PREVIEW, details: [{ ...TASKS, other: 0, byCompany: [{ companyId: 'c_south', count: 7 }] }] };
    expect(moveCompanyPlan(none, 'c_south', new Set(['task']))).toMatchObject({ records: 3, details: [], total: 3 });
    const stays = { ...none, details: [{ ...none.details[0]!, other: 4 }] };
    expect(moveCompanyPlan(stays, 'c_south', new Set(['task']))).toMatchObject({ details: [{ movable: 0, other: 4 }], total: 3 });
  });
});

const report = (over: Record<string, unknown> = {}) => ({
  object: 'project', field: 'owning_company_id', companyId: 'c_south', updated: 0, unchanged: 0, failed: 0, failures: [], moved: [], ...over,
});
const outcome = (over: Record<string, unknown> = {}) => ({ object: 'task', field: 'project_id', updated: 0, failed: 0, failures: [], remaining: 0, ...over });

describe('a move past what one call takes', () => {
  it('sends at most 500 records in a call', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `p${i}`);
    const move = vi.fn(async (_o: string, some: string[]) => report({ updated: some.length, moved: some.map((id) => ({ id, from: 'c_east' })) }));
    const done = await moveInFull(move as never, 'project', ids, 'c_south', []);
    expect(move.mock.calls.map((c) => c[1].length)).toEqual([500, 1]);
    expect(done.updated).toBe(501);
    expect(move.mock.calls[0]![2 as never]).toEqual({ companyId: 'c_south' });
  });

  it('goes on with the details left behind, naming the company they are still in', async () => {
    const move = vi.fn()
      .mockResolvedValueOnce(report({ updated: 2, moved: [{ id: 'p1', from: 'c_east' }, { id: 'p2', from: null }], details: [outcome({ updated: 500, remaining: 30 })] }))
      .mockResolvedValueOnce(report({ unchanged: 1, details: [outcome({ updated: 20 })] }))
      .mockResolvedValueOnce(report({ unchanged: 1, details: [outcome({ updated: 9, failed: 1, failures: [{ id: 't1', code: 'X', message: 'locked' }] })] }));
    const done = await moveInFull(move, 'project', ['p1', 'p2'], 'c_south', ['task']);
    expect(move.mock.calls.slice(1)).toEqual([
      ['project', ['p1'], { companyId: 'c_south', details: ['task'], from: 'c_east' }],
      ['project', ['p2'], { companyId: 'c_south', details: ['task'], from: null }],
    ]);
    expect(done.updated).toBe(2);
    expect(done.unchanged).toBe(0);
    expect(done.details).toEqual([outcome({ updated: 529, failed: 1, failures: [{ id: 't1', code: 'X', message: 'locked' }] })]);
  });

  it('stops when a call moves nothing more, and reports a refused detail once', async () => {
    const refused = { failed: 1, failures: [{ id: 't1', code: 'X', message: 'locked' }] };
    const move = vi.fn()
      .mockResolvedValueOnce(report({ updated: 1, moved: [{ id: 'p1', from: 'c_east' }], details: [outcome({ updated: 4, remaining: 3, ...refused })] }))
      .mockResolvedValue(report({ unchanged: 1, details: [outcome({ remaining: 3, ...refused })] }));
    const done = await moveInFull(move, 'project', ['p1'], 'c_south', ['task']);
    expect(move).toHaveBeenCalledTimes(2);
    expect(done.details).toEqual([outcome({ updated: 4, remaining: 3, ...refused })]);
  });

  it('answers what has moved where a later call fails, for a second page and for the details left behind', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `p${i}`);
    const first = report({ updated: 500, moved: [{ id: 'p0', from: 'c_east' }] });
    const page = vi.fn().mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('Gateway Timeout'));
    expect(await moveInFull(page, 'project', ids, 'c_south', [])).toEqual({ ...first, stopped: 'Gateway Timeout' });
    const detail = vi.fn()
      .mockResolvedValueOnce({ ...first, details: [outcome({ updated: 500, remaining: 700 })] })
      .mockResolvedValueOnce(report({ details: [outcome({ updated: 500, remaining: 200 })] }))
      .mockRejectedValueOnce(new Error('Gateway Timeout'));
    expect(await moveInFull(detail, 'project', ids, 'c_south', ['task'])).toEqual({ ...first, details: [outcome({ updated: 1000 })], stopped: 'Gateway Timeout' });
    expect(detail).toHaveBeenCalledTimes(3);
  });
});

function mount(records: Array<Record<string, unknown>>, data: Record<string, unknown>, onOpenChange = vi.fn()) {
  const adapter = { getClient: () => ({ data }), find: vi.fn() } as never;
  render(
    <AdapterCtx.Provider value={adapter}>
      <MoveCompanyDialog open onOpenChange={onOpenChange} objectDef={PROJECT as never} records={records} />
    </AdapterCtx.Provider>,
  );
  return onOpenChange;
}
/** What the server says of a record whose present company the person does not reach (objectstack#46272). */
const STAYS = 'You can move a record only between companies you belong to.';
async function choose(name: string) {
  fireEvent.click(await screen.findByTestId('move-company-target'));
  fireEvent.click(await screen.findByRole('option', { name }));
}
const submit = () => screen.getByTestId('move-company-submit') as HTMLButtonElement;

describe('the dialog', () => {
  it('shows what would change, takes no detail along on its own, and sends the choice', async () => {
    const preview = vi.fn(async () => ({ ...PREVIEW, records: [{ companyId: 'c_east', count: 1 }], details: [{ ...TASKS, byCompany: [{ companyId: 'c_east', count: 2 }] }] }));
    const move = vi.fn(async () => report({ updated: 1, moved: [{ id: 'p1', from: 'c_east' }] }));
    const closed = mount([{ id: 'p1', name: 'Audit' }], { previewMoveToCompany: preview, moveToCompany: move });
    await waitFor(() => expect(screen.getByTestId('move-company-now').textContent).toContain('East'));
    expect(screen.getByTestId('move-company-now').textContent).toContain('Audit');
    expect(submit().disabled).toBe(true);
    expect(screen.getByText('console.moveCompany.access')).toBeTruthy();

    await choose('South');
    const tick = screen.getByTestId('move-company-detail-task');
    expect(tick.getAttribute('aria-checked')).toBe('false');
    expect(submit().textContent).toContain('"count":1');
    fireEvent.click(tick);
    expect(submit().textContent).toContain('"count":3');
    fireEvent.click(tick);
    expect(move).not.toHaveBeenCalled();
    fireEvent.click(submit());
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
    expect(move).toHaveBeenCalledWith('project', ['p1'], { companyId: 'c_south' });
  });

  it('says how many details keep their company where none can be taken along, and offers no tick', async () => {
    const details = [{ ...TASKS, byCompany: [{ companyId: 'c_east', count: 0 }], other: 4, none: 2 }];
    mount([{ id: 'p1', name: 'Audit' }], { previewMoveToCompany: async () => ({ ...PREVIEW, records: [{ companyId: 'c_east', count: 1 }], details }) });
    await choose('South');
    expect(document.body.textContent).toContain('console.moveCompany.detailOther {"count":4}');
    expect(document.body.textContent).toContain('console.moveCompany.detailNone {"count":2}');
    expect(document.body.textContent).not.toContain('console.moveCompany.detailSame');
    expect(document.body.textContent).not.toContain('console.moveCompany.detailsStay');
    expect(screen.queryByTestId('move-company-detail-task')).toBeNull();
    expect(submit().textContent).toContain('"count":1');
  });

  it('does not offer the company a single record is in', async () => {
    mount([{ id: 'p1', name: 'Audit' }], { previewMoveToCompany: async () => ({ ...PREVIEW, records: [{ companyId: 'c_east', count: 1 }], details: [] }) });
    fireEvent.click(await screen.findByTestId('move-company-target'));
    await screen.findByRole('option', { name: 'South' });
    expect(screen.queryByRole('option', { name: 'East' })).toBeNull();
  });

  it('says for each company of a selection what changes, and names every record that did not move', async () => {
    const records = ['p1', 'p2', 'p3', 'p4'].map((id) => ({ id, name: `Name ${id}` }));
    const closed = mount(records, {
      previewMoveToCompany: async () => PREVIEW,
      moveToCompany: async () => report({
        updated: 2, unchanged: 1, failed: 1, moved: [{ id: 'p1', from: 'c_east' }, { id: 'p2', from: 'c_east' }],
        failures: [{ id: 'p3', code: 'PERMISSION_DENIED', message: 'You may not transfer this record.' }],
      }),
    });
    await choose('South');
    expect(screen.getAllByTestId('move-company-change').map((el) => el.textContent)).toEqual([
      expect.stringContaining('East'), expect.stringContaining('console.moveCompany.alreadyThere'),
    ]);
    fireEvent.click(submit());
    const failure = await screen.findByTestId('move-company-failure');
    expect(failure.textContent).toContain('Name p3');
    expect(failure.textContent).toContain('You may not transfer this record.');
    expect(closed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('move-company-close'));
    expect(closed).toHaveBeenCalledWith(false);
  });

  it('reports a move that broke off as one that moved records, and has the views read again once that is read', async () => {
    const changed = vi.fn();
    const off = subscribeDataChanges(changed);
    const move = vi.fn().mockResolvedValueOnce(report({ updated: 500 })).mockRejectedValueOnce(new Error('Gateway Timeout'));
    mount(Array.from({ length: 501 }, (_, i) => ({ id: `p${i}` })), { previewMoveToCompany: async () => ({ ...PREVIEW, details: [] }), moveToCompany: move });
    await choose('South');
    fireEvent.click(submit());
    const text = (await screen.findByTestId('move-company-report')).textContent;
    expect(text).toContain('console.moveCompany.resultMoved {"count":500');
    expect(text).toContain('console.moveCompany.resultStopped {"message":"Gateway Timeout"}');
    // A record page takes the dialog down while it reads again (objectstack#46272).
    expect(changed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('move-company-close'));
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ objectName: 'project' }));
    off();
  });

  it('[objectstack#46272] tells the views of a move that failed in part also where the page takes the dialog down', async () => {
    const changed = vi.fn();
    const off = subscribeDataChanges(changed);
    const answer = { ...report({ updated: 1, failed: 1, failures: [{ id: 'p2', code: 'PERMISSION_DENIED', message: STAYS }] }) };
    const records = [{ id: 'p1' }, { id: 'p2' }];
    // After the report stands, and while the move still runs.
    mount(records, { previewMoveToCompany: async () => PREVIEW, moveToCompany: async () => answer });
    await choose('South');
    fireEvent.click(submit());
    await screen.findByTestId('move-company-report');
    expect(changed).not.toHaveBeenCalled();
    cleanup();
    expect(changed).toHaveBeenCalledTimes(1);

    let end!: (value: unknown) => void;
    mount(records, { previewMoveToCompany: async () => PREVIEW, moveToCompany: () => new Promise((resolve) => { end = resolve; }) });
    await choose('South');
    fireEvent.click(submit());
    cleanup();
    expect(changed).toHaveBeenCalledTimes(1);
    await act(async () => { end(answer); });
    expect(changed).toHaveBeenCalledTimes(2);
    off();
  });

  it('[objectstack#46272] names before the move the records that stay in a company the person does not reach, and counts them out', async () => {
    const unreached = { ids: ['p3'], message: STAYS };
    const details = [{ ...TASKS, unreached: { count: 1, message: STAYS } }];
    const records = ['p1', 'p2', 'p3', 'p4'].map((id) => ({ id, name: `Name ${id}` }));
    mount(records, { previewMoveToCompany: async () => ({ ...PREVIEW, unreached, details }) });
    await choose('South');
    const note = screen.getByTestId('move-company-unreached').textContent;
    expect(note).toContain(STAYS);
    expect(note).toContain('Name p3');
    expect(note).not.toContain('Name p1');
    expect(submit().textContent).toContain('"count":2');
    fireEvent.click(screen.getByTestId('move-company-detail-task'));
    expect(submit().textContent).toContain('"count":3');
    cleanup();

    // The one record of a page: nothing to send, and the reason stands.
    mount([{ id: 'p3', name: 'Name p3' }], { previewMoveToCompany: async () => ({ ...PREVIEW, records: [{ companyId: 'c_east', count: 1 }], unreached, details: [] }) });
    await choose('South');
    expect(screen.getByTestId('move-company-unreached').textContent).toBe(STAYS);
    expect(submit().disabled).toBe(true);
    cleanup();

    // Details that alone stay say it themselves.
    mount([{ id: 'p1', name: 'Name p1' }], { previewMoveToCompany: async () => ({ ...PREVIEW, details: [{ ...TASKS, unreached: { count: 2, message: STAYS } }] }) });
    await choose('South');
    expect(screen.queryByTestId('move-company-unreached')).toBeNull();
    expect(document.body.textContent).toContain(STAYS);
    expect(screen.queryByTestId('move-company-detail-task')).toBeNull();
  });

  it('shows a refused preview and a refused move in the words of the server', async () => {
    mount([{ id: 'p1' }], { previewMoveToCompany: async () => { throw new Error('No access'); } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('No access'));
    cleanup();
    mount([{ id: 'p1' }], {
      previewMoveToCompany: async () => ({ ...PREVIEW, records: [{ companyId: null, count: 1 }], details: [] }),
      moveToCompany: async () => { throw new Error('Not a company'); },
    });
    await choose('South');
    fireEvent.click(submit());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Not a company'));
    expect(submit().disabled).toBe(false);
  });
});

describe('[objectstack#44085] a number the company already has', () => {
  type Ask = { companyId?: string } | undefined;
  /** The preview without a company, then the one for each company as `named` answers it. */
  const previewing = (named: (companyId: string) => unknown) => vi.fn(async (_object: string, _ids: string[], options: Ask) => (
    { ...PREVIEW, ...(options?.companyId ? await named(options.companyId) as object : {}) }
  ));
  const RECORDS = ['p1', 'p2'].map((id) => ({ id, name: `Name ${id}` }));

  it('names the records that stay once the company is chosen, and still moves', async () => {
    const preview = previewing(() => ({ duplicates: ['p2'], details: [{ ...TASKS, duplicates: [{ object: 'task', id: 't1' }, { object: 'step', id: 's1' }], notCompared: 3 }] }));
    const move = vi.fn(async () => report({ updated: 1 }));
    mount(RECORDS, { previewMoveToCompany: preview, moveToCompany: move });
    await screen.findByTestId('move-company-target');
    expect(preview.mock.calls.map((call) => call[2]?.companyId)).toEqual([undefined]);
    await choose('South');
    const line = await screen.findByTestId('move-company-duplicates');
    expect(line.textContent).toContain('console.moveCompany.duplicates {"count":1,"company":"South"}');
    expect(line.textContent).toContain('Name p2');
    expect(line.textContent).not.toContain('Name p1');
    expect(screen.getByTestId('move-company-detail-duplicates-task').textContent).toBe('console.moveCompany.detailDuplicates {"count":2,"company":"South"}');
    expect(document.body.textContent).toContain('console.moveCompany.detailUnchecked {"count":3}');
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    await waitFor(() => expect(move).toHaveBeenCalledWith('project', ['p1', 'p2'], { companyId: 'c_south' }));
  });

  it('says nothing where the company can take all', async () => {
    const preview = previewing(() => ({ duplicates: [], details: [{ ...TASKS, duplicates: [], notCompared: 0 }] }));
    mount(RECORDS, { previewMoveToCompany: preview });
    await choose('South');
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(document.body.textContent).not.toMatch(/uplicates|detailUnchecked/);
  });

  it('does not read an answer without a list as "none": the records, or one kind of detail, were not compared', async () => {
    mount(RECORDS, { previewMoveToCompany: previewing(() => ({})) });
    await choose('South');
    await screen.findByTestId('move-company-duplicates-unread');
    expect(document.body.textContent).not.toContain('detailUnchecked');
    expect(submit().disabled).toBe(false);
    cleanup();

    // The server names none of an object whose records the caller may not move.
    mount(RECORDS, { previewMoveToCompany: previewing(() => ({ duplicates: [], details: [TASKS] })) });
    await choose('South');
    await waitFor(() => expect(document.body.textContent).toContain('console.moveCompany.detailUnchecked'));
    expect(screen.queryByTestId('move-company-duplicates-unread')).toBeNull();
  });

  it('shows the answer for the company chosen last, whichever comes first', async () => {
    const waiting: Record<string, (answer: unknown) => void> = {};
    mount(RECORDS, { previewMoveToCompany: previewing((companyId) => new Promise((resolve) => { waiting[companyId] = resolve; })) });
    await choose('South');
    await choose('Hong Kong');
    await waitFor(() => expect(Object.keys(waiting)).toEqual(['c_south', 'c_hk']));
    await act(async () => { waiting.c_hk!({ duplicates: ['p1'] }); });
    await act(async () => { waiting.c_south!({ duplicates: ['p1', 'p2'] }); });
    expect(screen.getByTestId('move-company-duplicates').textContent).toContain('{"count":1,"company":"Hong Kong"}');
  });

  it('says that it could not check, and leaves the move on offer', async () => {
    mount(RECORDS, { previewMoveToCompany: previewing(async () => { throw new Error('Gateway Timeout'); }) });
    await choose('South');
    await waitFor(() => expect(screen.getByTestId('move-company-duplicates-unread').textContent)
      .toBe('console.moveCompany.duplicatesUnread {"company":"South"}'));
    expect(submit().disabled).toBe(false);
  });

  it('adds up what the parts of a large selection answer', async () => {
    const ids = Array.from({ length: 501 }, (_, i) => `p${i}`);
    const part = (id: string) => ({ ...PREVIEW, duplicates: [id], details: [{ ...TASKS, duplicates: [{ object: 'task', id: `t_${id}` }], notCompared: 2 }] });
    const preview = vi.fn(async (_object: string, some: string[], _options: Ask) => part(some[0]!));
    const whole = await previewInFull(preview as never, 'project', ids, 'c_south');
    expect(preview.mock.calls.map((call) => [call[1].length, call[2]])).toEqual([[500, { companyId: 'c_south' }], [1, { companyId: 'c_south' }]]);
    expect(whole.duplicates).toEqual(['p0', 'p500']);
    expect(whole.details[0]).toMatchObject({ duplicates: [{ object: 'task', id: 't_p0' }, { object: 'task', id: 't_p500' }], notCompared: 4 });
    const plain = await previewInFull((async () => PREVIEW) as never, 'project', ids);
    expect('duplicates' in plain || 'duplicates' in plain.details[0]!).toBe(false);
    expect('unreached' in plain || 'unreached' in plain.details[0]!).toBe(false);
    const staying = async (_object: string, some: string[]) =>
      ({ ...PREVIEW, unreached: { ids: [some[0]!], message: STAYS }, details: [{ ...TASKS, unreached: { count: 1, message: STAYS } }] });
    expect(await previewInFull(staying as never, 'project', ids))
      .toMatchObject({ unreached: { ids: ['p0', 'p500'], message: STAYS }, details: [{ unreached: { count: 2, message: STAYS } }] });
  });
});
