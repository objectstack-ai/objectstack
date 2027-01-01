// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A new dashboard made from the design mode's 「Add menu item」
 * (objectstack#36364): created, empty, in the package the menu is saved to,
 * before the menu that opens it; refused, with nothing written, where the
 * menu cannot be saved; removed again when the menu is refused.
 *
 * Real subjects: `saveAppMenuWithNewItem` over the real `prepareAppMenuSave`,
 * `writeAppMenu` and `saveDashboardInPlace`; `freeItemName` and
 * `uniqueItemName` over the real pinyin dictionary. The package doors and the
 * metadata client are fakes that record every call.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const emitMetadataRefresh = vi.hoisted(() => vi.fn());
vi.mock('../../assistant/assistantBus', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh,
}));

import { DASHBOARD_WITHOUT_WIDGETS } from '@objectstack/lint';
import type { MetadataSaveAdvisoryEvent, RuntimeAuthoringIssue } from '@object-ui/data-objectstack';
import type { TranslateFn } from '../../providers/saveAdvisoryToast';
import type { Menu } from '../designModeMenuModel';
import type { AppMenuSaveDoors } from '../designModeMenuSave';
import type { NewMenuItem } from '../designModeMenuCreate';

// The `unit` project runs `isolate: false`: a file that ran earlier in the same
// worker and loaded `designModeMenuCreate` leaves a cached copy bound to the
// REAL `emitMetadataRefresh`, and a static import here would read that copy.
// So the modules are taken after `resetModules`, at module scope, where no
// test or hook timeout covers the load. The reset at the end keeps the copy bound
// to the mock from reaching the files that run after this one.
// All of them come from the one fresh graph: the create shares module state with
// the advisory listener (the finding it expects) and with the loaded romanizer.
vi.resetModules();
// Dynamic imports of the code under test: their first load is paid here, never
// inside a case's clock (`check:test-source-alias`).
await import('@objectstack/formula/eval-permissions');
await import('@objectstack/formula/formula-return');
await import('@objectstack/metadata-core');
const { MetadataClient } = await import('@object-ui/data-objectstack');
const { emitSaveAdvisories } = await import('../../providers/saveAdvisoryToast');
const { commitStagedDashboard } = await import('../../views/DashboardInPageEditor');
const { loadHanRomanizer } = await import('../../views/metadata-admin/romanizeHan');
const { inShownOrder, insertEntry, withEntryIds } = await import('../designModeMenuModel');
const {
  NEW_ITEM_SEED_FINDING,
  NEW_MENU_ITEM_KINDS,
  freeItemName,
  isNewMenuItemKind,
  newItemBody,
  saveAppMenuWithNewItem,
  uniqueItemName,
} = await import('../designModeMenuCreate');
afterAll(() => vi.resetModules());

const TEXTS = {
  notListed: 'not listed',
  pendingDraft: 'pending draft',
  noVersion: 'no version',
  notWritable: 'not writable',
  itemPendingDraft: 'item pending draft',
  itemLeft: 'item left',
  itemTaken: async (name: string, packageId: string) => `taken ${name} in ${packageId}`,
};
const ITEM: NewMenuItem = { kind: 'dashboard', name: 'hui_kuan_fen_xi', label: '回款分析' };
const ENTRY = { id: 'nav_item_1', type: 'dashboard', dashboardName: 'hui_kuan_fen_xi' };
const NAVIGATION: Menu = [{ id: 'insights', type: 'group', label: 'Insights', children: [ENTRY] }];
const SERVED: Menu = [{ id: 'insights', type: 'group', label: 'Insights', children: [] }];

type Call = [string, ...unknown[]];

function doors(opts: {
  listed?: boolean;
  writable: boolean;
  version?: string;
  pairWritable?: boolean;
  stored?: Menu;
  ensure?: () => Promise<never>;
  refuse?: (call: Call) => unknown;
}) {
  const calls: Call[] = [];
  const record = async (call: Call) => {
    calls.push(call);
    const refusal = opts.refuse?.(call);
    if (refusal) throw refusal;
    return {};
  };
  const d: AppMenuSaveDoors = {
    listPackages: async () =>
      new Map(
        opts.listed === false
          ? []
          : [['com.acme.crm', { id: 'com.acme.crm', name: 'CRM', writable: opts.writable, manifest: opts.version ? { version: opts.version } : {} }]],
      ),
    ensureCustomization: async (base) => {
      calls.push(['ensure', base]);
      if (opts.ensure) return opts.ensure();
      return { basePackageId: base, packageId: `${base}.custom`, namespace: 'crm_custom', created: true, writable: opts.pairWritable ?? true };
    },
    client: {
      list: async () => [],
      layered: async () => {
        const code = { name: 'crm', label: 'CRM', navigation: opts.stored ?? SERVED };
        return { code, effective: code };
      },
      save: (...args) => record(['save', ...args]),
      publish: (...args) => record(['publish', ...args]),
      reset: (...args) => record(['reset', ...args]),
    },
  };
  return { d, calls };
}

const input = { appName: 'crm', packageId: 'com.acme.crm', served: SERVED, navigation: NAVIGATION, item: ITEM };
const body = newItemBody(ITEM);

beforeAll(async () => {
  await loadHanRomanizer();
});
beforeEach(() => emitMetadataRefresh.mockReset());

describe('a new dashboard from the design mode (objectstack#36364)', () => {
  it('is created empty: a name, the label and no cards', () => {
    expect(body).toEqual({ name: 'hui_kuan_fen_xi', label: '回款分析', widgets: [] });
  });

  it("a writable app: the dashboard is created and published in the app's package, then the menu, in that order", async () => {
    const { d, calls } = doors({ writable: true });
    await saveAppMenuWithNewItem(input, TEXTS, d);
    expect(calls.map(([verb, type]) => `${verb} ${type}`)).toEqual(['save dashboard', 'publish dashboard', 'save app', 'publish app']);
    expect(calls[0]).toEqual(['save', 'dashboard', 'hui_kuan_fen_xi', body, { mode: 'draft', ifNoneMatch: '*', createOnly: true, packageId: 'com.acme.crm' }]);
    expect(calls[1]).toEqual(['publish', 'dashboard', 'hui_kuan_fen_xi', { packageId: 'com.acme.crm' }]);
    expect((calls[2][3] as { navigation: Menu }).navigation).toEqual(NAVIGATION);
    expect(calls[2][4]).toEqual({ mode: 'draft', packageId: 'com.acme.crm', ifNoneMatch: '*' });
  });

  it("an installed app: both go to its customization package, the pair asked of the ensure door before anything is written", async () => {
    const { d, calls } = doors({ writable: false, version: '1.4.0' });
    await saveAppMenuWithNewItem(input, TEXTS, d);
    expect(calls.map(([verb, type]) => `${verb} ${type ?? ''}`.trim())).toEqual([
      'ensure com.acme.crm',
      'save dashboard',
      'publish dashboard',
      'save app',
      'publish app',
    ]);
    // A new dashboard declares no override: it is the pair's own, not a customization of the base's.
    expect(calls[1]).toEqual(['save', 'dashboard', 'hui_kuan_fen_xi', body, { mode: 'draft', ifNoneMatch: '*', createOnly: true, packageId: 'com.acme.crm.custom' }]);
    expect(calls[2]).toEqual(['publish', 'dashboard', 'hui_kuan_fen_xi', { packageId: 'com.acme.crm.custom' }]);
    expect(calls[3][4]).toEqual({ mode: 'draft', packageId: 'com.acme.crm.custom', ifNoneMatch: '*' });
  });

  it.each([
    ['the app’s package is not listed', { listed: false, writable: true }, 'not listed'],
    ['the installed app states no version', { writable: false }, 'no version'],
    ['the customization package is not writable', { writable: false, version: '1.4.0', pairWritable: false }, 'not writable'],
    ['the ensure door refuses', { writable: false, version: '1.4.0', ensure: async () => Promise.reject(new Error('403 walled')) }, '403 walled'],
  ])('where the menu cannot be saved (%s), nothing is created', async (_case, opts, message) => {
    const { d, calls } = doors(opts);
    await expect(saveAppMenuWithNewItem(input, TEXTS, d)).rejects.toThrow(message);
    expect(calls.filter(([verb]) => verb !== 'ensure')).toEqual([]);
  });

  it('a refused menu removes the dashboard it was made for, and the refusal is the menu’s', async () => {
    const refused = Object.assign(new Error('the app publish was refused'), { status: 422 });
    const { d, calls } = doors({ writable: true, refuse: ([verb, type]) => (verb === 'publish' && type === 'app' ? refused : null) });
    await expect(saveAppMenuWithNewItem(input, TEXTS, d)).rejects.toBe(refused);
    expect(calls.map(([verb, type, , opt]) => `${verb} ${type} ${JSON.stringify(opt ?? null)}`)).toEqual([
      'save dashboard {"name":"hui_kuan_fen_xi","label":"回款分析","widgets":[]}',
      'publish dashboard {"packageId":"com.acme.crm"}',
      'save app {"name":"crm","label":"CRM","navigation":[{"id":"insights","type":"group","label":"Insights","children":[{"id":"nav_item_1","type":"dashboard","dashboardName":"hui_kuan_fen_xi"}]}]}',
      'publish app {"packageId":"com.acme.crm"}',
      // The menu's own draft, discarded (`writeAppMenu`).
      'reset app {"state":"draft","packageId":"com.acme.crm"}',
      // The dashboard itself, removed from its package: not only its draft.
      'reset dashboard {"packageId":"com.acme.crm"}',
    ]);
    expect(emitMetadataRefresh).toHaveBeenCalled();
  });

  it('a refused menu whose dashboard cannot be removed says the dashboard was left', async () => {
    const { d } = doors({
      writable: true,
      refuse: ([verb, type, , opt]) =>
        (verb === 'save' && type === 'app') || (verb === 'reset' && type === 'dashboard' && !(opt as { state?: string })?.state)
          ? new Error(`${verb} ${type} refused`)
          : null,
    });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(saveAppMenuWithNewItem(input, TEXTS, d)).rejects.toThrow('save app refused item left');
    err.mockRestore();
  });

  it('a draft already pending under the new name is refused before the menu is written', async () => {
    const conflict = Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' });
    const { d, calls } = doors({ writable: true, refuse: ([verb, type]) => (verb === 'save' && type === 'dashboard' ? conflict : null) });
    // objectstack#40125 — the create says it is one, so its 409 is the taken name, published or draft.
    await expect(saveAppMenuWithNewItem(input, TEXTS, d)).rejects.toThrow('taken hui_kuan_fen_xi in com.acme.crm');
    expect(calls.map(([verb, type]) => `${verb} ${type}`)).toEqual(['save dashboard']);
  });
});

describe('the new dashboard’s machine name (objectstack#36364)', () => {
  it('reads as its name: a Chinese name through its pinyin, else the kind', () => {
    // Word breaks follow the runtime's segmenter; the syllables are the pinyin's.
    expect(uniqueItemName('dashboard', '回款分析', [])).toMatch(/^hui_?kuan_?fen_?xi$/);
    expect(uniqueItemName('dashboard', 'Payment analysis', [])).toBe('payment_analysis');
    expect(uniqueItemName('dashboard', '!!!', [])).toBe('dashboard');
    expect(uniqueItemName('dashboard', 'Payment analysis', ['payment_analysis', 'payment_analysis_2'])).toBe('payment_analysis_3');
  });

  it('is a name no dashboard holds in any package, asked of the server', async () => {
    const held = new Set(['dashboard/payment_analysis']);
    const get = vi.fn(async (type: string, name: string) => (held.has(`${type}/${name}`) ? { name } : null));
    expect(await freeItemName('dashboard', 'Payment analysis', [], { get })).toBe('payment_analysis_2');
    expect(get.mock.calls).toEqual([
      ['dashboard', 'payment_analysis'],
      ['dashboard', 'payment_analysis_2'],
    ]);
  });

  it('a name that cannot be checked is not used', async () => {
    const get = vi.fn(async () => {
      throw new Error('read failed');
    });
    await expect(freeItemName('dashboard', 'Payment analysis', [], { get })).rejects.toThrow('read failed');
  });
});

describe('the new dashboard’s entry in a menu that carries `order` (objectstack#36364 over objectstack#36591)', () => {
  const object = (id: string, label: string, order: number) => ({ id, type: 'object', objectName: `crm_${id}`, label, order });
  /** As stored, authored out of `order`; the sidebar reads Customers, Contacts, Opportunities. */
  const STORED: Menu = [object('opportunity', 'Opportunities', 2), object('contact', 'Contacts', 1), object('customer', 'Customers', 0)];

  it('the entry held between two entries is numbered in that place, and every entry of the level gets its shown place', async () => {
    const served = withEntryIds(inShownOrder(STORED));
    const navigation = insertEntry(served, null, 1, ENTRY);
    const { d, calls } = doors({ writable: true, stored: STORED });
    await saveAppMenuWithNewItem({ ...input, served, navigation }, TEXTS, d);
    expect(calls.map(([verb, type]) => `${verb} ${type}`)).toEqual(['save dashboard', 'publish dashboard', 'save app', 'publish app']);
    const saved = (calls[2][3] as { navigation: Array<{ id: string; order?: number }> }).navigation;
    expect(saved.map((e) => [e.id, e.order])).toEqual([
      ['customer', 0],
      ['nav_item_1', 1],
      ['contact', 2],
      ['opportunity', 3],
    ]);
  });
});

describe('no report is created from the design mode (objectstack#36692)', () => {
  it('a dashboard is the one kind made from a name; a report is made from the reports index', () => {
    expect(NEW_MENU_ITEM_KINDS).toEqual(['dashboard']);
    expect(isNewMenuItemKind('dashboard')).toBe(true);
    expect(isNewMenuItemKind('report')).toBe(false);
  });
});

/**
 * objectstack#39427 item 3, ruling record 7406157162 (B): naming a new
 * dashboard raises no reminder that the dashboard is empty. The create writes
 * that empty dashboard itself and opens it in edit, so the one finding its
 * seed causes on its publish is not toasted back at the admin. Everything
 * else stays loud: any other finding on that write, every finding on the
 * menu's write, and the same reminder on any later publish of a dashboard that
 * is still empty (the on-page editor's Save among them).
 *
 * Real subjects: `saveAppMenuWithNewItem` and `commitStagedDashboard` over the
 * real `MetadataClient`, whose advisory listener is the console's
 * (`emitSaveAdvisories`). Only the server is a fake: it answers each write as
 * the publish door does, with the findings the case names.
 */
describe('a new dashboard is created without a reminder that it is empty (objectstack#39427)', () => {
  /** The finding the runtime gate returns on the publish of a dashboard with no card. */
  const EMPTY: RuntimeAuthoringIssue = {
    severity: 'warning',
    rule: DASHBOARD_WITHOUT_WIDGETS,
    where: 'dashboard "hui_kuan_fen_xi"',
    path: 'dashboards[0].widgets',
    message: 'dashboard "hui_kuan_fen_xi" declares no widgets, so it opens on its header over an empty canvas',
    hint: 'add a widget to the dashboard',
  };
  /** Another finding on the same dashboard's publish. */
  const FILTER: RuntimeAuthoringIssue = {
    severity: 'warning',
    rule: 'dashboard-filter-field-unknown',
    where: 'dashboard "hui_kuan_fen_xi" · filter "region"',
    path: 'dashboards[0].globalFilters[0].field',
    message: 'the filter names `region`, which the object does not declare',
    hint: 'name a field of the object',
  };
  /** A finding on the menu's own publish. */
  const MENU: RuntimeAuthoringIssue = {
    severity: 'warning',
    rule: 'app-navigation-empty',
    where: 'app "crm"',
    path: 'apps[0].navigation',
    message: 'app "crm" has an empty group',
    hint: 'add an entry to the group',
  };
  const VERSION = 'sha256:0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';

  /** i18next-shaped `t`: the inline default with its holes filled. */
  const t: TranslateFn = (key, options) => {
    let out = (options?.defaultValue as string) ?? key;
    for (const [k, v] of Object.entries(options ?? {})) {
      if (k !== 'defaultValue') out = out.split(`{{${k}}}`).join(String(v));
    }
    return out;
  };

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  /**
   * The console's metadata client over a fake server. `advised` names the
   * findings each item's publish returns (`type/name`); `refused` the writes
   * the server refuses (`METHOD type/name[/publish]`).
   */
  function consoleClient(advised: Record<string, RuntimeAuthoringIssue[]>, refused: readonly string[] = []) {
    const requests: string[] = [];
    const events: MetadataSaveAdvisoryEvent[] = [];
    const responses: Record<string, unknown> = {};
    const toasts: Array<{ title: string; description?: string }> = [];
    const sink = { warning: (title: string, options?: { description?: string }) => toasts.push({ title, description: options?.description }) };
    const fetchStub = async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const method = init?.method ?? 'GET';
      requests.push(`${method} ${u.pathname}${u.search}`);
      const m = /\/meta\/([^/]+)\/([^/]+)(\/publish)?$/.exec(u.pathname);
      const item = m ? `${m[1]}/${m[2]}` : u.pathname;
      if (refused.includes(`${method} ${item}${m?.[3] ?? ''}`)) {
        return json({ success: false, error: { code: 'VALIDATION_FAILED', message: 'refused' } }, 422);
      }
      if (method === 'POST' && m?.[3]) {
        const body = { success: true, version: VERSION, seq: 1, message: 'Published', ...(advised[item] ? { advisories: advised[item] } : {}) };
        responses[item] = body;
        return json(body);
      }
      return json({ success: true, version: VERSION, seq: 1 });
    };
    const client = new MetadataClient({
      baseUrl: 'http://test.local',
      fetch: fetchStub as unknown as typeof fetch,
      onSaveAdvisory: (ev) => {
        events.push(ev);
        emitSaveAdvisories(ev, t, sink);
      },
    });
    const { d } = doors({ writable: true });
    const consoleDoors: AppMenuSaveDoors = {
      ...d,
      client: {
        list: async () => [],
        layered: d.client.layered,
        save: (...args) => client.save(...args),
        publish: (...args) => client.publish(...args),
        reset: (...args) => client.reset(...args),
      },
    };
    return { client, consoleDoors, requests, events, responses, toasts };
  }

  it("the finding the create declares is the gate's rule for a dashboard with no card", () => {
    expect(NEW_ITEM_SEED_FINDING).toBe(DASHBOARD_WITHOUT_WIDGETS);
  });

  it('naming a dashboard creates it, empty, with no toast about its empty canvas', async () => {
    const c = consoleClient({ 'dashboard/hui_kuan_fen_xi': [EMPTY] });
    await saveAppMenuWithNewItem(input, TEXTS, c.consoleDoors);
    expect(c.requests.filter((r) => r.startsWith('POST'))).toEqual([
      'POST /api/v1/meta/dashboard/hui_kuan_fen_xi/publish?package=com.acme.crm',
      'POST /api/v1/meta/app/crm/publish?package=com.acme.crm',
    ]);
    expect(c.toasts).toEqual([]);
  });

  it('the door still answers the finding: the publish response and the advisory event carry it unchanged', async () => {
    const c = consoleClient({ 'dashboard/hui_kuan_fen_xi': [EMPTY] });
    await saveAppMenuWithNewItem(input, TEXTS, c.consoleDoors);
    expect(c.responses['dashboard/hui_kuan_fen_xi']).toEqual(expect.objectContaining({ advisories: [EMPTY] }));
    expect(c.events).toEqual([
      { type: 'dashboard', name: 'hui_kuan_fen_xi', door: 'publish', mode: 'publish', advisories: [EMPTY] },
    ]);
  });

  it('any other finding on the same write still toasts, alone', async () => {
    const c = consoleClient({ 'dashboard/hui_kuan_fen_xi': [EMPTY, FILTER] });
    await saveAppMenuWithNewItem(input, TEXTS, c.consoleDoors);
    expect(c.toasts).toHaveLength(1);
    expect(c.toasts[0].title).toBe('Published — the authoring check raised 1 advisory finding(s)');
    expect(c.toasts[0].description).toContain(FILTER.message);
    expect(c.toasts[0].description).not.toContain(EMPTY.rule);
  });

  it("the menu's own findings still toast", async () => {
    const c = consoleClient({ 'dashboard/hui_kuan_fen_xi': [EMPTY], 'app/crm': [MENU] });
    await saveAppMenuWithNewItem(input, TEXTS, c.consoleDoors);
    expect(c.toasts).toHaveLength(1);
    expect(c.toasts[0].description).toContain(MENU.message);
  });

  it("the on-page editor's Save of the dashboard, still empty, raises the reminder", async () => {
    const c = consoleClient({ 'dashboard/hui_kuan_fen_xi': [EMPTY] });
    await saveAppMenuWithNewItem(input, TEXTS, c.consoleDoors);
    expect(c.toasts).toEqual([]);
    await commitStagedDashboard(
      ITEM.name,
      { target: { kind: 'package', packageId: 'com.acme.crm' }, draft: { ...body, label: '回款看板' }, published: body, shipped: null },
      { client: c.client as never, texts: { pendingDraft: 'pending draft', saveFailed: 'save failed', changedElsewhere: 'changed elsewhere' } },
    );
    expect(c.toasts).toHaveLength(1);
    expect(c.toasts[0].description).toContain(`[${EMPTY.rule}]`);
  });

  it('a create the menu refuses leaves nothing behind that would silence a later publish', async () => {
    const c = consoleClient({ 'dashboard/hui_kuan_fen_xi': [EMPTY] }, ['POST app/crm/publish']);
    await expect(saveAppMenuWithNewItem(input, TEXTS, c.consoleDoors)).rejects.toThrow();
    expect(c.toasts).toEqual([]);
    await c.client.publish('dashboard', ITEM.name, { packageId: 'com.acme.crm' });
    expect(c.toasts).toHaveLength(1);
    expect(c.toasts[0].description).toContain(`[${EMPTY.rule}]`);
  });
});

describe('objectstack#40125 — the new dashboard is a create: a name its package holds is taken', () => {
  it('a 409 on the create (a published dashboard of the name) says the taken-name sentence; nothing is published and the menu is not written', async () => {
    const conflict = Object.assign(new Error('dashboard/hui_kuan_fen_xi: this save is a create (createOnly)'), { status: 409, code: 'METADATA_CONFLICT' });
    const { d, calls } = doors({ writable: true, refuse: ([verb, type]) => (verb === 'save' && type === 'dashboard' ? conflict : undefined) });
    await expect(saveAppMenuWithNewItem(input, TEXTS, d)).rejects.toThrow('taken hui_kuan_fen_xi in com.acme.crm');
    expect(calls.map(([verb, type]) => `${verb} ${type}`)).toEqual(['save dashboard']);
    expect((calls[0][4] as { createOnly?: unknown }).createOnly).toBe(true);
  });

  it('CONTROL — any other refusal of the create is thrown as it came', async () => {
    const refused = Object.assign(new Error('forbidden'), { status: 403, code: 'PERMISSION_DENIED' });
    const { d } = doors({ writable: true, refuse: ([verb, type]) => (verb === 'save' && type === 'dashboard' ? refused : undefined) });
    await expect(saveAppMenuWithNewItem(input, TEXTS, d)).rejects.toBe(refused);
  });
});
