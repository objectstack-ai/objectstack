/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

// Reached on demand by the module under test: the first load is paid here, at
// collection, never inside a case's clock (`pnpm check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, vi } from 'vitest';
// Paid during collection, not inside a case's clock: Studio's dashboard panels
// reach both through dynamic imports (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import {
  commitStagedDashboard,
  datasetPublishFor,
  filtersSectionLabel,
  openDashboardForEdit,
  withAddedWidget,
  withResizedWidget,
  type StagedDashboard,
} from './DashboardInPageEditor';
import { dashboardHeldEdit } from './studio-design/metadataError';
import { tFormat, type SupportedLocale } from './metadata-admin/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

await loadStudioCatalogue('zh');

/**
 * objectstack#36372 — opening a dashboard for in-page editing, and the two
 * buffer edits the page makes itself (add a card, resize a card). The rest of
 * the buffer's edits are Studio's panels' own `onPatch`.
 */

const listed = (entries: Record<string, { writable: boolean; version?: string }>) => ({
  listPackages: vi.fn(async () =>
    new Map(Object.entries(entries).map(([id, e]) => [id, { writable: e.writable, manifest: { id, version: e.version } } as any])),
  ),
});
const doors = (writable: boolean) => listed({ crm: { writable, version: '3.0.0' } });

const stored = { name: 'exec', label: 'Exec', widgets: [{ id: 'a', type: 'bar' }] };

describe('openDashboardForEdit', () => {
  it('opens the layered effective document of the owning package', async () => {
    const client = {
      getDraft: vi.fn(async () => null),
      layered: vi.fn(async () => ({ code: { name: 'exec' }, effective: stored })),
    };
    await expect(openDashboardForEdit('exec', 'crm', client, { doors: doors(true) })).resolves.toEqual({
      kind: 'ready',
      target: { kind: 'package', packageId: 'crm' },
      doc: stored,
      shipped: { name: 'exec' },
      // objectstack#39372: a read serving no `overlayVersion` pins nothing.
      publishPin: null,
    });
    expect(client.getDraft).toHaveBeenCalledWith('dashboard', 'exec', { packageId: 'crm' });
  });

  it('an installed app with no pair yet opens its base\'s document, reading no pair and creating none', async () => {
    const client = {
      getDraft: vi.fn(async () => null),
      layered: vi.fn(async () => ({ code: stored, effective: stored })),
    };
    // The doors carry no ensure door at all: opening could not create the pair if it tried.
    const opened = await openDashboardForEdit('exec', 'crm', client, { doors: doors(false) });
    expect(opened).toEqual({
      kind: 'ready',
      target: { kind: 'customization', base: 'crm', basedOn: '3.0.0', pair: null },
      doc: stored,
      shipped: stored,
      // objectstack#39372: no pair holds it yet, so its publish pins no row there.
      publishPin: { ifNoneMatch: '*' },
    });
    expect(client.getDraft).not.toHaveBeenCalled();
    expect(client.layered).toHaveBeenCalledTimes(1);
    expect(client.layered).toHaveBeenCalledWith('dashboard', 'exec', { packageId: 'crm' });
  });

  it('into a listed pair that does not hold it yet, opens its base\'s document', async () => {
    const client = {
      getDraft: vi.fn(async () => null),
      layered: vi.fn(async (_t: string, _n: string, o?: { packageId?: string }) =>
        o?.packageId === 'crm' ? { code: stored, effective: stored } : { code: null, effective: null },
      ),
    };
    const pairListed = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    const opened = await openDashboardForEdit('exec', 'crm', client, { doors: pairListed });
    expect(opened).toMatchObject({ kind: 'ready', target: { kind: 'customization', base: 'crm', pair: 'crm.custom' }, doc: stored });
    expect(client.getDraft).toHaveBeenCalledWith('dashboard', 'exec', { packageId: 'crm.custom' });
  });

  it('a pair that holds a customization opens it, with the base as shipped beside it', async () => {
    // objectstack#37031: the panels restore an undone opt-out from `shipped`.
    const shippedDoc = { ...stored, widgets: [{ id: 'a', type: 'bar', filterBindings: { dateRange: 'signed_on' } }] };
    const customized = {
      ...stored,
      overrides: { package: 'crm', basedOn: '3.0.0' },
      widgets: [{ id: 'a', type: 'bar', filterBindings: { dateRange: false } }],
    };
    const client = {
      getDraft: vi.fn(async () => null),
      layered: vi.fn(async () => ({ code: shippedDoc, effective: customized })),
    };
    const pairListed = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    const opened = await openDashboardForEdit('exec', 'crm', client, { doors: pairListed });
    expect(opened).toMatchObject({ kind: 'ready', doc: customized, shipped: shippedDoc });
    expect(client.layered).toHaveBeenCalledTimes(1);
    expect(client.layered).toHaveBeenCalledWith('dashboard', 'exec', { packageId: 'crm.custom' });
  });

  it('an item no package ships opens with nothing shipped', async () => {
    const client = { getDraft: vi.fn(async () => null), layered: vi.fn(async () => ({ code: null, effective: stored })) };
    await expect(openDashboardForEdit('exec', 'crm', client, { doors: doors(true) })).resolves.toMatchObject({
      kind: 'ready',
      shipped: null,
    });
  });

  it('is refused for an installed app where Studio\'s Customize is: the ensure door walled, or no version to declare', async () => {
    const client = { getDraft: vi.fn(async () => null), layered: vi.fn(async () => ({ code: stored, effective: stored })) };
    await expect(openDashboardForEdit('exec', 'crm', client, { doors: doors(false), walled: true })).resolves.toEqual({
      kind: 'refused',
      reason: 'walled',
    });
    expect(client.layered).not.toHaveBeenCalled();
    // A writable package is not customized, so the wall does not apply to it.
    await expect(openDashboardForEdit('exec', 'crm', client, { doors: doors(true), walled: true })).resolves.toMatchObject({ kind: 'ready' });
    await expect(
      openDashboardForEdit('exec', 'crm', client, { doors: listed({ crm: { writable: false } }) }),
    ).resolves.toMatchObject({ kind: 'refused', reason: 'no-version' });
    // An item the pair already declares an override of keeps that declaration: no listed version is owed.
    const customized = { ...stored, overrides: { package: 'crm', basedOn: '2.0.0' } };
    const inPair = {
      getDraft: vi.fn(async () => null),
      layered: vi.fn(async () => ({ code: null, effective: customized })),
    };
    await expect(
      openDashboardForEdit('exec', 'crm', inPair, {
        doors: listed({ crm: { writable: false }, 'crm.custom': { writable: true } }),
      }),
    ).resolves.toMatchObject({ kind: 'ready', doc: customized });
  });

  it('is refused over a pending draft, without reading the document', async () => {
    const client = {
      getDraft: vi.fn(async () => ({ item: { name: 'exec' } })),
      layered: vi.fn(),
    };
    await expect(openDashboardForEdit('exec', 'crm', client, { doors: doors(true) })).resolves.toEqual({
      kind: 'refused',
      reason: 'pending-draft',
    });
    expect(client.layered).not.toHaveBeenCalled();
  });

  it('is refused when there is no package to save into, and when the read fails', async () => {
    const client = { getDraft: vi.fn(async () => null), layered: vi.fn(async () => ({ code: null, effective: null })) };
    await expect(openDashboardForEdit('exec', 'gone', client, { doors: doors(true) })).resolves.toMatchObject({
      kind: 'refused',
      reason: 'no-package',
    });
    await expect(openDashboardForEdit('exec', 'crm', client, { doors: doors(true) })).resolves.toMatchObject({
      kind: 'refused',
      reason: 'load-failed',
    });
    const failing = { getDraft: vi.fn(async () => { throw new Error('500'); }), layered: vi.fn() };
    await expect(openDashboardForEdit('exec', 'crm', failing, { doors: doors(true) })).resolves.toEqual({
      kind: 'refused',
      reason: 'load-failed',
      detail: '500',
    });
  });
});

describe('the page\'s own buffer edits', () => {
  it('adds a card at the end with a fresh id', () => {
    const added = withAddedWidget({ ...stored, widgets: [{ id: 'widget_1', type: 'bar' }] }, 'pie');
    expect(added.id).toBe('widget_2');
    const widgets = added.doc.widgets as Array<{ id: string; type: string }>;
    expect(widgets.map((w) => w.id)).toEqual(['widget_1', 'widget_2']);
    expect(widgets[1].type).toBe('pie');
  });

  it('titles the card in the author’s language (objectstack#44760)', () => {
    const title = (type: string, locale: SupportedLocale) => {
      const { doc, label } = withAddedWidget({ widgets: [] }, type, locale);
      expect((doc.widgets as Array<{ title: string }>)[0].title).toBe(label);
      return label;
    };
    expect(['pie', 'table', 'metric', 'sankey'].map((type) => title(type, 'zh-CN'))).toEqual(['新饼图', '新数据表格', '新指标', '新桑基图']);
    // The menu's "Metric (KPI)" loses its gloss; an acronym keeps its capitals.
    expect(['pie', 'table', 'metric', 'kpi'].map((type) => title(type, 'en-US'))).toEqual(['New pie chart', 'New data table', 'New metric', 'New KPI']);
  });

  it('resizes a card, keeping the coordinates the span does not name', () => {
    const doc = { widgets: [{ id: 'a', type: 'bar', layout: { x: 6, y: 2, w: 3, h: 4 } }, { id: 'b', type: 'bar' }] };
    expect((withResizedWidget(doc, 'a', { w: 4, h: 2 }).widgets as any[])[0].layout).toEqual({ x: 6, y: 2, w: 4, h: 2 });
    // A card with no layout gets the grid's auto placement for its index.
    expect((withResizedWidget(doc, 'b', { w: 2, h: 1 }).widgets as any[])[1].layout).toEqual({ x: 3, y: 0, w: 2, h: 1 });
    // An unknown id changes nothing.
    expect(withResizedWidget(doc, 'zz', { w: 2, h: 1 })).toBe(doc);
  });

  it('finds the panel section that edits the page filters', () => {
    expect(filtersSectionLabel('en-US')).toBe('Filters');
  });
});

describe('where a card\'s New dataset publishes in the design mode (objectstack#39630)', () => {
  it('a writable owning package: the dataset is published there', async () => {
    const publish = datasetPublishFor({ kind: 'package', packageId: 'crm' });
    expect(publish?.packageId).toBe('crm');
    await expect(publish!.pickPackage()).resolves.toBe('crm');
  });

  it('a dashboard an app\'s customization pair owns is a writable package like any other', async () => {
    const publish = datasetPublishFor({ kind: 'package', packageId: 'crm.custom' });
    expect(publish?.packageId).toBe('crm.custom');
    await expect(publish!.pickPackage()).resolves.toBe('crm.custom');
  });

  it('an installed (read-only) app\'s dashboard, saved as an override in its pair: no entry, listed pair or not', () => {
    // Its cards read as the installed package, whose closure does not reach the pair (ADR-0150 D3).
    expect(datasetPublishFor({ kind: 'customization', base: 'crm', basedOn: '3.0.0', pair: null })).toBeNull();
    expect(datasetPublishFor({ kind: 'customization', base: 'crm', basedOn: '3.0.0', pair: 'crm.custom' })).toBeNull();
  });

  it('no package to name, or nothing open: no entry', () => {
    expect(datasetPublishFor({ kind: 'unbound' })).toBeNull();
    expect(datasetPublishFor(null)).toBeNull();
    expect(datasetPublishFor(undefined)).toBeNull();
  });
});

/**
 * objectstack#41934 — the bar's Save holds an unfinished dashboard instead of
 * sending it: a global filter added and left empty (the card's first shape),
 * or one whose Options From names its object but not yet its value and label
 * fields (the card's second shape). Nothing is written, the customization
 * pair is not asked for, and the commit answers the held line Studio's
 * explicit save shows (`dashboardHeldEdit` in the designer's language). A
 * finished filter is written as before.
 */
describe('the bar\'s Save holds an unfinished dashboard, writing nothing (objectstack#41934)', () => {
  const published = { name: 'qb_board', label: 'QB Board', widgets: [] };
  const texts = { pendingDraft: 'pending draft', saveFailed: 'save failed', changedElsewhere: 'changed elsewhere' };
  const fakeClient = () => ({
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => ({ code: null, effective: null })),
    list: vi.fn(async () => []),
    save: vi.fn(async () => ({ success: true })),
    publish: vi.fn(async () => ({ success: true })),
    reset: vi.fn(async () => ({ success: true })),
  });
  const staged = (draft: Record<string, unknown>, target: StagedDashboard['target']): StagedDashboard => ({
    target,
    draft,
    published,
    shipped: null,
  });
  const heldLine = (draft: Record<string, unknown>, locale: 'en-US' | 'zh-CN') =>
    tFormat('engine.studio.held.lineExplicit', locale, { clause: dashboardHeldEdit(draft, locale)!.clause });

  const SHAPES: Array<[string, Record<string, unknown>]> = [
    ['a filter added and left empty', {}],
    ['Options From given its object, not its value and label fields', { field: 'region', optionsFrom: { object: 'qb_parent' } }],
  ];

  for (const [shape, filter] of SHAPES) {
    it(`${shape}: no write, no pair, and the held line; the label edit is not lost`, async () => {
      const draft = { ...published, label: 'QB Board A', globalFilters: [filter] };
      expect(dashboardHeldEdit(draft, 'en-US')).not.toBeNull();
      const client = fakeClient();
      const ensureCustomization = vi.fn(async () => ({ packageId: 'com.example.qb.custom', writable: true }));
      const answer = await commitStagedDashboard(
        'qb_board',
        staged(draft, { kind: 'customization', base: 'com.example.qb', basedOn: '1.0.0', pair: null }),
        { client, texts, locale: 'en-US', doors: { ensureCustomization } as never },
      );
      expect(answer).toEqual({ held: heldLine(draft, 'en-US') });
      expect(client.save).not.toHaveBeenCalled();
      expect(client.publish).not.toHaveBeenCalled();
      expect(ensureCustomization).not.toHaveBeenCalled();
    });
  }

  it('the held line is in the designer\'s language', async () => {
    const draft = { ...published, globalFilters: [{}] };
    const answer = await commitStagedDashboard('qb_board', staged(draft, { kind: 'package', packageId: 'com.example.qb' }), {
      client: fakeClient(),
      texts,
      locale: 'zh-CN',
    });
    expect(answer).toEqual({ held: heldLine(draft, 'zh-CN') });
    expect(heldLine(draft, 'zh-CN')).not.toBe(heldLine(draft, 'en-US'));
  });

  it('CONTROL — a finished filter is written and published, and the commit answers nothing', async () => {
    const draft = { ...published, label: 'QB Board A', globalFilters: [{ field: 'region' }] };
    expect(dashboardHeldEdit(draft, 'en-US')).toBeNull();
    const client = fakeClient();
    const answer = await commitStagedDashboard('qb_board', staged(draft, { kind: 'package', packageId: 'com.example.qb' }), {
      client,
      texts,
      locale: 'en-US',
    });
    expect(answer).toBeUndefined();
    expect(client.save).toHaveBeenCalledWith('dashboard', 'qb_board', expect.objectContaining({ label: 'QB Board A' }), expect.anything());
  });
});
