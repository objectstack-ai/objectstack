/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The history of a record moved to another company names both companies
 * (objectstack#44086).
 *
 * The server's entry holds the two ids and its text names neither, because the
 * texts are searched. So the history reads the names as the person who looks,
 * and a company they may not read is said to be one, never drawn as an id.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import type { FeedItem } from '@object-ui/types';
import { FieldHistoryCard } from '../FieldHistory';
import { RecordActivityTimeline } from '../RecordActivityTimeline';
import { activityRowToFeedItem, type SysActivityRow } from '../renderers/recordActivityFeed';

afterEach(cleanup);

const COLUMN = 'owning_company_id';
const SCHEMA = { name: 'project', fields: { [COLUMN]: { type: 'lookup', label: 'Company', reference: 'sys_business_unit' } } };
const move = (id: string, from: string | null, to: string): SysActivityRow => ({
  id, type: 'updated', summary: 'Updated Project "Audit": Company', timestamp: `2026-12-27T0${id}:00:00.000Z`, actor_id: null, actor_name: `Person ${id}`,
  changed_fields: [COLUMN],
  metadata: JSON.stringify({ old: { [COLUMN]: from }, new: { [COLUMN]: to }, summary_message: { key: 'activityUpdatedFields' } }),
});

/** A source that serves `rows` of activity, and the names of the units this person may read. */
function source(rows: SysActivityRow[], units: Record<string, string> | Error) {
  return {
    find: vi.fn(async (object: string, params: { $filter?: { id?: { $in: string[] } } }) => {
      if (object !== 'sys_business_unit') return { data: rows };
      if (units instanceof Error) throw units;
      return { data: (params.$filter?.id?.$in ?? []).filter((id) => units[id]).map((id) => ({ id, name: units[id] })) };
    }),
  };
}

function mountTimeline(rows: SysActivityRow[], from: ReturnType<typeof source>) {
  const items = rows.map((row) => activityRowToFeedItem(row, 'System')).filter((item): item is FeedItem => item !== null);
  return render(
    <RecordContextProvider objectName="project" recordId="p1" data={{ id: 'p1' }} objectSchema={SCHEMA} dataSource={from as never}>
      <RecordActivityTimeline items={items} variant="stream" />
    </RecordContextProvider>,
  );
}
const sides = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-field-change-side]')).map((side) => side.textContent);

describe('a move to another company in the history', () => {
  it('names both companies in the timeline, with one read for all of them', async () => {
    const from = source([], { c_east: 'East', c_south: 'South', c_hk: 'Hong Kong' });
    const { container } = mountTimeline([move('1', 'c_east', 'c_south'), move('2', 'c_south', 'c_hk')], from);
    await waitFor(() => expect(container.textContent).toContain('Hong Kong'));
    expect(container.textContent).toContain('East');
    expect(from.find).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('c_');
  });

  it('says that a company is not shown where the person may not read it, and Empty where there was none', async () => {
    const { container } = mountTimeline([move('1', 'c_secret', 'c_south')], source([], { c_south: 'South' }));
    await waitFor(() => expect(sides(container)).toEqual(['Company not shown', 'South']));
    cleanup();
    const none = mountTimeline([move('1', null, 'c_south')], source([], new Error('403')));
    await waitFor(() => expect(sides(none.container)[1]).toBe('Company not shown'));
    expect(sides(none.container)[0]).not.toBe('Company not shown');
    expect(none.container.textContent).not.toContain('c_south');
  });

  it('asks for no names where nothing was moved', async () => {
    const from = source([], {});
    mountTimeline([{ ...move('1', 'c_east', 'c_south'), metadata: JSON.stringify({ old: { name: 'a' }, new: { name: 'b' } }) }], from);
    await screen.findByText(/Updated Project/);
    expect(from.find).not.toHaveBeenCalled();
  });

  it('lists the moves in the change history of the company field', async () => {
    const from = source([move('2', 'c_south', 'c_east'), move('1', 'c_east', 'c_south')], { c_east: 'East', c_south: 'South' });
    const { container } = render(
      <FieldHistoryCard dataSource={from as never} objectName="project" recordId="p1" field={COLUMN} objectSchema={SCHEMA} />,
    );
    await waitFor(() => expect(sides(container)).toEqual(['South', 'East', 'East', 'South']));
  });
});
