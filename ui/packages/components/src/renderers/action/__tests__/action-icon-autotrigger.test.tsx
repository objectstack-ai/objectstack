/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#10274 — `action:icon` never consumed `autoTrigger`, the #4162
 * signature on a third renderer.
 *
 * `action:bar` renders an inline member with the renderer its `component`
 * names, spreading the whole action onto that renderer's schema — so an action
 * authored `component: 'action:icon'` hands `action:icon` the host-composed
 * `autoTrigger` flag exactly as a default member hands it to `action:button`.
 * `action:button` and `action:menu` run it through the shared
 * `useAutoTriggerOnce` (`auto-trigger.ts`); `action:icon` did not read it at
 * all. A `?runAction=` deep link that `ObjectView` armed and CONSUMED for a
 * `list` action rendered as an icon therefore did nothing: no run, no
 * notice, and no URL left to retry from.
 *
 * The contract the fix routes `action:icon` into is the one `auto-trigger.ts`
 * states: execute once on mount by whichever renderer receives the action,
 * through the renderer's own click path, and refuse (with a notice) when the
 * action's own declared `visible` hides it (objectui#4191).
 *
 * ## Why the first row carries a control
 *
 * The icon member's count is read beside an `action:button` member of the same
 * declaration in the same bar, flagged the same way. A harness that executes
 * nothing at all (an unregistered renderer, a member pushed into the overflow
 * menu, an assertion racing the async `execute`) reads zero on BOTH, so the
 * control separates "the icon ignored the flag" from "nothing ran" in the
 * failure message itself. Both ceilings are pinned high for the same reason as
 * `action-bar-member-type-resolution.test.tsx`: the split reads
 * `mobileMaxVisible` when the environment looks mobile, and an icon member that
 * spilled into the menu would be run by the menu, not by the icon.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock, type MockInstance } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionContext, ActionDef, ActionResult } from '@object-ui/core';
import { ActionProvider, SchemaRenderer } from '@object-ui/react';
import { undeclaredNode } from '@object-ui/test-support';
// Module-scope side-effect imports — `action:bar` resolves its members through
// the ComponentRegistry at render time, and the light `dom` project does not
// load the `@object-ui/components` graph. Module scope, not a `beforeAll`, per
// AGENTS.md §测试纪律.
import '../action-bar';
import '../action-button';
import '../action-icon';
import { toast } from '../../../ui/sonner';
import { resetStaticParamsWarnings } from '../static-params';

type Handler = Mock<(action: ActionDef, ctx: ActionContext) => Promise<ActionResult>>;

/** An authored `action:bar` member, as the tests spell it. */
type Member = Record<string, unknown>;

/** The action the deep link asks for, authored to render as an icon. */
const ICON = {
  name: 'create_icon',
  label: 'Create icon',
  type: 'api',
  // The flag opens, it never runs an action that asks nothing first (see
  // `../auto-trigger`); `tree` answers the confirmation yes by default.
  confirmText: 'Proceed?',
  icon: 'plus',
  component: 'action:icon',
  locations: ['list'],
};

/** The same declaration rendered by the default member renderer — the control. */
const BUTTON = {
  name: 'create_button',
  label: 'Create button',
  type: 'api',
  // The flag opens, it never runs an action that asks nothing first (see
  // `../auto-trigger`); `tree` answers the confirmation yes by default.
  confirmText: 'Proceed?',
  locations: ['list'],
};

/** A declared, evaluable predicate that is false, so the gate really runs. */
const NEVER = '1 == 2';
const ALWAYS = '1 == 1';

let api: Handler;

beforeEach(() => {
  api = vi.fn(async () => ({ success: true }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The names the runner was actually asked to execute. */
const executed = (h: Handler = api) => h.mock.calls.map((c) => (c[0] as ActionDef).name);

/** The dev diagnostics the refusal branch wrote (objectui#4191), and nothing else console.warn saw. */
const refusalDiagnostics = (spy: { mock: { calls: unknown[][] } }): string[] =>
  spy.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('objectui#4191'));

function Bar({ actions }: { actions: Member[] }) {
  const C = ComponentRegistry.get('action:bar');
  if (!C) throw new Error('action:bar is not registered');
  return (
    // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered renderer (stable reference), not a component created during render
    <C
      schema={{ type: 'action:bar', location: 'list', maxVisible: 10, mobileMaxVisible: 10, actions }}
    />
  );
}

function tree(actions: Member[], props: { handler?: Handler; onConfirm?: (message: string) => Promise<boolean> } = {}) {
  return (
    <ActionProvider handlers={{ api: props.handler ?? api }} onToast={vi.fn()} onConfirm={props.onConfirm ?? (async () => true)}>
      <Bar actions={actions} />
    </ActionProvider>
  );
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('action:icon consumes autoTrigger for the action it receives (objectui#10274)', () => {
  it("the card's probe: an inline action:icon member carrying autoTrigger executes, exactly once, beside an action:button control", async () => {
    // Before the fix: `executed()` was `['create_button']` — the control ran,
    // the icon member rendered and ran nothing.
    renderBar([{ ...BUTTON, autoTrigger: true }, { ...ICON, autoTrigger: true }]);

    // It really is the icon renderer: an icon-only control named by its
    // `aria-label`, carrying no text label of its own.
    const icon = screen.getByRole('button', { name: 'Create icon' });
    expect(icon.textContent ?? '').not.toContain('Create icon');

    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    await flush();
    expect(executed().sort()).toEqual(['create_button', 'create_icon']);
  });

  it('an inline icon WITHOUT the flag runs nothing on mount', async () => {
    // The refusal half: "the icon executes what it is given on mount" would
    // pass the row above and fire this one.
    renderBar([BUTTON, ICON]);
    expect(screen.getByRole('button', { name: 'Create icon' })).toBeTruthy();
    await flush();
    expect(api).not.toHaveBeenCalled();
  });

  it('the auto-triggered run and a click hand the runner the same ActionDef', async () => {
    // The hook is handed the icon's own click handler, so a deep-linked run and
    // a click are indistinguishable downstream (confirm, param dialogs, toasts).
    const auto = render(tree([{ ...ICON, autoTrigger: true }]));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    const fromTrigger = api.mock.calls[0][0];
    auto.unmount();

    const clicked: Handler = vi.fn(async () => ({ success: true }));
    render(tree([ICON], { handler: clicked }));
    await flush();
    expect(clicked).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Create icon' }));
    await waitFor(() => expect(clicked).toHaveBeenCalledTimes(1));

    expect(fromTrigger).toEqual(clicked.mock.calls[0][0]);
  });

  it("the auto-triggered run goes through the runner's confirm gate, like a click: declining runs nothing", async () => {
    const onConfirm = vi.fn(async (_message: string) => false);
    render(tree([{ ...ICON, confirmText: 'Really create?', autoTrigger: true }], { onConfirm }));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0]).toBe('Really create?');
    await flush();
    expect(api).not.toHaveBeenCalled();
  });

  it('re-renders with fresh action objects, the flag still set, do not re-fire it', async () => {
    const view = renderBar([{ ...ICON, autoTrigger: true }]);
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));

    // Fresh objects each time, as a host that re-`.map()`s its actions every
    // render produces — and the run itself re-renders the icon (loading state).
    for (let i = 0; i < 3; i++) {
      view.rerender(tree([{ ...ICON, autoTrigger: true }]));
    }
    await flush();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('the flag flipping true LATER still triggers exactly once', async () => {
    const view = renderBar([ICON]);
    await flush();
    expect(api).not.toHaveBeenCalled();

    view.rerender(tree([{ ...ICON, autoTrigger: true }]));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));

    view.rerender(tree([{ ...ICON, autoTrigger: true }]));
    await flush();
    expect(api).toHaveBeenCalledTimes(1);
  });
});

describe("the icon's own declared visible gate outranks the flag (objectui#4191, now on action:icon)", () => {
  it('a hidden icon is NOT run, and the refusal is reported: one notice naming the action, one dev diagnostic', async () => {
    const notice = vi.spyOn(toast, 'warning').mockImplementation(() => 'id');
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});

    renderBar([BUTTON, { ...ICON, visible: NEVER, autoTrigger: true }]);

    // The bar rendered (its ungated member is there) and the icon really was
    // hidden — so "no run" is not "nothing mounted".
    expect(screen.getByRole('button', { name: 'Create button' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create icon' })).toBeNull();

    await waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    expect(String(notice.mock.calls[0][0])).toContain('Create icon');
    expect(refusalDiagnostics(diagnostic)).toHaveLength(1);
    expect(refusalDiagnostics(diagnostic)[0]).toContain('create_icon');
    await flush();
    expect(api).not.toHaveBeenCalled();
  });

  it('refusal does not spend the once-guard: an icon that becomes visible later runs, once', async () => {
    vi.spyOn(toast, 'warning').mockImplementation(() => 'id');
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const view = renderBar([{ ...ICON, visible: NEVER, autoTrigger: true }]);
    await flush();
    expect(api).not.toHaveBeenCalled();

    for (let i = 0; i < 2; i++) {
      view.rerender(tree([{ ...ICON, visible: ALWAYS, autoTrigger: true }]));
    }
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    await flush();
    expect(api).toHaveBeenCalledTimes(1);
  });
});

function renderBar(actions: Member[]) {
  return render(tree(actions));
}

// ── objectstack#37266 — the shared label guard ──────────────────────────────
//
// `action:icon` reads its label through `renderableLabel`
// (`../renderable-label.ts`), the guard `action:button` reads through (ruling A
// on objectstack#36717), and so does the node-level-params warning in
// `../static-params.ts`. Unguarded, an icon with no `icon` threw on
// `label.charAt` and one with an icon wrote `[object Object]` into its
// `aria-label`.

describe('action:icon — a non-string label renders no text and never throws (objectstack#37266)', () => {
  // Scoped to this describe. The file's own rows drive `action:icon` as an
  // `action:bar` member with an `api` handler; these mount the icon node alone
  // through `SchemaRenderer` with a `run` handler, as a page does.
  const LOCALE_MAP = { en: 'Approve', 'zh-CN': '批准' };
  let run: Handler;
  let warn: MockInstance<(...args: unknown[]) => void>;
  beforeEach(() => {
    run = vi.fn(async () => ({ success: true }));
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    resetStaticParamsWarnings();
  });
  afterEach(() => {
    warn.mockRestore();
    cleanup();
  });
  function mount(schema: Record<string, unknown>) {
    return render(
      <ActionProvider handlers={{ run }} onToast={vi.fn()}>
        <SchemaRenderer schema={undeclaredNode(schema)} />
      </ActionProvider>,
    );
  }
  const labelWarnings = () => warn.mock.calls.filter((args) => String(args[0]).includes('non-string label'));
  const assertNothingLeaked = () => {
    expect(document.body.innerHTML).not.toContain('[object Object]');
    expect(document.body.textContent).not.toContain('批准');
    expect(document.body.textContent).not.toContain('Approve');
  };

  it('no `icon`: renders the unlabelled initial, named by `name`, and still runs with no label', async () => {
    mount({ type: 'action:icon', id: 'icon_label_guard', name: 'approve', actionType: 'run', label: LOCALE_MAP });
    const button = screen.getByRole('button', { name: 'approve' });
    expect(button.textContent).toBe('?');
    assertNothingLeaked();

    fireEvent.click(button);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect((run.mock.calls[0][0] as ActionDef).label).toBeUndefined();

    const warned = labelWarnings().map((args) => String(args[0]));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('action:icon "icon_label_guard"');
  });

  it('with an `icon`: the accessible name is `name`, never `[object Object]`', () => {
    mount({ type: 'action:icon', id: 'icon_label_named', name: 'approve', icon: 'check', actionType: 'run', label: LOCALE_MAP });
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', 'approve');
    assertNothingLeaked();
  });

  it('a nameless action with node-level object `params`: the static-params warning prints no `[object Object]`', async () => {
    mount({ type: 'action:icon', actionType: 'run', label: LOCALE_MAP, params: { stage: 'won' } });
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    const paramsWarning = warn.mock.calls.map((args) => String(args[0])).find((m) => m.includes('node-level'));
    expect(paramsWarning).toBeDefined();
    expect(paramsWarning).toContain('action "(unnamed)"');
    expect(warn.mock.calls.some((args) => String(args[0]).includes('[object Object]'))).toBe(false);
  });

  it('CONTROL: a string label is the initial, the accessible name, and the runner label', async () => {
    mount({ type: 'action:icon', id: 'icon_label_string', name: 'approve', actionType: 'run', label: 'Approve' });
    const button = screen.getByRole('button', { name: 'Approve' });
    expect(button.textContent).toBe('A');
    fireEvent.click(button);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect((run.mock.calls[0][0] as ActionDef).label).toBe('Approve');
    expect(labelWarnings()).toHaveLength(0);
  });
});
