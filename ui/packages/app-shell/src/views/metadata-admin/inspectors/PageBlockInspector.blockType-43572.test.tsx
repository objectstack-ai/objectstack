// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43572 — the Type field of a page block is a searchable pick over
 * the palette's blocks, never loses the stored value, and names the block a
 * slip was probably meant to be.
 */

import '@testing-library/jest-dom/vitest';
// The near-miss check reaches this through a dynamic import: its first load is paid at collection.
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';

vi.mock('../useMetadata', () => {
  const c: Record<string, unknown> = { get: async () => null, list: async () => [] };
  c.withPreviewDrafts = () => c;
  return { useMetadataClient: () => c, useMetadataTypes: () => ({ entries: [] }) };
});

import { PageBlockInspector } from './PageBlockInspector';
import { BLOCK_TYPE_META } from '../previews/block-types';
import { nearestKnownBlockType } from '../previews/blockTypeNearMiss';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

afterEach(cleanup);

function Host({ type, onType, readOnly = false }: { type: string; onType?: (t: unknown) => void; readOnly?: boolean }) {
  const [draft, setDraft] = React.useState<Record<string, unknown>>({
    name: 'home',
    regions: [{ name: 'main', components: [{ id: 'b', type, properties: { label: 'Kept' } }] }],
  });
  return (
    <PageBlockInspector
      type="page"
      name="home"
      draft={draft}
      selection={{ kind: 'block', id: 'regions[0].components[0]' }}
      onPatch={(patch: Record<string, unknown>) => setDraft((d) => {
        const next = { ...d, ...patch } as any;
        onType?.(next.regions[0].components[0]);
        return next;
      })}
      onClearSelection={() => {}}
      readOnly={readOnly}
      locale="zh-CN"
    />
  );
}

const field = () => screen.getByRole('combobox', { name: '类型' });
function search(text: string) {
  fireEvent.click(field());
  fireEvent.change(document.querySelector('[cmdk-input]')!, { target: { value: text } });
  return within(document.querySelector<HTMLElement>('[cmdk-list]')!);
}

describe('PageBlockInspector — the Type field (objectstack#43572)', () => {
  it('offers every palette block by its name in the reader\'s language, the technical name beside it', () => {
    render(<Host type="object-metric" />);
    expect(field()).toHaveTextContent('指标');
    fireEvent.click(field());
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(Object.keys(BLOCK_TYPE_META).length);
    expect(options.map((o) => o.textContent)).toContain('指标 object-metric');
  });

  it.each([['its Chinese name', '看板'], ['its technical name', 'object-kanban']])('finds a block by %s, and stores the technical one', (_by, typed) => {
    const wrote = vi.fn();
    render(<Host type="object-metric" onType={wrote} />);
    fireEvent.click(search(typed).getAllByRole('option')[0]);
    expect(wrote).toHaveBeenLastCalledWith({ id: 'b', type: 'object-kanban', properties: { label: 'Kept' } });
    expect(field()).toHaveTextContent('看板');
  });

  it('keeps a stored name nobody knows, and says nothing about one that resembles no block', async () => {
    const wrote = vi.fn();
    render(<Host type="acme-weather" onType={wrote} />);
    expect(await nearestKnownBlockType('acme-weather')).toBeUndefined();
    expect(field()).toHaveTextContent('acme-weather');
    expect(screen.queryByTestId('block-type-near-miss')).toBeNull();
    expect(wrote).not.toHaveBeenCalled();
  });

  it('still takes a typed custom name', () => {
    const wrote = vi.fn();
    render(<Host type="object-metric" onType={wrote} />);
    fireEvent.click(search('acme-weather').getByRole('option'));
    expect(wrote).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'acme-weather' }));
    expect(field()).toHaveTextContent('acme-weather');
  });

  it('keeps a slip, names the block it is close to, and drops the line once that block is picked', async () => {
    render(<Host type="object-metirc" />);
    expect(field()).toHaveTextContent('object-metirc');
    await waitFor(() => expect(screen.getByTestId('block-type-near-miss')).toHaveTextContent('没有这个名称的区块。你是不是想用“指标 (object-metric)”？'));
    fireEvent.click(search('object-metric').getAllByRole('option')[0]);
    expect(screen.queryByTestId('block-type-near-miss')).toBeNull();
  });

  it('a read-only page shows the value and offers no change', () => {
    render(<Host type="object-metirc" readOnly />);
    expect(field()).toHaveTextContent('object-metirc');
    expect(field()).toBeDisabled();
  });
});

describe('nearestKnownBlockType (objectstack#43572)', () => {
  it('answers the palette\'s spelling for a slip in a name with a namespace', async () => {
    expect(await nearestKnownBlockType('page:tbas')).toBe('page:tabs');
  });

  it.each([
    ['page-tabs', 'page:tabs'],
    ['element-text', 'element:text'],
    ['record-details', 'record:details'],
  ])('answers the palette\'s spelling when only the separator is wrong: %s', async (type, known) => {
    expect(await nearestKnownBlockType(type)).toBe(known);
  });

  it('a block the running app registers is known, loaded or not yet', async () => {
    ComponentRegistry.registerLazy('object-metrik', () => new Promise(() => {}));
    expect(await nearestKnownBlockType('object-metrik')).toBeUndefined();
  });

  it('answers a block the app registers and the palette lacks', async () => {
    ComponentRegistry.registerLazy('acme-timesheet', () => new Promise(() => {}));
    expect(await nearestKnownBlockType('acme-timehseet')).toBe('acme-timesheet');
  });
});
