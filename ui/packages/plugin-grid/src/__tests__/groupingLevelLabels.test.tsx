/**
 * A grouping level's own heading (`GroupingFieldSchema.label`) and its empty
 * group's word (`GroupingFieldSchema.nullLabel`).
 *
 * One field can mean different things in two grids on one page (an agent in
 * one, an OAuth client in the next), so a level may name its own heading; a
 * level that names none keeps the field's label. The empty group reads the
 * level's `nullLabel` where it declares one and the grid's own empty word
 * ("Empty") otherwise. Both are presentation only: the groups and their counts
 * are the same either way.
 *
 * Rows in hand, no `I18nProvider`: the standalone path, where the reader's
 * language is the default `en`, so an inline locale map resolves its `en` entry.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { afterEach } from 'vitest';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';
import type { DataSource, ObjectGridSchema } from '@object-ui/types';

registerAllFields();
afterEach(cleanup);

const rows = [
  { id: '1', name: 'Token A', client: 'console' },
  { id: '2', name: 'Token B', client: null },
  { id: '3', name: 'Token C', client: 'console' },
];

function renderGrouped(level: Record<string, unknown>) {
  const schema: any = {
    type: 'object-grid' as const,
    objectName: 'test_object',
    columns: [
      { field: 'name', label: 'Name' },
      { field: 'client', label: 'Client ID' },
    ],
    data: { provider: 'value', items: rows },
    grouping: { fields: [{ field: 'client', ...level }] },
  };
  return render(
    <ActionProvider>
      <ObjectGrid schema={schema} />
    </ActionProvider>,
  );
}

const captions = () =>
  Array.from(document.querySelectorAll('.group-label-caption')).map((el) => el.textContent);
const groupLabels = () =>
  Array.from(document.querySelectorAll('.group-label')).map((el) => el.textContent);

async function drawn() {
  await waitFor(() => expect(groupLabels().length).toBe(2));
  return { captions: captions(), labels: groupLabels() };
}

describe('grouping level heading (`label`)', () => {
  it('shows the level label in place of the field label', async () => {
    renderGrouped({ label: 'OAuth client' });
    const { captions: c } = await drawn();
    expect(c).toEqual(['OAuth client', 'OAuth client']);
  });

  it('resolves an inline locale map in the reader\'s language', async () => {
    renderGrouped({ label: { en: 'Agent', 'zh-CN': '智能体' } });
    const { captions: c } = await drawn();
    expect(c).toEqual(['Agent', 'Agent']);
  });

  it('falls back to the field label when the level names none', async () => {
    renderGrouped({});
    const { captions: c } = await drawn();
    expect(c.length).toBe(2);
    expect(c).not.toContain('OAuth client');
    // The field's own caption, whatever its spelling — never empty.
    for (const caption of c) expect(caption).toMatch(/client/i);
  });
});

describe('empty group word (`nullLabel`)', () => {
  it('names the empty group with the level nullLabel', async () => {
    renderGrouped({ nullLabel: 'No client' });
    const { labels } = await drawn();
    expect(labels).toContain('No client');
    expect(labels).toContain('console');
    expect(labels).not.toContain('Empty');
  });

  it('resolves an inline locale map in the reader\'s language', async () => {
    renderGrouped({ nullLabel: { en: 'No client', 'zh-CN': '无客户端' } });
    const { labels } = await drawn();
    expect(labels).toContain('No client');
  });

  it('falls back to the grid empty word when the level names none', async () => {
    renderGrouped({});
    const { labels } = await drawn();
    expect(labels).toContain('Empty');
    expect(labels).not.toContain('No client');
  });
});

/* ── Server-grouped path ─────────────────────────────────────────────────── */
//
// The path every object-bound grid on a real data source takes: no inline
// rows, and a source that answers the group header query. The grid rebuilds
// the levels it hands the header query from the keys that query compiles, so
// the level text has to be put back by field name.

const OBJECT = 'oauth_token';
const SERVER_ROWS: Array<Record<string, unknown>> = [
  { id: '1', name: 'Token A', client: 'console', scope: 'read' },
  { id: '2', name: 'Token B', client: null, scope: 'read' },
  { id: '3', name: 'Token C', client: 'console', scope: 'write' },
];

/** The `FilterCondition` subset the compiled group queries use. */
function matches(row: Record<string, unknown>, cond: unknown): boolean {
  if (cond === undefined || cond === null) return true;
  return Object.entries(cond as Record<string, unknown>).every(([key, value]) => {
    if (key === '$and') return (value as unknown[]).every((c) => matches(row, c));
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const op = value as Record<string, unknown>;
      if ('$eq' in op) return row[key] === op.$eq;
      if ('$null' in op) return op.$null ? row[key] == null : row[key] != null;
      throw new Error(`double: unsupported operator ${JSON.stringify(op)}`);
    }
    return row[key] === value;
  });
}

function serverSource(fields: Record<string, unknown>) {
  return {
    queryGroupHeaders: vi.fn(async (_object: string, query: { where?: unknown; groupBy?: string[] }) => {
      const groupBy = query.groupBy ?? [];
      const buckets = new Map<string, number>();
      for (const row of SERVER_ROWS.filter((r) => matches(r, query.where))) {
        const key = JSON.stringify(groupBy.map((f) => row[f] ?? null));
        buckets.set(key, (buckets.get(key) ?? 0) + 1);
      }
      return [...buckets.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, count]) => {
          const values = JSON.parse(key) as unknown[];
          return { ...Object.fromEntries(groupBy.map((f, i) => [f, values[i]])), count };
        });
    }),
    find: vi.fn(async (_object: string, params: Record<string, unknown>) => {
      const matching = SERVER_ROWS.filter((r) => matches(r, params.$filter));
      return { data: matching, total: matching.length };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields })),
  };
}

const FIELDS = {
  id: { type: 'text', label: 'Id' },
  name: { type: 'text', label: 'Name' },
  client: { type: 'text', label: 'Client ID' },
  scope: { type: 'text', label: 'Scope' },
};

function renderServerGrouped(levels: Array<Record<string, unknown>>, fields: Record<string, unknown> = FIELDS) {
  const ds = serverSource(fields);
  render(
    <ActionProvider>
      <ObjectGrid
        schema={{
          type: 'object-grid',
          objectName: OBJECT,
          columns: ['name', 'client', 'scope'],
          grouping: { fields: levels },
        } as unknown as ObjectGridSchema}
        dataSource={ds as unknown as DataSource}
      />
    </ActionProvider>,
  );
  return ds;
}

describe('the server-grouped path draws the level text too', () => {
  it('names the empty group with the level nullLabel', async () => {
    const ds = renderServerGrouped([{ field: 'client', label: 'OAuth client', nullLabel: 'No client' }]);
    await waitFor(() => expect(groupLabels().length).toBe(2));
    // The header query ran: these groups are the server's, not rows in hand.
    expect(ds.queryGroupHeaders).toHaveBeenCalled();
    expect(groupLabels()).toContain('No client');
    expect(groupLabels()).not.toContain('Empty');
    expect(captions()).toEqual(['OAuth client', 'OAuth client']);
  });

  it('the level text never enters the header query', async () => {
    const ds = renderServerGrouped([{ field: 'client', nullLabel: 'No client' }]);
    await waitFor(() => expect(groupLabels()).toContain('No client'));
    for (const [, query] of ds.queryGroupHeaders.mock.calls) {
      expect(JSON.stringify(query)).not.toContain('No client');
    }
  });

  it('CONTROL — a level with no nullLabel keeps the grid empty word', async () => {
    renderServerGrouped([{ field: 'client' }]);
    await waitFor(() => expect(groupLabels().length).toBe(2));
    expect(groupLabels()).toContain('Empty');
  });
});

describe('a level is found by its field, not its depth', () => {
  // The first authored level groups by a field only the draft adds: the grid
  // drops it and groups by `client` alone, now at depth 0.
  const draftFirst = { ...FIELDS, scope: { ...FIELDS.scope, _draftOnly: true } };

  it('keeps the heading and empty word of a level that moved up a depth', async () => {
    renderServerGrouped(
      [
        { field: 'scope', label: 'Access scope', nullLabel: 'No scope' },
        { field: 'client', label: 'OAuth client', nullLabel: 'No client' },
      ],
      draftFirst,
    );
    await waitFor(() => expect(groupLabels().length).toBe(2));
    expect(captions()).toEqual(['OAuth client', 'OAuth client']);
    expect(groupLabels()).toContain('No client');
    expect(captions()).not.toContain('Access scope');
  });
});
