/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11168 slice 1 — what `action:group` and `action:menu` PUBLISH, and
 * each published key honoured through the block path.
 *
 * `@objectstack/spec` 17.5.0 gave both blocks a `ComponentPropsMap` row, and
 * the repo-wide parity guard (`apps/console/src/__tests__/registry-inputs-spec-parity.test.ts`)
 * booked every difference to this card (objectui#11111 decision 3 = B). The
 * ruling's terms: each key is declared by its own measurement — declare what
 * the renderer honours, refuse or retire what it does not. This file is the
 * measurement kept as a pin. Every row mounts the block the way a page does,
 * through the REAL `SchemaRenderer` and the real registry, and asserts on what
 * a user sees or what the real `ActionRunner` hands a handler. Every positive
 * row carries its control, so a verdict cannot be "the block never rendered".
 *
 * What moved, per key:
 *
 *   - `action:group.location`, `.visible`; `action:menu.size`, `.visible` —
 *     spec keys the renderers read, now PUBLISHED.
 *   - `action:group.name` — RETIRED from the published inputs. Nothing reads a
 *     group-level `name` (inline mode only leaks it onto the wrapping `<div>`
 *     as a DOM attribute), and the spec refuses it on this row.
 *   - `action:group.actions` / `action:menu.actions` — NARROWED from the
 *     `object` kind the spec refuses to a list of action objects, and their
 *     member shape pinned below (the MEMBER-PIN direction of the guard names
 *     this file for both keys).
 *   - `action:group.size` — NARROWED from `sm`/`md`/`lg` to the Button
 *     primitive's four sizes, the set the spec accepts. `md` is refused; the
 *     renderer's dropdown-mode `md` → `default` mapping stays as a back-compat
 *     read for stored documents.
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { ActionContext, ActionDef, ActionResult } from '@object-ui/core';
import type { DataSource } from '@object-ui/types';
// These nodes are written the way the runtime reads them, flat on the node,
// which the closed `action:*` node types refuse: measured on objectui#11466,
// typing the fixtures as `DeclaredNode` refuses them line by line. So each
// crosses through the one test helper for undeclared input.
import { undeclaredNode } from '@object-ui/test-support';
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import {
  ActionProvider,
  PredicateScopeProvider,
  SchemaRenderer,
  SchemaRendererProvider,
} from '@object-ui/react';
import { ComponentPropsMap } from '@objectstack/spec/ui';
// Module-scope side-effect imports: the registry must hold both renderers when
// `SchemaRenderer` resolves the type, and the light `dom` project does not load
// the components graph. Module scope, not a `beforeAll`, per AGENTS.md 测试纪律.
import '../action-group';
import '../action-menu';
// Mounts an `action:menu` of its own, as its overflow.
import '../action-bar';
// The leaf the size row below compares a group member with.
import '../action-button';

/** The row every predicate below is evaluated against. */
const DATA = { status: 'draft' };

/** A CEL envelope that holds on {@link DATA}, and its twin that fails. */
const HOLDS = { dialect: 'cel', source: 'has(data.status) && data.status == "draft"' };
const FAILS = { dialect: 'cel', source: 'has(data.status) && data.status == "published"' };

/** The overflow trigger's accessible name, with no i18n bundle loaded. */
const MORE = 'More actions';

let run: Mock<(action: ActionDef, ctx: ActionContext) => Promise<ActionResult>>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  run = vi.fn(async () => ({ success: true }));
  // Radix warns about a missing dialog description in happy-dom; not the subject.
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  cleanup();
});

/**
 * Mount one node the way a page does: the real `SchemaRenderer`, a runner
 * whose `run` handler records what it is handed, and the predicate scope the
 * CEL rows read (`data` bound to {@link DATA}; see
 * `action-enablement-cel-envelope.test.tsx` for why both providers).
 */
function mount(schema: Record<string, unknown>) {
  return render(
    <ActionProvider handlers={{ run }} onToast={vi.fn()}>
      <SchemaRendererProvider dataSource={DATA as unknown as DataSource}>
        <PredicateScopeProvider scope={{ data: DATA }}>
          <SchemaRenderer schema={undeclaredNode(schema)} />
        </PredicateScopeProvider>
      </SchemaRendererProvider>
    </ActionProvider>,
  );
}

/** One member action, as an author writes it inside `actions`. */
const member = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  label: name.toUpperCase(),
  type: 'run',
  ...extra,
});

/** The published inputs of one block, by name. */
const inputsOf = (type: string) =>
  new Map((ComponentRegistry.getConfig(type)?.inputs ?? []).map((input) => [input.name, input]));

/** The installed spec row for one block, as a parser. */
interface SpecIssue { code: string; path: PropertyKey[]; keys?: string[] }
const specRow = (type: string) =>
  (ComponentPropsMap as unknown as Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: SpecIssue[] } } }>)[type];

/**
 * The refusal the spec row gives one value, as `{ code, path }` pairs — so a
 * refusal row asserts WHICH key was refused and HOW (by name, by kind, by
 * value), never a bare `success: false` a sibling key could have produced.
 */
const refusal = (type: string, value: unknown) =>
  (specRow(type).safeParse(value).error?.issues ?? []).map((issue) => ({
    code: issue.code,
    path: issue.path.join('.'),
    ...(issue.keys ? { keys: issue.keys } : {}),
  }));

/** Radix opens a dropdown on `pointerdown` and mounts its content in a portal. */
async function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return screen.findByRole('menu');
}

// ── action:group ────────────────────────────────────────────────────────────

describe('action:group — the published inputs (objectui#11168)', () => {
  it('publishes `location` and `visible`, and no longer publishes `name`', () => {
    const inputs = inputsOf('action:group');
    expect(inputs.has('location')).toBe(true);
    expect(inputs.has('visible')).toBe(true);
    expect(inputs.has('name')).toBe(false);
    // The two published keys are keys the spec row accepts, `name` is not.
    expect(specRow('action:group').safeParse({ location: 'list', visible: true }).success).toBe(true);
  });

  it('`name` is RETIRED: the spec refuses it, and nothing the group renders reads it', () => {
    // Refused BY NAME — the row's unknown-key refusal, naming exactly `name`.
    expect(refusal('action:group', { name: 'grp' })).toEqual([
      { code: 'unrecognized_keys', path: '', keys: ['name'] },
    ]);

    // Same members, with and without a group `name`: identical buttons, in
    // both display modes — the key changes nothing a user can see or run.
    const actions = [member('alpha'), member('beta')];
    for (const display of ['inline', 'dropdown'] as const) {
      mount({ type: 'action:group', display, actions });
      const without = screen.getAllByRole('button').map((b) => b.textContent);
      cleanup();
      mount({ type: 'action:group', display, name: 'grp', actions });
      const withName = screen.getAllByRole('button').map((b) => b.textContent);
      cleanup();
      expect(withName).toEqual(without);
      expect(without.length).toBeGreaterThan(0);
    }
  });

  it('`actions` is published as a LIST of objects — the `object` kind the spec refuses is gone', () => {
    const actions = inputsOf('action:group').get('actions');
    expect(actions?.type).toBe('array');
    expect(actions?.of).toBe('object');
    // The narrowing is the contract's: an object is refused by kind, a list of
    // action objects is accepted.
    expect(refusal('action:group', { actions: { a: member('a') } })).toEqual([
      { code: 'invalid_type', path: 'actions' },
    ]);
    expect(specRow('action:group').safeParse({ actions: [member('a')] }).success).toBe(true);
  });

  it('`size` publishes exactly the sizes the spec accepts — `md` is refused and no longer offered', () => {
    const size = inputsOf('action:group').get('size');
    expect([...(size?.enum ?? [])].sort()).toEqual(['default', 'icon', 'lg', 'sm']);
    for (const value of size?.enum ?? []) {
      expect(specRow('action:group').safeParse({ size: value }).success, `size ${String(value)}`).toBe(true);
    }
    expect(refusal('action:group', { size: 'md' })).toEqual([{ code: 'invalid_value', path: 'size' }]);
  });
});

describe('action:group — each published key is honoured through `SchemaRenderer`', () => {
  it('`location` renders only the members whose `locations` include it', () => {
    const actions = [
      member('here', { locations: ['list'] }),
      member('there', { locations: ['record_page'] }),
    ];
    mount({ type: 'action:group', location: 'list', actions });
    expect(screen.getByRole('button', { name: 'HERE' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'THERE' })).toBeNull();
    cleanup();
    // Control: the same members with no `location` — both render.
    mount({ type: 'action:group', actions });
    expect(screen.getByRole('button', { name: 'HERE' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'THERE' })).toBeInTheDocument();
  });

  it.each([
    ['a boolean', true, false],
    ['a bare CEL expression', 'data.status == "draft"', 'data.status == "published"'],
    ['the `{ dialect, source }` envelope', HOLDS, FAILS],
  ])('`visible` as %s hides the whole group when it fails', (_arm, holds, fails) => {
    const actions = [member('alpha')];
    mount({ type: 'action:group', visible: holds, actions });
    expect(screen.getByRole('button', { name: 'ALPHA' })).toBeInTheDocument();
    cleanup();
    mount({ type: 'action:group', visible: fails, actions });
    expect(screen.queryByRole('button', { name: 'ALPHA' })).toBeNull();
  });

  it('`size` sizes every inline member that sets none, and the dropdown trigger', () => {
    mount({ type: 'action:group', size: 'lg', actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: 'ALPHA' }).className).toContain('h-11');
    cleanup();
    // Control: no group size — the inline member falls back to `sm`.
    mount({ type: 'action:group', actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: 'ALPHA' }).className).toContain('h-9');
    cleanup();
    mount({ type: 'action:group', display: 'dropdown', label: 'Group', size: 'icon', actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: /Group/ }).className).toContain('w-10');
    cleanup();
    mount({ type: 'action:group', display: 'dropdown', label: 'Group', actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: /Group/ }).className).not.toContain('w-10');
  });
});

describe('action:group — the member shape of `actions` (the MEMBER-PIN direction)', () => {
  it('inline: `label` is the text, `visible` / `disabled` gate THAT member, `variant` / `size` / `className` style it', () => {
    mount({
      type: 'action:group',
      size: 'sm',
      actions: [
        member('shown'),
        member('hidden', { visible: false }),
        member('greyed', { disabled: true }),
        member('loud', { variant: 'danger', size: 'lg', className: 'member-class' }),
      ],
    });
    expect(screen.getByRole('button', { name: 'SHOWN' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'HIDDEN' })).toBeNull();
    expect(screen.getByRole('button', { name: 'GREYED' })).toBeDisabled();
    const loud = screen.getByRole('button', { name: 'LOUD' });
    expect(loud.className).toContain('bg-destructive');
    // A member's own `size` outranks the group's.
    expect(loud.className).toContain('h-11');
    expect(loud.className).toContain('member-class');
    expect(screen.getByRole('button', { name: 'SHOWN' }).className).toContain('h-9');
  });

  it.each(['default', 'sm', 'lg', 'icon', 'md'] as const)(
    'a member at `size: %s` draws exactly as an `action:button` at that size (the `UIActionSchema.size` changeset\'s claim)',
    (size) => {
      // The variant is held equal (`default`, the leaf's own default; a
      // member's is `outline`), so the class lists differ only if the SIZE is
      // drawn differently. `md` is mapped to `default` on both.
      mount({ type: 'action:group', actions: [member('alpha', { size, variant: 'default' })] });
      const drawnAsMember = screen.getByRole('button', { name: 'ALPHA' }).className.split(' ').sort();
      cleanup();
      mount({ type: 'action:button', name: 'alpha', label: 'ALPHA', size });
      const drawnAsLeaf = screen.getByRole('button', { name: 'ALPHA' }).className.split(' ').sort();
      expect(drawnAsMember).toEqual(drawnAsLeaf);
    },
  );

  it('CONTROL: with NO size the two differ — a member falls back to `sm`, a leaf to `default` — so the rows above can fail', () => {
    mount({ type: 'action:group', actions: [member('alpha', { variant: 'default' })] });
    const drawnAsMember = screen.getByRole('button', { name: 'ALPHA' }).className.split(' ').sort();
    cleanup();
    mount({ type: 'action:button', name: 'alpha', label: 'ALPHA' });
    const drawnAsLeaf = screen.getByRole('button', { name: 'ALPHA' }).className.split(' ').sort();
    expect(drawnAsMember).not.toEqual(drawnAsLeaf);
  });

  it('a click runs the member through the runner by its OWN `type`, carrying its own keys', async () => {
    mount({
      type: 'action:group',
      actions: [member('go', { target: 'member-target', objectName: 'account' })],
    });
    fireEvent.click(screen.getByRole('button', { name: 'GO' }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    const def = run.mock.calls[0][0];
    expect(def).toMatchObject({ type: 'run', name: 'go', target: 'member-target', objectName: 'account' });
  });

  it('dropdown: a member with no `label` falls back to its `name`, and `tags: [separator-before]` draws a divider', async () => {
    mount({
      type: 'action:group',
      display: 'dropdown',
      label: 'Group',
      actions: [
        member('first'),
        { name: 'nameonly', type: 'run', tags: ['separator-before'] },
      ],
    });
    const menu = await openMenu(screen.getByRole('button', { name: /Group/ }));
    expect(within(menu).getByRole('menuitem', { name: 'FIRST' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'nameonly' })).toBeInTheDocument();
    expect(within(menu).getAllByRole('separator')).toHaveLength(1);
  });
});

// ── action:menu ─────────────────────────────────────────────────────────────

describe('action:menu — the published inputs (objectui#11168)', () => {
  it('publishes `size` and `visible` with the arms the spec accepts', () => {
    const inputs = inputsOf('action:menu');
    expect([...(inputs.get('size')?.enum ?? [])].sort()).toEqual(['default', 'icon', 'lg', 'sm']);
    expect(inputs.get('visible')?.type).toEqual(['boolean', 'string', 'object']);
    for (const value of inputs.get('size')?.enum ?? []) {
      expect(specRow('action:menu').safeParse({ size: value }).success, `size ${String(value)}`).toBe(true);
    }
  });

  it('`actions` is published as a LIST of objects — the `object` kind the spec refuses is gone', () => {
    const actions = inputsOf('action:menu').get('actions');
    expect(actions?.type).toBe('array');
    expect(actions?.of).toBe('object');
    expect(refusal('action:menu', { actions: { a: member('a') } })).toEqual([
      { code: 'invalid_type', path: 'actions' },
    ]);
    expect(specRow('action:menu').safeParse({ actions: [member('a')] }).success).toBe(true);
  });
});

describe('action:menu — each published key is honoured through `SchemaRenderer`', () => {
  it('`size` sizes the trigger; without it the trigger is icon-sized', () => {
    mount({ type: 'action:menu', size: 'lg', actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: MORE }).className).toContain('h-11');
    cleanup();
    mount({ type: 'action:menu', actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: MORE }).className).toContain('h-8 w-8');
  });

  it.each([
    ['a boolean', true, false],
    ['a bare CEL expression', 'data.status == "draft"', 'data.status == "published"'],
    ['the `{ dialect, source }` envelope', HOLDS, FAILS],
  ])('`visible` as %s hides the whole menu when it fails', (_arm, holds, fails) => {
    mount({ type: 'action:menu', visible: holds, actions: [member('alpha')] });
    expect(screen.getByRole('button', { name: MORE })).toBeInTheDocument();
    cleanup();
    mount({ type: 'action:menu', visible: fails, actions: [member('alpha')] });
    expect(screen.queryByRole('button', { name: MORE })).toBeNull();
  });
});

describe('action:menu — the member shape of `actions` (the MEMBER-PIN direction)', () => {
  it('each member is one item: `label` (else `name`), its own `visible` / `disabled`, `tags`, `variant`', async () => {
    mount({
      type: 'action:menu',
      actions: [
        member('shown'),
        member('hidden', { visible: false }),
        member('greyed', { disabled: true }),
        { name: 'nameonly', type: 'run', tags: ['separator-before'], variant: 'danger' },
      ],
    });
    const menu = await openMenu(screen.getByRole('button', { name: MORE }));
    expect(within(menu).getByRole('menuitem', { name: 'SHOWN' })).not.toHaveAttribute('data-disabled');
    expect(within(menu).queryByRole('menuitem', { name: 'HIDDEN' })).toBeNull();
    expect(within(menu).getByRole('menuitem', { name: 'GREYED' })).toHaveAttribute('data-disabled');
    const tail = within(menu).getByRole('menuitem', { name: 'nameonly' });
    expect(tail.className).toContain('text-destructive');
    expect(within(menu).getAllByRole('separator')).toHaveLength(1);
  });

  it('selecting an item runs the member through the runner by its OWN `type`, carrying its own keys', async () => {
    mount({ type: 'action:menu', actions: [member('go', { target: 'member-target', objectName: 'account' })] });
    const menu = await openMenu(screen.getByRole('button', { name: MORE }));
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'GO' }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0]).toMatchObject({ type: 'run', name: 'go', target: 'member-target', objectName: 'account' });
  });
});

// ── objectstack#41390 — the inline locale map, as `element:button` takes it ──
//
// A member's `label`, `description`, `confirmText`, `successMessage`,
// `errorMessage` and `disabledReason`, and the container's own trigger
// `label`, take an inline locale map (`I18nLabel`), the map an
// `element:button` action takes. Each member runs through
// `useActionTextLocalizer` before it is drawn and before the runner sees it,
// so the item, the confirm prompt and the param dialog read one language. A
// plain string draws as written (the CONTROL rows).

/** The cloud 我的组织 card's member: every text a locale map, keyed as cloud keys it. */
const LEAVE = {
  name: 'leave_organization',
  type: 'run',
  label: { en: 'Leave organization', zh: '离开此组织' },
  confirmText: { en: 'Leave this organization?', zh: '确定离开此组织？' },
};
const OWNER_LEAVE = {
  ...LEAVE,
  disabled: true,
  disabledReason: { en: 'Transfer ownership first', zh: '需先转交所有权' },
};

let confirm: Mock<(message: string) => Promise<boolean>>;

/** {@link mount}, under an `I18nProvider` set to `language`, with a confirm handler. */
function mountIn(language: string, schema: Record<string, unknown>) {
  confirm = vi.fn(async () => true);
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <ActionProvider handlers={{ run }} onToast={vi.fn()} onConfirm={confirm as never}>
        <SchemaRendererProvider dataSource={DATA as unknown as DataSource}>
          <PredicateScopeProvider scope={{ data: DATA }}>
            <SchemaRenderer schema={undeclaredNode(schema)} />
          </PredicateScopeProvider>
        </SchemaRendererProvider>
      </ActionProvider>
    </I18nProvider>,
  );
}

const ran = () => run.mock.calls[0][0] as ActionDef;

describe('action:menu — a member and the trigger take an inline locale map (objectstack#41390)', () => {
  it.each([
    ['zh-CN', '更多', '离开此组织', '确定离开此组织？'],
    ['en', 'More', 'Leave organization', 'Leave this organization?'],
  ])('under %s the trigger, the item and the confirm prompt read one language', async (language, more, item, prompt) => {
    mountIn(language, {
      type: 'action:menu',
      id: 'org_card_menu',
      label: { en: 'More', 'zh-CN': '更多' },
      actions: [LEAVE],
    });
    const trigger = screen.getByRole('button', { name: more });
    expect(trigger).toHaveTextContent(more);
    await openMenu(trigger);
    const menuItem = screen.getByRole('menuitem');
    expect(menuItem).toHaveTextContent(item);
    fireEvent.click(menuItem);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toBe(prompt);
    expect(ran().label).toBe(item);
    expect(document.body.textContent).not.toContain('[object Object]');
  });

  it('a greyed member draws its locale-map `disabledReason` in the active language', async () => {
    mountIn('zh-CN', { type: 'action:menu', id: 'owner_menu', label: 'More', actions: [OWNER_LEAVE] });
    await openMenu(screen.getByRole('button', { name: 'More' }));
    const menuItem = screen.getByRole('menuitem');
    expect(menuItem).toHaveAttribute('aria-disabled', 'true');
    expect(menuItem).toHaveTextContent('离开此组织');
    expect(menuItem).toHaveTextContent('需先转交所有权');
    expect(menuItem.textContent).not.toContain('Transfer ownership first');
  });

  it('CONTROL: string labels render as written, and the runner is handed the member label', async () => {
    mount({
      type: 'action:menu',
      id: 'menu_label_string',
      label: 'Row',
      actions: [{ name: 'approve', label: 'Approve', type: 'run' }],
    });
    const trigger = screen.getByRole('button', { name: 'Row' });
    expect(trigger).toHaveTextContent('Row');
    await openMenu(trigger);
    const item = screen.getByRole('menuitem');
    expect(item).toHaveTextContent('Approve');
    fireEvent.click(item);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(ran().label).toBe('Approve');
  });

  it('CONTROL: a member with no label still draws its `name`, and the icon-only trigger keeps "More actions"', async () => {
    mount({ type: 'action:menu', id: 'menu_unlabelled', actions: [{ name: 'approve', type: 'run' }] });
    const trigger = screen.getByRole('button', { name: MORE });
    expect(trigger.textContent).toBe('');
    await openMenu(trigger);
    expect(screen.getByRole('menuitem')).toHaveTextContent('approve');
  });
});

describe('action:group — a member and the trigger take an inline locale map (objectstack#41390)', () => {
  it.each([
    ['zh-CN', '离开此组织', '确定离开此组织？'],
    ['en', 'Leave organization', 'Leave this organization?'],
  ])('inline, under %s: the button and the confirm prompt read one language', async (language, label, prompt) => {
    mountIn(language, { type: 'action:group', id: 'org_card_group', actions: [LEAVE] });
    const button = screen.getByRole('button', { name: label });
    fireEvent.click(button);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0]).toBe(prompt);
    expect(ran().label).toBe(label);
  });

  it.each([
    ['zh-CN', '操作', '离开此组织', '确定离开此组织？'],
    ['en', 'Actions', 'Leave organization', 'Leave this organization?'],
  ])('dropdown, under %s: the trigger, the item and the confirm prompt read one language', async (language, trigger, item, prompt) => {
    mountIn(language, {
      type: 'action:group',
      id: 'org_card_group_dd',
      display: 'dropdown',
      label: { en: 'Actions', 'zh-CN': '操作' },
      actions: [LEAVE],
    });
    const button = screen.getByRole('button', { name: trigger });
    await openMenu(button);
    const menuItem = screen.getByRole('menuitem');
    expect(menuItem).toHaveTextContent(item);
    fireEvent.click(menuItem);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0]).toBe(prompt);
  });

  it('inline: a greyed member gives its locale-map `disabledReason` as its accessible description', () => {
    mountIn('zh-CN', { type: 'action:group', id: 'owner_group', actions: [OWNER_LEAVE] });
    const button = screen.getByRole('button', { name: '离开此组织' });
    expect(button).toBeDisabled();
    const described = (button.getAttribute('aria-describedby') ?? '')
      .split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent).join(' | ');
    expect(described).toBe('需先转交所有权');
  });

  it('CONTROL: string labels render as written in both display modes', async () => {
    mount({ type: 'action:group', id: 'group_label_string', actions: [{ name: 'approve', label: 'Approve', type: 'run' }] });
    expect(screen.getByRole('button')).toHaveTextContent('Approve');
    cleanup();

    mount({
      type: 'action:group',
      id: 'group_label_string_dd',
      display: 'dropdown',
      label: 'Row',
      actions: [{ name: 'approve', label: 'Approve', type: 'run' }],
    });
    const trigger = screen.getByRole('button');
    expect(trigger).toHaveTextContent('Row');
    await openMenu(trigger);
    expect(screen.getByRole('menuitem')).toHaveTextContent('Approve');
  });
});

// ── the bundle: an authored member reads it, a bar's overflow member does not ──
//
// A bar's host resolves its actions against the object it draws them on, before
// it hands them over. The overflow menu knows no host object, so a lookup of
// its own would read `globalActions.NAME`: another action's words.

/** Loads a bundle whose app-wide `approve` action reads "Approve everything". */
function WithGlobalApprove({ children }: { children: React.ReactNode }) {
  const { i18n } = useObjectTranslation();
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    i18n.addResourceBundle('en', 'translation', {
      app: { objects: {}, globalActions: { approve: { label: 'Approve everything' } } },
    }, true, true);
    setReady(true);
  }, [i18n]);
  return ready ? <>{children}</> : null;
}

function mountWithBundle(schema: Record<string, unknown>) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <WithGlobalApprove>
        <ActionProvider handlers={{ run }} onToast={vi.fn()}>
          <SchemaRendererProvider dataSource={DATA as unknown as DataSource}>
            <SchemaRenderer schema={undeclaredNode(schema)} />
          </SchemaRendererProvider>
        </ActionProvider>
      </WithGlobalApprove>
    </I18nProvider>,
  );
}

describe('the translation bundle over a menu member (objectstack#41390)', () => {
  const APPROVE = { name: 'approve', label: 'Approve this order', type: 'run', locations: ['list'] };

  it('an authored `action:menu` member is looked up by its name, as an `element:button` action is', async () => {
    mountWithBundle({ type: 'action:menu', id: 'authored', label: 'Row', actions: [APPROVE] });
    await openMenu(await screen.findByRole('button', { name: 'Row' }));
    expect(screen.getByRole('menuitem')).toHaveTextContent('Approve everything');
  });

  it("an `action:bar`'s overflow member keeps the text its host resolved", async () => {
    mountWithBundle({
      type: 'action:bar', id: 'bar', location: 'list', maxVisible: 1, mobileMaxVisible: 1,
      actions: [{ ...APPROVE, name: 'first', label: 'First' }, APPROVE],
    });
    await openMenu(await screen.findByRole('button', { name: MORE }));
    expect(screen.getByRole('menuitem')).toHaveTextContent('Approve this order');
  });

  it.each(['action:menu', 'action:group'])('an unlabelled `%s` member draws and runs under its bundle label', async (type) => {
    mountWithBundle({ type, id: 'unlabelled', actions: [{ name: 'approve', icon: 'check', type: 'run' }] });
    if (type === 'action:menu') {
      await openMenu(await screen.findByRole('button', { name: MORE }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Approve everything' }));
    } else {
      fireEvent.click(await screen.findByRole('button', { name: 'Approve everything' }));
    }
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(ran().label).toBe('Approve everything');
  });
});

// The localizer stands an action's `name` in for a missing label. A container
// member keeps none instead: an inline button with only an icon stays an icon,
// and the confirm dialog and the success toast, which the runner titles from
// the label it is handed, never show an internal name.
describe('a member that declares no label keeps none (objectstack#41390)', () => {
  const UNLABELLED = { name: 'approve_order', icon: 'check', type: 'run' };

  it('inline `action:group`: the button draws its icon alone, and the runner receives no label', async () => {
    mountIn('en', { type: 'action:group', id: 'icon_group', actions: [UNLABELLED] });
    const button = screen.getByRole('button');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(button.textContent).toBe('');
    fireEvent.click(button);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(ran().label).toBeUndefined();
  });

  it.each([
    ['action:menu', {}],
    ['action:group', { display: 'dropdown' }],
  ])('%s: the item falls back to the `name`, and the runner still receives no label', async (type, extra) => {
    mountIn('en', { type, id: 'unlabelled_items', ...extra, actions: [UNLABELLED] });
    await openMenu(screen.getByRole('button'));
    const item = screen.getByRole('menuitem');
    expect(item).toHaveTextContent('approve_order');
    fireEvent.click(item);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(ran().label).toBeUndefined();
  });
});
