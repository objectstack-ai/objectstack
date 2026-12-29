/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42567 — an `action:button` whose action declares a
 * `defaultFromRow` param hands the param prompt the record in scope.
 *
 * The console's prompt seeds a `defaultFromRow` param from the dispatch's
 * `params._rowRecord` and from nothing else. The block attaches that stash for
 * two named readers only (`withRecordStash`): an `undoable` update's Undo
 * baseline (objectui#11168 ruling B, pinned in
 * `action-button-undoable-11168.test.tsx`) and, here, the prompt of an action
 * that declares a `defaultFromRow` param. A button whose action declares no
 * such param attaches nothing new, and a button that acts on ANOTHER record
 * gets no stash from the record in scope.
 *
 * Driven through the real `SchemaRenderer`, the real `action:button` and the
 * real `ActionRunner`; the prompt is a spy standing in for the console's
 * `ParamCollectionHandler`, and what is asserted is what that handler is
 * handed. Every "no stash" row has a lit companion that carries one, so a red
 * cannot come from a harness that never carries it.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { ActionDef } from '@object-ui/core';
import type { PublicBlockNodeOf } from '@object-ui/types';
import { ActionProvider, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
// Module scope, per AGENTS.md 测试纪律: the renderer registers on import.
import '../action-button';

/** The record the page or the row carries. */
const RECORD = { id: 'org_1', name: 'Acme Holdings' };

/** A rename-style input list: one text param defaulted from the record's own value. */
const ROW_DEFAULT_PARAMS = [{ name: 'name', label: 'Organization name', type: 'text', defaultFromRow: true }];
/** The same input list with no `defaultFromRow`. */
const PLAIN_PARAMS = [{ name: 'name', label: 'Organization name', type: 'text' }];

type Props = NonNullable<PublicBlockNodeOf<'action:button'>['properties']>;

/** One `action:button` node, its props in the `properties` bag as the spec places them. */
const button = (extra: Partial<Props> = {}): PublicBlockNodeOf<'action:button'> => ({
  type: 'action:button',
  properties: {
    name: 'rename_organization',
    label: 'Rename',
    actionType: 'script',
    params: ROW_DEFAULT_PARAMS as Props['params'],
    ...extra,
  },
});

/** The prompt: records what it is handed, then cancels. */
let prompt: Mock<(params: unknown[], action?: ActionDef) => Promise<null>>;

beforeEach(() => {
  prompt = vi.fn(async () => null);
});

afterEach(() => cleanup());

function Runner({ children }: { children: React.ReactNode }) {
  return (
    <ActionProvider handlers={{ script: async () => ({ success: true }) }} onParamCollection={prompt as never}>
      {children}
    </ActionProvider>
  );
}

type SchemaNodeInput = React.ComponentProps<typeof SchemaRenderer>['schema'];

/** On a record page: the record comes from `RecordContext`, and the node gets no `data`. */
const onRecordPage = (node: SchemaNodeInput, record: Record<string, unknown> = RECORD) =>
  render(
    <Runner>
      <RecordContextProvider objectName="sys_organization" recordId={String(record.id)} data={record}>
        <SchemaRenderer schema={node} />
      </RecordContextProvider>
    </Runner>,
  );

/** On a row: the host binds the row through `data`. */
const onRow = (node: SchemaNodeInput, row: Record<string, unknown>) =>
  render(
    <Runner>
      <SchemaRenderer schema={node} data={row} />
    </Runner>,
  );

/** With no record anywhere. */
const standalone = (node: SchemaNodeInput) =>
  render(
    <Runner>
      <SchemaRenderer schema={node} />
    </Runner>,
  );

/** Click the button and wait for the prompt to open. */
async function press() {
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
  await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
}

/** The params the prompt was handed (the input list) and the dispatch's stash. */
const handedParams = () => prompt.mock.calls.at(-1)?.[0];
const handedStash = () => {
  const values = prompt.mock.calls.at(-1)?.[1]?.params;
  return values && !Array.isArray(values) ? (values as Record<string, unknown>)._rowRecord : undefined;
};

/** Unmount and forget the last press, for a lit companion in the same test. */
function reset() {
  cleanup();
  prompt.mockClear();
}

describe('action:button `defaultFromRow` — the prompt is handed the record in scope (objectstack#42567)', () => {
  it('on a record page, from the page record', async () => {
    onRecordPage(button());
    await press();
    expect(handedParams()).toEqual([expect.objectContaining({ name: 'name', defaultFromRow: true })]);
    expect(handedStash()).toEqual(RECORD);
  });

  it('on a row the host binds, from the row', async () => {
    onRow(button(), { id: 'org_9', name: 'Row Org' });
    await press();
    expect(handedStash()).toEqual({ id: 'org_9', name: 'Row Org' });
  });
});

describe('action:button `defaultFromRow` — nothing is attached beyond the two named readers', () => {
  it('an action with no `defaultFromRow` param (and no `undoable` update) is handed no record', async () => {
    onRecordPage(button({ params: PLAIN_PARAMS as Props['params'] }));
    await press();
    expect(handedParams()).toEqual([expect.objectContaining({ name: 'name' })]);
    expect(handedStash()).toBeUndefined();
    reset();
    // Lit: the same node with the param defaulted from the row.
    onRecordPage(button());
    await press();
    expect(handedStash()).toEqual(RECORD);
  });

  it('a button that acts on ANOTHER record is handed no record from the one in scope', async () => {
    onRecordPage(button({ params: ROW_DEFAULT_PARAMS as Props['params'], recordIdField: 'parent_id' }), {
      ...RECORD,
      parent_id: 'org_parent',
    });
    await press();
    expect(handedStash()).toBeUndefined();
    reset();
    // Lit: the same record, the default id field — the action acts on it.
    onRecordPage(button(), { ...RECORD, parent_id: 'org_parent' });
    await press();
    expect(handedStash()).toEqual({ ...RECORD, parent_id: 'org_parent' });
  });

  it('a standalone button opens the same prompt with no record and no error', async () => {
    standalone(button());
    await press();
    expect(handedParams()).toHaveLength(1);
    expect(handedStash()).toBeUndefined();
  });
});
