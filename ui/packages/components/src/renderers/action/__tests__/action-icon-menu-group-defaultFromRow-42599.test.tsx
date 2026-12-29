/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42599 — an `action:icon`, an `action:menu` item and an
 * `action:group` item whose action declares a `defaultFromRow` param hand the
 * param prompt the record in scope, as `action:button` does since
 * objectstack#42567 (`action-button-defaultFromRow-42567.test.tsx`).
 *
 * The console's prompt seeds a `defaultFromRow` param from the dispatch's
 * `params._rowRecord` and from nothing else. The four blocks attach that stash
 * by one rule (`./record-stash`'s `withRecordStash`): these three attach it
 * for the prompt only (leg 2; the Undo-baseline leg is `action:button`'s
 * alone), an action that declares no such param is handed nothing new, and an
 * action that acts on ANOTHER record gets no stash from the record in scope.
 *
 * Driven through the real `SchemaRenderer`, the real blocks and the real
 * `ActionRunner`; the prompt is a spy standing in for the console's
 * `ParamCollectionHandler`, and what is asserted is what that handler is
 * handed. Every "no stash" row has a lit companion that carries one, so a red
 * cannot come from a harness that never carries it.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { ActionDef } from '@object-ui/core';
import { undeclaredNode } from '@object-ui/test-support';
import { ActionProvider, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
// Module scope, per AGENTS.md 测试纪律: the renderers register on import.
import '../action-icon';
import '../action-menu';
import '../action-group';

/** The record the page or the row carries. */
const RECORD = { id: 'org_1', name: 'Acme Holdings' };

/** A rename-style input list: one text param defaulted from the record's own value. */
const ROW_DEFAULT_PARAMS = [{ name: 'name', label: 'Organization name', type: 'text', defaultFromRow: true }];
/** The same input list with no `defaultFromRow`. */
const PLAIN_PARAMS = [{ name: 'name', label: 'Organization name', type: 'text' }];

/** The action, as an icon node's props or a menu/group member. */
const rename = (extra: Record<string, unknown> = {}) => ({
  name: 'rename_organization',
  label: 'Rename',
  params: ROW_DEFAULT_PARAMS,
  ...extra,
});

/** The overflow trigger's accessible name, with no i18n bundle loaded. */
const MORE = 'More actions';

type Site = {
  /** The node that places the action. */
  node: (extra?: Record<string, unknown>) => Record<string, unknown>;
  /** Press the action once the node is mounted. */
  press: () => Promise<void>;
};

/** Radix opens a dropdown on `pointerdown` and mounts its content in a portal. */
async function pickFromMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  await screen.findByRole('menu');
  fireEvent.click(await screen.findByRole('menuitem', { name: /Rename/ }));
}

const SITES: Record<string, Site> = {
  'action:icon': {
    node: (extra) => ({ type: 'action:icon', actionType: 'script', ...rename(extra) }),
    press: async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    },
  },
  'action:menu item': {
    node: (extra) => ({ type: 'action:menu', actions: [{ type: 'script', ...rename(extra) }] }),
    press: () => pickFromMenu(screen.getByRole('button', { name: MORE })),
  },
  'action:group item (inline)': {
    node: (extra) => ({ type: 'action:group', display: 'inline', actions: [{ type: 'script', ...rename(extra) }] }),
    press: async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    },
  },
  'action:group item (dropdown)': {
    node: (extra) => ({
      type: 'action:group',
      display: 'dropdown',
      label: 'Manage',
      actions: [{ type: 'script', ...rename(extra) }],
    }),
    press: () => pickFromMenu(screen.getByRole('button', { name: /Manage/ })),
  },
};

/** The prompt: records what it is handed, then cancels. */
let prompt: Mock<(params: unknown[], action?: ActionDef) => Promise<null>>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  prompt = vi.fn(async () => null);
  // Radix warns about a missing dialog description in happy-dom; not the subject.
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  cleanup();
});

function Runner({ children }: { children: React.ReactNode }) {
  return (
    <ActionProvider handlers={{ script: async () => ({ success: true }) }} onParamCollection={prompt as never}>
      {children}
    </ActionProvider>
  );
}

/** On a record page: the record comes from `RecordContext`, and the node gets no `data`. */
const onRecordPage = (node: Record<string, unknown>, record: Record<string, unknown> = RECORD) =>
  render(
    <Runner>
      <RecordContextProvider objectName="sys_organization" recordId={String(record.id)} data={record}>
        <SchemaRenderer schema={undeclaredNode(node)} />
      </RecordContextProvider>
    </Runner>,
  );

/** On a row: the host binds the row through `data`. */
const onRow = (node: Record<string, unknown>, row: Record<string, unknown>) =>
  render(
    <Runner>
      <SchemaRenderer schema={undeclaredNode(node)} data={row} />
    </Runner>,
  );

/** With no record anywhere. */
const standalone = (node: Record<string, unknown>) =>
  render(
    <Runner>
      <SchemaRenderer schema={undeclaredNode(node)} />
    </Runner>,
  );

/** Press the action and wait for the prompt to open. */
async function press(site: Site) {
  await site.press();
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

describe.each(Object.entries(SITES))(
  '%s `defaultFromRow` — the prompt is handed the record in scope (objectstack#42599)',
  (_label, site) => {
    it('on a record page, from the page record', async () => {
      onRecordPage(site.node());
      await press(site);
      expect(handedParams()).toEqual([expect.objectContaining({ name: 'name', defaultFromRow: true })]);
      expect(handedStash()).toEqual(RECORD);
    });

    it('on a row the host binds, from the row', async () => {
      onRow(site.node(), { id: 'org_9', name: 'Row Org' });
      await press(site);
      expect(handedStash()).toEqual({ id: 'org_9', name: 'Row Org' });
    });
  },
);

describe.each(Object.entries(SITES))(
  '%s `defaultFromRow` — nothing is attached beyond the named reader',
  (_label, site) => {
    it('an action with no `defaultFromRow` param is handed no record', async () => {
      onRecordPage(site.node({ params: PLAIN_PARAMS }));
      await press(site);
      expect(handedParams()).toEqual([expect.objectContaining({ name: 'name' })]);
      expect(handedStash()).toBeUndefined();
      reset();
      // Lit: the same node with the param defaulted from the row.
      onRecordPage(site.node());
      await press(site);
      expect(handedStash()).toEqual(RECORD);
    });

    it('an `undoable` update with no `defaultFromRow` param is handed no record (leg 1 is `action:button`\'s alone)', async () => {
      onRecordPage(site.node({ params: PLAIN_PARAMS, undoable: true, operation: 'update' }));
      await press(site);
      expect(handedStash()).toBeUndefined();
    });

    it('an action that acts on ANOTHER record is handed no record from the one in scope', async () => {
      const record = { ...RECORD, parent_id: 'org_parent' };
      onRecordPage(site.node({ recordIdField: 'parent_id' }), record);
      await press(site);
      expect(handedStash()).toBeUndefined();
      reset();
      // Lit: the same record, the default id field — the action acts on it.
      onRecordPage(site.node(), record);
      await press(site);
      expect(handedStash()).toEqual(record);
    });

    it('with no record in scope the same prompt opens with no record and no error', async () => {
      standalone(site.node());
      await press(site);
      expect(handedParams()).toHaveLength(1);
      expect(handedStash()).toBeUndefined();
    });
  },
);
