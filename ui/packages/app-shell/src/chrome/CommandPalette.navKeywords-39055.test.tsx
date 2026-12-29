/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette finds a navigation entry by its old name or another alias,
 * and shows every navigation result under its group path (objectstack#39055).
 *
 * A navigation entry declares `keywords`, source-language words; a translation
 * bundle adds a locale's own at `apps.APP.navigation.ID.keywords`. The served
 * app carries the two merged for the viewer's locale (`translateApp`, the add
 * rule: a locale's words add to the source words, never replace them), so the
 * fixture app here is put through the real `translateApp` once per locale,
 * exactly as the `/meta` boundary serves it. A hit that came only through a
 * keyword shows that keyword (「原名 X」); every navigation result shows the
 * groups it sits in before it (「分组 › 页面」).
 *
 * Fixture apps only: Setup's own navigation data and locale packs are another
 * card's.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { translateApp, type TranslationBundle } from '@objectstack/spec/system';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

/** The member holds every permission but `denied_39055`. */
const PERMS = {
  isLoaded: true,
  can: (subject: string) => subject !== 'denied_39055',
  cannot: (subject: string) => subject === 'denied_39055',
  check: () => ({ allowed: true }),
  checkField: () => true,
  getFieldPermissions: () => [],
  getRowFilter: () => undefined,
  getObjectApiOperations: () => undefined,
  roles: [],
  userId: 'u1',
  systemPermissions: undefined,
  hasCapabilities: (perms: string[]) => !perms.includes('denied_39055'),
  hasAnyQueue: undefined,
  objectsUsingQueues: undefined,
};
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => PERMS,
}));

// The record preview's key fields draw through `lazy()`: load the detail entry
// at module scope, so its cost is paid at import (ui/AGENTS.md, lazy boundaries).
import '@object-ui/plugin-detail';

import { CommandPalette } from './CommandPalette';
import { CommandPaletteProvider } from '../context/CommandPaletteProvider';

/** The app as authored, in its source language (English), with source-language keywords. */
const SOURCE_APP = {
  name: 'admin_39055',
  label: 'Admin',
  navigation: [
    { id: 'nav_home', type: 'page', pageName: 'admin_home', label: 'Home' },
    {
      id: 'group_people_org',
      type: 'group',
      label: 'People & Organization',
      children: [
        {
          id: 'nav_position_members',
          type: 'object',
          objectName: 'sys_position_member',
          label: 'Position Members',
          keywords: ['Position Holders'],
        },
        { id: 'nav_business_units', type: 'object', objectName: 'sys_business_unit', label: 'Business Units' },
        {
          id: 'group_people_more',
          type: 'group',
          label: 'More',
          children: [{ id: 'nav_org_chart', type: 'component', componentRef: 'org:chart', label: 'Org Chart' }],
        },
      ],
    },
    {
      id: 'group_configuration',
      type: 'group',
      label: 'Configuration',
      children: [
        { id: 'nav_settings_mail', type: 'url', label: 'Mail Delivery', url: '/apps/admin_39055/system/settings/mail' },
      ],
    },
    {
      // A renamed group: its old name is a keyword of the group itself.
      id: 'group_operations',
      type: 'group',
      label: 'Operations',
      keywords: ['旧组名'],
      children: [
        { id: 'nav_jobs', type: 'url', label: 'Jobs', url: '/apps/admin_39055/system/jobs' },
        { id: 'nav_queues', type: 'url', label: 'Queues', url: '/apps/admin_39055/system/queues' },
        // A permission the member lacks: the sidebar hides it, so the group's keyword does not find it.
        { id: 'nav_secret_ops', type: 'url', label: 'Secret Ops', url: '/apps/admin_39055/system/secret', requiredPermissions: ['denied_39055'] },
      ],
    },
  ],
};

/** The zh-CN bundle: labels, and this locale's own aliases. */
const BUNDLE: TranslationBundle = {
  'zh-CN': {
    apps: {
      admin_39055: {
        navigation: {
          nav_home: { label: '首页' },
          group_people_org: { label: '人员与组织' },
          nav_position_members: { label: '岗位成员', keywords: ['岗位持有人'] },
          nav_business_units: { label: '业务单元', keywords: ['部门', '组织架构'] },
          group_people_more: { label: '更多' },
          nav_org_chart: { label: '组织图' },
          group_configuration: { label: '配置' },
          nav_settings_mail: { label: '邮件投递' },
          group_operations: { label: '运维' },
          nav_jobs: { label: '作业' },
          nav_queues: { label: '队列' },
          nav_secret_ops: { label: '运维密钥' },
        },
      },
    },
  },
};

const OBJECTS = [
  { name: 'sys_position_member', label: '岗位成员' },
  { name: 'sys_business_unit', label: '业务单元', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
];

type Locale = 'zh-CN' | 'en';

function mount(locale: Locale, query: string, path = '/apps/admin_39055/page/admin_home') {
  const app = translateApp(SOURCE_APP, BUNDLE, { locale, defaultLocale: 'en' });
  const language = locale === 'zh-CN' ? 'zh' : 'en';
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: language, detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={[`${path}?palette=1`]}>
        <CommandPaletteProvider>
          <CommandPalette apps={[app]} activeApp={app} objects={OBJECTS} onAppChange={() => {}} />
        </CommandPaletteProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  const input = document.querySelector('[cmdk-input]') as HTMLInputElement | null;
  if (!input) throw new Error('the palette did not open');
  if (query) fireEvent.change(input, { target: { value: query } });
  return input;
}

const NAV_KINDS = ['object', 'dashboard', 'page', 'report', 'component', 'url'];

/** Every navigation entry the palette rendered: its path text, and the keyword hint it shows, if any. */
function navEntries(): Array<{ path: string; keyword?: string }> {
  return Array.from(document.querySelectorAll('[cmdk-item]'))
    .filter((el) => NAV_KINDS.some((kind) => (el.getAttribute('data-value') ?? '').startsWith(`${kind} `)))
    .map((el) => {
      const path = (el.querySelector('[data-testid="palette-nav-entry-path"]')?.textContent ?? '').trim();
      const keyword = el.querySelector('[data-testid="palette-nav-entry-keyword"]')?.textContent?.trim();
      return keyword === undefined ? { path } : { path, keyword };
    });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('objectstack#39055 — a navigation entry is found by its old name', () => {
  it('zh-CN: 岗位持有人 finds 岗位成员 and shows 「原名 岗位持有人」', () => {
    mount('zh-CN', '岗位持有人');
    expect(navEntries()).toEqual([{ path: '人员与组织 › 岗位成员', keyword: '原名 岗位持有人' }]);
  });

  it('zh-CN: 部门 finds 业务单元', () => {
    mount('zh-CN', '部门');
    expect(navEntries()).toEqual([{ path: '人员与组织 › 业务单元', keyword: '原名 部门' }]);
  });

  it('a hit through the entry\'s own label names no keyword: 岗位 finds 岗位成员 by its label', () => {
    mount('zh-CN', '岗位');
    expect(navEntries()).toEqual([{ path: '人员与组织 › 岗位成员' }]);
  });

  it('CONTROL: a word that is neither a label nor a keyword finds no entry', () => {
    mount('zh-CN', '薪资');
    expect(navEntries()).toEqual([]);
  });
});

describe('objectstack#39055 — aliases follow the current locale under the add rule', () => {
  it('a zh keyword matches in zh', () => {
    mount('zh-CN', '组织架构');
    expect(navEntries()).toEqual([{ path: '人员与组织 › 业务单元', keyword: '原名 组织架构' }]);
  });

  it('a source keyword matches in zh and in en', () => {
    mount('zh-CN', 'position holders');
    expect(navEntries()).toEqual([{ path: '人员与组织 › 岗位成员', keyword: '原名 Position Holders' }]);
    cleanup();

    mount('en', 'position holders');
    expect(navEntries()).toEqual([{ path: 'People & Organization › Position Members', keyword: 'Formerly Position Holders' }]);
  });

  it('a zh-only keyword does not match in en', () => {
    mount('en', '岗位持有人');
    expect(navEntries()).toEqual([]);
    cleanup();

    mount('en', '部门');
    expect(navEntries()).toEqual([]);
  });
});

describe('objectstack#39055 — every navigation result shows its group path', () => {
  it('each entry under its groups, outermost first; a top-level entry under none', () => {
    // `m` starts "Members", "Mail" and the group "More", whose entry it lists.
    mount('en', 'm');
    expect(navEntries()).toEqual([
      { path: 'People & Organization › Position Members' },
      { path: 'People & Organization › More › Org Chart' },
      { path: 'Configuration › Mail Delivery' },
    ]);
    cleanup();

    mount('en', 'org chart');
    expect(navEntries()).toEqual([{ path: 'People & Organization › More › Org Chart' }]);
    cleanup();

    mount('en', 'home');
    expect(navEntries()).toEqual([{ path: 'Home' }]);
  });

  it('zh-CN: the group path is in the reader\'s language too', () => {
    mount('zh-CN', '邮件');
    expect(navEntries()).toEqual([{ path: '配置 › 邮件投递' }]);
    cleanup();

    mount('zh-CN', '组织图');
    expect(navEntries()).toEqual([{ path: '人员与组织 › 更多 › 组织图' }]);
  });
});

describe('objectstack#39055 — a keyword hit is an entry found, so it asks for no record', () => {
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
  const createRows = () =>
    Array.from(document.querySelectorAll('[cmdk-item]'))
      .filter((el) => (el.getAttribute('data-value') ?? '').startsWith('create '))
      .map((el) => (el.textContent ?? '').trim());

  it('on an object\'s page, 部门 finds 业务单元 and offers no "create as" row', async () => {
    mount('zh-CN', '部门', '/apps/admin_39055/sys_business_unit');
    await settle();
    expect(navEntries()).toEqual([{ path: '人员与组织 › 业务单元', keyword: '原名 部门' }]);
    expect(createRows()).toEqual([]);
  });

  it('CONTROL: words that find nothing are still offered as a record of the page\'s object', async () => {
    mount('zh-CN', '华东区', '/apps/admin_39055/sys_business_unit');
    await settle();
    expect(createRows()).toEqual(['新建「华东区」为业务单元']);
  });
});

describe('objectstack#39055 — a group\'s keywords (its old name) find the entries under it', () => {
  it('zh-CN: 旧组名 lists the group\'s two visible entries, each naming the group keyword that found it', () => {
    mount('zh-CN', '旧组名');
    expect(navEntries()).toEqual([
      { path: '运维 › 作业', keyword: '原名 旧组名' },
      { path: '运维 › 队列', keyword: '原名 旧组名' },
    ]);
  });

  it('en: the same source keyword finds them in en too', () => {
    mount('en', '旧组名');
    expect(navEntries()).toEqual([
      { path: 'Operations › Jobs', keyword: 'Formerly 旧组名' },
      { path: 'Operations › Queues', keyword: 'Formerly 旧组名' },
    ]);
  });

  it('the group\'s label finds them with no keyword named; an entry hidden from the member is not listed', () => {
    mount('zh-CN', '运维');
    expect(navEntries()).toEqual([{ path: '运维 › 作业' }, { path: '运维 › 队列' }]);
  });

  it('a group-keyword hit is entries found, so it asks for no record', async () => {
    mount('zh-CN', '旧组名', '/apps/admin_39055/sys_business_unit');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const createRows = Array.from(document.querySelectorAll('[cmdk-item]')).filter((el) =>
      (el.getAttribute('data-value') ?? '').startsWith('create '),
    );
    expect(createRows).toEqual([]);
  });
});
