/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chosen entry closes its menu (objectstack#46991): `action:menu`, which is
 * also the `⋯` of a list page's toolbar, and the dropdown form of
 * `action:group`. Kept open, the menu stood behind the window the entry
 * opened and covered the page, which took no press, once that window closed.
 *
 * The entry is unmounted with the menu, so each row also reads what must
 * outlive it: the run, the page's dialogs, and the busy face on the trigger.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import type { ActionDef, ActionResult } from '@object-ui/core';
import { ActionProvider, SchemaRenderer } from '@object-ui/react';
import '../action-menu';
import '../action-group';

const SURFACES = [
  ['action:menu', { type: 'action:menu', label: 'More' }],
  ['action:group dropdown', { type: 'action:group', display: 'dropdown', label: 'More' }],
] as const;

type ProviderProps = Omit<React.ComponentProps<typeof ActionProvider>, 'children'>;

const trigger = () => screen.getByRole('button', { name: 'More' }) as HTMLButtonElement;
const isBusy = () => trigger().disabled && trigger().querySelector('.animate-spin') !== null;

async function choose(node: Record<string, unknown>, member: Record<string, unknown>, providerProps: ProviderProps) {
  render(
    <ActionProvider {...providerProps}>
      <SchemaRenderer schema={{ ...node, actions: [{ name: 'run', label: 'Run', type: 'script', ...member }] } as never} />
    </ActionProvider>,
  );
  fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Run' }));
}

const menuClosed = () => waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

afterEach(() => {
  cleanup();
});

describe.each(SURFACES)('%s — a chosen entry closes the menu (objectstack#46991)', (_name, node) => {
  it('closes while the param dialog is open, and the values it collects still run the action', async () => {
    let submit!: (values: Record<string, unknown> | null) => void;
    const paramDialog = vi.fn(() => new Promise<Record<string, unknown> | null>((resolve) => { submit = resolve; }));
    const script = vi.fn(async (_action: ActionDef): Promise<ActionResult> => ({ success: true }));
    await choose(node, { params: [{ name: 'name', label: 'Name', type: 'text' }] }, {
      handlers: { script }, onParamCollection: paramDialog as never,
    });
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    await menuClosed();
    await act(async () => submit({ name: 'ci' }));
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(script.mock.calls[0][0].params).toEqual(expect.objectContaining({ name: 'ci' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes while the confirmation is open, and the answer still runs the action', async () => {
    let answer!: (yes: boolean) => void;
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    const script = vi.fn(async (): Promise<ActionResult> => ({ success: true }));
    await choose(node, { confirmText: 'Run it?' }, { handlers: { script }, onConfirm: confirm });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await menuClosed();
    await act(async () => answer(true));
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
  });

  it('closes on a slow action, whose trigger is busy until it settles, and hands over its result', async () => {
    let settle!: (result: ActionResult) => void;
    const script = vi.fn(() => new Promise<ActionResult>((resolve) => { settle = resolve; }));
    const resultDialog = vi.fn(async () => {});
    await choose(node, { resultDialog: { title: 'Key created', fields: [{ path: 'key' }] } }, {
      handlers: { script }, onResultDialog: resultDialog,
    });
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    await menuClosed();
    expect(isBusy()).toBe(true);
    await act(async () => settle({ success: true, data: { key: 'k' } }));
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(trigger()).toBeEnabled());
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on an action that fails, whose failure is still said and whose trigger comes back', async () => {
    const script = vi.fn(async (): Promise<ActionResult> => ({ success: false, error: 'Refused' }));
    const toast = vi.fn();
    await choose(node, {}, { handlers: { script }, onToast: toast });
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Refused', expect.objectContaining({ type: 'error' })));
    await menuClosed();
    expect(trigger()).toBeEnabled();
  });

  it('gives the focus back to the trigger when a run that opened no window ends', async () => {
    let settle!: (result: ActionResult) => void;
    const script = vi.fn(() => new Promise<ActionResult>((resolve) => { settle = resolve; }));
    await choose(node, {}, { handlers: { script } });
    await menuClosed();
    await waitFor(() => expect(document.body).toHaveFocus());
    expect(isBusy()).toBe(true);
    await act(async () => settle({ success: true }));
    await waitFor(() => expect(trigger()).toHaveFocus());
    expect(script).toHaveBeenCalledTimes(1);
  });

  it('leaves the focus where the reader moved it during the run', async () => {
    let settle!: (result: ActionResult) => void;
    const script = vi.fn(() => new Promise<ActionResult>((resolve) => { settle = resolve; }));
    await choose(node, {}, { handlers: { script } });
    await menuClosed();
    const elsewhere = document.body.appendChild(document.createElement('input'));
    elsewhere.focus();
    await act(async () => settle({ success: true }));
    await waitFor(() => expect(trigger()).toBeEnabled());
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });
});
