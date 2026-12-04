// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The design mode's staging area (objectstack#39369, child 0 of epic
 * objectstack#39368):
 *
 * - 「Save」 commits a change after the staged items it references: a menu
 *   staged first, pointing at an item staged later, commits last, and when
 *   that item fails the menu is not sent; both stay staged.
 * - After a save that stopped, the bar lists every item it held with its
 *   outcome (saved / failed and why / not sent); the saved ones left the
 *   staging area, the others stay, the mode stays on.
 * - An item staged with no label (header pins, record tabs) is named from
 *   its key's prefix; no row ever shows a staged key.
 * - While something is staged, the bar says a reload drops it.
 * - The menu names the items its entries open as its references.
 *
 * Real subjects: `useDesignModeController`, `DesignModeProvider`,
 * `useDesignModeChange`, `designModeCommitOrder`, `designModeItemKey`,
 * `designModeItemName`, `DesignModeBar`, `menuReferences`; `sonner`'s toast
 * is spied.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { error: toastError, success: vi.fn(), info: vi.fn() },
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) =>
      String(o?.defaultValue ?? k).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(o?.[name] ?? '')),
    language: 'en',
  }),
}));

import {
  DesignModeProvider,
  designModeCommitOrder,
  designModeItemKey,
  designModeItemName,
  useDesignMode,
  useDesignModeChange,
  useDesignModeController,
  type DesignModeChangeOptions,
} from '../designMode';
import { DesignModeBar } from '../DesignModeBar';
import { menuReferences } from '../designModeMenuSave';
import { pinsChangeKey } from '../designModeHeaderPinsModel';
import { recordTabsChangeKey } from '../../views/RecordTabsConfig';

function Shell({ children }: { children?: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      <ModeProbe />
      {children}
    </DesignModeProvider>
  );
}

function ModeProbe() {
  const mode = useDesignMode();
  return (
    <>
      <button type="button" onClick={mode?.enter}>
        enter
      </button>
      <output data-testid="results">{JSON.stringify(mode?.results ?? null)}</output>
    </>
  );
}

/** A surface that stages one change under `name`, with `options`, when its button is pressed. */
function Stager({
  name,
  commit,
  options,
}: {
  name: string;
  commit: (value: string) => Promise<void>;
  options?: DesignModeChangeOptions;
}) {
  const change = useDesignModeChange<string>(name);
  return (
    <div>
      <output data-testid={`staged-${name}`}>{change.value ?? ''}</output>
      <button type="button" onClick={() => change.stage(`${name}-value`, commit, options)}>
        stage {name}
      </button>
    </div>
  );
}

const bar = () => screen.queryByTestId('design-mode-bar');
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const staged = (name: string) => screen.getByTestId(`staged-${name}`).textContent;
const results = () => JSON.parse(screen.getByTestId('results').textContent ?? 'null') as Array<Record<string, unknown>> | null;

beforeEach(() => {
  toastError.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('commit order follows what a change references (objectstack#39369)', () => {
  const DASHBOARD = designModeItemKey('dashboard', 'pipeline');

  it('a menu staged first, pointing at an item staged later that fails, is not published; both stay staged', async () => {
    const sent: string[] = [];
    const menuCommit = vi.fn(async (value: string) => {
      sent.push(value);
    });
    const dashboardCommit = vi.fn(async (value: string) => {
      sent.push(value);
      throw new Error('Dashboard has unpublished changes in App Studio');
    });
    render(
      <Shell>
        <Stager name="app-menu" commit={menuCommit} options={{ label: 'App menu', references: [DASHBOARD] }} />
        <Stager name={DASHBOARD} commit={dashboardCommit} options={{ label: 'Pipeline dashboard' }} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage app-menu'));
    fireEvent.click(screen.getByText(`stage ${DASHBOARD}`));

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();

    // The referenced item was sent first, and the menu never was.
    expect(sent).toEqual([`${DASHBOARD}-value`]);
    expect(menuCommit).not.toHaveBeenCalled();
    // Both stay staged, and the mode stays on.
    expect(staged('app-menu')).toBe('app-menu-value');
    expect(staged(DASHBOARD)).toBe(`${DASHBOARD}-value`);
    expect(bar()).not.toBeNull();
    expect(screen.getByTestId('design-mode-save')).toBeEnabled();
    expect(results()).toEqual([
      { key: DASHBOARD, label: 'Pipeline dashboard', outcome: 'failed', reason: 'Dashboard has unpublished changes in App Studio' },
      { key: 'app-menu', label: 'App menu', outcome: 'not-sent', reason: 'Pipeline dashboard' },
    ]);
  });

  it('when the referenced item saves, the menu is sent after it and the mode leaves', async () => {
    const sent: string[] = [];
    const commit = async (value: string) => {
      sent.push(value);
    };
    render(
      <Shell>
        <Stager name="app-menu" commit={commit} options={{ references: [DASHBOARD] }} />
        <Stager name={DASHBOARD} commit={commit} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage app-menu'));
    fireEvent.click(screen.getByText(`stage ${DASHBOARD}`));

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();

    expect(sent).toEqual([`${DASHBOARD}-value`, 'app-menu-value']);
    expect(bar()).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('designModeCommitOrder: references first, otherwise first staged; unstaged references and circles keep staged order', () => {
    const changes = new Map<string, { references?: readonly string[] }>([
      ['menu', { references: ['dashboard/a', 'report/gone'] }],
      ['pins', {}],
      ['dashboard/a', { references: ['report/b'] }],
      ['report/b', {}],
    ]);
    expect(designModeCommitOrder(changes)).toEqual(['pins', 'report/b', 'dashboard/a', 'menu']);

    const circle = new Map<string, { references?: readonly string[] }>([
      ['x', { references: ['y'] }],
      ['y', { references: ['x'] }],
      ['z', {}],
    ]);
    expect(designModeCommitOrder(circle)).toEqual(['z', 'x', 'y']);
    expect(designModeCommitOrder(new Map([['self', { references: ['self'] }]]))).toEqual(['self']);
  });
});

describe('the save lists every item it held (objectstack#39369)', () => {
  it('saved, failed with its reason, and not sent; the saved one leaves the staging area, the rest stay', async () => {
    const later = vi.fn(async () => {});
    render(
      <Shell>
        {/* Pins and tabs stage with no label: the list names them from their key's prefix. */}
        <Stager name={pinsChangeKey('crm_lead')} commit={async () => {}} />
        <Stager
          name={recordTabsChangeKey('crm_lead')}
          commit={async () => {
            throw new Error('Package is read-only');
          }}
        />
        <Stager name="unlabelled" commit={later} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage object-pins:crm_lead'));
    fireEvent.click(screen.getByText('stage record-tabs:crm_lead'));
    fireEvent.click(screen.getByText('stage unlabelled'));

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();

    expect(later).not.toHaveBeenCalled();
    expect(staged('object-pins:crm_lead')).toBe('');
    expect(staged('record-tabs:crm_lead')).toBe('record-tabs:crm_lead-value');
    expect(staged('unlabelled')).toBe('unlabelled-value');
    expect(toastError).toHaveBeenCalledWith('Some changes were not saved: Package is read-only');

    // The list opens under the bar, one row per item, in the order sent.
    const list = await screen.findByTestId('design-mode-results');
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => [row.getAttribute('data-outcome'), row.textContent])).toEqual([
      ['saved', 'Header buttons: crm_leadSaved'],
      ['failed', 'Tabs: crm_leadNot saved: Package is read-only'],
      ['not-sent', 'Another changeNot sent: still staged for the next save.'],
    ]);
    // No row shows a staged key.
    expect(list.textContent).not.toMatch(/object-pins:|record-tabs:|unlabelled/);

    // Put away, its button goes with it; the next save that stops lists again.
    fireEvent.click(screen.getByTestId('design-mode-results-dismiss'));
    expect(screen.queryByTestId('design-mode-results-toggle')).toBeNull();
    expect(results()).toBeNull();

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    expect(results()?.map((r) => [r.key, r.outcome])).toEqual([
      ['record-tabs:crm_lead', 'failed'],
      ['unlabelled', 'not-sent'],
    ]);

    // 「Cancel」 drops the list with what was staged.
    fireEvent.click(screen.getByTestId('design-mode-cancel'));
    fireEvent.click(screen.getByText('enter'));
    expect(results()).toBeNull();
  });

  it('a save that saves everything leaves no list behind', async () => {
    render(
      <Shell>
        <Stager name="menu" commit={async () => {}} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage menu'));
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    expect(bar()).toBeNull();
    fireEvent.click(screen.getByText('enter'));
    expect(results()).toBeNull();
  });
});

describe('an item with no label is named from its key, never by it (objectstack#39369)', () => {
  const t = ((key: string, o?: Record<string, unknown>) =>
    String(o?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(o?.[name] ?? ''))) as never;
  it("reads the pins' and the tabs' own key builders, and any other key as a generic change", () => {
    expect(designModeItemName(pinsChangeKey('crm_lead'), t)).toBe('Header buttons: crm_lead');
    expect(designModeItemName(recordTabsChangeKey('crm_lead'), t)).toBe('Tabs: crm_lead');
    expect(designModeItemName(designModeItemKey('dashboard', 'pipeline'), t)).toBe('Another change');
    expect(designModeItemName('object-pins:', t)).toBe('Another change');
  });
});

describe('what a reload costs is said in the bar (objectstack#39369)', () => {
  it('only while something is staged', () => {
    render(
      <Shell>
        <Stager name="menu" commit={async () => {}} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    expect(screen.queryByTestId('design-mode-not-kept')).toBeNull();
    fireEvent.click(screen.getByText('stage menu'));
    expect(screen.getByTestId('design-mode-not-kept')).toHaveTextContent('Unsaved changes are not kept if the page reloads.');
  });
});

describe('the menu references the items its entries open (objectstack#39369)', () => {
  it('every dashboard, report, page, object list and view, at every depth; no link', () => {
    const menu = [
      { id: 'a', type: 'dashboard', dashboardName: 'pipeline' },
      {
        id: 'g',
        type: 'group',
        children: [
          { id: 'b', type: 'report', reportName: 'won_deals' },
          { id: 'c', type: 'object', objectName: 'crm_lead' },
          { id: 'd', type: 'object', objectName: 'crm_lead', viewName: 'mine' },
        ],
      },
      { id: 'e', type: 'page', pageName: 'welcome' },
      { id: 'f', type: 'url', url: 'https://example.com' },
    ];
    expect(new Set(menuReferences(menu))).toEqual(
      new Set([
        designModeItemKey('dashboard', 'pipeline'),
        designModeItemKey('report', 'won_deals'),
        designModeItemKey('object', 'crm_lead'),
        designModeItemKey('view', 'crm_lead.mine'),
        designModeItemKey('page', 'welcome'),
      ]),
    );
  });
});
