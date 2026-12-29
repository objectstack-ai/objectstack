/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ⌘K palette finds the app's `component` and `url` navigation entries
 * (objectstack#39038).
 *
 * The palette matched only `object`, `dashboard`, `page` and `report` entries,
 * and nearly every Setup page is a `component` entry (审计日志, 回收站, …) or a
 * `url` entry (邮件投递, 本地化, …): searching 邮件 or 审计 in Setup found no
 * page at all. Such an entry is now found by the label the sidebar shows (the
 * server hands the app's navigation already in the viewer's language, so the
 * fixture carries a zh-CN and an en copy of Setup's labels), a component entry
 * also by its `componentRef`, and it opens where its sidebar row's link does.
 *
 * Pinned through the real `CommandPaletteProvider` (opened by its
 * `?palette=1` deep link) with the real navigation gates; where Enter went is
 * read off the router.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

/** The member holds every system permission but `denied_39038`. */
const PERMS = {
  isLoaded: true,
  can: (subject: string) => subject !== 'denied_39038',
  cannot: (subject: string) => subject === 'denied_39038',
  check: () => ({ allowed: true }),
  checkField: () => true,
  getFieldPermissions: () => [],
  getRowFilter: () => undefined,
  getObjectApiOperations: () => undefined,
  roles: [],
  userId: 'u1',
  systemPermissions: undefined,
  hasCapabilities: (perms: string[]) => !perms.includes('denied_39038'),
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

type Labels = Record<'org' | 'users' | 'units' | 'config' | 'localization' | 'mail' | 'diagnostics' | 'audit' | 'bin' | 'mailSecret' | 'help' | 'status', string>;

const ZH: Labels = {
  org: '人员与组织',
  users: '用户',
  units: '业务单元',
  config: '配置',
  localization: '本地化',
  mail: '邮件投递',
  diagnostics: '诊断',
  audit: '审计日志',
  bin: '回收站',
  mailSecret: '邮件密钥',
  help: '帮助中心',
  status: '服务状态',
};
const EN: Labels = {
  org: 'People & Organization',
  users: 'Users',
  units: 'Business Units',
  config: 'Configuration',
  localization: 'Localization',
  mail: 'Mail Delivery',
  diagnostics: 'Diagnostics',
  audit: 'Audit Log',
  bin: 'Recycle Bin',
  mailSecret: 'Mail Secrets',
  help: 'Help Center',
  status: 'Service Status',
};

/** The group each entry sits in: the palette shows an entry under its group path (objectstack#39055). */
const GROUP_OF: Partial<Record<keyof Labels, keyof Labels>> = {
  users: 'org',
  units: 'org',
  localization: 'config',
  mail: 'config',
  mailSecret: 'config',
  audit: 'diagnostics',
  bin: 'diagnostics',
  help: 'diagnostics',
  status: 'diagnostics',
};

/** An entry's text as the palette shows it: 「分组 › 页面」. */
const at = (l: Labels, key: keyof Labels) => `${l[GROUP_OF[key] as keyof Labels]} › ${l[key]}`;

/** Setup's navigation in its own shape: groups of `object`, `url` and `component` entries. */
function setupApp(l: Labels) {
  return {
    name: 'setup',
    label: 'Setup',
    navigation: [
      {
        id: 'group_people_org',
        type: 'group',
        label: l.org,
        children: [
          { id: 'nav_users', type: 'object', objectName: 'sys_user', label: l.users, icon: 'users' },
          { id: 'nav_business_units', type: 'object', objectName: 'sys_business_unit', label: l.units, icon: 'network' },
        ],
      },
      {
        id: 'group_configuration',
        type: 'group',
        label: l.config,
        children: [
          { id: 'nav_settings_localization', type: 'url', label: l.localization, url: '/apps/setup/system/settings/localization', icon: 'globe' },
          { id: 'nav_settings_mail', type: 'url', label: l.mail, url: '/apps/setup/system/settings/mail', icon: 'mail' },
          // A permission the member lacks: the sidebar hides it, so the palette does too.
          { id: 'nav_mail_secret', type: 'component', label: l.mailSecret, componentRef: 'mail:secrets', requiredPermissions: ['denied_39038'] },
        ],
      },
      {
        id: 'group_diagnostics',
        type: 'group',
        label: l.diagnostics,
        children: [
          { id: 'nav_audit_logs', type: 'component', label: l.audit, componentRef: 'audit:log', icon: 'scroll-text' },
          { id: 'nav_recycle_bin', type: 'component', label: l.bin, componentRef: 'data:recycle-bin', icon: 'trash-2' },
          { id: 'nav_packages', type: 'component', label: 'Packages', componentRef: 'developer:packages', params: { face: 'admin' } },
          { id: 'nav_help', type: 'url', label: l.help, url: 'https://help.example.com/setup', target: '_blank' },
          // An address with a scheme in the same tab (`target` omitted reads `_self`).
          { id: 'nav_status', type: 'url', label: l.status, url: 'https://status.example.com/setup' },
        ],
      },
    ],
  };
}

// A business unit takes typed words as its name: the object a "create as" row
// would seed. The user object has no fields, so it offers no such row.
const OBJECTS = [
  { name: 'sys_user', label: 'User' },
  { name: 'sys_business_unit', label: '业务单元', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
];

function Probe() {
  const location = useLocation();
  return <span data-testid="location" data-path={location.pathname} data-search={location.search} />;
}

const DASHBOARD = '/apps/setup/dashboard/system_overview';

function mount(labels: Labels, query: string, path = DASHBOARD) {
  const app = setupApp(labels);
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={[`${path}?palette=1`]}>
        <CommandPaletteProvider>
          <Probe />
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

/** The visible text of every item cmdk rendered whose value starts with one of `kinds`. */
function shown(...kinds: string[]): string[] {
  return Array.from(document.querySelectorAll('[cmdk-item]'))
    .filter((el) => kinds.some((kind) => (el.getAttribute('data-value') ?? '').startsWith(`${kind} `)))
    .map((el) => (el.textContent ?? '').trim());
}

/** Every navigation entry the palette rendered. */
const navEntries = () => shown('object', 'dashboard', 'page', 'report', 'component', 'url');

const item = (text: string) =>
  Array.from(document.querySelectorAll('[cmdk-item]')).find((el) => (el.textContent ?? '').trim() === text) as HTMLElement;

const location = () => {
  const probe = screen.getByTestId('location');
  return `${probe.getAttribute('data-path')}${probe.getAttribute('data-search')}`;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('objectstack#39038 — Setup pages are found by their label', () => {
  it('zh-CN: 邮件 finds 邮件投递, 审计 finds 审计日志, 本地化 finds itself', () => {
    mount(ZH, '邮件');
    expect(navEntries()).toEqual([at(ZH, 'mail')]);
    cleanup();

    mount(ZH, '审计');
    expect(navEntries()).toEqual([at(ZH, 'audit')]);
    cleanup();

    mount(ZH, '本地化');
    expect(navEntries()).toEqual([at(ZH, 'localization')]);
  });

  it('en: mail finds Mail Delivery, audit finds Audit Log, recycle finds Recycle Bin', () => {
    mount(EN, 'mail');
    expect(navEntries()).toEqual([at(EN, 'mail')]);
    cleanup();

    mount(EN, 'audit');
    expect(navEntries()).toEqual([at(EN, 'audit')]);
    cleanup();

    mount(EN, 'recycle');
    expect(navEntries()).toEqual([at(EN, 'bin')]);
  });

  it('a component entry is found by its componentRef too: audit finds 审计日志 under zh-CN', () => {
    mount(ZH, 'audit');
    expect(navEntries()).toEqual([at(ZH, 'audit')]);
  });

  it('a url entry is not found by its address: setup and apps find no page', () => {
    mount(EN, 'setup');
    expect(navEntries()).toEqual([]);
    cleanup();

    mount(EN, 'apps');
    expect(navEntries()).toEqual([]);
  });

  it('an entry the sidebar hides from the member (requiredPermissions) is not found', () => {
    mount(ZH, '密钥');
    expect(navEntries()).toEqual([]);
  });

  it('CONTROL: object entries are found as before, and 时区 names no entry', () => {
    mount(ZH, '用户');
    expect(navEntries()).toEqual([at(ZH, 'users')]);
    cleanup();

    mount(ZH, '时区');
    expect(navEntries()).toEqual([]);
  });
});

describe('objectstack#39038 — a found Setup page opens where its sidebar row does', () => {
  it('a url entry: Enter opens its address', () => {
    const input = mount(ZH, '邮件投递');
    expect(navEntries()).toEqual([at(ZH, 'mail')]);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(location()).toBe('/apps/setup/system/settings/mail');
  });

  it('a component entry: its component route, with its params as the query string', () => {
    mount(EN, 'audit log');
    act(() => {
      fireEvent.click(item(at(EN, 'audit')));
    });
    expect(location()).toBe('/apps/setup/component/audit/log');
    cleanup();

    mount(EN, 'packages');
    act(() => {
      fireEvent.click(item(`${EN.diagnostics} › Packages`));
    });
    expect(location()).toBe('/apps/setup/component/developer/packages?face=admin');
  });

  it('a `_self` url entry with a scheme is a document load: the router cannot make it', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mount(EN, 'service status');
    act(() => {
      fireEvent.click(item(at(EN, 'status')));
    });
    expect(assign).toHaveBeenCalledWith('https://status.example.com/setup');
    expect(open).not.toHaveBeenCalled();
    expect(location()).toBe('/apps/setup/dashboard/system_overview');
  });

  it('a `_blank` url entry opens in a new tab and leaves the page as it is', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mount(ZH, '帮助');
    act(() => {
      fireEvent.click(item(at(ZH, 'help')));
    });
    expect(open).toHaveBeenCalledWith('https://help.example.com/setup', '_blank', 'noopener,noreferrer');
    expect(location()).toBe('/apps/setup/dashboard/system_overview');
  });
});

describe('objectstack#39038 — no create row a query does not ask for', () => {
  /** Lets every row the query draws settle. */
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
  const createRows = () => shown('create');

  it('on Setup\'s dashboard, a query that finds no object offers no create row: 时区, 邮件, 审计', async () => {
    for (const query of ['时区', '邮件', '审计']) {
      mount(ZH, query);
      await settle();
      expect(createRows()).toEqual([]);
      cleanup();
    }
  });

  it('on an object\'s page, words that find nothing are offered as a record of that object, and only that object', async () => {
    mount(ZH, '华东区', '/apps/setup/sys_business_unit');
    await settle();
    expect(createRows()).toEqual(['Create "华东区" as 业务单元']);
  });

  it('on an object\'s page, words that find a Setup page are a search for it: 邮件 offers no create row', async () => {
    mount(ZH, '邮件', '/apps/setup/sys_business_unit');
    await settle();
    expect(navEntries()).toEqual([at(ZH, 'mail')]);
    expect(createRows()).toEqual([]);
  });

  it('CONTROL: a query that names a creatable object still finds its "New" entry', async () => {
    mount(ZH, '业务单元');
    await settle();
    expect(createRows()).toEqual(['New 业务单元']);
  });
});
