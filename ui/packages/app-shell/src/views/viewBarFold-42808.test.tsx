// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42808 — the page's acts at the end of a list's view bar fold
 * until the open view's name has its due: 「Import / Export」 into the bar's ⋯
 * menu, then the toolbar's buttons, the last one first; New stays, and each
 * act comes back when there is room for it.
 *
 * REAL: `ObjectViewBarTrailing`, the `action:bar` it draws and its menu. The
 * bar's left part is the list's own shape (`list-toolbar-leading` beside a
 * View settings button). MODELLED: the layout, which happy-dom has none of:
 * every control is as wide as `CONTROL` or its declared `data-w`, and the name
 * takes what is left. Chromium's own layout is `e2e/list-view-name-room-42808.spec.ts`.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
// The page's source loads these on demand: paid at collection, never inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@object-ui/components';
import { ActionProvider } from '@object-ui/react';
import { ObjectViewBarTrailing } from './objectViewPageHeader';

/** Wide enough that the whole row is past `VIEW_BAR_IO_FOLD_WIDTH`: the name alone decides here. */
const CONTROL = 150;
/** The switcher around its name: icon, count and caret; and the View settings button. */
const SWITCHER_REST = 80;
const SETTINGS = 100;

let listWidth = 0;
let nameWidth = 0;
/** The page reads right to left: every box is mirrored in the list. */
let rtl = false;
let observers: Array<{ callback: () => void; targets: Element[] }> = [];

const inEnd = () => [...document.querySelectorAll<HTMLElement>('[data-testid="list-view-bar-end"] button')];
const endWidth = () => inEnd().reduce((sum, el) => sum + Number(el.dataset.w ?? CONTROL), 0);
/** The left group's width, and the name's share of it. */
const groupWidth = () => Math.max(0, listWidth - endWidth());
const nameShown = () => Math.max(0, Math.min(nameWidth, groupWidth() - SETTINGS - SWITCHER_REST));
const triggerWidth = () => Math.min(SWITCHER_REST + nameShown(), Math.max(12, groupWidth() - SETTINGS));

function box(el: HTMLElement): { width: number; right: number; scroll?: number } {
  switch (el.dataset.testid) {
    case 'list': return { width: listWidth, right: listWidth };
    case 'group': return { width: groupWidth(), right: groupWidth() };
    case 'list-toolbar-leading': return { width: triggerWidth(), right: triggerWidth() };
    case 'list-view-switcher': return { width: triggerWidth(), right: triggerWidth(), scroll: SWITCHER_REST + nameShown() };
    case 'list-view-switcher-label': return { width: nameShown(), right: 0, scroll: nameWidth };
    case 'settings': return { width: SETTINGS, right: triggerWidth() + SETTINGS };
    default: return { width: 0, right: 0 };
  }
}

const relayout = () => act(async () => { for (const o of [...observers]) o.callback(); });
const resize = async (width: number) => { listWidth = width; await relayout(); };

beforeEach(() => {
  observers = [];
  nameWidth = 58;
  rtl = false;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) { return box(this).width; });
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return box(this).scroll ?? box(this).width; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const { width, right: end } = box(this);
    const right = rtl ? listWidth - end + width : end;
    return { width, right, left: right - width, x: 0, y: 0, top: 0, bottom: 28, height: 28, toJSON: () => ({}) } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{}] as unknown as DOMRectList);
  vi.stubGlobal('ResizeObserver', class {
    private readonly entry: { callback: () => void; targets: Element[] };
    constructor(callback: () => void) { this.entry = { callback, targets: [] }; observers.push(this.entry); }
    observe(el: Element) { this.entry.targets.push(el); }
    unobserve() {}
    disconnect() { observers = observers.filter((o) => o !== this.entry); }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ACTIONS = ['Recalculate', 'Assign', 'Archive'].map((label) => ({
  name: label.toLowerCase(), label, type: 'script', target: 'noop', locations: ['list'],
}));
const t = ((key: string, o?: { defaultValue?: string }) => (key === 'console.objectView.import' ? 'Import' : o?.defaultValue ?? key)) as never;
const setShowImport = vi.fn();

function Bar({ actions = ACTIONS, name = 'All Tasks', pinned, t: translate = t }: { actions?: unknown[]; name?: string; pinned?: string[]; t?: never }) {
  const objectDef = { name: 'task', label: 'Task', ...(pinned ? { actionLayout: { list: { pinned } } } : {}) };
  return (
    <MemoryRouter>
      <ActionProvider>
        <div data-testid="list" className="@container/list" style={{ direction: rtl ? 'rtl' : 'ltr' }}>
          <div data-testid="group">
            <div data-testid="list-toolbar-leading">
              <button type="button" data-testid="list-view-switcher"><span data-testid="list-view-switcher-label">{name}</span></button>
            </div>
            <button type="button" data-testid="settings">View settings</button>
          </div>
          <ObjectViewBarTrailing
            {...({
              tools: null,
              exportDoor: { formats: ['csv'], busy: false, run: vi.fn() },
              objectDef,
              objectDesc: () => '',
              createButton: <button type="button" data-testid="object-view-new-button">New</button>,
              importShown: true,
              setShowImport,
              importDisabled: false,
              t: translate,
              listActions: actions,
              isEnvironmentList: false,
              headerToolbarActions: actions,
              toolbarBar: { type: 'action:bar', location: 'list', actions, mobileMaxVisible: 0 },
              listFavorite: { isFavorite: false, toggle: () => {} },
              foldedHeaderActions: null,
            } as unknown as React.ComponentProps<typeof ObjectViewBarTrailing>)}
          />
        </div>
      </ActionProvider>
    </MemoryRouter>
  );
}

/** The bar's end, left to right. */
const drawn = () => inEnd().map((b) => b.textContent || b.getAttribute('aria-label'));
const openMore = async () => {
  fireEvent.keyDown(within(screen.getByTestId('list-view-bar-end')).getByRole('button', { name: /more ?actions/i }), { key: 'Enter' });
  await screen.findByRole('menu');
  return screen.getAllByRole('menuitem').map((i) => i.textContent);
};

const ALL = ['Import / Export', 'Recalculate', 'Assign', 'Archive', 'detail.moreActions', 'New'];
/** The name has its due, or only ⋯ and New are left. */
const fitted = () => nameShown() >= nameWidth || drawn().length === 2;
/** What the whole row takes with the name at its due. */
const whole = () => ALL.length * CONTROL + SETTINGS + SWITCHER_REST + Math.min(nameWidth, 120);
const label = (names: (string | null)[]) => names.map((n) => (/more/i.test(n ?? '') ? '⋯' : n));

describe('the view bar folds its acts until the open view\'s name has its due (objectstack#42808)', () => {
  it('CONTROL — with room for all, nothing folds', () => {
    listWidth = whole();
    render(<Bar />);
    expect(label(drawn())).toEqual(['Import / Export', 'Recalculate', 'Assign', 'Archive', '⋯', 'New']);
    expect(nameShown()).toBe(58);
  });

  it('one pixel short: 「Import / Export」 is in the ⋯ menu, before the first paint', async () => {
    listWidth = whole() - 1;
    render(<Bar />);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', 'Archive', '⋯', 'New']);
    expect(nameShown()).toBe(58);
    expect(await openMore()).toEqual(['Import', 'list.exportAs', 'layout.sidebar.addToFavorites'].map(() => expect.any(String)));
    fireEvent.click(screen.getByTestId('object-view-import-button'));
    expect(setShowImport).toHaveBeenCalledWith(true);
  });

  it('then the toolbar\'s buttons, the last one first, reachable by keyboard; New is never folded', async () => {
    listWidth = whole() - CONTROL - 1;
    render(<Bar />);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', '⋯', 'New']);
    await resize(whole() - 2 * CONTROL - 1);
    expect(label(drawn())).toEqual(['Recalculate', '⋯', 'New']);
    await resize(300);
    expect(label(drawn())).toEqual(['⋯', 'New']);
    expect((await openMore()).slice(0, 3)).toEqual(['Recalculate', 'Assign', 'Archive']);
  });

  it('each act comes back at the width that has room for it, and not a pixel before', async () => {
    listWidth = 300;
    render(<Bar />);
    await resize(whole() - CONTROL - 1);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', '⋯', 'New']);
    await resize(whole() - CONTROL);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', 'Archive', '⋯', 'New']);
    await resize(whole());
    expect(label(drawn())).toHaveLength(6);
  });

  it('in a right-to-left page each act comes back at that same width', async () => {
    rtl = true;
    listWidth = 300;
    render(<Bar />);
    expect(label(drawn())).toEqual(['⋯', 'New']);
    await resize(whole() - CONTROL - 1);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', '⋯', 'New']);
    await resize(whole() - CONTROL);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', 'Archive', '⋯', 'New']);
    await resize(whole());
    expect(label(drawn())).toHaveLength(6);
  });

  it('holds still at every width: the name has its due or everything is folded, and a second reading draws nothing', async () => {
    listWidth = 300;
    render(<Bar />);
    for (let width = 300; width <= whole() + 20; width += 7) {
      await resize(width);
      const changes = new MutationObserver(() => {});
      changes.observe(screen.getByTestId('list-view-bar-end'), { subtree: true, childList: true });
      await relayout();
      expect(changes.takeRecords(), `redrawn at ${width}px`).toHaveLength(0);
      changes.disconnect();
      expect(fitted(), `at ${width}px`).toBe(true);
    }
  });

  it('an act that arrives late folds the bar; one that leaves gives its room back', async () => {
    listWidth = whole() - CONTROL;
    const { rerender } = render(<Bar actions={ACTIONS.slice(0, 2)} />);
    expect(drawn()).toHaveLength(5);
    expect(drawn()[0]).toBe('Import / Export');
    rerender(<Bar />);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', 'Archive', '⋯', 'New']);
    rerender(<Bar actions={ACTIONS.slice(0, 2)} />);
    expect(drawn()[0]).toBe('Import / Export');
  });

  it('another view\'s longer name, and the switch back, are read again', async () => {
    listWidth = whole();
    const { rerender } = render(<Bar />);
    nameWidth = 90;
    rerender(<Bar name="Overdue Tasks" />);
    await waitFor(() => expect(drawn()[0]).toBe('Recalculate'));
    nameWidth = 58;
    rerender(<Bar />);
    await waitFor(() => expect(drawn()[0]).toBe('Import / Export'));
  });

  it('a name past its due keeps 120px of itself and folds nothing more for the rest', () => {
    nameWidth = 400;
    listWidth = whole();
    render(<Bar />);
    expect(drawn()).toHaveLength(6);
    expect(nameShown()).toBe(120);
  });

  it('pinned Import and actions fold too, and are first in the ⋯ menu', async () => {
    const pins = ['$import', 'archive', 'assign'];
    listWidth = 2000;
    render(<Bar pinned={pins} />);
    expect(label(drawn())).toEqual(['Export', 'Import', 'Archive', 'Assign', '⋯', 'New']);
    await resize(300);
    expect(label(drawn())).toEqual(['⋯', 'New']);
    expect((await openMore()).slice(0, 4)).toEqual(['Archive', 'Assign', 'Recalculate', 'Import']);
  });

  it('a `?runAction=` action keeps its button until the link is spent', () => {
    listWidth = 300;
    const armed = ACTIONS.map((a) => (a.name === 'archive' ? { ...a, autoTrigger: true } : a));
    const { rerender } = render(<Bar actions={armed} />);
    expect(label(drawn())).toEqual(['Recalculate', 'Assign', 'Archive', '⋯', 'New']);
    rerender(<Bar />);
    expect(label(drawn())).toEqual(['⋯', 'New']);
  });
});
