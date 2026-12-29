/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list deep link follows the page-address rule (objectstack#40228): an
 * address opens a dialog or a confirmation, never runs an action directly.
 *
 * The probe composes what the object list's header composes
 * (`useObjectViewHeaderToolbar`: `useOfferedNavRunAction`, then `autoTrigger`
 * on the named action) and hands it to the REAL `action:bar`, so the verdict
 * is the one the renderer reaches on the payload it would execute.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import React from 'react';
// Side-effect import: registers `action:bar` / `action:button` / `action:menu`.
import '@object-ui/components';
import { toast } from 'sonner';
import { ActionProvider, PredicateScopeProvider, SchemaRenderer } from '@object-ui/react';
import { actionRendersAt } from '@object-ui/types';
import type { ActionBarSchema } from '@object-ui/types';
import { NAV_RUN_ACTION_PARAM } from '@object-ui/layout';
import type { ActionContext, ActionDef, ActionResult, ParamCollectionHandler } from '@object-ui/core';
import { useOfferedNavRunAction } from '../useNavRunAction';

const ROUTE = '/apps/crm/account';

/** A list action that asks nothing first: no params, no confirmText. */
const SYNC = { name: 'sync_now', label: 'Sync now', type: 'api', locations: ['list'] };

function land(name: string | null): void {
  window.history.replaceState({}, '', name === null ? ROUTE : `${ROUTE}?${NAV_RUN_ACTION_PARAM}=${name}`);
}

function Toolbar({ actions }: { actions: any[] }) {
  const armed = useOfferedNavRunAction(actions, (a: any) => actionRendersAt(a, 'list'), true);
  const composed = armed === null ? actions : actions.map((a) => (a?.name === armed ? { ...a, autoTrigger: true } : a));
  const bar: ActionBarSchema = { type: 'action:bar', location: 'list', actions: composed };
  return <SchemaRenderer schema={bar} />;
}

let run: Mock<(action: ActionDef, ctx: ActionContext) => Promise<ActionResult>>;
let onConfirm: Mock<(message: string) => Promise<boolean>>;
let onParamCollection: Mock<ParamCollectionHandler>;

function mount(actions: any[]) {
  return render(
    <PredicateScopeProvider scope={{}}>
      <ActionProvider handlers={{ api: run }} onConfirm={onConfirm} onParamCollection={onParamCollection}>
        <Toolbar actions={actions} />
      </ActionProvider>
    </PredicateScopeProvider>,
  );
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  land(null);
  run = vi.fn(async () => ({ success: true }));
  onConfirm = vi.fn(async () => true);
  onParamCollection = vi.fn(async () => null);
  vi.spyOn(toast, 'warning').mockImplementation(() => 'id' as any);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  land(null);
});

describe('the list deep link opens a dialog or a confirmation, never runs an action directly', () => {
  it('an action with no params and no confirmText is not run, and nothing opens', async () => {
    land(SYNC.name);
    mount([SYNC]);
    await flush();
    await flush();
    expect(run).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onParamCollection).not.toHaveBeenCalled();
  });

  it('an action with confirmText opens the confirmation and is not executed until confirmed', async () => {
    let answer: (yes: boolean) => void = () => {};
    onConfirm.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    land(SYNC.name);
    mount([{ ...SYNC, confirmText: 'Sync everything now?' }]);

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0]).toBe('Sync everything now?');
    await flush();
    expect(run).not.toHaveBeenCalled();

    answer(true);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect((run.mock.calls[0][0] as ActionDef).name).toBe(SYNC.name);
  });

  it('an action with params opens the param dialog', async () => {
    land(SYNC.name);
    mount([{ ...SYNC, params: [{ name: 'scope', type: 'text', label: 'Scope' }] }]);
    await waitFor(() => expect(onParamCollection).toHaveBeenCalledTimes(1));
    await flush();
    // The dialog was dismissed: nothing ran.
    expect(run).not.toHaveBeenCalled();
  });

  it('a disabled action opens nothing', async () => {
    land(SYNC.name);
    mount([{ ...SYNC, confirmText: 'Sync everything now?', disabled: true }]);
    await flush();
    await flush();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('a hidden action opens nothing', async () => {
    land(SYNC.name);
    mount([{ ...SYNC, confirmText: 'Sync everything now?', visible: '1 == 2' }]);
    await flush();
    await flush();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('a name no action on the list carries opens nothing', async () => {
    land('no_such_action');
    mount([{ ...SYNC, confirmText: 'Sync everything now?' }]);
    await flush();
    await flush();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
