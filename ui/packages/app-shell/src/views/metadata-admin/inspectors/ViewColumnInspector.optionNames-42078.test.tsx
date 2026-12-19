// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42078 (and the last of #41738) — the view column inspector names
 * the options of its Alignment, Pinned and Summary selects in the Studio's
 * language.
 *
 * The three selects drew their schema enum with no declared options, so a
 * zh-CN author picked `left` / `center` / `right`, `count_empty` … beside a
 * Chinese inspector, while the prefix Display select (declared options) read
 * Chinese. The view form now declares the three option lists; the platform
 * pack names them per locale and the console overlay copies the zh-CN maps
 * (pinned in `metadata-form-option-names.test.ts`). Pins here:
 *
 *  1. each declared option list is exactly the `ListColumn` schema's enum for
 *     that key (for `summary`, its function arm), so the stored values stay the
 *     enum tokens and a member the spec adds cannot go unnamed;
 *  2. zh-CN: a column's stored align / pinned / summary values read Chinese in
 *     the inspector, and no raw token is drawn as a select's face;
 *  3. a summary stored as its `{ type, field }` object arm keeps its nested
 *     form: declared options name scalar values only, so no picker replaces it;
 *  4. CONTROL — under en the same values read the spec's English names.
 */

import '@testing-library/jest-dom/vitest';
// The column inspector's SchemaForm reaches these dynamic imports; their first
// load is paid at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { viewForm } from '@objectstack/spec/ui';

// The inspector renders FieldsListEditor, whose `useObjectFields` reaches for
// the shared metadata client. The variant below binds no object so the hook
// short-circuits; stub the client so no case can reach the network.
const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { ViewColumnInspector } from './ViewColumnInspector';
import { getListColumnSchema } from '../view-schema';

beforeAll(async () => {
  await loadStudioCatalogue('zh');
});
afterEach(cleanup);

type Field = { field: string; options?: Array<{ value: unknown; label?: string }>; fields?: Field[] };
type Schema = { enum?: unknown[]; anyOf?: Schema[]; oneOf?: Schema[]; properties?: Record<string, Schema> };

/** A child of the `columns` row of the spec's view form, as declared. */
function declaredColumnChild(name: string): Field | undefined {
  for (const section of viewForm.sections ?? []) {
    for (const f of (section.fields ?? []) as Array<string | Field>) {
      if (typeof f !== 'string' && f.field === 'columns') return f.fields?.find((c) => c.field === name);
    }
  }
  throw new Error('viewForm declares no columns row');
}

/** The enum of `ListColumn.<key>` — the key's own, or its one union arm that has one. */
function schemaEnum(key: string): unknown[] {
  const node = (getListColumnSchema() as Schema).properties?.[key];
  if (node?.enum) return node.enum;
  const arms = (node?.anyOf ?? node?.oneOf ?? []).filter((a) => Array.isArray(a.enum));
  expect(arms, `ListColumn.${key} enum arms`).toHaveLength(1);
  return arms[0].enum!;
}

function mount(language: 'zh' | 'en', column: Record<string, unknown>, onPatch = () => {}) {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ViewColumnInspector
        type="view"
        name="tasks"
        draft={{ name: 'tasks', label: 'Tasks', list: { type: 'grid', columns: [column] } }}
        selection={{ kind: 'column', id: 'list.columns[0]' } as never}
        onPatch={onPatch}
        onClearSelection={() => {}}
        onSelectionChange={() => {}}
        readOnly={false}
        locale={(language === 'zh' ? 'zh-CN' : 'en-US') as never}
      />
    </I18nProvider>,
  );
}

const SELECTS = ['align', 'pinned', 'summary'] as const;
const COLUMN = { field: 'amount', align: 'center', pinned: 'left', summary: 'count_empty' };

describe('#42078 — the column’s select options the inspector reads', () => {
  it.each(SELECTS)('%s: the declared options are exactly the ListColumn enum, each with a label', (key) => {
    const declared = declaredColumnChild(key)?.options ?? [];
    expect(declared.map((o) => o.value)).toEqual(schemaEnum(key));
    for (const option of declared) expect(option.label, `${key} ${String(option.value)}`).toMatch(/\S/);
  });
});

describe('#42078 — the column inspector names select options in the Studio’s language', () => {
  it('zh-CN: the stored align, pinned and summary values read Chinese; no raw token is a select face', async () => {
    const { container } = mount('zh', COLUMN);
    await screen.findByText('居中');
    expect(screen.getByText('左侧')).toBeInTheDocument();
    expect(screen.getByText('空值数')).toBeInTheDocument();
    const faces = Array.from(container.querySelectorAll('[role="combobox"]')).map((c) => c.textContent?.trim());
    for (const token of ['center', 'left', 'count_empty']) {
      expect(faces, `raw token ${token}`).not.toContain(token);
    }
  });

  it('a summary stored as { type, field } keeps its nested form, untouched on mount', async () => {
    const onPatch = vi.fn();
    mount('zh', { field: 'amount', summary: { type: 'sum', field: 'amount_in_base_currency' } }, onPatch);
    await screen.findByText('汇总');
    expect(screen.getByDisplayValue('amount_in_base_currency')).toBeInTheDocument();
    expect(screen.queryByText('[object Object]')).toBeNull();
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('CONTROL — en: the same values read the spec’s English option names', async () => {
    mount('en', COLUMN);
    await screen.findByText('Center');
    expect(screen.getByText('Left')).toBeInTheDocument();
    expect(screen.getByText('Count empty')).toBeInTheDocument();
  });
});
