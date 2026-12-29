/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack#40179 — `record:related_list` bound by `parentDataSource` waits
 * with the list's own skeleton, and its no-parent sentence reads the bundle.
 *
 * Measured before the change: with the parent read merely delayed the block
 * drew a one-bar placeholder, but on the console the session's organization
 * is not known until the organization list answers, so a binding filtered by
 * `{current_org_id}` was read with the placeholder as written, answered no
 * row, and drew the English absence sentence until the organization landed
 * and rows replaced it. The console now says the session is still resolving
 * (`FilterScopeProvider resolving`), and the bound read waits for it.
 *
 * Every case mounts the REAL registration through `SchemaRenderer`, as a page
 * does, with the REAL `RelatedList` beneath it.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { FilterScopeProvider, SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import type { DataSource, DeclaredNode } from '@object-ui/types';
import { I18nProvider } from '@object-ui/i18n';
import '../../index';

vi.stubGlobal('fetch', (async () => new Response(null, { status: 501 })) as unknown as typeof globalThis.fetch);

const PARENT_OBJECT = 'sys_organization';
const CHILD_OBJECT = 'sys_member';

const SCHEMAS: Record<string, unknown> = {
  [PARENT_OBJECT]: {
    name: PARENT_OBJECT,
    label: 'Organization',
    fields: { name: { name: 'name', type: 'text', label: 'Name' } },
  },
  [CHILD_OBJECT]: {
    name: CHILD_OBJECT,
    label: 'Member',
    fields: {
      name: { name: 'name', type: 'text', label: 'Name' },
      organization_id: { name: 'organization_id', type: 'text', label: 'Organization' },
    },
  },
};

type Row = Record<string, unknown>;

/** Parent reads answer the row whose id the `$filter` names, after `parentGate` opens. */
function makeAdapter(parents: Row[], children: Row[]) {
  let open: () => void = () => {};
  const parentGate = new Promise<void>((resolve) => { open = resolve; });
  const find = vi.fn(async (object: string, params?: Record<string, unknown>) => {
    if (object === PARENT_OBJECT) {
      await parentGate;
      const filter = JSON.stringify(params?.$filter ?? '');
      const out = parents.filter((r) => filter.includes(`"${String(r.id)}"`)).slice(0, 1);
      return { data: out, total: out.length };
    }
    if (object === CHILD_OBJECT) {
      const scope = (params?.$filter ?? {}) as Record<string, unknown>;
      const rows = children.filter((row) => Object.entries(scope).every(([k, v]) => row[k] === v));
      return { data: rows.map((r) => ({ ...r })), total: rows.length };
    }
    return { data: [], total: 0 };
  });
  return {
    adapter: {
      find,
      findOne: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => true),
      getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
      onMutation: () => () => {},
    },
    openParentRead: () => open(),
    parentReads: () => find.mock.calls.filter(([o]) => o === PARENT_OBJECT).map(([, p]) => p as Record<string, unknown>),
  };
}

const ORGS: Row[] = [{ id: 'org-1', name: 'Acme' }];
const MEMBERS: Row[] = [{ id: 'm-1', name: 'Alice', organization_id: 'org-1' }];

/** The cloud members page's binding: the session's active organization, one row. */
const CURRENT_ORGANIZATION = {
  object: PARENT_OBJECT,
  filter: [{ field: 'id', operator: 'equals', value: '{current_org_id}' }],
  limit: 1,
};

const node = (parentDataSource?: unknown) => ({
  type: 'record:related_list',
  properties: {
    objectName: CHILD_OBJECT,
    relationshipField: 'organization_id',
    columns: ['name'],
    title: 'Members',
    ...(parentDataSource === undefined ? {} : { parentDataSource }),
  },
});

/** Every sentence the block can draw in place of its rows: none may show while it waits. */
function expectNoErrorShapedFace() {
  expect(screen.queryByTestId('record-related-list-parent-absent')).not.toBeInTheDocument();
  expect(screen.queryByTestId('record-related-list-parent-datasource-error')).not.toBeInTheDocument();
  expect(screen.queryByTestId('record-related-list-datasource-error')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(/no parent record|could not be/i);
}

/** The pending face: the list's heading and its placeholder rows. */
function expectPendingSkeleton() {
  const pending = screen.getByTestId('record-related-list-pending');
  expect(pending).toHaveTextContent('Members');
  expect(screen.getAllByTestId('record-related-list-pending-row')).toHaveLength(3);
  expect(screen.getByTestId('record-related-list-parent-loading-record')).toHaveAttribute('aria-busy', 'true');
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

afterEach(() => cleanup());

describe('record:related_list — pending parent draws the list skeleton (objectstack#40179)', () => {
  it('a delayed parent read → heading + placeholder rows until it answers, then the rows', async () => {
    const { adapter, openParentRead } = makeAdapter(ORGS, MEMBERS);
    render(
      <FilterScopeProvider currentUserId="u-1" currentOrgId="org-1">
        <SchemaRendererProvider dataSource={adapter as unknown as DataSource}>
          <SchemaRenderer schema={node(CURRENT_ORGANIZATION) as unknown as DeclaredNode} />
        </SchemaRendererProvider>
      </FilterScopeProvider>,
    );
    await flush();
    expectPendingSkeleton();
    expectNoErrorShapedFace();

    await act(async () => { openParentRead(); });
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    expect(screen.queryByTestId('record-related-list-pending')).not.toBeInTheDocument();
  });

  it('the session organization not known yet → no parent read, the skeleton, then the rows once it lands', async () => {
    const { adapter, openParentRead, parentReads } = makeAdapter(ORGS, MEMBERS);
    openParentRead();
    let settle: () => void = () => {};
    const Host = () => {
      const [org, setOrg] = React.useState<string | null>(null);
      settle = () => setOrg('org-1');
      return (
        <FilterScopeProvider currentUserId="u-1" currentOrgId={org} resolving={org === null}>
          <SchemaRendererProvider dataSource={adapter as unknown as DataSource}>
            <SchemaRenderer schema={node(CURRENT_ORGANIZATION) as unknown as DeclaredNode} />
          </SchemaRendererProvider>
        </FilterScopeProvider>
      );
    };
    render(<Host />);
    // Long enough for a read sent now to have answered "no row" and drawn the absence.
    await flush();
    await flush();
    expectPendingSkeleton();
    expectNoErrorShapedFace();
    expect(parentReads()).toEqual([]);

    await act(async () => { settle(); });
    expect(await screen.findByText('Alice')).toBeInTheDocument();
    // Read once, with the organization filled in, never with the placeholder.
    expect(parentReads().map((p) => JSON.stringify(p.$filter))).toEqual([expect.stringContaining('org-1')]);
  });

  it('CONTROL — the session settled with no organization → the loud absence, as before', async () => {
    const { adapter, openParentRead, parentReads } = makeAdapter(ORGS, MEMBERS);
    openParentRead();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <FilterScopeProvider currentUserId="u-1" currentOrgId={null}>
        <SchemaRendererProvider dataSource={adapter as unknown as DataSource}>
          <SchemaRenderer schema={node(CURRENT_ORGANIZATION) as unknown as DeclaredNode} />
        </SchemaRendererProvider>
      </FilterScopeProvider>,
    );
    const absent = await screen.findByTestId('record-related-list-parent-absent');
    expect(absent).toHaveTextContent(`No “${PARENT_OBJECT}” record matches this related list’s parent binding`);
    expect(parentReads().length).toBeGreaterThan(0);
    vi.restoreAllMocks();
  });

  it('CONTROL — a related list with no `parentDataSource` never draws the pending face', async () => {
    const { adapter } = makeAdapter(ORGS, MEMBERS);
    render(
      <FilterScopeProvider currentUserId="u-1" currentOrgId={null} resolving>
        <SchemaRendererProvider dataSource={adapter as unknown as DataSource}>
          <SchemaRenderer schema={node() as unknown as DeclaredNode} />
        </SchemaRendererProvider>
      </FilterScopeProvider>,
    );
    await flush();
    expect(screen.queryByTestId('record-related-list-pending')).not.toBeInTheDocument();
    expect(screen.queryByTestId('record-related-list-parent-loading-record')).not.toBeInTheDocument();
  });
});

describe('record:related_list — the no-parent sentence reads the bundle (objectstack#40179)', () => {
  const EXPECTED: Record<string, string> = {
    'zh-CN': `没有与此相关列表的父记录绑定匹配的“${PARENT_OBJECT}”记录`,
    'ja-JP': `この関連リストの親バインディングに一致する「${PARENT_OBJECT}」レコードがない`,
    'es-ES': `Ningún registro «${PARENT_OBJECT}» coincide con el vínculo principal`,
  };
  for (const [language, sentence] of Object.entries(EXPECTED)) {
    it(`under ${language} the absence is drawn in that language`, async () => {
      const { adapter, openParentRead } = makeAdapter([], MEMBERS);
      openParentRead();
      render(
        <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
          <SchemaRendererProvider dataSource={adapter as unknown as DataSource}>
            <SchemaRenderer schema={node({ object: PARENT_OBJECT, limit: 1 }) as unknown as DeclaredNode} />
          </SchemaRendererProvider>
        </I18nProvider>,
      );
      const absent = await screen.findByTestId('record-related-list-parent-absent');
      expect(absent).toHaveTextContent(sentence);
      expect(absent).not.toHaveTextContent('No “');
    });
  }
});
