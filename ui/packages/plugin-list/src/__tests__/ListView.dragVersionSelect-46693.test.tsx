/**
 * A list whose board or calendar writes on a drag reads the version that write
 * is guarded by, also where inline edit is off (objectstack#46693).
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import { SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';

const objectDef = {
  name: 'task',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'text', label: 'Status' },
    due: { type: 'date', label: 'Due' },
  },
};

async function selectFor(extra: Record<string, unknown>, def: unknown = objectDef): Promise<string[]> {
  const find = vi.fn(async (_object: string, _params?: { $select?: string[] }) => ({ data: [], total: 0 }));
  const dataSource = { find, getObjectSchema: vi.fn(async () => def) } as any;
  const schema: any = {
    type: 'list-view', objectName: 'task', viewType: 'grid', columns: ['name'], userActions: { editInline: false }, ...extra,
  };
  render(
    <SchemaRendererProvider dataSource={dataSource}>
      <ListView schema={schema} dataSource={dataSource} />
    </SchemaRendererProvider>,
  );
  await waitFor(() => expect(find.mock.calls.some((c) => c[1]?.$select)).toBe(true));
  return find.mock.calls.map((c) => c[1]?.$select).filter(Boolean).at(-1)!;
}

afterEach(cleanup);

describe('ListView asks for updated_at where a drag writes', () => {
  it('with a board', async () => {
    expect(await selectFor({ kanban: { groupByField: 'status' } })).toContain('updated_at');
  });
  it('with a board on the lane field the object declares', async () => {
    const def = { ...objectDef, stageField: 'status' };
    expect(await selectFor({ viewType: 'kanban' }, def)).toContain('updated_at');
  });
  it('with a calendar', async () => {
    expect(await selectFor({ calendar: { startDateField: 'due', titleField: 'name' } })).toContain('updated_at');
  });
  it('not for a read-only grid alone', async () => {
    expect(await selectFor({})).not.toContain('updated_at');
  });
});
