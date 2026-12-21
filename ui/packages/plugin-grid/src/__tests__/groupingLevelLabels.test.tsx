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
import { describe, it, expect } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { afterEach } from 'vitest';

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider } from '@object-ui/react';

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
