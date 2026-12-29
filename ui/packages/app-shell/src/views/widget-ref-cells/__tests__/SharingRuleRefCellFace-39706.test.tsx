/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39706 — the `sharing-rule-ref` face names the sharing rule a
 * grant's `source_id` holds: a DECLARED rule by name (it has no row), an
 * organization's rule by its `sys_sharing_rule` row id.
 *
 * Every case carries its control:
 *   - the registration goes through the REAL key `widget: 'sharing-rule-ref'`
 *     resolves to;
 *   - nothing is read per cell: the declared list is read once and every row
 *     id asked in one tick goes out as ONE `$in` query;
 *   - only a rule neither list holds draws as deleted; a failed read, a row
 *     that is not a rule grant, or a host with no readers draws the stored
 *     text.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, SchemaRendererProvider, type MetadataContextValue } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { getCellRenderer, resolveCellRendererType, type CellRendererProps } from '@object-ui/fields';
// Imported at module scope so the lazy factory resolves at once (AGENTS.md, flaky-test rule).
import { SharingRuleRefCellFace } from '../WidgetRefCellFaces';
import { SharingRuleRefCell } from '../widget-ref-cell-renderers';

afterEach(() => cleanup());

/** Declared rules, as `GET /meta/sharing_rule` lists them. */
const DECLARED = [
  { name: 'crm_share_open_deals', label: 'Open deals to sales' },
  { name: 'crm_unlabelled_rule' },
];

/** An organization's own rules, as `sys_sharing_rule` rows. */
const ROWS = [
  { id: 'shr_101', name: 'eu_accounts', label: 'EU accounts to EU sales' },
  { id: 'shr_102', name: 'apac_accounts', label: '' },
];

function metadataStore(
  declared: unknown[] | Error = DECLARED,
  status: 'ready' | 'error' = 'ready',
): MetadataContextValue & { ensureType: ReturnType<typeof vi.fn> } {
  return {
    getTypeStatus: () => status,
    apps: [], objects: [], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: vi.fn(async (type: string) => {
      if (type !== 'sharing_rule') return [];
      if (declared instanceof Error) throw declared;
      return declared;
    }),
    getItem: async () => null,
    getItemsByType: () => [],
  } as any;
}

function ruleSource({ fail = false }: { fail?: boolean } = {}) {
  return {
    find: vi.fn(async (object: string, params: any) => {
      if (fail) throw new Error('403');
      const rows = object === 'sys_sharing_rule' ? ROWS : [];
      const ids: string[] | undefined = params?.$filter?.id?.$in;
      return { data: ids ? rows.filter((r) => ids.includes(r.id)) : rows };
    }),
  };
}

interface CellCase {
  value: unknown;
  dependentValues?: Record<string, unknown>;
}

const RULE = { source: 'rule' };

function renderFaces(
  Face: React.FC<CellRendererProps>,
  cells: CellCase[],
  { dataSource, store, language = 'en' }: { dataSource?: any; store?: MetadataContextValue | null; language?: string } = {},
) {
  const body = (
    <SchemaRendererProvider dataSource={dataSource ?? null}>
      {cells.map((c, i) => (
        <div key={i} data-testid={`cell-${i}`}>
          <Face value={c.value} field={{ name: 'source_id', type: 'text' } as any} dependentValues={c.dependentValues} />
        </div>
      ))}
    </SchemaRendererProvider>
  );
  const inner = store ? <MetadataCtx.Provider value={store}>{body}</MetadataCtx.Provider> : body;
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      {inner}
    </I18nProvider>,
  );
}

const cell = (i: number) => screen.getByTestId(`cell-${i}`);
const deletedMark = (i: number) => cell(i).querySelector('[data-slot="sharing-rule-deleted"]');

describe('objectstack#39706 — a rule grant names its sharing rule', () => {
  it('registers the face under the key the declared widget resolves to', () => {
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'sharing-rule-ref' }))).toBe(SharingRuleRefCell);
  });

  it('names a declared rule by name and an organization rule by row id, in one read each', async () => {
    const store = metadataStore();
    const ds = ruleSource();
    const Cell = getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'sharing-rule-ref' }));
    renderFaces(
      Cell,
      [
        { value: 'crm_share_open_deals', dependentValues: RULE },
        { value: 'shr_101', dependentValues: RULE },
        { value: 'crm_unlabelled_rule', dependentValues: RULE },
        { value: 'shr_102', dependentValues: RULE },
      ],
      { dataSource: ds, store },
    );
    await waitFor(() => expect(cell(0)).toHaveTextContent('Open deals to sales'));
    await waitFor(() => expect(cell(1)).toHaveTextContent('EU accounts to EU sales'));
    // No label: the machine name, never blank.
    expect(cell(2)).toHaveTextContent('crm_unlabelled_rule');
    await waitFor(() => expect(cell(3)).toHaveTextContent('apac_accounts'));
    // The hover text is the same name, not the stored id (objectstack#45396).
    expect(cell(1).querySelector('[title]')).toHaveAttribute('title', 'EU accounts to EU sales');
    // One declared-list read, one `$in` over the two ids no declaration holds.
    expect(store.ensureType).toHaveBeenCalledTimes(1);
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(ds.find.mock.calls[0][0]).toBe('sys_sharing_rule');
    expect([...ds.find.mock.calls[0][1].$filter.id.$in].sort()).toEqual(['shr_101', 'shr_102']);
  });

  it('a rule neither list holds draws as deleted in words, with the stored value as its tooltip', async () => {
    renderFaces(SharingRuleRefCellFace, [{ value: 'shr_gone', dependentValues: RULE }, { value: 'shr_101', dependentValues: RULE }], {
      dataSource: ruleSource(),
      store: metadataStore(),
    });
    await waitFor(() => expect(deletedMark(0)).not.toBeNull());
    expect(deletedMark(0)).toHaveTextContent('Deleted rule');
    expect(cell(0)).not.toHaveTextContent('shr_gone');
    expect(deletedMark(0)!.getAttribute('title')).toContain('shr_gone');
    // Control: a live rule in the same read is named.
    await waitFor(() => expect(cell(1)).toHaveTextContent('EU accounts to EU sales'));
    expect(deletedMark(1)).toBeNull();
  });

  it('says "deleted" in the viewer\'s language', async () => {
    renderFaces(SharingRuleRefCellFace, [{ value: 'shr_gone', dependentValues: RULE }], {
      dataSource: ruleSource(),
      store: metadataStore(),
      language: 'zh-CN',
    });
    await waitFor(() => expect(deletedMark(0)).toHaveTextContent('已删除的规则'));
  });

  it('a read that failed is not "deleted": the stored text is drawn', async () => {
    // The rows cannot be read.
    renderFaces(SharingRuleRefCellFace, [{ value: 'shr_101', dependentValues: RULE }], {
      dataSource: ruleSource({ fail: true }),
      store: metadataStore(),
    });
    await waitFor(() => expect(cell(0)).toHaveTextContent('shr_101'));
    await new Promise((r) => setTimeout(r, 0));
    expect(deletedMark(0)).toBeNull();
    cleanup();
    // The declared list cannot be read: a value missing from the rows may still be a declared name.
    const ds = ruleSource();
    renderFaces(SharingRuleRefCellFace, [{ value: 'crm_share_open_deals', dependentValues: RULE }], {
      dataSource: ds,
      store: metadataStore(new Error('500')),
    });
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(cell(0)).toHaveTextContent('crm_share_open_deals');
    expect(deletedMark(0)).toBeNull();    cleanup();
    // The console's real store never rejects: a failed read RESOLVES an empty
    // list and records 'error' as the type's status. Still a failed read.
    const ds3 = ruleSource();
    const quiet = metadataStore([], 'error');
    renderFaces(SharingRuleRefCellFace, [{ value: 'crm_share_open_deals', dependentValues: RULE }], {
      dataSource: ds3,
      store: quiet,
    });
    await waitFor(() => expect(ds3.find).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(quiet.ensureType).toHaveBeenCalledWith('sharing_rule');
    expect(cell(0)).toHaveTextContent('crm_share_open_deals');
    expect(deletedMark(0)).toBeNull();
  });

  it('control: an empty declared list that loaded fine is an answer, so a value no row holds is deleted', async () => {
    renderFaces(SharingRuleRefCellFace, [{ value: 'crm_share_open_deals', dependentValues: RULE }], {
      dataSource: ruleSource(),
      store: metadataStore([], 'ready'),
    });
    await waitFor(() => expect(deletedMark(0)).not.toBeNull());
  });

  it('asks nothing for a row that is not a rule grant, or a host without the readers', async () => {
    const store = metadataStore();
    const ds = ruleSource();
    renderFaces(
      SharingRuleRefCellFace,
      [{ value: 'team_eu', dependentValues: { source: 'team' } }, { value: 'shr_101' }],
      { dataSource: ds, store },
    );
    expect(cell(0)).toHaveTextContent('team_eu');
    expect(cell(1)).toHaveTextContent('shr_101');
    await new Promise((r) => setTimeout(r, 0));
    expect(store.ensureType).not.toHaveBeenCalled();
    expect(ds.find).not.toHaveBeenCalled();
    cleanup();
    // No metadata store: the face cannot tell a miss from a declared rule, so it asks nothing.
    const ds2 = ruleSource();
    renderFaces(SharingRuleRefCellFace, [{ value: 'shr_101', dependentValues: RULE }], { dataSource: ds2 });
    expect(cell(0)).toHaveTextContent('shr_101');
    await new Promise((r) => setTimeout(r, 0));
    expect(ds2.find).not.toHaveBeenCalled();
  });
});
