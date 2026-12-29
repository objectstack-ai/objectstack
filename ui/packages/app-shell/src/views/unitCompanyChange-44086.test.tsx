/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A business unit saved with another kind or another parent (objectstack#44086):
 * which saves ask first, what the question shows, and what is moved after the
 * unit is stored.
 *
 * The server's answers are stubbed at `@objectstack/client`'s `data`, and a save
 * is what the data source makes of it: the guard, the send, the ids it stored.
 * `t()` answers its key followed by its options as JSON.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn() } }));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    language: 'en',
  }),
  useObjectLabel: () => ({ objectLabel: (def: { label: string }) => def.label }),
}));

import type { PendingWrite, WriteGuard } from '@object-ui/data-objectstack';
import { UnitCompanyChangeHost } from './UnitCompanyChangeHost';
import { unitChangesOf, type UnitCompanyPreview } from './unitCompanyChange';

const EAST = { id: 'c_east', name: 'East' };
const GROUP = { id: 'c_group', name: 'Group' };
/** East becomes a department of the group. */
const LOST: UnitCompanyPreview = {
  companies: [GROUP, { id: 'c_south', name: 'South' }],
  groups: [{ reason: 'unit', from: EAST, to: GROUP, people: 3, objects: [{ object: 'project', label: 'Project', count: 2, along: [] }] }],
};
/** A team goes from East to South. */
const PEOPLE: UnitCompanyPreview = {
  companies: [EAST, { id: 'c_south', name: 'South' }],
  groups: [{
    reason: 'people', from: EAST, to: { id: 'c_south', name: 'South' }, people: 2, unitIds: ['team'],
    objects: [{ object: 'project', label: 'Project', count: 2, along: [{ object: 'task', label: 'Task' }] }],
  }],
};

const report = (ids: string[], failed: string[] = []) => ({
  object: 'project', updated: ids.length - failed.length, unchanged: 0, failed: failed.length,
  failures: failed.map((id) => ({ id, code: 'PERMISSION_DENIED', message: 'no' })), moved: ids.filter((id) => !failed.includes(id)),
});

function rig(data: Record<string, unknown> = {}) {
  let guard: WriteGuard | undefined;
  const client = {
    previewUnitCompanyChange: vi.fn(async () => LOST),
    query: vi.fn(async (_object: string, query: { where: { id?: { $gt?: string } } }) => ({ records: query.where.id ? [] : [{ id: 'p1' }, { id: 'p2' }] })),
    moveToCompany: vi.fn(async (_object: string, ids: string[]) => report(ids)),
    ...data,
  };
  const dataSource = {
    getClient: () => ({ data: client }),
    getObjectSchema: async () => ({ name: 'project', nameField: 'name', fields: { name: { type: 'text' } } }),
    guardWrites: (given: WriteGuard) => { guard = given; return () => { guard = undefined; }; },
  };
  const view = render(<UnitCompanyChangeHost dataSource={dataSource}><span>app</span></UnitCompanyChangeHost>);
  /** What the data source does with a save; `stored` is the server's answer. */
  const save = (records: PendingWrite['records'], stored: boolean[] = records.map(() => true), resource = 'sys_business_unit') => {
    const sent = vi.fn();
    const done = (async () => {
      const settled = await guard?.({ resource, records });
      sent();
      settled?.(stored);
    })();
    const outcome = done.then(() => 'saved', (err: { code?: string; message?: string }) => err);
    return { sent, outcome };
  };
  return { client, save, view };
}

const kind = (value: string, id = 'c_east') => ({ id, data: { kind: value } });
const asked = () => screen.findByTestId('unit-company-save');

beforeEach(() => { toastSuccess.mockClear(); });
afterEach(() => { cleanup(); });

describe('which writes are worth asking about', () => {
  it('another kind and another parent', () => {
    expect(unitChangesOf([
      { id: 'a', data: { name: 'x' } },
      { id: 'b', data: { kind: 'team' } },
      { id: 'c', data: { parent_business_unit_id: { id: 'p', name: 'P' } } },
      { id: 'd', data: { parent_business_unit_id: '' } },
    ])).toEqual({
      changes: [{ unitId: 'b', kind: 'team' }, { unitId: 'c', parentId: 'p' }, { unitId: 'd', parentId: null }],
      at: [1, 2, 3],
    });
  });
});

describe('a save that is not asked about', () => {
  it('of another object, or of a unit whose kind and parent stay', async () => {
    const { client, save } = rig();
    expect(await save([kind('team')], undefined, 'project').outcome).toBe('saved');
    expect(await save([{ id: 'c_east', data: { name: 'East 2' } }]).outcome).toBe('saved');
    expect(client.previewUnitCompanyChange).not.toHaveBeenCalled();
  });

  it('that changes no company of anybody', async () => {
    const { client, save } = rig({ previewUnitCompanyChange: vi.fn(async () => ({ companies: [], groups: [] })) });
    expect(await save([kind('team')]).outcome).toBe('saved');
    expect(client.previewUnitCompanyChange).toHaveBeenCalledWith([{ unitId: 'c_east', kind: 'team' }]);
    expect(screen.queryByTestId('unit-company-dialog')).toBeNull();
  });
});

describe('a unit that stops being a company', () => {
  it('shows its records ticked, and moves them to the company above after the save', async () => {
    const { client, save } = rig();
    const { sent, outcome } = save([kind('department')]);
    const button = await asked();
    expect(screen.getByTestId('unit-company-object-project').textContent).toBe('Project2');
    expect(screen.getByText('console.unitCompany.lost {"unit":"East"}')).toBeTruthy();
    expect(screen.getByText('console.unitCompany.join {"count":3,"to":"Group"}')).toBeTruthy();
    expect(screen.getByText('console.moveCompany.access')).toBeTruthy();
    expect(button.textContent).toBe('console.unitCompany.saveAndMove {"count":2}');
    expect(sent).not.toHaveBeenCalled();
    expect(client.moveToCompany).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(await outcome).toBe('saved');
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('console.unitCompany.moved {"count":2}'));
    expect(client.query).toHaveBeenCalledWith('project', { where: { owning_company_id: 'c_east' }, fields: ['id'], orderBy: [{ field: 'id', order: 'asc' }], limit: 500 });
    expect(client.moveToCompany).toHaveBeenCalledTimes(1);
    expect(client.moveToCompany.mock.calls[0].slice(0, 2)).toEqual(['project', ['p1', 'p2']]);
    expect(client.moveToCompany.mock.calls[0][2 as never]).toMatchObject({ companyId: 'c_group' });
    await waitFor(() => expect(screen.queryByTestId('unit-company-dialog')).toBeNull());
  });

  it('is saved without a move when the tick is taken away', async () => {
    const { client, save } = rig();
    const { outcome } = save([kind('department')]);
    await asked();
    fireEvent.click(screen.getByTestId('unit-company-tick'));
    expect((await asked()).textContent).toBe('console.unitCompany.save');
    fireEvent.click(await asked());
    expect(await outcome).toBe('saved');
    await waitFor(() => expect(screen.queryByTestId('unit-company-dialog')).toBeNull());
    expect(client.query).not.toHaveBeenCalled();
  });

  it('is not saved when the person cancels', async () => {
    const { save } = rig();
    const { sent, outcome } = save([kind('department')]);
    await asked();
    fireEvent.click(screen.getByTestId('unit-company-cancel'));
    expect(await outcome).toMatchObject({ code: 'WRITE_CANCELLED', message: 'console.unitCompany.cancelled' });
    expect(sent).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId('unit-company-dialog')).toBeNull());
  });

  it('moves nothing when the server refuses the save, and leaves the refusal to the form', async () => {
    const { client, save } = rig();
    const { outcome } = save([kind('department')], [false]);
    fireEvent.click(await asked());
    await outcome;
    await waitFor(() => expect(screen.queryByTestId('unit-company-dialog')).toBeNull());
    expect(client.moveToCompany).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('moves nothing when only some of the units were stored, and says so', async () => {
    const { client, save } = rig();
    void save([kind('department'), kind('department', 'c_south')], [true, false]);
    fireEvent.click(await asked());
    expect(await screen.findByText('console.unitCompany.partly')).toBeTruthy();
    expect(screen.queryByText('console.unitCompany.saved')).toBeNull();
    expect(client.moveToCompany).not.toHaveBeenCalled();
  });

  it('with no company above asks for one before its records can be moved', async () => {
    const { save } = rig({ previewUnitCompanyChange: vi.fn(async () => ({ ...LOST, groups: [{ ...LOST.groups[0], to: null }] })) });
    void save([kind('department')]);
    expect((await asked()).textContent).toBe('console.unitCompany.save');
    fireEvent.click(screen.getByTestId('unit-company-tick'));
    expect((await asked() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('unit-company-target'));
    fireEvent.click(await screen.findByText('South'));
    expect((await asked()).textContent).toBe('console.unitCompany.saveAndMove {"count":2}');
  });
});

describe('the first company under a group', () => {
  it('takes no record of the group until it is chosen, and the group is not said to be no company', async () => {
    const north = { id: 'c_north', name: 'North' };
    const { client, save } = rig({
      previewUnitCompanyChange: vi.fn(async () => ({
        companies: [north],
        groups: [
          { ...LOST.groups[0], from: GROUP, to: null },
          { reason: 'people' as const, from: GROUP, to: north, people: 2, unitIds: ['c_north'], objects: [] },
        ],
      })),
    });
    const { outcome } = save([kind('company', 'c_north')]);
    const button = await asked();
    // Nobody told whose records these are: the one company there is would be a guess.
    expect(button.textContent).toBe('console.unitCompany.save');
    expect(screen.getByTestId('unit-company-target').textContent).not.toContain('North');
    expect(screen.getByText('console.unitCompany.group {"unit":"Group"}')).toBeTruthy();
    expect(screen.getByText('console.unitCompany.elseGroup {"unit":"Group"}')).toBeTruthy();
    expect(screen.getByText('console.unitCompany.lostPeople {"count":3}')).toBeTruthy();
    expect(screen.getByText('console.unitCompany.change {"count":2,"from":"Group","to":"North"}')).toBeTruthy();
    expect(screen.getAllByTestId('unit-company-tick')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('unit-company-tick'));
    fireEvent.click(screen.getByTestId('unit-company-target'));
    fireEvent.click(await screen.findByRole('option', { name: 'North' }));
    fireEvent.click(await asked());
    await outcome;
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(client.moveToCompany.mock.calls[0][2 as never]).toMatchObject({ companyId: 'c_north' });
  });
});

describe('people whose company changes', () => {
  it('shows their records without a tick, and moves them with their details when ticked', async () => {
    const { client, save } = rig({
      previewUnitCompanyChange: vi.fn(async () => PEOPLE),
      query: vi.fn(async (object: string) => ({ records: object === 'sys_user' ? [{ id: 'u1' }, { id: 'u2' }] : [{ id: 'p1' }, { id: 'p2' }] })),
    });
    const { outcome } = save([{ id: 'team', data: { parent_business_unit_id: 'c_south' } }]);
    expect((await asked()).textContent).toBe('console.unitCompany.save');
    expect(screen.getByText('console.unitCompany.change {"count":2,"from":"East","to":"South"}')).toBeTruthy();
    fireEvent.click(screen.getByTestId('unit-company-tick'));
    fireEvent.click(await asked());
    await outcome;
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(client.query.mock.calls).toMatchObject([
      ['sys_user', { where: { primary_business_unit_id: { $in: ['team'] } }, fields: ['id'] }],
      ['project', { where: { owner_id: { $in: ['u1', 'u2'] }, owning_company_id: 'c_east' }, fields: ['id'] }],
    ]);
    expect(client.moveToCompany.mock.calls[0][2 as never]).toMatchObject({ companyId: 'c_south', details: ['task'] });
  });
});

describe('a move of many records', () => {
  it('reaches what more than a thousand people own', async () => {
    const users = Array.from({ length: 1200 }, (_, index) => `u${String(index).padStart(4, '0')}`);
    const { client, save } = rig({
      previewUnitCompanyChange: vi.fn(async () => PEOPLE),
      // One project each, with the id of its owner.
      query: vi.fn(async (_object: string, { where, limit }: { where: { id?: { $gt: string }; owner_id?: { $in: string[] } }; limit: number }) =>
        ({ records: (where.owner_id?.$in ?? users).filter((id) => !where.id || id > where.id.$gt).slice(0, limit).map((id) => ({ id })) })),
    });
    void save([{ id: 'team', data: { parent_business_unit_id: 'c_south' } }]);
    await asked();
    fireEvent.click(screen.getByTestId('unit-company-tick'));
    fireEvent.click(await asked());
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('console.unitCompany.moved {"count":1200}'));
    expect(client.moveToCompany.mock.calls.flatMap(([, ids]) => ids)).toEqual(users);
  });

  it('reads the next page after the last id, so that a refused record is not read twice', async () => {
    const all = Array.from({ length: 501 }, (_, index) => `p${String(index).padStart(4, '0')}`);
    const { client, save } = rig({
      query: vi.fn(async (_object: string, { where, limit }: { where: { id?: { $gt: string } }; limit: number }) =>
        ({ records: all.filter((id) => !where.id || id > where.id.$gt).slice(0, limit).map((id) => ({ id })) })),
    });
    void save([kind('department')]);
    fireEvent.click(await asked());
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('console.unitCompany.moved {"count":501}'));
    expect(client.moveToCompany.mock.calls.flatMap(([, ids]) => ids)).toEqual(all);
  });

  it('names the records that did not move', async () => {
    const { save } = rig({
      query: vi.fn(async (_object: string, { where }: { where: { id?: { $in?: string[] } } }) =>
        ({ records: where.id?.$in ? [{ id: 'p2', name: 'Bridge' }] : where.id ? [] : [{ id: 'p1' }, { id: 'p2' }] })),
      moveToCompany: vi.fn(async (_object: string, ids: string[]) => report(ids, ['p2'])),
    });
    void save([kind('department')]);
    fireEvent.click(await asked());
    expect(await screen.findByText(/Bridge/)).toBeTruthy();
    expect(toastSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('unit-company-close'));
    expect(screen.queryByTestId('unit-company-dialog')).toBeNull();
  });

  it('that breaks off says so with what had moved by then, after the unit is saved', async () => {
    const page = Array.from({ length: 500 }, (_, index) => ({ id: `p${String(index).padStart(4, '0')}` }));
    const objects = [...LOST.groups[0].objects, { object: 'invoice', label: 'Invoice', count: 1, along: [] }];
    const { client, save } = rig({
      previewUnitCompanyChange: vi.fn(async () => ({ ...LOST, groups: [{ ...LOST.groups[0], objects }] })),
      query: vi.fn(async () => ({ records: page })),
      moveToCompany: vi.fn().mockImplementationOnce(async (_object: string, ids: string[]) => report(ids)).mockRejectedValue(new Error('offline')),
    });
    const { outcome } = save([kind('department')]);
    fireEvent.click(await asked());
    expect(await outcome).toBe('saved');
    expect(await screen.findByText('console.moveCompany.resultStopped {"message":"offline"}')).toBeTruthy();
    expect(screen.getByText('console.moveCompany.resultMoved {"count":500,"company":"Group"}')).toBeTruthy();
    // It does not go on with the next object.
    expect(client.moveToCompany).toHaveBeenCalledTimes(2);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('says so too where nothing had moved', async () => {
    const { save } = rig({ query: vi.fn(async () => { throw new Error('offline'); }) });
    void save([kind('department')]);
    fireEvent.click(await asked());
    expect(await screen.findByText('console.moveCompany.resultStopped {"message":"offline"}')).toBeTruthy();
    expect(screen.getByText('console.moveCompany.resultMoved {"count":0,"company":"Group"}')).toBeTruthy();
  });
});

describe('when the change cannot be read', () => {
  it('says so, and the person may still save', async () => {
    const { save } = rig({ previewUnitCompanyChange: vi.fn(async () => { throw new Error('offline'); }) });
    const { outcome } = save([kind('department')]);
    const button = await asked();
    expect(screen.getByRole('alert').textContent).toContain('offline');
    expect(button.textContent).toBe('console.unitCompany.saveAnyway');
    fireEvent.click(button);
    expect(await outcome).toBe('saved');
  });
});

describe('two saves at once', () => {
  it('are asked about one after the other', async () => {
    const { save } = rig();
    const first = save([kind('department')]);
    const second = save([kind('department', 'c_south')]);
    const cancel = await screen.findByTestId('unit-company-cancel');
    fireEvent.click(screen.getByTestId('unit-company-tick'));
    fireEvent.click(cancel);
    await first.outcome;
    expect(second.sent).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('unit-company-cancel')).not.toBe(cancel));
    // The tick taken away in the first question stands in the second again.
    expect(screen.getByTestId('unit-company-tick').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('unit-company-cancel'));
    expect(await second.outcome).toMatchObject({ code: 'WRITE_CANCELLED' });
  });

  it('are both taken back when the app is left', async () => {
    const { save, view } = rig();
    const first = save([kind('department')]);
    const second = save([kind('department', 'c_south')]);
    await asked();
    await act(async () => { view.unmount(); });
    expect(await first.outcome).toMatchObject({ code: 'WRITE_CANCELLED' });
    expect(await second.outcome).toMatchObject({ code: 'WRITE_CANCELLED' });
  });
});
