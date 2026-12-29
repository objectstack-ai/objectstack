/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42493 — `record:quick_actions` hands the runner the record it is
 * bound to under `params._rowRecord`, the shape `DeclaredActionsBar`,
 * `page:header` and the grid's row actions already dispatch.
 *
 * The console's param prompt seeds a `defaultFromRow` param from that stash
 * and from nothing else, so without it the same action opened empty here and
 * prefilled from the toolbar. The end-to-end leg (real console runtime and
 * dialog, both dispatch sites) is
 * `useConsoleActionRuntime.quickActionsRowDefault-42493.test.tsx` in
 * `@object-ui/app-shell`; this suite pins the dispatch the bar hands over.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { RecordContextProvider, ActionProvider } from '@object-ui/react';
import { RecordQuickActionsRenderer } from '../record-quick-actions';
import { recordActionDispatch } from '../recordActionDispatch';

const RECORD = { id: 'org_1', name: 'Acme Holdings' };
const PARAMS = [{ name: 'name', label: 'Organization name', type: 'text', defaultFromRow: true }];
const RENAME = {
  name: 'rename_organization',
  label: 'Rename',
  type: 'script',
  target: '"ok"',
  locations: ['record_page'],
  params: PARAMS,
};

function mount(onParamCollection: (...args: any[]) => Promise<Record<string, unknown> | null>) {
  return render(
    <RecordContextProvider objectName="sys_organization" recordId={RECORD.id} data={RECORD}>
      <ActionProvider onParamCollection={onParamCollection as any}>
        <RecordQuickActionsRenderer schema={{ actions: [RENAME] } as any} />
      </ActionProvider>
    </RecordContextProvider>,
  );
}

describe('record:quick_actions — the bound record rides the dispatch (objectstack#42493)', () => {
  it('the param prompt receives the declared params and the record under params._rowRecord', async () => {
    const onParamCollection = vi.fn().mockResolvedValue(null);
    mount(onParamCollection);

    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(onParamCollection).toHaveBeenCalledOnce());
    const [params, action] = onParamCollection.mock.calls[0];
    expect(params.map((p: { name: string }) => p.name)).toEqual(['name']);
    expect(action.params._rowRecord).toEqual(RECORD);
  });

  it('a second click opens the prompt again with the record, not the first run\'s values', async () => {
    const onParamCollection = vi.fn().mockResolvedValue({ name: 'Renamed' });
    mount(onParamCollection);
    const button = screen.getByRole('button', { name: 'Rename' });

    fireEvent.click(button);
    await waitFor(() => expect(onParamCollection).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);

    await waitFor(() => expect(onParamCollection).toHaveBeenCalledTimes(2));
    expect(onParamCollection.mock.calls[1][1].params._rowRecord).toEqual(RECORD);
  });
});

describe('recordActionDispatch', () => {
  it('moves a params ARRAY to actionParams and leaves the def it was given untouched', () => {
    const def = { ...RENAME } as any;
    const out = recordActionDispatch(def, RECORD) as any;
    expect(out.actionParams).toBe(PARAMS);
    expect(out.params).toEqual({ _rowRecord: RECORD });
    expect(def.params).toBe(PARAMS);
    expect(out).not.toBe(def);
  });

  it('keeps static param values beside the stash', () => {
    const out = recordActionDispatch({ name: 'a', type: 'api', params: { status: 'done' } } as any, RECORD) as any;
    expect(out.params).toEqual({ status: 'done', _rowRecord: RECORD });
  });

  it('with no record, dispatches a fresh copy of the def as it was', () => {
    const def = { name: 'a', type: 'script', params: PARAMS } as any;
    const out = recordActionDispatch(def, undefined);
    expect(out).toEqual(def);
    expect(out).not.toBe(def);
  });
});
