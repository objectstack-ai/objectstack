/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An action's busy face ends when its request has answered, not when the
 * person closes the result dialog the answer opened.
 *
 * Setup › API keys › Create key is the shape: a `resultDialog` action shows
 * the one-time key in a dialog the person must acknowledge. The runner awaits
 * that acknowledgement inside `execute` (so `refreshAfter`, the chain and
 * `onSuccess` wait for the dialog to close), and the surfaces below held their
 * loading state across the whole `execute` — so the button kept spinning,
 * disabled, behind the dialog for as long as it was open.
 *
 * Each surface row holds the result dialog open (its handler's promise is
 * left pending), proves the dialog is open with the answer in it (the
 * positive control: the run reached the reveal), and then reads the
 * surface's face: not disabled, no spinner. Acknowledging afterwards still
 * settles the run, and the control row shows an action with no result dialog
 * still reads busy while its request is pending: the face ends at the
 * answer, not at the click.
 *
 * `action:menu` is fired by opening its dropdown on `pointerdown` and clicking
 * the item, as `action-objectName-onClick-4202.test.tsx` does; its busy face is
 * the trigger's.
 *
 * With the face no longer busy, nothing on the face stops a second press, so
 * each surface keeps its own in-flight guard for the whole run. The re-entry
 * rows press again while the run is still in flight and read that nothing was
 * dispatched a second time; once the run has settled, a press dispatches again
 * (the guard is released, not stuck).
 *
 * Its PARAM dialog (name, expiry) is the other side of the same request: it
 * opens before anything is sent, and the runner awaits it inside `execute`
 * too. The face is off while that dialog waits on the person, comes on when
 * the collected values go out, and ends at the answer as above; a cancelled
 * dialog leaves it idle (see the last `describe`s).
 *
 * An `action:group` member builds its own def, so it draws the same face in
 * both display modes: its own button inline, the group's trigger in a
 * dropdown (the closing `describe`).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionDef, ActionResult, ParamCollectionHandler, ResultDialogHandler } from '@object-ui/core';
import { ActionProvider } from '@object-ui/react';
// Module-scope side-effect imports: these renderers register themselves with
// the ComponentRegistry (AGENTS.md §测试纪律).
import '../action-button';
import '../action-icon';
import '../action-menu';
import '../action-group';

const LABEL = 'Create key';
const KEY = 'osk_one_time_value';

type Surface = 'action:button' | 'action:icon' | 'action:menu';
const SURFACES: Surface[] = ['action:button', 'action:icon', 'action:menu'];

const declaration = (extra: Record<string, unknown> = {}) => ({
  name: 'create_api_key',
  label: LABEL,
  icon: 'key',
  type: 'script',
  ...extra,
});

/** The standalone node shape for the leaf surfaces: execution type in `actionType`. */
const asNode = (component: string, decl: Record<string, unknown>) => {
  const { type, ...rest } = decl;
  return { ...rest, type: component, actionType: type };
};

function surface(type: string, schema: Record<string, unknown>) {
  const C = ComponentRegistry.get(type);
  if (!C) throw new Error(`${type} is not registered`);
  return <C schema={schema as never} />;
}

type ProviderProps = Omit<React.ComponentProps<typeof ActionProvider>, 'children'>;

/** Mount one surface carrying `decl`, fire it, and answer the element that draws its busy face. */
async function mountAndFire(kind: Surface, decl: Record<string, unknown>, providerProps: ProviderProps) {
  const node = kind === 'action:menu'
    ? surface(kind, { type: 'action:menu', actions: [decl] })
    : surface(kind, asNode(kind, decl));
  render(<ActionProvider {...providerProps}>{node}</ActionProvider>);

  if (kind !== 'action:menu') {
    const button = screen.getByRole('button', { name: LABEL });
    fireEvent.click(button);
    return button;
  }
  const trigger = screen.getByRole('button', { name: /more actions/i });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitem', { name: LABEL }));
  return trigger;
}

/** Press the surface again: the button, or the menu member (the dropdown stays open, `onSelect` prevents its close). */
async function pressAgain(kind: Surface) {
  if (kind !== 'action:menu') {
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    return;
  }
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitem', { name: LABEL }));
}

const isBusy = (face: HTMLElement) =>
  (face as HTMLButtonElement).disabled || face.querySelector('.animate-spin') !== null;

let acknowledge: () => void;
let resultDialog: ReturnType<typeof vi.fn<ResultDialogHandler>>;
let script: ReturnType<typeof vi.fn<(action: ActionDef) => Promise<ActionResult>>>;

beforeEach(() => {
  resultDialog = vi.fn<ResultDialogHandler>(
    () => new Promise<void>((resolve) => { acknowledge = resolve; }),
  );
  script = vi.fn(async () => ({ success: true, data: { key: KEY } }));
});

describe('the busy face ends when the request answers, not when its result dialog is acknowledged', () => {
  const providerProps = (): ProviderProps => ({
    handlers: { script },
    onResultDialog: resultDialog,
    onToast: vi.fn(),
  });

  it.each(SURFACES)('%s — not busy while the result dialog is open', async (kind) => {
    const face = await mountAndFire(
      kind,
      declaration({ resultDialog: { title: 'Key created', fields: [{ path: 'key' }] } }),
      providerProps(),
    );

    // Positive control: the request answered and the dialog holds the answer.
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    expect(script).toHaveBeenCalledTimes(1);
    expect(resultDialog.mock.calls[0][1]).toEqual({ key: KEY });

    await waitFor(() => expect(isBusy(face), `${kind} still busy behind the open result dialog`).toBe(false));

    await act(async () => { acknowledge(); });
    expect(isBusy(face)).toBe(false);
  });

  it.each(SURFACES)('%s — control: busy while a request with no result dialog is pending', async (kind) => {
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));

    const face = await mountAndFire(kind, declaration(), providerProps());

    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(isBusy(face), `${kind} not busy while its request is pending`).toBe(true);

    await act(async () => { answer({ success: true }); });
    await waitFor(() => expect(isBusy(face)).toBe(false));
    expect(resultDialog).not.toHaveBeenCalled();
  });

  it.each(SURFACES)('%s — a second press while the run is in flight does not dispatch again', async (kind) => {
    const face = await mountAndFire(
      kind,
      declaration({ resultDialog: { title: 'Key created', fields: [{ path: 'key' }] } }),
      providerProps(),
    );

    // The run is in flight: the request answered, the result dialog is open
    // (its handler's promise is pending, so the runner's post-dialog tail and
    // the settle of `execute` are still ahead), and the face is not busy.
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isBusy(face)).toBe(false));

    await pressAgain(kind);
    await act(async () => {});
    expect(script, `${kind} dispatched again while its run was in flight`).toHaveBeenCalledTimes(1);
    expect(resultDialog).toHaveBeenCalledTimes(1);

    // Released, not stuck: once acknowledged and settled, a press runs again.
    await act(async () => { acknowledge(); });
    await pressAgain(kind);
    await waitFor(() => expect(script).toHaveBeenCalledTimes(2));
  });
});

describe('action:menu — the press guard does not reach the auto-trigger path', () => {
  it('two flagged members each run once while the other is in flight, and a press is still guarded', async () => {
    // Each auto-trigger goes through the same `handleExecute` a press does, and
    // its once-guard is per action. A menu-wide guard on that path would let
    // only the first flagged member run; the guard is for presses only.
    const acks: Array<() => void> = [];
    resultDialog.mockImplementation(() => new Promise<void>((resolve) => { acks.push(resolve); }));
    const flagged = (name: string, label: string) => declaration({
      name,
      label,
      confirmText: 'Proceed?',
      autoTrigger: true,
      resultDialog: { title: 'Key created', fields: [{ path: 'key' }] },
    });
    render(
      <ActionProvider handlers={{ script }} onResultDialog={resultDialog} onConfirm={async () => true} onToast={vi.fn()}>
        {surface('action:menu', {
          type: 'action:menu',
          actions: [flagged('first_key', 'First key'), flagged('second_key', 'Second key'), declaration()],
        })}
      </ActionProvider>,
    );

    // Both auto runs are in flight at once: each result dialog is open and unacknowledged.
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(2));
    expect(script.mock.calls.map((c) => c[0].name).sort()).toEqual(['first_key', 'second_key']);

    // Positive control for the guard: a press dispatches, a second press
    // while that run is in flight does not.
    fireEvent.pointerDown(screen.getByRole('button', { name: /more actions/i }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const menu = await screen.findByRole('menu');
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: LABEL }));
    await waitFor(() => expect(script).toHaveBeenCalledTimes(3));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: LABEL }));
    await act(async () => {});
    expect(script, 'a second press dispatched while the first was in flight').toHaveBeenCalledTimes(3);

    // Released once every run has settled: a press dispatches again.
    script.mockImplementation(async () => ({ success: true }));
    await act(async () => { answer({ success: true }); acks.forEach((a) => a()); });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: LABEL }));
    await waitFor(() => expect(script).toHaveBeenCalledTimes(4));
  });
});

describe('the busy face is off while the param dialog is open, and on once the values go out', () => {
  const PARAMS = [{ name: 'name', label: 'Name', type: 'text', required: true }];
  const withParams = (extra: Record<string, unknown> = {}) => declaration({ params: PARAMS, ...extra });

  let close: (values: Record<string, unknown> | null) => void;
  let paramDialog: ReturnType<typeof vi.fn<ParamCollectionHandler>>;

  beforeEach(() => {
    paramDialog = vi.fn<ParamCollectionHandler>(
      () => new Promise<Record<string, any> | null>((resolve) => { close = resolve; }),
    );
  });

  const providerProps = (): ProviderProps => ({
    handlers: { script },
    onParamCollection: paramDialog,
    onResultDialog: resultDialog,
    onToast: vi.fn(),
  });

  it.each(SURFACES)('%s — not busy while the param dialog is open', async (kind) => {
    const face = await mountAndFire(kind, withParams(), providerProps());

    // Positive control: the run reached the param dialog, and nothing is sent yet.
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    expect(script).not.toHaveBeenCalled();

    await waitFor(() => expect(isBusy(face), `${kind} busy behind the open param dialog`).toBe(false));

    await act(async () => { close(null); });
  });

  it.each(SURFACES)('%s — busy once the collected values go out, and not behind the result dialog the answer opens', async (kind) => {
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));
    const face = await mountAndFire(
      kind,
      withParams({ resultDialog: { title: 'Key created', fields: [{ path: 'key' }] } }),
      providerProps(),
    );
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    await act(async () => { close({ name: 'ci' }); });
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(script.mock.calls[0][0].params).toEqual(expect.objectContaining({ name: 'ci' }));
    expect(isBusy(face), `${kind} not busy while the collected values are in flight`).toBe(true);

    await act(async () => { answer({ success: true, data: { key: KEY } }); });
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isBusy(face), `${kind} still busy behind the open result dialog`).toBe(false));
    await act(async () => { acknowledge(); });
    expect(isBusy(face)).toBe(false);
  });

  it.each(SURFACES)('%s — a cancelled param dialog leaves the face idle', async (kind) => {
    const face = await mountAndFire(kind, withParams(), providerProps());
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    await act(async () => { close(null); });
    expect(script).not.toHaveBeenCalled();
    expect(isBusy(face)).toBe(false);
  });

  it.each(SURFACES)('%s — session run: busy while its request is pending, off again when a refusal hands the dialog back', async (kind) => {
    // The handler-driven session (objectui#13161): the dialog sends the values
    // through `run` and stays open to show a refusal beside them.
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));
    let send!: (values: Record<string, any>) => Promise<ActionResult>;
    paramDialog.mockImplementation((_params, _action, _interpolate, run) => {
      send = run!;
      return new Promise<Record<string, any> | null>((resolve) => { close = resolve; });
    });
    const face = await mountAndFire(kind, withParams(), providerProps());
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isBusy(face)).toBe(false));

    let attempt!: Promise<ActionResult>;
    await act(async () => { attempt = send({ name: 'taken' }); });
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(isBusy(face), `${kind} not busy while the session's request is pending`).toBe(true);

    await act(async () => { answer({ success: false, error: 'Name already in use' }); });
    await expect(attempt).resolves.toMatchObject({ success: false });
    await waitFor(() => expect(isBusy(face), `${kind} busy behind the param dialog a refusal handed back`).toBe(false));

    await act(async () => { close(null); });
    expect(isBusy(face)).toBe(false);
  });

  it.each(SURFACES)('%s — a second press while the param dialog is open does not dispatch again', async (kind) => {
    const face = await mountAndFire(kind, withParams(), providerProps());
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    await pressAgain(kind);
    await act(async () => {});
    expect(paramDialog, `${kind} opened a second param dialog while the first was open`).toHaveBeenCalledTimes(1);

    // Released once the dialog is cancelled: a press opens it again.
    await act(async () => { close(null); });
    expect(isBusy(face)).toBe(false);
    await pressAgain(kind);
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(2));
    await act(async () => { close(null); });
  });
});

describe('action:group — a member\'s face is drawn only while its request is out', () => {
  type Mode = 'inline' | 'dropdown';
  const MODES: Mode[] = ['inline', 'dropdown'];
  const PARAMS = [{ name: 'name', label: 'Name', type: 'text', required: true }];
  const RESULT = { resultDialog: { title: 'Key created', fields: [{ path: 'key' }] } };

  let close: (values: Record<string, unknown> | null) => void;
  let paramDialog: ReturnType<typeof vi.fn<ParamCollectionHandler>>;
  beforeEach(() => {
    paramDialog = vi.fn<ParamCollectionHandler>(
      () => new Promise<Record<string, any> | null>((resolve) => { close = resolve; }),
    );
  });

  /** Mount a group of one member and press it; answer the element that draws its face. */
  async function pressMember(mode: Mode, decl: Record<string, unknown>, mount = true) {
    if (mount) {
      render(
        <ActionProvider handlers={{ script }} onParamCollection={paramDialog} onResultDialog={resultDialog} onToast={vi.fn()}>
          {surface('action:group', { type: 'action:group', display: mode, actions: [decl] })}
        </ActionProvider>,
      );
    }
    if (mode === 'inline') {
      const button = screen.getByRole('button', { name: LABEL });
      fireEvent.click(button);
      return button;
    }
    // The menu stays open after a press (`onSelect` prevents its close), and
    // while it is open the trigger is hidden from the accessibility tree.
    const open = screen.queryByRole('menu');
    const trigger = open ? null : screen.getByRole('button', { name: /actions/i });
    if (trigger) fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(within(open ?? await screen.findByRole('menu')).getByRole('menuitem', { name: LABEL }));
    return trigger as HTMLElement;
  }

  it.each(MODES)('%s — not busy while the result dialog is open', async (mode) => {
    const face = await pressMember(mode, declaration(RESULT));
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    expect(resultDialog.mock.calls[0][1]).toEqual({ key: KEY });
    await waitFor(() => expect(isBusy(face), `${mode} member still busy behind the open result dialog`).toBe(false));
    await act(async () => { acknowledge(); });
    expect(isBusy(face)).toBe(false);
  });

  it.each(MODES)('%s — not busy while the param dialog is open', async (mode) => {
    const face = await pressMember(mode, declaration({ params: PARAMS }));
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    expect(script).not.toHaveBeenCalled();
    await waitFor(() => expect(isBusy(face), `${mode} member busy behind the open param dialog`).toBe(false));
    await act(async () => { close(null); });
  });

  it.each(MODES)('%s — busy once the collected values go out, and not behind the result dialog the answer opens', async (mode) => {
    let answer!: (result: ActionResult) => void;
    script.mockImplementation(() => new Promise<ActionResult>((resolve) => { answer = resolve; }));
    const face = await pressMember(mode, declaration({ params: PARAMS, ...RESULT }));
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    await act(async () => { close({ name: 'ci' }); });
    await waitFor(() => expect(script).toHaveBeenCalledTimes(1));
    expect(script.mock.calls[0][0].params).toEqual(expect.objectContaining({ name: 'ci' }));
    expect(isBusy(face), `${mode} member not busy while the collected values are in flight`).toBe(true);

    await act(async () => { answer({ success: true, data: { key: KEY } }); });
    await waitFor(() => expect(resultDialog).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isBusy(face), `${mode} member still busy behind the open result dialog`).toBe(false));
    await act(async () => { acknowledge(); });
    expect(isBusy(face)).toBe(false);
  });

  it.each(MODES)('%s — a cancelled param dialog leaves the face idle', async (mode) => {
    const face = await pressMember(mode, declaration({ params: PARAMS }));
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));
    await act(async () => { close(null); });
    expect(script).not.toHaveBeenCalled();
    expect(isBusy(face)).toBe(false);
  });

  it.each(MODES)('%s — a second press while the param dialog is open does not dispatch again', async (mode) => {
    await pressMember(mode, declaration({ params: PARAMS }));
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(1));

    await pressMember(mode, declaration(), false);
    await act(async () => {});
    expect(paramDialog, `${mode} member opened a second param dialog while the first was open`).toHaveBeenCalledTimes(1);

    // Released once the dialog is cancelled: a press opens it again.
    await act(async () => { close(null); });
    await pressMember(mode, declaration(), false);
    await waitFor(() => expect(paramDialog).toHaveBeenCalledTimes(2));
    await act(async () => { close(null); });
  });
});
