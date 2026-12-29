/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `object-grid`'s `label` is an `I18nLabel`, through the registry
 * (objectui#10993, batch 2).
 *
 * `@objectstack/spec` types `label` in `ComponentPropsMap['object-grid']` as
 * `I18nLabel`: a plain string or an inline per-locale map. `ObjectGrid`
 * already resolves every read of it with the spec's `resolveI18nLabel` against
 * `useDisplayLocale()` (the grid title, the export title, the record-detail
 * overlay heading). The registration declared `label` `'string'` only, so the
 * manifest gate reported `type-mismatch` on the legal map; objectui#10993
 * declares the `object` arm. This file is the render half the arm rests on (the
 * `ComponentInput.type` rule: the render site resolves the map, so the arm may
 * be declared); the manifest half is the console's
 * `i18nLabelInputsManifest-10993.test.ts`.
 *
 * `ObjectGrid.overlayTitleInlineLocale-9092.test.tsx` pins the overlay heading
 * on the component mounted directly. This file mounts the node the way a page
 * does, the `{ type, properties }` document through the real `SchemaRenderer`
 * and the registered block, and reads the grid title. No regional locale is
 * provided, so the display locale is the UI language. Every map lists `en`
 * FIRST, so under `zh` a resolver that fell back to `en` or to the first entry
 * would paint English and fail the row. The plain-string row is the control.
 *
 * ⛔ Not `title`. The deprecated `title` is the grid title's fallback when `label`
 * resolves to nothing; its pin is `ObjectGrid.titleI18nLabel-10993.test.tsx`
 * (objectui#10993, batch 3), so this file authors no `title`.
 */

import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRenderer } from '@object-ui/react';
// Registers `object-grid`, the block under test.
import '../index';

registerAllFields();

afterEach(() => cleanup());

/** `en` first on purpose; see the file header. */
const LABEL = { en: 'Accounts', 'zh-CN': '客户' };

const rows = [
  { id: '1', name: 'Alice' },
  { id: '2', name: 'Bob' },
];

/** A JSON document: the node and its `properties` bag, nothing a host adds. */
const doc = (label: unknown) => ({
  type: 'object-grid',
  properties: {
    objectName: 'contacts',
    columns: [{ field: 'name', label: 'Name' }],
    data: { provider: 'value', items: rows },
    label,
  },
});

function mountIn(language: string, label: unknown) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ActionProvider>
        <SchemaRenderer schema={doc(label) as never} />
      </ActionProvider>
    </I18nProvider>,
  );
}

/** The grid title, once the rows are on screen (reachability first). */
async function titleOf(container: HTMLElement): Promise<string> {
  await waitFor(() => expect(container.textContent ?? '').toContain('Alice'));
  expect(container.textContent ?? '').not.toContain('failed to render');
  // objectstack#42612 — drawn as the grid's title above its rows, no longer a
  // `caption` under the last one.
  const title = container.querySelector('[data-testid="object-grid-title"]');
  expect(title, 'the grid rendered no title').not.toBeNull();
  expect(container.querySelector('caption'), 'the title is drawn once, not again as a caption').toBeNull();
  return title?.textContent ?? '';
}

describe('object-grid label resolves an inline locale map through the registry (objectui#10993)', () => {
  it('zh: the grid title paints the zh-CN entry', async () => {
    const { container } = mountIn('zh', LABEL);
    expect(await titleOf(container)).toBe('客户');
    expect(container.textContent ?? '').not.toContain('[object Object]');
  });

  it('en: the grid title paints the en entry', async () => {
    const { container } = mountIn('en', LABEL);
    expect(await titleOf(container)).toBe('Accounts');
  });

  it('CONTROL: a plain-string label renders exactly as authored, under zh', async () => {
    const { container } = mountIn('zh', 'Accounts');
    expect(await titleOf(container)).toBe('Accounts');
  });
});

/**
 * objectstack#42612 — a page that stacks several labelled grids draws each
 * one's label as its title, above its rows, and names its region by it; a grid
 * with no label draws no title at all. One row has no records: the title is
 * the grid's, not the table's, so an empty grid keeps it too.
 */
describe('object-grid draws its label as its title on a page (objectstack#42612)', () => {
  const grid = (label: unknown, items: unknown[]) => ({
    type: 'object-grid',
    properties: {
      objectName: 'contacts',
      columns: [{ field: 'name', label: 'Name' }],
      data: { provider: 'value', items },
      ...(label === undefined ? {} : { label }),
    },
  });

  function mountPage(language: string, nodes: unknown[]) {
    return render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <ActionProvider>
          {nodes.map((node, index) => (
            <SchemaRenderer key={index} schema={node as never} />
          ))}
        </ActionProvider>
      </I18nProvider>,
    );
  }

  const titlesOf = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('[data-testid="object-grid-title"]')).map((el) => el.textContent);

  it('two labelled grids draw both titles, a map in the reader\'s language; an unlabelled grid draws none', async () => {
    const { container } = mountPage('zh', [
      grid({ en: 'Calls by agent', 'zh-CN': '按智能体统计' }, rows),
      grid('Calls by MCP client', [{ id: '3', name: 'Carol' }]),
      grid(undefined, [{ id: '4', name: 'Dave' }]),
    ]);
    await waitFor(() => expect(container.textContent ?? '').toContain('Dave'));
    expect(container.textContent ?? '').not.toContain('failed to render');
    expect(titlesOf(container)).toEqual(['按智能体统计', 'Calls by MCP client']);
    expect(screen.getByRole('region', { name: '按智能体统计' })).toHaveTextContent('Alice');
    expect(screen.getByRole('region', { name: 'Calls by MCP client' })).toHaveTextContent('Carol');
    // The unlabelled grid is as it was: no title, no region, no caption.
    expect(screen.queryAllByRole('region')).toHaveLength(2);
    expect(container.querySelector('caption')).toBeNull();
  });

  it('a labelled grid with no records still draws its title', async () => {
    const { container } = mountPage('en', [grid('Calls by agent', [])]);
    await waitFor(() => expect(container.querySelector('[data-testid="object-grid-empty-state"]')).not.toBeNull());
    expect(titlesOf(container)).toEqual(['Calls by agent']);
  });
});
