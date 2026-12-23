// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43646 — changing the object of ONE page block clears the fields
 * the new object does not have, and the panel names them.
 *
 * The REAL inspector inside a host that applies every patch to the draft the
 * next render reads, as the page designer does. The object catalogs are served
 * by a stubbed client, so each row says which object has which field.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';

type Row = Record<string, unknown>;

const TASK = {
  name: 'task',
  fields: {
    status: { type: 'select', label: 'Status' },
    title: { type: 'text', label: 'Task title' },
    priority: { type: 'select', label: 'Priority' },
    estimate: { type: 'number', label: 'Estimate' },
  },
};
const PROJECT = { name: 'project', fields: { status: { type: 'select', label: 'Status' }, name: { type: 'text', label: 'Name' } } };

const get = vi.hoisted(() => vi.fn());
// One client for every render, as the real hook gives.
const client = vi.hoisted(() => {
  const c: Record<string, unknown> = { get, list: vi.fn(async () => []) };
  c.withPreviewDrafts = () => c;
  return c;
});
vi.mock('../useMetadata', () => ({ useMetadataClient: () => client, useMetadataTypes: () => ({ entries: [] }) }));

import { PageBlockInspector } from './PageBlockInspector';
import { blockFieldRows } from './blockObjectRebind';
import { BLOCK_CONFIG } from '../previews/block-config';
// The zh studio catalogue is fetched on demand: resident before any case.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

beforeEach(() => {
  get.mockImplementation(async (_type: string, name: string) => ({ task: TASK, project: PROJECT } as Row)[name] ?? null);
});
afterEach(() => {
  cleanup();
  get.mockReset();
});

function Host({ blocks, writes, selected = 'regions[0].components[0]', locale = 'en-US' }: { blocks: Row[]; writes: Row[][]; selected?: string; locale?: string }) {
  const [draft, setDraft] = React.useState<Row>({
    name: 'home',
    type: 'home',
    regions: [{ name: 'main', components: blocks }],
    slots: { header: blocks[0] },
  });
  return (
    <PageBlockInspector
      type="page"
      name="home"
      draft={draft}
      selection={{ kind: 'block', id: selected }}
      onPatch={(patch: Row) => setDraft((d) => {
        const next: any = { ...d, ...patch };
        writes.push(patch.slots ? next.slots.header : next.regions[0].components);
        return next;
      })}
      onClearSelection={() => {}}
      readOnly={false}
      locale={locale as never}
    />
  );
}

/** The client lists no objects, so the Object picker is its labelled text box. */
function pickObject(name: string) {
  fireEvent.change(screen.getByLabelText('Object'), { target: { value: name } });
}
const notice = () => screen.findByTestId('block-fields-cleared');
/** Every read of `object` has answered: the pickers' own, and the one an object change makes. */
const answered = (object: string) => waitFor(() => {
  const reads = get.mock.settledResults.filter((_, i) => get.mock.calls[i][1] === object).map((r) => r.type);
  expect(reads).not.toHaveLength(0);
  expect(reads).not.toContain('incomplete');
});

const grid = (properties: Row): Row => ({ id: 'g', type: 'object-grid', properties: { objectName: 'task', ...properties } });

describe('PageBlockInspector — a block bound to another object drops the fields it lacks (objectstack#43646)', () => {
  it('a table keeps the columns both objects have and names the ones it lost', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[grid({ columns: ['title', 'status', 'priority', 'id'], pageSize: 10 })]} writes={writes} />);
    expect(screen.queryByTestId('block-fields-cleared')).toBeNull();
    pickObject('project');
    expect(await notice()).toHaveTextContent('Task title (title), Priority (priority)');
    expect(writes.at(-1)![0]).toEqual(grid({ objectName: 'project', columns: ['status', 'id'], pageSize: 10 }));
  });

  it('a table left with no column loses the list, so it draws the new object\'s own columns', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[grid({ columns: ['title', 'priority'] })]} writes={writes} />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({ objectName: 'project' });
  });

  it('the sort and the filter of a table go the same way, though no control edits them', async () => {
    const writes: Row[][] = [];
    const both = { field: 'status', operator: 'equals', value: 'open' };
    render(<Host
      blocks={[grid({
        sort: [{ field: 'priority', order: 'asc' }, { field: 'status', order: 'desc' }],
        filter: [both, { field: 'priority', operator: 'equals', value: 'high' }, { or: [both, { field: 'title', operator: 'equals', value: 'x' }] }],
      })]}
      writes={writes}
    />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({
      objectName: 'project',
      sort: [{ field: 'status', order: 'desc' }],
      filter: [both, { or: [both] }],
    });
  });

  it('a related list: link field, columns stored as objects, sort rows and filter rules', async () => {
    const writes: Row[][] = [];
    render(<Host
      blocks={[{
        id: 'r', type: 'record:related_list',
        properties: {
          objectName: 'task', relationshipField: 'title', title: 'Work',
          columns: [{ field: 'title', width: 200 }, { field: 'status', width: 90 }],
          sort: [{ field: 'priority', order: 'asc' }],
          filter: [{ field: 'priority', operator: 'equals', value: 'high' }],
        },
      }]}
      writes={writes}
    />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({ objectName: 'project', title: 'Work', columns: [{ field: 'status', width: 90 }] });
  });

  it('a legacy string sort is judged by the field, not by its direction word', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[{ id: 'r', type: 'record:related_list', properties: { objectName: 'task', sort: 'status desc', columns: ['title'] } }]} writes={writes} />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({ objectName: 'project', sort: 'status desc' });
  });

  it('a kanban loses its group and title fields', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[{ id: 'k', type: 'object-kanban', properties: { objectName: 'task', groupBy: 'priority', titleField: 'title', cardFields: ['status', 'estimate'] } }]} writes={writes} />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({ objectName: 'project', cardFields: ['status'] });
  });

  it('a block bound through its data source: the fields in its properties and the query beside the object', async () => {
    const writes: Row[][] = [];
    render(<Host
      blocks={[{
        id: 'n', type: 'element:number',
        dataSource: { object: 'task', filter: [{ field: 'priority', operator: 'equals', value: 'high' }], limit: 5 },
        properties: { field: 'estimate', aggregate: 'sum' },
      }]}
      writes={writes}
    />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0]).toEqual({ id: 'n', type: 'element:number', dataSource: { object: 'project', limit: 5 }, properties: { aggregate: 'sum' } });
  });

  it('the block in a record page\'s slot is written back to its slot', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[grid({ columns: ['title', 'status'] })]} writes={writes} selected="slot:header:0" />);
    pickObject('project');
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({ objectName: 'project', columns: ['status'] });
  });

  it('names the fields in Chinese in a Chinese panel', async () => {
    render(<Host blocks={[grid({ columns: ['title', 'priority'] })]} writes={[]} locale="zh-CN" />);
    fireEvent.change(screen.getByLabelText('对象'), { target: { value: 'project' } });
    expect(await notice()).toHaveTextContent('新对象没有这些字段，已从这个区块中移除：Task title (title)、Priority (priority)');
  });

  it('nothing to clear: one write, no notice; other blocks are never touched', async () => {
    const writes: Row[][] = [];
    const other = grid({ columns: ['title'] });
    render(<Host blocks={[grid({ columns: ['status'] }), other]} writes={writes} />);
    pickObject('project');
    await answered('project');
    expect(writes).toHaveLength(1);
    expect(writes[0][1]).toEqual(other);
    expect(screen.queryByTestId('block-fields-cleared')).toBeNull();
  });

  it('a block that is only opened keeps a stale column (never on load)', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[{ id: 'g', type: 'object-grid', properties: { objectName: 'project', columns: ['title'] } }]} writes={writes} />);
    await answered('project');
    expect(writes).toEqual([]);
  });

  it('nothing is cleared when the new object cannot be read, or is not there', async () => {
    const writes: Row[][] = [];
    render(<Host blocks={[grid({ columns: ['title'] })]} writes={writes} />);
    pickObject('nowhere');
    await answered('nowhere');
    get.mockRejectedValue(new Error('offline'));
    pickObject('project');
    await answered('project');
    expect(writes.map((w) => (w[0].properties as Row).columns)).toEqual([['title'], ['title']]);
    expect(screen.queryByTestId('block-fields-cleared')).toBeNull();
  });

  it('an edit made while the catalog loads is kept, and an object left again clears nothing', async () => {
    const writes: Row[][] = [];
    let serve!: () => void;
    const held = new Promise<void>((resolve) => { serve = resolve; });
    get.mockImplementation(async (_t: string, name: string) => {
      if (name === 'project') await held;
      return ({ task: TASK, project: PROJECT } as Row)[name] ?? null;
    });
    const view = render(<Host blocks={[grid({ columns: ['title', 'status'] })]} writes={writes} />);
    pickObject('project');
    fireEvent.change(screen.getByLabelText('Page size'), { target: { value: '7' } });
    await act(async () => { serve(); await held; });
    await notice();
    expect(writes.at(-1)![0].properties).toEqual({ objectName: 'project', columns: ['status'], pageSize: 7 });
    view.unmount();

    const back: Row[][] = [];
    render(<Host blocks={[grid({ columns: ['title', 'status'] })]} writes={back} />);
    pickObject('project');
    pickObject('task');
    await answered('project');
    await answered('task');
    expect(back.at(-1)![0].properties).toEqual({ objectName: 'task', columns: ['title', 'status'] });
  });
});

describe('blockFieldRows — read off the inspector\'s own field table (objectstack#43646)', () => {
  /** Every row, at any depth, whose fields come from the block's own object. */
  const ownFieldRows = (type: string) => BLOCK_CONFIG[type].filter((f) =>
    ('objectFrom' in f && f.objectFrom !== 'page')
    || (f.kind === 'array' && f.itemFields.some((i) => 'objectFrom' in i && i.objectFrom !== 'page')));

  it('covers every field row of every block that picks its own object', () => {
    const bound = Object.keys(BLOCK_CONFIG).filter((type) => BLOCK_CONFIG[type].some((f) => f.kind === 'object-picker'));
    expect(bound.length).toBeGreaterThan(0);
    for (const type of bound) {
      const picker = BLOCK_CONFIG[type].find((f) => f.kind === 'object-picker')!;
      const covered = blockFieldRows(type, picker).map((r) => r.path[1]);
      for (const f of ownFieldRows(type)) expect(covered, `${type}.${f.name}`).toContain(f.name);
    }
  });
});
