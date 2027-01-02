// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29635 — the two pure halves of the reader's own views: which
 * stored rows are the reader's own views of an object, and the `ListView`
 * body Save as my view stores for the list on screen. Every body is parsed
 * with spec's own closed `ListViewSchema`, the schema the server's save rule
 * judges it with.
 */

import { describe, expect, it } from 'vitest';
// The source under test loads these on demand: pay it at collection, never
// inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/spec/kernel';
import { ListViewSchema } from '@objectstack/spec/ui';
import { buildPersonalViewConfig, layListStateOverView, personalViewEntry, personalViewPanelFilters, readPersonalViewRows, withUnservedLevels } from './personalViews';

const row = (extra: Record<string, unknown> = {}) => ({
  id: 'pv_1',
  user_id: 'u1',
  object_name: 'crm_lead',
  label: 'Mine',
  config: { type: 'grid', columns: ['name'] },
  ...extra,
});

describe('readPersonalViewRows', () => {
  it('keeps the reader\'s own rows of this object only, in the order read', () => {
    const rows = [
      row({ id: 'a' }),
      row({ id: 'b', user_id: 'u2' }),
      row({ id: 'c', object_name: 'crm_account' }),
      row({ id: 'd', user_id: { id: 'u1', name: 'Me' } }),
    ];
    expect(readPersonalViewRows(rows, 'crm_lead', 'u1').map((v) => v.id)).toEqual(['a', 'd']);
  });

  it('reads a config stored as JSON text, and drops a row with no readable body', () => {
    const views = readPersonalViewRows(
      [row({ id: 'text', config: '{"type":"kanban","columns":["name"]}' }), row({ id: 'broken', config: '{' })],
      'crm_lead',
      'u1',
    );
    expect(views.map((v) => [v.id, v.config.type])).toEqual([['text', 'kanban']]);
  });

  it('an entry is keyed by the row id and named by the owner\'s name; a body without a type is a grid', () => {
    expect(personalViewEntry({ id: 'pv_1', label: 'Mine', config: { columns: ['name'] } }))
      .toEqual({ columns: ['name'], type: 'grid', id: 'pv_1', label: 'Mine' });
  });
});

describe('buildPersonalViewConfig', () => {
  const VIEW = {
    id: 'crm_lead.open',
    name: 'open',
    label: 'Open leads',
    type: 'grid',
    columns: ['name', 'status', 'city', 'owner'],
    filter: [{ field: 'status', operator: 'equals', value: 'open' }],
    sort: [{ field: 'name', order: 'asc' }],
    hiddenFields: ['owner'],
    // Console decorations that are no list-view body.
    isDefault: true,
    viewKind: 'list',
    object: 'crm_lead',
  };

  it('lays the list on screen over the view, as a ListView bound to the object', () => {
    const built = buildPersonalViewConfig('crm_lead', VIEW, {
      url: {
        filters: { id: 'g', logic: 'and', conditions: [{ id: 'r', field: 'city', operator: 'equals', value: 'Paris' }] } as never,
        sort: [{ field: 'city', order: 'desc' }],
        grouping: { fields: [{ field: 'status', order: 'asc' }] } as never,
      },
      preference: { hiddenFields: ['status'], columnState: { order: ['city', 'name'] }, rowHeight: 'compact' },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const config = built.config;
    expect(ListViewSchema.safeParse(config).success).toBe(true);
    expect(config.data).toEqual({ provider: 'object', object: 'crm_lead' });
    // The view's own condition AND the Filter panel's.
    expect(config.filter).toEqual([
      { field: 'status', operator: 'equals', value: 'open' },
      { field: 'city', operator: 'equals', value: 'Paris' },
    ]);
    expect(config.sort).toEqual([{ field: 'city', order: 'desc' }]);
    expect(config.grouping).toEqual({ fields: [{ field: 'status', order: 'asc' }] });
    // The reader's hidden columns replace the view's, and their order applies.
    expect(config.columns).toEqual(['city', 'name', 'owner']);
    expect(config.hiddenFields).toBeUndefined();
    expect(config.rowHeight).toBe('compact');
    // Identity and console decorations are no part of the body.
    for (const key of ['id', 'name', 'label', 'isDefault', 'viewKind', 'object']) expect(config).not.toHaveProperty(key);
  });

  it('a part the address does not carry is the view\'s own', () => {
    const built = buildPersonalViewConfig('crm_lead', VIEW, { url: {} });
    expect(built.ok && built.config).toMatchObject({
      filter: VIEW.filter,
      sort: VIEW.sort,
      columns: ['name', 'status', 'city'],
    });
  });

  it('refuses a Filter panel group it cannot fold losslessly, instead of storing another record set', () => {
    const nested = { logic: 'and', conditions: [{ logic: 'or', conditions: [{ field: 'city', operator: 'equals', value: 'Paris' }] }] };
    expect(buildPersonalViewConfig('crm_lead', VIEW, { url: { filters: nested as never } })).toEqual({ ok: false, reason: 'nested_group' });
  });
});

/**
 * objectstack#30073 — a personal view's own conditions are Filter panel rows,
 * and 保存 writes the panel back as the view's filter in the stored shape.
 */
describe('personalViewPanelFilters', () => {
  const every = () => true;

  it('reads a stored AND list as one panel row per condition, operator and value as stored', () => {
    const group = personalViewPanelFilters({
      filter: [
        { field: 'stage', operator: 'not_in', value: ['closed_won', 'closed_lost'] },
        { field: 'close_date', operator: 'between', value: ['{quarter_start}', '{quarter_end}'] },
      ],
    }, every);
    expect(group?.logic).toBe('and');
    expect(group?.conditions.map(({ field, operator, value }) => ({ field, operator, value }))).toEqual([
      { field: 'stage', operator: 'not_in', value: ['closed_won', 'closed_lost'] },
      { field: 'close_date', operator: 'between', value: ['{quarter_start}', '{quarter_end}'] },
    ]);
  });

  it('reads the one any-of group the fold writes for an OR panel as an OR group of rows', () => {
    const group = personalViewPanelFilters({
      filter: [{ or: [{ field: 'city', operator: 'equals', value: 'Paris' }, { field: 'city', operator: 'equals', value: 'Rome' }] }],
    }, every);
    expect(group?.logic).toBe('or');
    expect(group?.conditions.map((c) => c.value)).toEqual(['Paris', 'Rome']);
  });

  it('leaves a list the panel cannot hold, a refused field, or no condition where every view keeps its conditions', () => {
    const orBeside = [{ field: 'status', operator: 'equals', value: 'open' }, { or: [{ field: 'city', operator: 'equals', value: 'Paris' }] }];
    expect(personalViewPanelFilters({ filter: orBeside }, every)).toBeUndefined();
    expect(personalViewPanelFilters({ filter: [{ field: 'secret', operator: 'equals', value: 1 }] }, (f) => f !== 'secret')).toBeUndefined();
    expect(personalViewPanelFilters({ filter: [] }, every)).toBeUndefined();
    expect(personalViewPanelFilters({}, every)).toBeUndefined();
  });
});

describe('buildPersonalViewConfig — a view whose conditions the panel holds', () => {
  const OWN_FILTER = [{ field: 'city', operator: 'equals', value: 'Paris' }];
  const VIEW = { id: 'pv_1', label: 'Paris leads', type: 'grid', columns: ['name', 'city'], filter: OWN_FILTER };
  const panelFilters = personalViewPanelFilters(VIEW, () => true);

  it('an untouched panel keeps the stored filter as it is', () => {
    const built = buildPersonalViewConfig('crm_lead', VIEW, { url: { filters: undefined }, panelFilters });
    expect(built.ok && built.config.filter).toEqual(OWN_FILTER);
  });

  it('an edited panel is the whole filter, in the stored shape, never laid over the view\'s own', () => {
    const edited = { id: 'root', logic: 'and', conditions: [{ id: 'view-0', field: 'city', operator: 'equals', value: 'Rome' }] };
    const built = buildPersonalViewConfig('crm_lead', VIEW, { url: { filters: edited as never }, panelFilters });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.config.filter).toEqual([{ field: 'city', operator: 'equals', value: 'Rome' }]);
    expect(ListViewSchema.safeParse(built.config).success).toBe(true);
  });

  it('an emptied panel stores no filter', () => {
    const built = buildPersonalViewConfig('crm_lead', VIEW, {
      url: { filters: { id: 'root', logic: 'and', conditions: [] } as never },
      panelFilters,
    });
    expect(built.ok && built.config.filter).toBeUndefined();
  });

  it('a group the fold cannot write losslessly keeps the refusal', () => {
    const nested = { logic: 'and', conditions: [{ logic: 'or', conditions: [{ field: 'city', operator: 'equals', value: 'Paris' }] }] };
    expect(buildPersonalViewConfig('crm_lead', VIEW, { url: { filters: nested as never }, panelFilters }))
      .toEqual({ ok: false, reason: 'nested_group' });
  });
});

describe('the toolbar\'s quick filters and a removed grouping (objectstack#43728)', () => {
  const chip = { conditions: [['status', 'in', ['done', 'open']]], chipsChanged: true };
  const SHARED = {
    id: 'crm_lead.open', type: 'grid', columns: ['name', 'status'],
    filter: [{ field: 'status', operator: 'not_equals', value: 'lost' }],
    grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] },
    userFilters: { element: 'dropdown', fields: [{ field: 'status', defaultValues: ['open'] }] },
  };
  const panel = { id: 'root', logic: 'and' as const, conditions: [{ id: 'c1', field: 'status', operator: 'not_equals' as const, value: 'open' }] };
  const saved = (view: Record<string, unknown>, state: Parameters<typeof buildPersonalViewConfig>[2]) => {
    const built = buildPersonalViewConfig('crm_lead', view, state);
    if (!built.ok) throw new Error(built.reason);
    expect(ListViewSchema.safeParse(built.config).error?.issues ?? []).toEqual([]);
    return built.config;
  };

  it('the view\'s own, the panel\'s and the chip\'s condition on ONE field are all kept, and the panel can show them', () => {
    const config = saved(SHARED, { url: { filters: panel }, toolbarFilters: chip });
    expect(config.filter).toEqual([
      { field: 'status', operator: 'not_equals', value: 'lost' },
      { field: 'status', operator: 'not_equals', value: 'open' },
      { field: 'status', operator: 'in', value: ['done', 'open'] },
    ]);
    expect(personalViewPanelFilters(config, () => true)?.conditions).toHaveLength(3);
    expect(config.userFilters).toEqual({ element: 'dropdown', fields: [{ field: 'status' }] });
  });

  it('beside an any-of panel the chip stays ANDed: the group is one condition of the list', () => {
    const or = { ...panel, logic: 'or' as const, conditions: [...panel.conditions, { id: 'c2', field: 'name', operator: 'contains' as const, value: 'a' }] };
    expect(saved({ ...SHARED, filter: undefined }, { url: { filters: or }, toolbarFilters: chip }).filter).toEqual([
      { or: [{ field: 'status', operator: 'not_equals', value: 'open' }, { field: 'name', operator: 'contains', value: 'a' }] },
      { field: 'status', operator: 'in', value: ['done', 'open'] },
    ]);
  });

  it('on a view whose panel holds its own conditions, untouched, the chip joins them once', () => {
    const own = [{ field: 'status', operator: 'in', value: ['done', 'open'] }];
    const panelFilters = personalViewPanelFilters({ filter: own }, () => true);
    expect(saved({ ...SHARED, filter: own }, { url: {}, panelFilters, toolbarFilters: chip }).filter).toEqual(own);
  });

  it('chips as the view turns them on write nothing into a shared view', () => {
    const laid = layListStateOverView(SHARED, { url: {}, toolbarFilters: { conditions: [], chipsChanged: false } });
    if (!laid.ok) throw new Error(laid.reason);
    expect(laid.view.filter).toEqual(SHARED.filter);
    expect(laid.view.userFilters).toBe(SHARED.userFilters);
    expect(laid.view.grouping).toBe(SHARED.grouping);
  });

  it('a default chip the reader cleared is not turned on again', () => {
    const config = saved(SHARED, { url: {}, toolbarFilters: { conditions: [], chipsChanged: true } });
    expect(config.filter).toEqual(SHARED.filter);
    expect(config.userFilters).toEqual({ element: 'dropdown', fields: [{ field: 'status' }] });
  });

  it('a condition with no lossless rule refuses the save', () => {
    expect(buildPersonalViewConfig('crm_lead', SHARED, { url: {}, toolbarFilters: { conditions: [{ $or: [] }], chipsChanged: true } }))
      .toEqual({ ok: false, reason: 'nested_group' });
  });

  it('a removed grouping stays removed; an untouched one is the view\'s', () => {
    expect(saved(SHARED, { url: { grouping: null } }).grouping).toBeUndefined();
    expect(saved(SHARED, { url: {} }).grouping).toEqual(SHARED.grouping);
  });
});

/**
 * objectstack#47052 — the reader's column order names the columns their list
 * knows. A column it leaves out (`secret`, a field they may not read) is still
 * in the stored view, for the people who may read it, and keeps its place.
 */
describe('a column the reader is not served keeps its place in the stored view', () => {
  type State = NonNullable<Parameters<typeof layListStateOverView>[1]['preference']>;
  const stored = (columns: unknown[], preference: State, view: Record<string, unknown> = {}) => {
    const shared = layListStateOverView({ id: 'crm_lead.open', type: 'grid', columns, ...view }, { url: {}, preference });
    if (!shared.ok) throw new Error(shared.reason);
    // One of the reader's own views stores the same columns.
    const own = buildPersonalViewConfig('crm_lead', { id: 'pv_1', type: 'grid', columns, ...view }, { url: {}, preference });
    if (!own.ok) throw new Error(own.reason);
    expect(ListViewSchema.safeParse(own.config).error?.issues ?? []).toEqual([]);
    expect(own.config.columns).toEqual(shared.view.columns);
    return shared.view.columns;
  };
  const order = (...names: string[]): State => ({ columnState: { order: names } });

  it.each([
    ['another column moves before it', ['a', 'b', 'secret', 'c', 'd'], ['b', 'a', 'c', 'd'], ['b', 'a', 'secret', 'c', 'd']],
    ['another column moves behind it', ['a', 'b', 'secret', 'c', 'd'], ['a', 'b', 'd', 'c'], ['a', 'b', 'secret', 'd', 'c']],
    ['another column moves past it', ['a', 'b', 'secret', 'c', 'd'], ['b', 'c', 'd', 'a'], ['b', 'secret', 'c', 'd', 'a']],
    ['the column it stood behind moves away', ['a', 'b', 'secret', 'c', 'd'], ['a', 'c', 'd', 'b'], ['a', 'secret', 'c', 'd', 'b']],
    ['its two neighbours trade places', ['a', 'b', 'secret', 'c', 'd'], ['a', 'c', 'b', 'd'], ['a', 'c', 'b', 'secret', 'd']],
    ['another column moves from before it to one place past its neighbour', ['a', 'b', 'secret', 'c', 'd'], ['b', 'c', 'a', 'd'], ['b', 'secret', 'c', 'a', 'd']],
    ['another column moves from behind it to one place before its neighbour', ['a', 'b', 'secret', 'c', 'd'], ['a', 'd', 'b', 'c'], ['a', 'd', 'b', 'secret', 'c']],
    ['several stand together', ['a', 'secret', 'salary', 'b', 'c'], ['a', 'c', 'b'], ['a', 'secret', 'salary', 'c', 'b']],
    ['several stand apart', ['a', 'secret', 'b', 'salary', 'c'], ['b', 'a', 'c'], ['b', 'a', 'secret', 'salary', 'c']],
    ['it stands first', ['secret', 'a', 'b'], ['b', 'a'], ['secret', 'b', 'a']],
    ['it stands last', ['a', 'b', 'secret'], ['b', 'a'], ['b', 'a', 'secret']],
  ])('%s', (_case, columns, named, expected) => {
    expect(stored(columns, order(...named))).toEqual(expected);
  });

  /** Every way to put two unserved columns, `x` before `y`, among the named ones. */
  const withUnserved = (named: string[]) => named.concat('').flatMap((_, i) => named.slice(i).concat('').map((__, d) =>
    [...named.slice(0, i), 'x', ...named.slice(i, i + d), 'y', ...named.slice(i + d)]));
  const without = (columns: unknown[], ...names: string[]) => columns.filter((c) => !names.includes(c as string)).join();
  const saved = (columns: string[], named: string[]) => {
    const result = layListStateOverView({ type: 'grid', columns }, { url: {}, preference: order(...named) });
    return result.ok ? (result.view.columns as string[]) : [];
  };

  it('any one move of up to six columns changes the place of the moved column alone', () => {
    const wrong: string[] = [];
    let seen = 0;
    for (let n = 1; n <= 6; n += 1) {
      const names = 'abcdef'.slice(0, n).split('');
      for (const columns of withUnserved(names)) {
        names.forEach((moved, from) => names.forEach((neighbour, to) => {
          seen += 1;
          const named = names.filter((name) => name !== moved);
          named.splice(to, 0, moved);
          const after = saved(columns, named);
          // A move by one place reads as either of the two columns moved.
          const movedOnes = Math.abs(from - to) === 1 ? [moved, neighbour] : [moved];
          const alone = from === to
            ? after.join() === columns.join()
            : movedOnes.some((name) => without(after, name) === without(columns, name));
          if (!alone) wrong.push(`${columns} moved ${named} stored ${after}`);
        }));
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toBeGreaterThan(0);
  });

  it('any order of up to five columns is stored as left, and the unserved ones keep theirs, together, first and last', () => {
    const orders = (names: string[]): string[][] =>
      names.length < 2 ? [names] : names.flatMap((name) => orders(names.filter((other) => other !== name)).map((rest) => [name, ...rest]));
    const wrong: string[] = [];
    let seen = 0;
    for (let n = 1; n <= 5; n += 1) {
      const names = 'abcde'.slice(0, n).split('');
      const permuted = orders(names);
      for (const columns of withUnserved(names)) {
        for (const named of permuted) {
          seen += 1;
          const after = saved(columns, named);
          const holds = without(after, 'x', 'y') === named.join()
            && after.indexOf('x') < after.indexOf('y') && after.length === columns.length
            && (columns.indexOf('y') !== columns.indexOf('x') + 1 || after.indexOf('y') === after.indexOf('x') + 1)
            && (columns[0] !== 'x' || after[0] === 'x')
            && (columns[n + 1] !== 'y' || after[n + 1] === 'y');
          if (!holds) wrong.push(`${columns} left as ${named} stored ${after}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toBeGreaterThan(0);
  });

  it('its neighbour is hidden, whether or not the order names it', () => {
    const columns = ['a', 'b', 'secret', 'c'];
    expect(stored(columns, { hiddenFields: ['b'] })).toEqual(['a', 'secret', 'c']);
    expect(stored(columns, { ...order('a', 'b', 'c'), hiddenFields: ['b'] })).toEqual(['a', 'secret', 'c']);
    expect(stored(columns, { ...order('c', 'a'), hiddenFields: ['b'] })).toEqual(['c', 'a', 'secret']);
  });

  it('a hidden column shown again, and a field added, stand where the list draws them', () => {
    const columns = ['a', 'b', 'secret', 'c'];
    expect(stored(columns, { ...order('c', 'a', 'b'), hiddenFields: [] })).toEqual(['c', 'a', 'b', 'secret']);
    expect(stored(columns, { ...order('b', 'a', 'c'), addedFields: ['d'] })).toEqual(['b', 'a', 'secret', 'c', 'd']);
  });

  it('is compared with the view as its own `fieldOrder` draws it', () => {
    expect(stored(['a', 'b', 'secret', 'c'], order('b', 'c', 'a'), { fieldOrder: ['c', 'secret', 'b', 'a'] }))
      .toEqual(['b', 'c', 'secret', 'a']);
    // Untouched, a column the view's order leaves out is drawn last, and stays so.
    expect(stored(['a', 'b', 'c'], { hiddenFields: [] }, { fieldOrder: ['c', 'a'] })).toEqual(['c', 'a', 'b']);
  });

  it('keeps its width, label and calculation', () => {
    const secret = { field: 'secret', label: 'Margin', width: 240, align: 'right', summary: 'sum' };
    expect(stored([{ field: 'a', width: 90 }, secret, { field: 'b' }], order('b', 'a')))
      .toEqual([{ field: 'b' }, { field: 'a', width: 90 }, secret]);
  });
});

describe('withUnservedLevels: a grouping saved keeps the levels its reader was not shown (objectstack#46825)', () => {
  const levels = (names: string, order = 'asc') => [...names].map((field) => ({ field, order, collapsed: false })) as never[];
  const kept = (stored: string, chosen: string | null | undefined) => {
    const out = withUnservedLevels(
      { fields: levels(stored, 'desc') },
      chosen == null ? chosen : { fields: levels(chosen) },
      (field) => field !== 'x',
    );
    // `x-`: as the view stores it (`desc`); the reader's own levels are `asc`.
    return out?.fields.map((l) => (l.order === 'desc' ? `${l.field}-` : l.field)).join(' ') ?? out;
  };

  it.each([
    ['xab', 'ab', 'x- a b'],
    ['axb', 'ba', 'b a x-'],
    ['axb', 'abc', 'a x- b c'],
    ['axb', 'b', 'x- b'],
    ['abx', 'abc', 'a b x- c'],
    ['axb', '', 'x-'],
    ['axb', null, 'x-'],
    ['ab', 'ba', 'b a'],
    ['ab', null, null],
    ['axb', undefined, undefined],
  ])('a view grouped by %s, saved as %s, stores %s', (stored, chosen, expected) => {
    expect(kept(stored, chosen)).toBe(expected);
  });
});

describe('a column the view declares `hidden: true` (objectstack#48000)', () => {
  const customer = { field: 'customer', label: 'Company', width: 180, hidden: true };
  const VIEW = { type: 'grid', columns: [{ field: 'name' }, customer, { field: 'amount' }] };
  const lay = (view: Record<string, unknown>, preference?: { hiddenFields: string[] }, display?: { viewType: string }) => {
    const result = layListStateOverView(view, { url: {}, preference, display } as never);
    if (!result.ok) throw new Error(result.reason);
    return result.view;
  };

  it('is drawn by the saved view once the reader showed it', () => {
    const saved = lay(VIEW, { hiddenFields: [] });
    expect(saved.columns).toEqual([{ field: 'name' }, { field: 'customer', label: 'Company', width: 180 }, { field: 'amount' }]);
    // And for somebody who opens that view with no choice of their own.
    expect(lay(saved).columns).toEqual(saved.columns);
  });

  it('stays hidden, its entry kept, while the reader\'s choice still names it', () => {
    const saved = lay(VIEW, { hiddenFields: ['customer', 'amount'] });
    expect(saved.columns).toEqual([{ field: 'name' }, customer]);
    expect(lay(saved).columns).toEqual(saved.columns);
  });

  it('with no choice stays as the view declares it', () => {
    expect(lay(VIEW).columns).toEqual(VIEW.columns);
  });

  it('is no card field of a layout that takes its fields from the columns', () => {
    const view = { ...VIEW, gallery: {} };
    expect(lay(view, undefined, { viewType: 'gallery' }).gallery).toEqual(lay({ ...view, columns: ['name', 'amount'] }, undefined, { viewType: 'gallery' }).gallery);
    expect(lay(view, { hiddenFields: [] }, { viewType: 'gallery' }).gallery)
      .toEqual(lay({ ...view, columns: ['name', 'customer', 'amount'] }, undefined, { viewType: 'gallery' }).gallery);
  });
});
