// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44828 — the Related tab reads the studio catalogue. The console's
 * Chinese is asserted with the English it replaced; every other language reads
 * the English one, as the rest of Studio does.
 */

import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
// Reached lazily through `./anchors`; its first load is paid here, at collection.
import '@object-ui/plugin-detail';

const state = vi.hoisted(() => ({ client: { list: (_type: string): Promise<unknown[]> => Promise.resolve([]) } }));
vi.mock('./useMetadata', () => ({ useMetadataClient: () => state.client }));

import { RelatedPanel } from './RelatedPanel';
import { registerBuiltinAnchors } from './anchors';
import { registerMetadataResource } from './registry';

beforeAll(() => {
  registerBuiltinAnchors();
  // A type a plugin anchors: its declared label stands, in every language.
  registerMetadataResource({
    type: 'acme_rule',
    anchors: [{ anchorType: 'object', match: () => false, groupLabel: 'Acme rules' }],
  });
});
beforeEach(() => {
  state.client = {
    list: async (type) => {
      if (type === 'hook') return [{ name: 'on_save', object: 'deal' }];
      if (type === 'flow') throw new Error('HTTP 500');
      return [];
    },
  };
});
afterEach(cleanup);

const parent = { fields: { amount: { label: 'Amount', type: 'number' } }, indexes: [{ fields: [], name: '' }] };

function mount(language: string, type = 'object') {
  return render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <MemoryRouter><RelatedPanel type={type} name="deal" parentItem={parent} onOpen={() => {}} /></MemoryRouter>
    </I18nProvider>,
  );
}

const WORDS = {
  'zh-CN': {
    count: '3 项', search: '搜索相关项…', groups: ['字段', '索引', '内嵌校验规则', '钩子', '页面', '视图', '流程', '权限集', '操作', '仪表盘', '报表'],
    columns: ['名称', '标签'], add: '新建钩子', form: '在“表单”标签页中编辑', failed: '失败：HTTP 500', empty: '这里还没有内容。', unnamed: '(未命名)',
    loading: '正在加载钩子…', scanning: '正在扫描…', title: '没有相关的元数据',
    sentence: '没有元数据类型配置为归属到 acme_none。可以通过 registerMetadataResource 注册。',
  },
  en: {
    count: '3 items', search: 'Search related…', groups: ['Fields', 'Indexes', 'Embedded Validations', 'Hooks', 'Pages', 'Views', 'Flows', 'Permissions', 'Actions', 'Dashboards', 'Reports'],
    columns: ['Name', 'Label'], add: 'New hook', form: 'Edit in Form tab', failed: 'Failed: HTTP 500', empty: 'Nothing here yet.', unnamed: '(unnamed)',
    loading: 'Loading hook…', scanning: 'Scanning…', title: 'No related metadata',
    sentence: 'No metadata types are configured to anchor at acme_none. You can register one via registerMetadataResource.',
  },
};

describe.each(Object.entries(WORDS))('the Related tab in %s (objectstack#44828)', (language, w) => {
  it('its count, search box, headings, buttons and columns', async () => {
    mount(language);
    expect(await screen.findByText(w.count)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(w.search)).toBeInTheDocument();
    for (const heading of [...w.groups, 'Acme rules']) expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByTitle(w.add)).toBeInTheDocument();
    expect(screen.getAllByTitle(w.form)).toHaveLength(3);
    for (const column of w.columns) expect(screen.getAllByRole('columnheader', { name: column })).toHaveLength(3);
    expect(screen.getByText(w.unnamed)).toBeInTheDocument();
    expect(screen.getByText(w.failed)).toBeInTheDocument();
    expect(screen.getAllByText(w.empty).length).toBeGreaterThan(0);
  });

  it('while it scans', async () => {
    state.client = { list: () => new Promise(() => {}) };
    mount(language);
    expect(await screen.findByText(w.scanning)).toBeInTheDocument();
    expect(screen.getByText(w.loading)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(w.search), { target: { value: 'nothing-is-called-this' } });
    expect(screen.queryByText(w.columns[0])).toBeNull();
  });

  it('a type nothing anchors at', async () => {
    const { container } = mount(language, 'acme_none');
    expect(await screen.findByText(w.title)).toBeInTheDocument();
    expect(container).toHaveTextContent(w.sentence);
  });
});

// Last: it registers over the built-in `page`.
it('a built-in type registered with a label of its own reads that label (objectstack#44828)', async () => {
  registerMetadataResource({
    type: 'page',
    anchors: [{ anchorType: 'acme_app', match: () => false, groupLabel: 'Screens' }],
  });
  mount('zh-CN', 'acme_app');
  expect(await screen.findByText('Screens')).toBeInTheDocument();
  expect(screen.queryByText('页面')).not.toBeInTheDocument();
});
