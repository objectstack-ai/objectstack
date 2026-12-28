// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41802 — the shared "who this really affects" panel, fed by the
 * access-impact door:
 *
 *  1. S23: three holders of the position, three outcomes — loses it all,
 *     unchanged because another position carries the set, loses part and
 *     keeps read from the everyone baseline;
 *  2. the first page and the total, 「N 人没有变化」, the truncated notice and
 *     「再显示一些」 asking the next page (1,000 holders: one page drawn);
 *  3. each linkage notice code in words — S26, S28, S37, S39 (both shapes),
 *     and a set to add that resolves nothing — and the row-level rules line;
 *  4. a failed, refused, unparseable or slow read says the list could not be
 *     computed, and the request sent is the change plus the page, nothing else.
 *
 * objectstack#43096 — the save dialog that mounts it: the title and the buttons
 * outside one scrolling region, everything else inside it, the panel included.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccessImpactAnswerSchema, type AccessImpactAnswer, type AccessImpactPerson } from '@objectstack/spec/security';

const held = vi.hoisted(() => ({ locale: 'zh-CN', fetch: vi.fn() }));
vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => held.fetch,
}));

import {
  AccessImpactPanel,
  IMPACT_TIMEOUT_MS,
  readAccessImpact,
  type AccessImpactChange,
  type AccessImpactRead,
} from './AccessImpactPanel';
import { ConfirmWriteDialog } from '../positions/ConfirmWriteDialog';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  held.locale = 'zh-CN';
});

const LABELS: Record<string, string> = {
  crm_account: '客户',
  crm_opportunity: '商机',
  crm_lead: '线索',
  showcase_contact: '联系人',
  showcase_task: '任务',
  showcase_contributor: 'Showcase Contributor',
  crm_sales_user: 'CRM 销售用户',
  crm_readonly: 'CRM 只读',
  crm_finance_approver: '财务审批人',
  crm_sales_manager: '销售经理',
  showcase_manager: '项目经理',
  showcase_ops: 'Showcase Operations',
  showcase_guest_portal: 'Showcase Guest Portal',
  showcase_client_portal_user: '客户门户用户',
  showcase_app: 'Showcase',
  showcase_field_delegate: '外勤委派管理员',
  showcase_project_finance: '项目财务',
  showcase_client_liaison: 'Showcase Client Liaison',
};
const label = (n: string) => LABELS[n] ?? n;
const labels = { object: label, set: label, position: label, app: label };

const empty = { objects: [], fields: [], apps: [], systemPermissions: [], records: [] };
const SALES = ['crm_account', 'crm_lead', 'crm_opportunity'];

function person(over: Partial<AccessImpactPerson> & { userId: string; name: string }): AccessImpactPerson {
  return { changed: true, lost: empty, gained: empty, remaining: [], ...over };
}

function answer(over: Partial<AccessImpactAnswer> = {}): AccessImpactAnswer {
  return {
    change: { kind: 'position_extension', target: 'crm_finance_approver', package: 'com.example.crm', permissionSetsRemoved: ['crm_sales_user'] },
    total: 2,
    counts: { holders: 3, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 1 },
    people: [],
    limit: 50,
    offset: 0,
    truncated: false,
    holdersComplete: true,
    notices: [],
    rowLevelRules: { permissionSets: [] },
    ...over,
  };
}

/** S23: the design's three holders of 财务审批人, as the door answers them. */
const S23 = answer({
  people: [
    person({
      userId: 'u_li',
      name: '李娜',
      lost: { ...empty, objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit', 'allowRead'] })) },
    }),
    person({
      userId: 'u_chen',
      name: '陈静',
      lost: { ...empty, objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit'] })) },
      remaining: [
        {
          permissionSet: 'crm_readonly',
          source: { kind: 'baseline' },
          objects: SALES.map((object) => ({ object, cells: ['allowRead'] })),
          fields: [],
          apps: [],
          systemPermissions: [],
        },
      ],
    }),
    person({
      userId: 'u_zhang',
      name: '张伟',
      changed: false,
      remaining: [
        {
          permissionSet: 'crm_sales_user',
          source: { kind: 'position', position: 'crm_sales_manager' },
          objects: SALES.map((object) => ({ object, cells: ['allowCreate', 'allowEdit', 'allowRead'] })),
          fields: [],
          apps: [],
          systemPermissions: [],
        },
      ],
    }),
  ],
});

const CHANGE: AccessImpactChange = { positionExtension: { extend: 'crm_finance_approver', removeSets: ['crm_sales_user'] } };

const served = (a: AccessImpactAnswer) => vi.fn(async (): Promise<AccessImpactRead> => ({ ok: true, answer: AccessImpactAnswerSchema.parse(a) }));

async function draw(a: AccessImpactAnswer, extra: Partial<React.ComponentProps<typeof AccessImpactPanel>> = {}) {
  const read = served(a);
  render(<AccessImpactPanel change={CHANGE} labels={labels} read={read} {...extra} />);
  await screen.findByTestId('access-impact-total');
  return read;
}

const notice = (code: AccessImpactAnswer['notices'][number]['code'], params: Record<string, unknown>) => ({ code, params });
const lines = () => screen.queryAllByTestId('access-impact-person').map((li) => li.textContent);

describe('[#41802] S23: who really loses what', () => {
  it('every fixture is an answer the published contract accepts', () => {
    expect(AccessImpactAnswerSchema.safeParse(S23).success).toBe(true);
  });

  it('three holders, three outcomes, each from the door\'s fields', async () => {
    const read = await draw(S23);
    expect(read).toHaveBeenCalledWith(CHANGE, { limit: 50, offset: 0 }, expect.anything());
    expect(screen.getByTestId('access-impact-total')).toHaveTextContent('涉及 3 人，其中 2 人会有变化：');
    expect(lines()).toEqual([
      '李娜 —— 将不能查看、新建、编辑客户、线索、商机。',
      '陈静 —— 将不能新建、编辑客户、线索、商机；仍能查看客户、线索、商机，来自全体成员的「CRM 只读」。',
      '张伟 —— 没有变化。还担任「销售经理」，那个岗位也带这份权限集。',
    ]);
    expect(screen.getByTestId('access-impact-unchanged')).toHaveTextContent('1 人没有变化。');
    // Two keeper counts, each read against its own group: 陈静 among the changed, 张伟 among the unchanged.
    expect(screen.getByTestId('access-impact-changed-kept')).toHaveTextContent('有变化的 2 人中，有 1 人还通过别的来源保有其中一部分或全部。');
    expect(screen.getByTestId('access-impact-unchanged-kept')).toHaveTextContent('没有变化的 1 人中，有 1 人是因为别的来源仍给着这次去掉的权限。');
    expect(screen.queryByTestId('access-impact-truncated')).toBeNull();
  });

  it('what reaches a person\'s own records only is said apart from the other verbs', async () => {
    const people = [
      person({
        userId: 'u1',
        name: '王磊',
        gained: { ...empty, objects: ['crm_account', 'crm_lead'].map((object) => ({ object, cells: ['allowDeleteOwn', 'allowEdit', 'allowRead', 'allowRestoreOwnDeleted'] })) },
      }),
      person({ userId: 'u2', name: '陈静', lost: { ...empty, objects: [{ object: 'crm_lead', cells: ['allowDeleteOwn'] }] } }),
    ];
    await draw(answer({ people }));
    expect(lines()).toEqual([
      '王磊 —— 将能查看、编辑客户、线索；删除自己负责的客户、线索（连同明细）；恢复自己删除的客户、线索。',
      '陈静 —— 将不能删除自己负责的线索（连同明细）。',
    ]);
    cleanup();
    held.locale = 'en-US';
    const english: Record<string, string> = { crm_account: 'Account', crm_lead: 'Lead' };
    await draw(answer({ people }), { labels: { object: (n) => english[n] ?? n } });
    expect(lines()).toEqual([
      '王磊 — will be able to view, edit Account, Lead; delete Account, Lead records they own (line items included); restore Account, Lead records they deleted.',
      '陈静 — will no longer be able to delete Lead records they own (line items included).',
    ]);
  });

  it('S24, both directions: a field one person loses, one keeps through the other set, and one gains over the set that hides it', async () => {
    await draw(
      answer({
        change: { kind: 'permission_set', target: 'showcase_contributor' },
        people: [
          person({ userId: 'u1', name: '甲', lost: { ...empty, fields: [{ field: 'showcase_project.budget', cells: ['readable'] }] } }),
          person({
            userId: 'u3',
            name: '丙',
            changed: false,
            remaining: [
              {
                permissionSet: 'showcase_project_finance',
                source: { kind: 'position', position: 'showcase_manager' },
                objects: [],
                fields: [{ field: 'showcase_project.budget', cells: ['readable'] }],
                apps: [],
                systemPermissions: [],
              },
            ],
          }),
          person({
            userId: 'u2',
            name: '乙',
            gained: { ...empty, fields: [{ field: 'showcase_project.budget', cells: ['readable'], overriding: ['showcase_client_liaison'] }] },
          }),
        ],
      }),
      { labels: { ...labels, field: (key) => (key === 'showcase_project.budget' ? '预算' : key) } },
    );
    expect(lines()).toEqual([
      '甲 —— 将不能看到字段「预算」。',
      '丙 —— 没有变化。仍能看到字段「预算」，来自岗位「项目经理」的「项目财务」。',
      '乙 —— 将能看到字段「预算」，尽管「Showcase Client Liaison」隐藏了「预算」。',
    ]);
  });
});

describe('[#46270] a default visibility that says "own company"', () => {
  const move = (from: AccessImpactPerson['lost']['records'][number]['from'], to: typeof from) => [{ object: 'crm_account', from, to }];
  const change = { kind: 'sharing_model' as const, target: 'crm_account' };

  it('says what each person meets, and a change that takes and gives once', async () => {
    const people = [
      person({ userId: 'u1', name: '王磊', gained: { ...empty, records: move('private', 'company_read') } }),
      person({ userId: 'u2', name: '陈静', lost: { ...empty, records: move('public', 'read_company_write') } }),
      person({ userId: 'u3', name: '李娜', lost: { ...empty, records: move('read', 'company_read_write') }, gained: { ...empty, records: move('read', 'company_read_write') } }),
    ];
    await draw(answer({ change, people }));
    expect(lines()).toEqual([
      '王磊 —— 默认看到的客户从「自己负责的」变为「本公司可看、只能改自己负责的」。',
      '陈静 —— 默认看到的客户从「全部可看可改」变为「全部可看、只能改本公司的」。',
      '李娜 —— 默认看到的客户从「全部可看、只能改自己负责的」变为「本公司可看可改」。',
    ]);
  });
});

describe('[#41802] a large list: the first page and the total, never the whole list', () => {
  const page = (offset: number, n: number) =>
    Array.from({ length: n }, (_, i) =>
      person({ userId: `u${offset + i}`, name: `成员${offset + i}`, lost: { ...empty, objects: [{ object: 'crm_account', cells: ['allowExport'] }] } }),
    );

  it('1,000 holders: one page drawn, the total said, the next page on demand', async () => {
    const first = answer({ total: 1000, counts: { holders: 1000, unchanged: 0, unchangedStillAllowed: 0, changedStillAllowed: 0 }, people: page(0, 50), truncated: true });
    const second = answer({ ...first, people: page(50, 50), offset: 50 });
    const read = vi
      .fn<() => Promise<AccessImpactRead>>()
      .mockResolvedValueOnce({ ok: true, answer: AccessImpactAnswerSchema.parse(first) })
      .mockResolvedValueOnce({ ok: true, answer: AccessImpactAnswerSchema.parse(second) });
    render(<AccessImpactPanel change={CHANGE} labels={labels} read={read} />);
    await screen.findByTestId('access-impact-total');
    expect(screen.getByTestId('access-impact-total')).toHaveTextContent('涉及 1000 人，其中 1000 人会有变化：');
    expect(lines()).toHaveLength(50);
    expect(screen.getByTestId('access-impact-truncated')).toHaveTextContent('只列出了 50 人，共 1000 人。');
    fireEvent.click(screen.getByTestId('access-impact-more'));
    await screen.findByText(/成员99/);
    expect(read).toHaveBeenLastCalledWith(CHANGE, { limit: 50, offset: 50 });
    expect(lines()).toHaveLength(100);
    expect(lines()[0]).toBe('成员0 —— 将不能导出客户。');
  });

  it('a holder read that stopped at its ceiling says the number is a floor', async () => {
    await draw(answer({ holdersComplete: false, truncated: true }));
    expect(screen.getByTestId('access-impact-floor')).toHaveTextContent('人数太多，只读到了一部分，实际人数可能更多。');
  });
});

describe('[#41802] the linkage notices, one sentence per code', () => {
  it('S26, S28, S37, S39 and a set to add that resolves nothing', async () => {
    await draw(
      answer({
        notices: [
          notice('sharing_rule_without_read', { rule: '关键客户合格联系人 → 经理', object: 'showcase_contact', position: 'showcase_manager', people: 4 }),
          notice('app_still_shown', { app: 'showcase_app', permissionSets: ['crm_sales_user'], people: 2 }),
          notice('delegated_admin_assignable', { permissionSet: 'showcase_manager', scopes: [{ permissionSet: 'showcase_field_delegate', package: null }] }),
          notice('external_member_holders', { permissionSet: 'showcase_guest_portal', positions: [{ position: 'showcase_client_portal_user', people: 7 }] }),
          notice('external_member_holders', { position: 'crm_finance_approver', people: 1 }),
          notice('added_set_not_found', { permissionSet: 'showcase_contributor', package: 'com.example.showcase' }),
        ],
        rowLevelRules: { permissionSets: ['showcase_ops'] },
      }),
      { labels: { ...labels, set: (n) => (n === 'showcase_contributor' ? 'Showcase Contributor' : label(n)) } },
    );
    const said = screen.getAllByTestId('access-impact-notice').map((p) => [p.getAttribute('data-code'), p.textContent]);
    expect(said).toEqual([
      ['sharing_rule_without_read', '共享规则「关键客户合格联系人 → 经理」把联系人共享给岗位「项目经理」，去掉查看权限后这条规则对其中 4 人不再起作用。'],
      ['app_still_shown', '2 人仍能看到应用「Showcase」，因为他们还持有显示它的权限集「CRM 销售用户」。'],
      ['delegated_admin_assignable', '这份权限集在委派管理员可分配的清单里（「外勤委派管理员」），调整后他们能发出去的内容随之变化。'],
      [
        'external_member_holders',
        '这份权限集由外部成员持有（岗位「客户门户用户」，7 人）。外部成员只能看到自己负责的或明确共享给他们的记录，默认可见范围对他们不放开。',
      ],
      ['external_member_holders', '这个岗位有 1 位外部成员。外部成员只能看到自己负责的或明确共享给他们的记录，默认可见范围对他们不放开。'],
      ['added_set_not_found', '要添加的权限集「Showcase Contributor」找不到，它不会给任何人权限。'],
    ]);
    expect(screen.getByTestId('access-impact-row-level')).toHaveTextContent('权限集「Showcase Operations」带有行级规则，这里没有计算它们会匹配哪些记录。');
  });

  // The set gives this holder nothing new: the row-level rule it carries is the whole change.
  const ruled = (side: 'lost' | 'gained', object = 'showcase_task') => answer({
    total: 1,
    counts: { holders: 1, unchanged: 0, unchangedStillAllowed: 0, changedStillAllowed: 0 },
    people: [person({ userId: 'u_li', name: '李娜', [side]: { ...empty, recordRules: [{ object, permissionSets: ['showcase_contributor'] }] } })],
    notices: [notice(side === 'lost' ? 'record_rule_limits_records' : 'record_rule_lifted', { object, permissionSets: ['showcase_contributor'], people: 1 })],
  });

  it.each([
    ['zh-CN', 'lost', '权限集「Showcase Contributor」限定了能看到哪些任务记录。有 1 人现在不受这种限定，保存后能看到的记录可能变少。', '李娜 —— 能看到的任务记录可能变少。'],
    ['zh-CN', 'gained', '保存后有 1 人能看到的任务记录可能变多：权限集「Showcase Contributor」的限定不再对他们起作用。', '李娜 —— 能看到的任务记录可能变多。'],
    ['en', 'lost', 'Permission set "Showcase Contributor" limits which records of 任务 people can see. People with no such limit today who may see fewer records after you save: 1.', '李娜 — may see fewer records of 任务.'],
    ['en', 'gained', 'Permission set "Showcase Contributor" no longer limits which records of 任务 some people can see. People who may see more records after you save: 1.', '李娜 — may see more records of 任务.'],
  ] as const)('a row-level rule that starts or stops limiting an object is said before the save (%s, %s)', async (locale, side, sentence, line) => {
    held.locale = locale;
    await draw(ruled(side));
    expect(screen.getByTestId('access-impact-notice')).toHaveTextContent(sentence);
    expect(screen.getByTestId('access-impact-person')).toHaveTextContent(line);
    // Losing sight of records is drawn as a warning; seeing more is not.
    expect(screen.getByTestId('access-impact-notice').className.includes('warning')).toBe(side === 'lost');
  });

  it.each([
    ['zh-CN', '限定能看到哪些任务记录的规则会随权限集「Showcase Contributor」改变。有 2 人保存后可能看不到现在能看到的一部分记录。', '李娜 —— 能看到的任务记录可能和现在不同。', '王芳 —— 能看到的线索记录可能变多；能看到的任务记录可能和现在不同。'],
    ['en', 'The rules that limit which records of 任务 people can see change with permission set "Showcase Contributor". People who may no longer see some of the records they see today: 2.', '李娜 — may see different records of 任务 than today.', '王芳 — may see more records of 线索; may see different records of 任务 than today.'],
  ])('one rule in place of another reads as different records, not as fewer and more at once (%s)', async (locale, sentence, swapped, mixed) => {
    held.locale = locale;
    const rules = (...objects: string[]) => ({ ...empty, recordRules: objects.map((object) => ({ object, permissionSets: ['showcase_contributor'] })) });
    await draw(answer({
      total: 2,
      counts: { holders: 2, unchanged: 0, unchangedStillAllowed: 0, changedStillAllowed: 0 },
      people: [
        person({ userId: 'u_li', name: '李娜', lost: rules('showcase_task'), gained: rules('showcase_task') }),
        person({ userId: 'u_wang', name: '王芳', lost: rules('showcase_task'), gained: rules('crm_lead', 'showcase_task') }),
      ],
      notices: [notice('record_rules_changed', { object: 'showcase_task', permissionSets: ['showcase_contributor'], people: 2 })],
    }));
    expect(screen.getByTestId('access-impact-notice')).toHaveTextContent(sentence);
    expect(screen.getByTestId('access-impact-notice').className).toContain('warning');
    const lines = screen.getAllByTestId('access-impact-person');
    expect(lines[0]).toHaveTextContent(swapped);
    expect(lines[1]).toHaveTextContent(mixed);
  });

  it('a rule written for every object names no object', async () => {
    await draw(ruled('lost', '*'));
    expect(screen.getByTestId('access-impact-person')).toHaveTextContent('李娜 —— 能看到的各对象记录可能变少。');
  });

  it('a notice the host already says in its own words is left out', async () => {
    await draw(answer({ notices: [notice('external_member_holders', { position: 'crm_finance_approver', people: 1 })] }), {
      omitNotices: ['external_member_holders'],
    });
    expect(screen.queryAllByTestId('access-impact-notice')).toHaveLength(0);
  });

  it('English copy in an English session', async () => {
    held.locale = 'en';
    await draw(S23);
    expect(screen.getByTestId('access-impact-total')).toHaveTextContent('It reaches 3 people and affects 2:');
    expect(lines()[0]).toBe('李娜 — will no longer be able to view, create, edit 客户, 线索, 商机.');
    expect(screen.getByTestId('access-impact-changed-kept'))
      .toHaveTextContent('Of the 2 people who change, 1 keeps some or all of what this takes away through another source.');
    expect(screen.getByTestId('access-impact-unchanged-kept'))
      .toHaveTextContent('Of the 1 person with no change, 1 still holds what this takes away, because another source gives it.');
  });

  // objectstack#44018 — the position gets a set that gives several objects different operations.
  it.each([
    ['zh-CN', '李娜 —— 将能查看、新建、编辑 Expense Line、发票；新建、编辑报销单；看到应用「Showcase」。'],
    ['en', '李娜 — will be able to view, create, edit Expense Line, 发票; create, edit 报销单; see the apps "Showcase".'],
  ])('groups of objects stand apart from the items in them, and a Latin name from the word before it (%s)', async (locale, text) => {
    held.locale = locale;
    const names: Record<string, string> = { expense_line: 'Expense Line', invoice: '发票', expense: '报销单' };
    const all = ['allowRead', 'allowCreate', 'allowEdit'];
    await draw(answer({
      people: [person({
        userId: 'u_li', name: '李娜',
        gained: {
          ...empty,
          objects: [
            { object: 'expense_line', cells: all },
            { object: 'invoice', cells: all },
            { object: 'expense', cells: ['allowCreate', 'allowEdit'] },
          ],
          apps: [{ app: 'showcase_app', from: null, to: 'visible' }],
        },
      })],
    }), { labels: { ...labels, object: (n) => names[n] ?? n } });
    expect(lines()[0]).toBe(text);
  });

  it('a default visibility change never says a permission was taken away; the person\'s own line says what still shows the records', async () => {
    await draw(answer({
      change: { kind: 'sharing_model', target: 'crm_opportunity' },
      total: 0,
      counts: { holders: 1, unchanged: 1, unchangedStillAllowed: 1, changedStillAllowed: 0 },
      people: [person({
        userId: 'u_admin', name: '管理员', changed: false,
        remaining: [{
          permissionSet: 'crm_sales_user', source: { kind: 'direct' },
          objects: [{ object: 'crm_opportunity', cells: ['viewAllRecords'] }], fields: [], apps: [], systemPermissions: [],
        }],
      })],
    }));
    expect(lines()[0]).toBe('管理员 —— 没有变化。仍能查看全部商机，来自个人例外的「CRM 销售用户」。');
    expect(screen.queryByTestId('access-impact-unchanged-kept')).toBeNull();
  });

  it('each keeper sentence is hidden when its count is 0', async () => {
    await draw(answer({ counts: { holders: 69, unchanged: 27, unchangedStillAllowed: 26, changedStillAllowed: 0 }, total: 42 }));
    expect(screen.queryByTestId('access-impact-changed-kept')).toBeNull();
    expect(screen.getByTestId('access-impact-unchanged-kept')).toHaveTextContent('没有变化的 27 人中，有 26 人是因为别的来源仍给着这次去掉的权限。');
    cleanup();
    await draw(answer({ counts: { holders: 3, unchanged: 1, unchangedStillAllowed: 0, changedStillAllowed: 2 } }));
    expect(screen.queryByTestId('access-impact-unchanged-kept')).toBeNull();
    expect(screen.getByTestId('access-impact-changed-kept')).toHaveTextContent('有变化的 2 人中，有 2 人还通过别的来源保有其中一部分或全部。');
  });
});

/**
 * objectstack#43018. The answers are the door's own shape, as measured on the
 * real platform objects: a rule written for every object, added, answers `*`
 * for the objects no rule limited, and one entry per object whose own default
 * row scope it replaces: an object of the app, and the system objects.
 */
describe('[#43018] a rule written for every object is one notice', () => {
  const SET = ['showcase_contributor'];
  const APP_OBJECT = 'showcase_task';
  const SYSTEM = ['sys_account', 'sys_jwks', 'sys_team_member'];
  const entries = (objects: readonly string[]) => objects.map((object) => ({ object, permissionSets: SET }));
  const changed = (object: string, people = 1, permissionSets = SET) => notice('record_rules_changed', { object, permissionSets, people });
  const every = (code: 'record_rule_limits_records' | 'record_rule_lifted') => notice(code, { object: '*', permissionSets: SET, people: 1 });
  const ruled = (notices: AccessImpactAnswer['notices'], lost: readonly string[], gained: readonly string[]) => answer({
    total: 1,
    counts: { holders: 1, unchanged: 0, unchangedStillAllowed: 0, changedStillAllowed: 0 },
    people: [person({
      userId: 'u_li', name: '李娜',
      lost: { ...empty, recordRules: entries(lost) }, gained: { ...empty, recordRules: entries(gained) },
    })],
    notices,
  });
  const OWN = [APP_OBJECT, ...SYSTEM];
  // System objects a held rule already limits: the new one beside it can only show more, and no notice says so.
  const RULED = ['sys_session', 'sys_user'];
  const ADDED = ruled(
    [every('record_rule_limits_records'), changed(APP_OBJECT), changed('sys_account', 1), changed('sys_jwks', 1), changed('sys_team_member', 3)],
    ['*', ...OWN], [...OWN, ...RULED],
  );

  it.each([
    ['en',
      'On 3 system objects, the rules that limit which records people can see change with permission set "Showcase Contributor". People who may no longer see some of the records they see today: at most 3 on any one of them.',
      'sys_account (1), sys_jwks (1), sys_team_member (3)',
      '李娜 — may see more records of 2 system objects; may see different records of 任务, 3 system objects than today; may see fewer records of every other object.'],
    ['zh-CN',
      '在 3 个系统对象上，限定能看到哪些记录的规则会随权限集「Showcase Contributor」改变。其中每个对象最多有 3 人保存后可能看不到现在能看到的一部分记录。',
      'sys_account（1 人）、sys_jwks（1 人）、sys_team_member（3 人）',
      '李娜 —— 能看到的系统对象（2 个）记录可能变多；能看到的任务、系统对象（3 个）记录可能和现在不同；能看到的其他各对象记录可能变少。'],
  ])('added: system objects are counted in it with their names kept, and the app object is named (%s)', async (locale, sentence, names, line) => {
    held.locale = locale;
    await draw(ADDED);
    const [own, one, ...rest] = screen.getAllByTestId('access-impact-notice');
    expect(rest).toEqual([]);
    expect(one).toHaveAttribute('data-code', 'record_rule_limits_records');
    expect(within(one).getByTestId('access-impact-system-objects')).toHaveTextContent(sentence);
    expect(within(one).getByTestId('access-impact-system-names')).toHaveTextContent(names);
    expect(own).toHaveAttribute('data-code', 'record_rules_changed');
    expect(own).toHaveTextContent('任务');
    expect(own.className).toContain('warning');
    expect(lines()).toEqual([line]);
    expect(screen.getByTestId('access-impact-system-more')).toHaveTextContent(new RegExp(`${RULED.join('[,、] ?')}$`));
  });

  it('taken off: the notice that some see more is drawn as a warning, for the system objects where they may see fewer', async () => {
    held.locale = 'en';
    await draw(ruled([every('record_rule_lifted'), ...OWN.map((o) => changed(o))], OWN, ['*', ...OWN]));
    const [own, one, ...rest] = screen.getAllByTestId('access-impact-notice');
    expect(rest).toEqual([]);
    expect(one).toHaveAttribute('data-code', 'record_rule_lifted');
    expect(one.className).toContain('warning');
    expect(own).toHaveTextContent('任务');
    expect(lines()).toEqual(['李娜 — may see different records of 任务, 3 system objects than today; may see more records of every other object.']);
    expect(screen.queryByTestId('access-impact-system-more')).toBeNull();
  });

  it.each([
    ['no rule for every object is part of the change', [changed('sys_account'), changed('sys_jwks')], 2],
    ['their rules come from another set', [every('record_rule_limits_records'), changed('sys_account', 1, ['showcase_ops']), changed('sys_jwks', 1, ['showcase_ops'])], 3],
    ['there is only one', [every('record_rule_limits_records'), changed('sys_account')], 2],
  ])('system objects keep a notice each where %s', async (_what, notices, drawn) => {
    await draw(ruled(notices, notices.map((n) => String(n.params.object)), []));
    expect(screen.getAllByTestId('access-impact-notice')).toHaveLength(drawn);
    expect(screen.queryByTestId('access-impact-system-objects')).toBeNull();
    expect(screen.getAllByTestId('access-impact-notice').map((n) => n.textContent).join()).toContain('sys_account');
  });
});

describe('[#41802] the read never blocks: failure, refusal and slowness', () => {
  it('a failed read says the list could not be computed', async () => {
    render(<AccessImpactPanel change={CHANGE} read={async () => ({ ok: false, reason: 'HTTP 503' })} />);
    const panel = await screen.findByText('没能算出会影响到谁。仍可以保存，上面的说明照旧有效。');
    expect(panel.closest('[data-testid="access-impact"]')).toHaveAttribute('data-state', 'failed');
  });

  it('a read slower than the timeout is given up', async () => {
    vi.useFakeTimers();
    render(<AccessImpactPanel change={CHANGE} read={() => new Promise<AccessImpactRead>(() => {})} />);
    expect(screen.getByTestId('access-impact')).toHaveAttribute('data-state', 'loading');
    await act(async () => {
      vi.advanceTimersByTime(IMPACT_TIMEOUT_MS + 1);
    });
    expect(screen.getByTestId('access-impact')).toHaveAttribute('data-state', 'failed');
    expect(screen.getByTestId('access-impact')).toHaveAttribute('data-reason', 'timeout');
  });

  it('readAccessImpact sends the change and the page, and fails an answer that is refused or does not parse', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: S23 }) }) as unknown as Response);
    const ok = await readAccessImpact(CHANGE, { limit: 50, offset: 0 }, { fetchImpl });
    expect(ok.ok).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url.endsWith('/security/access-impact')).toBe(true);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ ...CHANGE, limit: 50, offset: 0 });

    const refused = await readAccessImpact(CHANGE, { limit: 50, offset: 0 }, {
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ success: false, error: { code: 'PERMISSION_DENIED' } }) }) as unknown as Response,
    });
    expect(refused).toEqual({ ok: false, reason: 'HTTP 403' });
    const odd = await readAccessImpact(CHANGE, { limit: 50, offset: 0 }, {
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: { total: 'many' } }) }) as unknown as Response,
    });
    expect(odd.ok).toBe(false);
    const thrown = await readAccessImpact(CHANGE, { limit: 50, offset: 0 }, { fetchImpl: async () => { throw new Error('offline'); } });
    expect(thrown).toEqual({ ok: false, reason: 'offline' });
  });

  it('the panel in a host dialog: present for the summary, never in the way of its buttons', async () => {
    render(
      <div>
        <p>summary</p>
        <AccessImpactPanel change={CHANGE} read={async () => ({ ok: false, reason: 'HTTP 500' })} />
        <button type="button">save</button>
      </div>,
    );
    await screen.findByText(/没能算出/);
    expect(within(document.body).getByRole('button', { name: 'save' })).toBeEnabled();
  });
});

describe('[#41802] the save dialog the position and permission-set pages share mounts the panel', () => {
  it('a host that hands in the proposed change gets the panel, fed with that change, and the save runs with the door down', async () => {
    held.fetch.mockReset();
    held.fetch.mockResolvedValue({ ok: false, status: 503, json: async () => ({ success: false, error: { code: 'SERVICE_UNAVAILABLE' } }) });
    const onConfirm = vi.fn(async () => null);
    const onClose = vi.fn();
    render(
      <ConfirmWriteDialog
        title="t"
        body="b"
        confirm="保存"
        onConfirm={onConfirm}
        onClose={onClose}
        changes={{ added: [], removed: ['CRM 销售用户'] }}
        impactChange={CHANGE}
        impactLabels={labels}
      />,
    );
    expect(await screen.findByText('没能算出会影响到谁。仍可以保存，上面的说明照旧有效。')).toBeInTheDocument();
    const [, init] = held.fetch.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ ...CHANGE, limit: 50, offset: 0 });
    expect(screen.getByTestId('position-save-changes')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  });

  it('a host that hands in no change gets no panel and asks nothing', () => {
    held.fetch.mockReset();
    render(<ConfirmWriteDialog title="t" body="b" confirm="ok" onConfirm={async () => null} onClose={() => {}} />);
    expect(screen.queryByTestId('access-impact')).toBeNull();
    expect(held.fetch).not.toHaveBeenCalled();
  });
});

/**
 * [#43096] The test DOM computes no layout, so nothing here can say Save is ON
 * SCREEN: that was measured in Chromium and the readings are on the pull
 * request. These pin the structure the measurement rests on.
 */
describe('[#43096] the save dialog keeps its title and buttons outside its one scrolling region', () => {
  const REFUSAL = '保存被拒绝';
  async function openFull() {
    held.fetch.mockReset();
    held.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data: S23 }) });
    render(
      <ConfirmWriteDialog
        testId="full"
        title="保存岗位"
        body="说明"
        confirm="保存"
        onConfirm={async () => REFUSAL}
        onClose={() => {}}
        changes={{ added: ['CRM 只读'], removed: ['CRM 销售用户'] }}
        delegateLosses={[{ delegate: '外勤委派管理员', offList: ['CRM 只读'] }]}
        impact={[{ person: '王芳', detail: '失去' }]}
        impactChange={CHANGE}
        impactLabels={labels}
      >
        <label data-testid="choice">
          <input type="checkbox" />
        </label>
      </ConfirmWriteDialog>,
    );
    await waitFor(() => expect(screen.getByTestId('access-impact')).toHaveAttribute('data-state', 'ready'));
    return { content: screen.getByTestId('full'), body: screen.getByTestId('position-confirm-body') };
  }

  it('bounds the dialog, scrolls everything it can be handed, and leaves the title, Cancel and Save out of it', async () => {
    const { content, body } = await openFull();
    for (const token of ['flex', 'flex-col', 'max-h-[90vh]']) expect(content).toHaveClass(token);
    expect(content).not.toHaveClass('overflow-y-auto');
    for (const token of ['min-h-0', 'flex-1', 'overflow-y-auto']) expect(body).toHaveClass(token);

    fireEvent.click(screen.getByTestId('position-confirm-ok'));
    await screen.findByText(REFUSAL);
    const scrolled = ['position-save-changes', 'position-delegate-warning', 'position-save-impact', 'access-impact', 'choice', 'position-confirm-error'];
    for (const id of scrolled) expect(body).toContainElement(screen.getByTestId(id));
    expect(body).toContainElement(screen.getByText('说明'));
    expect(content).toHaveAccessibleDescription('说明');

    const outside = [screen.getByRole('heading', { name: '保存岗位' }), screen.getByRole('button', { name: '取消' }), screen.getByTestId('position-confirm-ok')];
    for (const element of outside) {
      expect(content).toContainElement(element);
      expect(body).not.toContainElement(element);
    }
  });

  it('the panel has no height limit of its own, so it is no scroll area inside the dialog\'s', async () => {
    await openFull();
    expect(screen.getByTestId('access-impact').className).not.toMatch(/max-h-|overflow-/);
  });

  it('the scrolling region takes the keyboard and has a name; focus still opens on Cancel', async () => {
    const { body } = await openFull();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    expect(screen.getByRole('region', { name: '保存岗位' })).toBe(body);
    act(() => body.focus());
    expect(body).toHaveFocus();
  });
});
