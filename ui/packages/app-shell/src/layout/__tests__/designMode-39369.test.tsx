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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// Paid during collection, not inside a case's clock: the menu's save path reaches both
// through dynamic imports (`check:test-source-alias`).
import '@objectstack/spec/kernel';
import '@objectstack/formula/eval-permissions';

const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { error: toastError, success: toastSuccess, info: vi.fn() },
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
  type DesignModeCommit,
} from '../designMode';
import { DesignModeBar } from '../DesignModeBar';
import { menuReferences } from '../designModeMenuSave';
import { objectChangeKey } from '../designModeObjectChange';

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
  commit: DesignModeCommit<string>;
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
  toastSuccess.mockReset();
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
        {/* An object's change names itself (objectstack#39376); an unlabelled one is named generically. */}
        <Stager name={objectChangeKey('crm_lead')} commit={async () => {}} options={{ label: 'Header buttons: crm_lead' }} />
        <Stager
          name={objectChangeKey('crm_case')}
          commit={async () => {
            throw new Error('Package is read-only');
          }}
          options={{ label: 'Tabs: crm_case' }}
        />
        <Stager name="unlabelled" commit={later} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage object/crm_lead'));
    fireEvent.click(screen.getByText('stage object/crm_case'));
    fireEvent.click(screen.getByText('stage unlabelled'));

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();

    expect(later).not.toHaveBeenCalled();
    expect(staged('object/crm_lead')).toBe('');
    expect(staged('object/crm_case')).toBe('object/crm_case-value');
    expect(staged('unlabelled')).toBe('unlabelled-value');
    expect(toastError).toHaveBeenCalledWith('Some changes were not saved: Package is read-only');

    // The list opens under the bar, one row per item, in the order sent.
    const list = await screen.findByTestId('design-mode-results');
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => [row.getAttribute('data-outcome'), row.textContent])).toEqual([
      ['saved', 'Header buttons: crm_leadSaved'],
      ['failed', 'Tabs: crm_caseNot saved: Package is read-only'],
      ['not-sent', 'Another changeNot sent: still staged for the next save.'],
    ]);
    // No row shows a staged key.
    expect(list.textContent).not.toMatch(/object\/|unlabelled/);

    // Put away, its button goes with it; the next save that stops lists again.
    fireEvent.click(screen.getByTestId('design-mode-results-dismiss'));
    expect(screen.queryByTestId('design-mode-results-toggle')).toBeNull();
    expect(results()).toBeNull();

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    expect(results()?.map((r) => [r.key, r.outcome])).toEqual([
      ['object/crm_case', 'failed'],
      ['unlabelled', 'not-sent'],
    ]);

    // 「Cancel」 drops the list with what was staged.
    fireEvent.click(screen.getByTestId('design-mode-cancel'));
    fireEvent.click(screen.getByTestId('discard-question-discard'));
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

describe('an item with no label is named generically, never by its key (objectstack#39369, objectstack#39376)', () => {
  const t = ((key: string, o?: Record<string, unknown>) =>
    String(o?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_hole, name: string) => String(o?.[name] ?? ''))) as never;
  it('an object change names itself with its label; a key is never read for a name', () => {
    expect(designModeItemName(objectChangeKey('crm_lead'), t)).toBe('Another change');
    expect(designModeItemName(designModeItemKey('dashboard', 'pipeline'), t)).toBe('Another change');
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

  it('after what a change says of itself, once another one says nothing; saved, the first says so', async () => {
    render(
      <Shell>
        <Stager name="field" commit={async () => {}} options={{ note: 'Not saved: Grade.', savedNote: 'Everyone has Grade.' }} />
        <Stager name="menu" commit={async () => {}} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage field'));
    expect(screen.getByTestId('design-mode-not-kept').textContent).toBe('Not saved: Grade.');
    fireEvent.click(screen.getByText('stage menu'));
    expect(screen.getByTestId('design-mode-not-kept').textContent).toBe('Not saved: Grade. Unsaved changes are not kept if the page reloads.');
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledExactlyOnceWith('Everyone has Grade.'));
  });

  it('and says it once the rest is saved too, when the first save stopped after it', async () => {
    const view = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    render(
      <Shell>
        <Stager name="field" commit={async () => {}} options={{ savedNote: 'Everyone has Grade.' }} />
        <Stager name="view" commit={view} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage field'));
    fireEvent.click(screen.getByText('stage view'));
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await waitFor(() => expect(staged('field')).toBe(''));
    expect(toastSuccess).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('design-mode-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledExactlyOnceWith('Everyone has Grade.'));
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

/**
 * objectstack#41934 — a commit that holds its item (unfinished, so nothing of
 * it is sent) is no failure: no error toast, the held item stays staged with
 * its edits, the items that do not point at it are still saved, an item that
 * points at it is not sent, the mode stays on, and the result list shows the
 * commit's own line, muted.
 */
describe('a held item is listed, not failed (objectstack#41934)', () => {
  const DASHBOARD = designModeItemKey('dashboard', 'qb_board');
  const HELD = 'Not ready to save: Field on item #1 of “Global Filters” needs a value.';

  it('no toast, it stays staged, the rest of the save goes on, and what points at it waits', async () => {
    const sent: string[] = [];
    const commit = vi.fn(async (value: string) => {
      sent.push(value);
    });
    const held = vi.fn(async () => ({ held: HELD }));
    render(
      <Shell>
        <Stager name="app-menu" commit={commit} options={{ label: 'App menu', references: [DASHBOARD] }} />
        <Stager name={DASHBOARD} commit={held} options={{ label: 'Dashboard: QB Board' }} />
        <Stager name={objectChangeKey('crm_lead')} commit={commit} options={{ label: 'Tabs: crm_lead' }} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage app-menu'));
    fireEvent.click(screen.getByText(`stage ${DASHBOARD}`));
    fireEvent.click(screen.getByText('stage object/crm_lead'));

    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();

    expect(held).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(['object/crm_lead-value']);
    expect(toastError).not.toHaveBeenCalled();
    expect(staged(DASHBOARD)).toBe(`${DASHBOARD}-value`);
    expect(staged('app-menu')).toBe('app-menu-value');
    expect(staged('object/crm_lead')).toBe('');
    expect(bar()).not.toBeNull();
    expect(results()).toEqual([
      { key: DASHBOARD, label: 'Dashboard: QB Board', outcome: 'held', reason: HELD },
      // In commit order: the menu right after the item it points at.
      { key: 'app-menu', label: 'App menu', outcome: 'not-sent', reason: 'Dashboard: QB Board' },
      { key: 'object/crm_lead', label: 'Tabs: crm_lead', outcome: 'saved' },
    ]);

    const list = await screen.findByTestId('design-mode-results');
    const row = within(list).getByTestId(`design-mode-result-${DASHBOARD}`);
    expect(row).toHaveAttribute('data-outcome', 'held');
    expect(row).toHaveTextContent(HELD);
    // Muted, as a not-sent line is: only a refusal is drawn as an error.
    expect(row.querySelector('.text-destructive')).toBeNull();
    expect(row.querySelector('.text-muted-foreground')).toHaveTextContent(HELD);
  });

  it('a lone held item keeps the mode on and Save offered, for the edit once it is finished', async () => {
    render(
      <Shell>
        <Stager name={DASHBOARD} commit={async () => ({ held: HELD })} />
      </Shell>,
    );
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText(`stage ${DASHBOARD}`));
    fireEvent.click(screen.getByTestId('design-mode-save'));
    await flush();
    expect(bar()).not.toBeNull();
    expect(staged(DASHBOARD)).toBe(`${DASHBOARD}-value`);
    expect(screen.getByTestId('design-mode-save')).toBeEnabled();
    expect(results()?.map((r) => r.outcome)).toEqual(['held']);
    expect(toastError).not.toHaveBeenCalled();
  });
});
