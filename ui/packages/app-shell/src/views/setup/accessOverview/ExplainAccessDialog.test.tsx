// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41583 — "check a person's access" answers in plain words, read
 * from the explain report's structured fields:
 *
 *  1. for the seed cases — allowed through a position, allowed through
 *     a personal exception, denied — the dialog's 能 / 不能 and its source are
 *     the engine's answer for the same inputs: `explainSeedCases.fixture.json`
 *     is a byte-identical copy of `@objectstack/plugin-security`'s
 *     `explain-readonly-output-fields.seed.json`, which that package's test
 *     holds equal to what its explain engine answers; the two change together;
 *  2. the answer never names an ADR, the OWD, or says an English sentence in
 *     a Chinese session; the English session has English words;
 *  3. the object picker offers labels under their app, never an API name;
 *  4. picking a person and an object asks the server and draws its answer;
 *     a 403 says the caller may not check other people;
 *  5. (#41642) 导出 is offered and asked as `export`, and a personal
 *     exception says the day it ends, or 「长期」 when it has none;
 *  6. (#41687) the groups are drawn in the order the objects arrive, a later
 *     run of a name never merged into an earlier one;
 *  7. (#42846) a row rule beside View All is said, never 「全部」 alone, and a
 *     narrowing the answer cannot place is said as a possibility;
 *  8. (#47959) a record is picked by its title, whatever field holds it, or
 *     its id is pasted; no answer stands beside an id not asked about yet, and
 *     another object drops the record.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CustomSharingModel } from '@objectstack/spec/data';
import { ExplainDecisionSchema, type ExplainDecision } from '@objectstack/spec/security';
import { accessOverviewCopy, accessOverviewFormatter, type AccessOverviewCopyKey } from './accessOverviewCopy.js';
import { loadServedVocabulary, servedWords, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';
import { endDayOf } from '../positions/members/membersModel.js';

// Seeded from this file (the DOM environment's `URL` is not node's, so no `new URL(rel, import.meta.url)`).
const HERE = dirname(fileURLToPath(import.meta.url));
const SEED = JSON.parse(readFileSync(join(HERE, 'explainSeedCases.fixture.json'), 'utf8')) as Record<
  'position' | 'exception' | 'denied' | 'company' | 'companyExternal',
  ExplainDecision
>;

const held = vi.hoisted(() => {
  const explain = vi.fn();
  const find = vi.fn();
  const getObjectSchema = vi.fn();
  const adapter = { find, getObjectSchema, getClient: () => ({ security: { explain } }) };
  return { explain, find, getObjectSchema, adapter, locale: 'zh-CN' };
});

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => held.locale,
}));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => held.adapter,
  useMetadata: () => ({ objects: [] }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u_admin' }, activeOrganization: null }),
}));

import { ExplainAccessDialog, explainAnswerOf, type ExplainObjectOption } from './ExplainAccessDialog';

const POSITIONS: Record<string, string> = { sales_rep: '销售代表', everyone: '全体成员' };
const SETS: Record<string, string> = { crm_sales_user: 'CRM 销售用户', deal_desk: '交易审批台', member_default: '成员基础权限', external_default: '外部成员基础权限' };
const positionLabel = (name: string) => POSITIONS[name] ?? name;
const setLabel = (name: string) => SETS[name] ?? name;

// The page's own formatter, over the words the server serves (objectstack#44018).
let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
});
const copy = (locale: string) => accessOverviewFormatter(locale, servedWords(tables, locale));

const wording = (locale: string) => ({
  c: copy(locale),
  person: '王芳',
  objectLabel: '商机',
  operation: 'update' as const,
  positionLabel,
  setLabel,
  endDay: (until: string) => endDayOf(Date.parse(until), 'UTC'),
});

/** The seed's personal exception, its direct source saying when it ends. */
function exceptionUntil(until: string | null | undefined): ExplainDecision {
  const d = structuredClone(SEED.exception);
  for (const layer of d.layers) {
    for (const c of layer.contributors ?? []) {
      if (c.source?.kind === 'direct') c.source = until === undefined ? { kind: 'direct' } : { kind: 'direct', until };
    }
  }
  return d;
}

describe('[#41583] the answer is the engine\'s, in plain words', () => {
  it('allowed through a position: 能编辑商机, from the position → the set, and which records', () => {
    expect(explainAnswerOf(SEED.position, wording('zh-CN'))).toEqual({
      allowed: true,
      headline: '能编辑商机。',
      lines: [
        '来自：岗位「销售代表」 → 权限集「CRM 销售用户」。',
        '能编辑哪些记录：本人及下属负责的，加上默认可见的。共享规则可能再放宽，选一条具体记录可以查到底。',
      ],
    });
  });

  it('allowed through a personal exception: the source says so', () => {
    expect(explainAnswerOf(SEED.exception, wording('zh-CN'))).toEqual({
      allowed: true,
      headline: '能编辑商机。',
      lines: [
        '来自：个人例外 → 权限集「交易审批台」。',
        '能编辑哪些记录：本人负责的，加上默认可见的。共享规则可能再放宽，选一条具体记录可以查到底。',
      ],
    });
  });

  it('(#41642) a personal exception says the last day it holds, from the exclusive stored end', () => {
    expect(explainAnswerOf(exceptionUntil('2027-01-16T00:00:00.000Z'), wording('zh-CN')).lines[0]).toBe(
      '来自：个人例外（至 2027-01-15） → 权限集「交易审批台」。',
    );
    expect(explainAnswerOf(exceptionUntil('2027-01-16T00:00:00.000Z'), wording('en')).lines[0]).toBe(
      'From: personal exception (until 2027-01-15) → permission set "交易审批台".',
    );
  });

  it('(#41642) no end date reads 长期; an answer that does not say, or says what does not parse, names no day', () => {
    expect(explainAnswerOf(exceptionUntil(null), wording('zh-CN')).lines[0]).toBe('来自：个人例外（长期） → 权限集「交易审批台」。');
    expect(explainAnswerOf(exceptionUntil(undefined), wording('zh-CN')).lines[0]).toBe('来自：个人例外 → 权限集「交易审批台」。');
    expect(
      explainAnswerOf(exceptionUntil('soon'), { ...wording('zh-CN'), endDay: () => null }).lines[0],
    ).toBe('来自：个人例外 → 权限集「交易审批台」。');
  });

  it('denied: 不能编辑商机, with the reason the refusing layer gives', () => {
    const said = explainAnswerOf(SEED.denied, wording('zh-CN'));
    expect(said.allowed).toBe(false);
    expect(said.headline).toBe('不能编辑商机。');
    expect(said.lines).toEqual([
      '王芳 没有岗位，个人例外里也没有任何权限集给了「商机」的编辑。要放开，给这个人一个含这项权限的岗位。',
    ]);
  });

  it('a denial names the person\'s positions when they hold some', () => {
    const d: ExplainDecision = { ...SEED.denied, principal: { ...SEED.denied.principal, positions: ['sales_rep', 'everyone'] } };
    expect(explainAnswerOf(d, wording('zh-CN')).lines[0]).toBe(
      '王芳 的岗位（销售代表、全体成员）和个人例外里，没有任何权限集给了「商机」的编辑。要放开，把含这项权限的权限集加到这个人的岗位上。',
    );
  });

  it('no ADR id, no OWD, no English sentence in a Chinese session', () => {
    for (const d of Object.values(SEED)) {
      const said = explainAnswerOf(d, wording('zh-CN'));
      const text = [said.headline, ...said.lines].join('\n');
      expect(text).not.toMatch(/ADR|OWD/);
      // Only the set label the test gave in Latin letters may appear.
      expect(text.replace(/CRM/g, '')).not.toMatch(/[A-Za-z]{2,}/);
    }
  });

  it('the English session words the same answer in English', () => {
    expect(explainAnswerOf(SEED.position, wording('en'))).toEqual({
      allowed: true,
      headline: 'Can edit 商机.',
      lines: [
        'From: position "销售代表" → permission set "CRM 销售用户".',
        'Which records they can edit: the ones they and their reports own, plus the ones visible by default. Sharing rules may open more; choose a specific record to check it all the way down.',
      ],
    });
    expect(explainAnswerOf(SEED.denied, wording('en')).headline).toBe('Cannot edit 商机.');
  });

  it('a record the server cannot find says so, and an admin is answered by their posture', () => {
    const missing: ExplainDecision = { ...SEED.position, record: { recordId: 'r1', visible: false } };
    expect(explainAnswerOf(missing, wording('zh-CN'))).toEqual({
      allowed: false,
      headline: '不能编辑这条记录。',
      lines: ['找不到这条记录，或你无权查看它。'],
    });
    const admin: ExplainDecision = {
      ...SEED.position,
      principal: { ...SEED.position.principal, posture: 'TENANT_ADMIN' },
      layers: SEED.position.layers.map((l) => (l.layer === 'object_crud' ? { ...l, contributors: [] } : l)),
    };
    expect(explainAnswerOf(admin, wording('zh-CN')).lines[0]).toBe('来自：管理员身份，管理员始终可以访问。');
  });
});

describe('[#42596] a held set\'s row rule is named, never the default', () => {
  /** The issue's scenario: an open baseline, no depth, and a read the rls layer narrows. */
  function readUnder(rls: ExplainDecision['layers'][number]): ExplainDecision {
    const d = structuredClone(SEED.position);
    d.operation = 'read';
    d.layers = d.layers.map((l) => {
      if (l.layer === 'owd_baseline') return { ...l, verdict: 'neutral', owd: { model: 'public_read_write', effect: 'public' } };
      if (l.layer === 'depth') return { layer: 'depth', verdict: 'not_applicable', detail: 'x', contributors: [] };
      if (l.layer === 'sharing') return { ...l, verdict: 'not_applicable' };
      if (l.layer === 'rls') return rls;
      return l;
    });
    return ExplainDecisionSchema.parse(d);
  }
  const read = (locale: string) => ({ ...wording(locale), objectLabel: '任务', operation: 'read' as const });
  const ruledBy = (...names: string[]): ExplainDecision['layers'][number] => ({
    layer: 'rls',
    verdict: 'narrows',
    detail: 'Row-level security narrows the row set (see readFilter for the composed predicate).',
    contributors: names.map((name) => ({ kind: 'permission_set' as const, name, via: 'position:sales_rep' })),
  });

  it('a set whose row rule narrows the read is named in place of 「按默认：所有人可编辑」', () => {
    const said = explainAnswerOf(readUnder(ruledBy('crm_sales_user')), read('zh-CN'));
    expect(said.lines[1]).toBe('能查看哪些记录：只有权限集「CRM 销售用户」的行级规则放行的记录。');
    expect(said.lines.join('')).not.toContain('按默认');
    expect(explainAnswerOf(readUnder(ruledBy('crm_sales_user')), read('en')).lines[1]).toBe(
      'Which records they can view: only the ones the row rules of permission set "CRM 销售用户" let them see.',
    );
  });

  it('two sets with row rules are both named', () => {
    expect(explainAnswerOf(readUnder(ruledBy('crm_sales_user', 'deal_desk')), read('zh-CN')).lines[1]).toBe(
      '能查看哪些记录：只有权限集「CRM 销售用户」、「交易审批台」的行级规则放行的记录。',
    );
  });

  it('a narrowing that names no set (the tenant wall alone) keeps the default sentence', () => {
    expect(explainAnswerOf(readUnder(ruledBy()), read('zh-CN')).lines[1]).toBe('能查看哪些记录：按默认：所有人可编辑。');
  });
});

describe('[#42846] a row rule beside View All, and a narrowing the answer names no set for', () => {
  type Layer = ExplainDecision['layers'][number];
  /** The layers and filters the showcase answers, for a member of a set with a row rule and one with a bypass. */
  function answered(
    operation: 'read' | 'create' | 'update' | 'delete' | 'export',
    over: { bypass?: string; rls: Layer['verdict']; names?: string[]; readFilter?: unknown; sharing?: Layer['verdict'] },
  ): ExplainDecision {
    const { readFilter: _seeded, ...d } = structuredClone(SEED.position);
    d.operation = operation;
    d.layers = d.layers.map((l): Layer => {
      if (l.layer === 'owd_baseline') return { ...l, verdict: 'neutral', owd: { model: 'public_read_write', effect: 'public' } };
      if (l.layer === 'depth') return { layer: 'depth', verdict: 'not_applicable', detail: 'x', contributors: [] };
      if (l.layer === 'sharing') return { ...l, verdict: over.sharing ?? 'not_applicable' };
      if (l.layer === 'vama_bypass' && over.bypass) {
        return { ...l, verdict: 'widens', contributors: [{ kind: 'permission_set', name: over.bypass, via: 'position:sales_rep' }] };
      }
      if (l.layer === 'rls') {
        return { ...l, verdict: over.rls, contributors: (over.names ?? []).map((name) => ({ kind: 'permission_set' as const, name, via: 'x' })) };
      }
      return l;
    });
    return ExplainDecisionSchema.parse('readFilter' in over ? { ...d, readFilter: over.readFilter } : d);
  }
  const reach = (d: ExplainDecision, locale = 'zh-CN') =>
    explainAnswerOf(d, { ...wording(locale), objectLabel: '发票', operation: d.operation as 'read' }).lines[1];
  const WALL = { organization_id: 'org_1' };
  const OWN = { owner: 'wang@example.com' };

  it('View All with a row rule: only the rows the rules admit, for a read and an export', () => {
    for (const [operation, verb] of [['read', '查看'], ['export', '导出']] as const) {
      const d = answered(operation, { bypass: 'deal_desk', rls: 'narrows', readFilter: OWN });
      expect(reach(d)).toBe(`能${verb}哪些记录：只有行级规则放行的记录（虽然有「查看全部」，行级规则仍然生效）。`);
    }
    expect(reach(answered('read', { bypass: 'deal_desk', rls: 'narrows', readFilter: OWN }), 'en')).toBe(
      'Which records they can view: only the ones the row rules let them see (they have View All, but the row rules still apply).',
    );
  });

  it('the row rule beside the organization wall is still found; a set is named where the answer names one', () => {
    const d = answered('read', { bypass: 'deal_desk', rls: 'narrows', readFilter: { $and: [WALL, OWN] } });
    expect(reach(d)).toContain('只有行级规则放行的记录');
    const named = answered('read', { bypass: 'deal_desk', rls: 'narrows', names: ['crm_sales_user'], readFilter: OWN });
    expect(reach(named)).toBe('能查看哪些记录：只有权限集「CRM 销售用户」的行级规则放行的记录（虽然有「查看全部」，行级规则仍然生效）。');
  });

  it('CONTROL: View All with nothing but the organization wall, or with no filter, stays 全部', () => {
    const said = '能查看哪些记录：全部（查看全部）。';
    expect(reach(answered('read', { bypass: 'deal_desk', rls: 'not_applicable', readFilter: null }))).toBe(said);
    expect(reach(answered('read', { bypass: 'deal_desk', rls: 'narrows', readFilter: WALL }))).toBe(said);
    expect(reach(answered('read', { bypass: 'deal_desk', rls: 'narrows', readFilter: { $and: [WALL, { organization_id: { $in: ['org_1'] } }] } }))).toBe(said);
  });

  it('a read narrowed by a rule no set is named for is not 「按默认」; the wall alone is', () => {
    expect(reach(answered('read', { rls: 'narrows', readFilter: OWN }))).toBe('能查看哪些记录：只有行级规则放行的记录。');
    expect(reach(answered('read', { rls: 'narrows', readFilter: WALL }))).toBe('能查看哪些记录：按默认：所有人可编辑。');
  });

  it('a write carries no filter, so its narrowing is said as a possibility, for the default and for Modify All', () => {
    expect(reach(answered('update', { rls: 'narrows' }))).toBe(
      '能编辑哪些记录：按默认：所有人可编辑。行级规则可能再收窄，选一条具体记录可以查到底。',
    );
    expect(reach(answered('delete', { bypass: 'deal_desk', rls: 'narrows' }))).toBe(
      '能删除哪些记录：全部（修改全部）。行级规则可能再收窄，选一条具体记录可以查到底。',
    );
    expect(reach(answered('update', { rls: 'narrows', sharing: 'widens' }), 'en')).toMatch(
      /\. Sharing rules may open more and row rules may leave fewer; choose a specific record to check it all the way down\.$/,
    );
    expect(reach(answered('update', { bypass: 'deal_desk', rls: 'not_applicable' }))).toBe('能编辑哪些记录：全部（修改全部）。');
  });

  it('a create ends at the default: no advice to choose a record that does not exist yet', () => {
    expect(reach(answered('create', { rls: 'narrows' }))).toBe('能创建哪些记录：按默认：所有人可编辑。');
    expect(reach(answered('create', { bypass: 'deal_desk', rls: 'narrows' }), 'en')).toBe(
      'Which records they can create: all of them (Modify All).',
    );
  });
});

const OBJECTS: ExplainObjectOption[] = [
  { name: 'crm_opportunity', label: '商机', app: 'HotCRM' },
  { name: 'crm_account', label: '客户', app: 'HotCRM' },
  { name: 'sys_attachment', label: '附件', app: '平台' },
];

function renderDialog() {
  return render(
    <ExplainAccessDialog open onOpenChange={() => {}} objects={OBJECTS} positionLabel={positionLabel} setLabel={setLabel} />,
  );
}

beforeEach(() => {
  held.locale = 'zh-CN';
  held.explain.mockReset();
  held.find.mockReset();
  held.find.mockResolvedValue({
    data: [
      { id: 'u_wang', name: '王芳', email: 'wang@example.com' },
      { id: 'u_admin', name: '管理员', email: 'admin@example.com' },
    ],
  });
});
afterEach(cleanup);

describe('[#41583] the dialog', () => {
  it('offers objects by label under their app, never an API name', async () => {
    renderDialog();
    const select = screen.getByTestId('explain-access-object') as HTMLSelectElement;
    const texts = [...select.querySelectorAll('option')].map((o) => o.textContent);
    expect(texts).toEqual(['选择对象…', '商机', '客户', '附件']);
    expect([...select.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'))).toEqual(['HotCRM', '平台']);
    expect(select.textContent).not.toMatch(/crm_|sys_/);
  });

  it('asks the server for the picked person, object and operation, and draws its answer', async () => {
    held.explain.mockResolvedValue(SEED.position);
    renderDialog();
    const person = (await screen.findByRole('option', { name: '王芳' })).closest('select')!;
    fireEvent.change(person, { target: { value: 'u_wang' } });
    fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_opportunity' } });
    const answer = await screen.findByTestId('explain-access-answer');
    expect(held.explain).toHaveBeenLastCalledWith({ object: 'crm_opportunity', operation: 'update', userId: 'u_wang' });
    expect(answer).toHaveAttribute('data-allowed', 'true');
    expect(within(answer).getByTestId('explain-access-headline')).toHaveTextContent('能编辑商机。');
    expect(within(answer).getAllByTestId('explain-access-line')[0]).toHaveTextContent('来自：岗位「销售代表」 → 权限集「CRM 销售用户」。');
  });

  it('a record id asks about that record', async () => {
    held.explain.mockResolvedValue({ ...SEED.position, record: { recordId: 'r9', visible: true, decidedBy: 'sharing' } });
    renderDialog();
    await screen.findByRole('option', { name: '王芳' });
    fireEvent.change(screen.getByTestId('explain-access-person'), { target: { value: 'u_wang' } });
    fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_opportunity' } });
    const record = screen.getByTestId('explain-access-record');
    fireEvent.change(record, { target: { value: 'r9' } });
    fireEvent.keyDown(record, { key: 'Enter' });
    expect(await screen.findByText('能编辑这条记录。')).toBeInTheDocument();
    expect(held.explain).toHaveBeenLastCalledWith({ object: 'crm_opportunity', operation: 'update', userId: 'u_wang', recordId: 'r9' });
  });

  describe('(#47959) the record box', () => {
    const LAST = () => held.explain.mock.calls.at(-1)?.[0];

    /** 王芳 × 商机, answered; the object is titled by `subject` and has no `name`. */
    async function asked(schema: () => Promise<unknown> = async () => ({ name: 'crm_opportunity', fields: { subject: { type: 'text', label: '主题' } } })) {
      const people = await held.find();
      held.find.mockImplementation(async (object: string) =>
        object === 'crm_opportunity'
          ? { data: [{ id: 'o1', subject: '年度续约' }, { id: 'o2', subject: '新客户试点' }, { id: 'o3' }], total: 3 }
          : people,
      );
      held.getObjectSchema.mockImplementation(schema);
      held.explain.mockImplementation(async (q: { recordId?: string }) =>
        q.recordId ? { ...SEED.position, record: { recordId: q.recordId, visible: true, decidedBy: 'sharing' } } : SEED.position,
      );
      renderDialog();
      await screen.findByRole('option', { name: '王芳' });
      expect(screen.getByTestId('explain-access-pick-record')).toBeDisabled();
      fireEvent.change(screen.getByTestId('explain-access-person'), { target: { value: 'u_wang' } });
      fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_opportunity' } });
      await screen.findByText('能编辑商机。');
    }

    async function pick(id: string) {
      fireEvent.click(screen.getByTestId('explain-access-pick-record'));
      fireEvent.click(await screen.findByTestId(`record-row-${id}`));
      await waitFor(() => expect(screen.queryByTestId('record-picker-dialog')).toBeNull());
    }

    it('lists an object titled by another field than `name` by its titles; the pick asks by id and the box shows the title', async () => {
      await asked();
      fireEvent.click(screen.getByTestId('explain-access-pick-record'));
      const row = await screen.findByTestId('record-row-o2');
      expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['主题']);
      expect(within(row).getByRole('cell')).toHaveTextContent('新客户试点');
      fireEvent.click(row);

      expect(await screen.findByText('能编辑这条记录。')).toBeInTheDocument();
      expect(LAST()).toEqual({ object: 'crm_opportunity', operation: 'update', userId: 'u_wang', recordId: 'o2' });
      expect(screen.getByTestId('explain-access-record-picked')).toHaveTextContent('新客户试点');

      // Cleared, the question is about the object again.
      fireEvent.click(screen.getByRole('button', { name: '清除记录' }));
      expect(screen.getByTestId('explain-access-record')).toHaveFocus();
      expect(await screen.findByText('能编辑商机。')).toBeInTheDocument();
      expect(LAST()).not.toHaveProperty('recordId');
      expect(screen.getByTestId('explain-access-record')).toHaveValue('');
    });

    it('a picked record that nothing names is shown by its id', async () => {
      await asked();
      await pick('o3');
      expect(screen.getByTestId('explain-access-record-picked')).toHaveTextContent('o3');
    });

    it('where the definition cannot be read, the id column is headed in the page\'s words', async () => {
      await asked(() => Promise.reject(new Error('404')));
      fireEvent.click(screen.getByTestId('explain-access-pick-record'));
      await screen.findByTestId('record-row-o1');
      expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toContain('记录 ID');
    });

    it('the box says it takes an id, and no answer stands beside an id not asked about yet', async () => {
      await asked();
      const box = screen.getByLabelText('记录 ID（可选）');
      const before = held.explain.mock.calls.length;
      fireEvent.change(box, { target: { value: 'o1' } });
      expect(screen.queryByTestId('explain-access-answer')).toBeNull();
      expect(screen.getByTestId('explain-access-enter-record')).toHaveTextContent('按回车键查这条记录。');
      expect(held.explain).toHaveBeenCalledTimes(before);

      fireEvent.keyDown(box, { key: 'Enter' });
      expect(await screen.findByText('能编辑这条记录。')).toBeInTheDocument();
      expect(LAST()).toHaveProperty('recordId', 'o1');

      fireEvent.change(box, { target: { value: '' } });
      expect(await screen.findByText('能编辑商机。')).toBeInTheDocument();
      expect(LAST()).not.toHaveProperty('recordId');
    });

    it('another object drops the record, picked or typed', async () => {
      await asked();
      await pick('o1');
      await waitFor(() => expect(LAST()).toHaveProperty('recordId', 'o1'));
      fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_account' } });
      await waitFor(() => expect(LAST()).toEqual({ object: 'crm_account', operation: 'update', userId: 'u_wang' }));
      expect(screen.queryByTestId('explain-access-record-picked')).toBeNull();

      const box = screen.getByTestId('explain-access-record');
      fireEvent.change(box, { target: { value: 'a1' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() => expect(LAST()).toHaveProperty('recordId', 'a1'));
      fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_opportunity' } });
      await waitFor(() => expect(LAST()).toEqual({ object: 'crm_opportunity', operation: 'update', userId: 'u_wang' }));
      expect(held.explain.mock.calls.map(([q]) => q)).not.toContainEqual(expect.objectContaining({ object: 'crm_opportunity', recordId: 'a1' }));
      expect(screen.getByTestId('explain-access-record')).toHaveValue('');
    });
  });

  it('(#41642) offers 导出 last, and asks the server about export', async () => {
    held.explain.mockResolvedValue({ ...SEED.position, operation: 'export' });
    renderDialog();
    await screen.findByRole('option', { name: '王芳' });
    const op = screen.getByTestId('explain-access-operation') as HTMLSelectElement;
    expect([...op.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['查看', '创建', '编辑', '删除', '导出']);
    fireEvent.change(screen.getByTestId('explain-access-person'), { target: { value: 'u_wang' } });
    fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_opportunity' } });
    fireEvent.change(op, { target: { value: 'export' } });
    expect(await screen.findByText('能导出商机。')).toBeInTheDocument();
    expect(held.explain).toHaveBeenLastCalledWith({ object: 'crm_opportunity', operation: 'export', userId: 'u_wang' });
  });

  it('a 403 says the caller may not check other people', async () => {
    held.explain.mockRejectedValue(Object.assign(new Error('Forbidden'), { httpStatus: 403 }));
    renderDialog();
    await screen.findByRole('option', { name: '王芳' });
    fireEvent.change(screen.getByTestId('explain-access-person'), { target: { value: 'u_wang' } });
    fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'crm_opportunity' } });
    expect(await screen.findByTestId('explain-access-failed')).toHaveTextContent('你无权查看其他人的访问权限。');
  });

  it('starts on the caller, and asks nothing until an object is picked', async () => {
    renderDialog();
    await screen.findByRole('option', { name: '王芳' });
    expect((screen.getByTestId('explain-access-person') as HTMLSelectElement).value).toBe('u_admin');
    expect(screen.getByTestId('explain-access-pick')).toHaveTextContent('选好人员和对象，这里会回答能不能。');
    expect(held.explain).not.toHaveBeenCalled();
  });
});

describe('[#41687] the picker draws its groups in the order given', () => {
  it('groups follow the objects\' order; a later run under the same name stays its own group', () => {
    render(
      <ExplainAccessDialog
        open
        onOpenChange={() => {}}
        objects={[
          { name: 'crm_account', label: '客户', app: 'HotCRM' },
          { name: 'sys_user', label: '用户', app: '平台' },
          { name: 'sys_scim_user', label: 'SCIM User', app: '其他系统对象（2）' },
          { name: 'sys_jwks', label: 'JWKS', app: '其他系统对象（2）' },
          { name: 'x_late', label: '晚到', app: '平台' },
        ]}
        positionLabel={positionLabel}
        setLabel={setLabel}
      />,
    );
    const select = screen.getByTestId('explain-access-object') as HTMLSelectElement;
    const groups = [...select.querySelectorAll('optgroup')].map((g) => [
      g.getAttribute('label'),
      [...g.querySelectorAll('option')].map((o) => o.getAttribute('value')),
    ]);
    expect(groups).toEqual([
      ['HotCRM', ['crm_account']],
      ['平台', ['sys_user']],
      ['其他系统对象（2）', ['sys_scim_user', 'sys_jwks']],
      ['平台', ['x_late']],
    ]);
  });
});

/**
 * objectstack#41802 — an answer the organization's adjustment decides says so,
 * with the app's value, read only from the report's read-only provenance
 * (risk R1). Each case EXTENDS one of the engine's seed cases above with the
 * provenance fields exactly as the engine emits them (the shapes pinned over
 * HTTP in `packages/runtime/src/access-impact-door.http.pin.test.ts` and by
 * `explain.zod.ts`), and each still parses as the published contract. The
 * sentences are the card's, from the second sentence on; the headline is the
 * phase-1 one the cases above pin.
 */
describe('[#41802] an adjusted answer is marked as adjusted', () => {
  const LABELS: Record<string, string> = {
    ...POSITIONS,
    ...SETS,
    crm_finance_approver: '财务审批人',
    showcase_contributor: 'Showcase Contributor',
  };
  const say = (d: ExplainDecision, objectLabel: string, operation: 'read' | 'update' | 'export', locale = 'zh-CN') =>
    explainAnswerOf(d, {
      ...wording(locale),
      objectLabel,
      operation,
      positionLabel: (n) => LABELS[n] ?? n,
      setLabel: (n) => LABELS[n] ?? n,
    });
  const layerOf = (d: ExplainDecision, id: string) => d.layers.find((l) => l.layer === id)!;

  /** S15: the deciding cell is the organization's (export turned off), the app's value true. */
  function s15(): ExplainDecision {
    const d = structuredClone(SEED.denied);
    d.operation = 'export';
    layerOf(d, 'object_crud').contributors = [
      { kind: 'permission_set', name: 'crm_sales_user', adjustment: { kind: 'cell_adjusted', permissionSet: 'crm_sales_user', cell: 'allowExport', appValue: true } },
    ];
    return d;
  }
  /** S12: the organization took the set off a held position (the principal layer's `removed` contributor). */
  function s12(): ExplainDecision {
    const d = structuredClone(SEED.denied);
    layerOf(d, 'principal').contributors!.push({
      kind: 'permission_set',
      name: 'crm_sales_user',
      via: "position:crm_finance_approver — removed by this organization's adjustment",
      state: 'removed',
      adjustment: { kind: 'set_removed_from_position', permissionSet: 'crm_sales_user', position: 'crm_finance_approver' },
    });
    return d;
  }
  /** S10: the granting set reaches the position because the organization added it there. */
  function s10(): ExplainDecision {
    const d = structuredClone(SEED.position);
    layerOf(d, 'object_crud').contributors = [
      {
        kind: 'permission_set',
        name: 'showcase_contributor',
        via: 'position:sales_rep',
        source: { kind: 'position', position: 'sales_rep' },
        adjustment: { kind: 'set_added_to_position', permissionSet: 'showcase_contributor', position: 'sales_rep' },
      },
    ];
    return d;
  }
  /** S3: the record baseline is the organization's (private), the app ships public_read_write; the row is outside reach. */
  function s3(): ExplainDecision {
    const d = structuredClone(SEED.position);
    d.operation = 'read';
    layerOf(d, 'owd_baseline').owd = { model: 'private', effect: 'private', adjusted: true, appDefault: 'public_read_write' };
    d.record = { recordId: 'opp_1', visible: false, decidedBy: 'sharing' };
    return d;
  }

  it('every case is a decision the published contract accepts', () => {
    for (const d of [s15(), s12(), s10(), s3()]) expect(ExplainDecisionSchema.safeParse(d).success).toBe(true);
  });

  it('S15: 不能导出客户 — the set allowed it, the organization adjusted it to not allowed', () => {
    const said = say(s15(), '客户', 'export');
    expect([said.headline, ...said.lines].join('')).toBe('不能导出客户。权限集「CRM 销售用户」原本允许导出客户，本组织已调整为不允许。');
  });

  it('S3: the row is outside an adjusted baseline — the baseline is said first, with the app default', () => {
    const said = say(s3(), '商机', 'read');
    expect(said.headline).toBe('不能查看这条记录。');
    expect(said.lines[0]).toBe('对象「商机」的默认可见范围是「仅负责人」（本组织已调整；应用默认：所有人可编辑）。');
    expect(said.lines).toHaveLength(2);
  });

  it('S3 in English: the same baseline in the served words', () => {
    expect(say(s3(), '商机', 'read', 'en').lines[0]).toBe(
      'The default visibility of "商机" is "Only the owner" (adjusted by this organization; app default: Everyone can edit).',
    );
  });

  it('[#44018] an English object name stands apart from the Chinese word before it', () => {
    expect(say(s15(), 'Expense Line', 'export').headline).toBe('不能导出 Expense Line。');
  });

  it('S10: the granting set is marked as added to the position by this organization', () => {
    const said = say(s10(), '任务', 'update');
    expect(said.allowed).toBe(true);
    expect(said.headline).toBe('能编辑任务。');
    expect([said.headline, said.lines[0]].join('')).toBe(
      '能编辑任务。来自：岗位「销售代表」 → 权限集「Showcase Contributor」（本组织添加到这个岗位）。',
    );
  });

  it('S12: the set taken off the position is named as the reason', () => {
    const said = say(s12(), '客户', 'update');
    expect(said.allowed).toBe(false);
    expect(said.headline).toBe('不能编辑客户。');
    expect([said.headline, ...said.lines].join('')).toBe('不能编辑客户。岗位「财务审批人」原本带权限集「CRM 销售用户」，本组织已从这个岗位移除。');
  });

  it('a widened baseline says 已放宽, an added entry and an adjusted granting cell carry their marks', () => {
    const widened = structuredClone(SEED.position);
    layerOf(widened, 'owd_baseline').owd = { model: 'public_read', effect: 'read', adjusted: true, appDefault: 'private' };
    layerOf(widened, 'depth').scope = undefined;
    expect(say(widened, '联系人', 'read').lines.join('')).toContain('（本组织已放宽；应用默认：仅负责人）');

    const added = structuredClone(SEED.position);
    layerOf(added, 'object_crud').contributors![0]!.adjustment = { kind: 'row_added', permissionSet: 'crm_sales_user', cell: 'allowEdit' };
    expect(say(added, '项目', 'update').lines[0]).toBe('来自：岗位「销售代表」 → 权限集「CRM 销售用户」（「项目」是本组织添加到这份权限集的）。');

    const opened = structuredClone(SEED.position);
    layerOf(opened, 'object_crud').contributors![0]!.adjustment = { kind: 'cell_adjusted', permissionSet: 'crm_sales_user', cell: 'allowEdit', appValue: false };
    expect(say(opened, '商机', 'update').lines[0]).toBe('来自：岗位「销售代表」 → 权限集「CRM 销售用户」（本组织已调整；应用默认：不允许）。');
  });

  it('own company is said on the engine\'s own answer, whose depth is `own`; an external member is told only the depth', () => {
    for (const d of [SEED.company, SEED.companyExternal]) {
      expect(layerOf(d, 'depth').scope).toBe('own');
      expect(d.principal).not.toHaveProperty('posture');
    }
    expect(say(SEED.company, '客户', 'update').lines.join('')).toContain('能编辑哪些记录：按默认：本公司可编辑。');
    expect(say(SEED.companyExternal, '客户', 'update').lines.join('')).toContain('能编辑哪些记录：本人负责的，加上默认可见的');
    // A depth wider than `own` is still what the answer says: the default comes with it.
    const wider = structuredClone(SEED.company);
    layerOf(wider, 'depth').scope = 'own_and_reports';
    expect(say(wider, '客户', 'update').lines.join('')).toContain('本人及下属负责的，加上默认可见的');
  });

  it('own company is named where it opens records to this person for this operation, and nowhere else', () => {
    const reach = (operation: ExplainDecision['operation'], model: CustomSharingModel, effect: 'private' | 'read' | 'public', posture?: 'EXTERNAL') => {
      const d = structuredClone(SEED.company);
      d.operation = operation;
      if (posture) d.principal.posture = posture;
      layerOf(d, 'owd_baseline').owd = { model, effect };
      return say(ExplainDecisionSchema.parse(d), '客户', operation as 'read').lines.join('');
    };
    expect(reach('read', 'company_read', 'private')).toContain('本公司可查看');
    expect(reach('update', 'company_read', 'private')).toContain('本人负责的');
    expect(reach('update', 'public_read_company_write', 'private')).toContain('所有人可查看，本公司可编辑');
    expect(reach('delete', 'company_read_write', 'private')).toContain('本人负责的');
    expect(reach('read', 'company_read', 'private', 'EXTERNAL')).toContain('本人负责的');
  });

  it('R1: with no provenance in the report, the phase-1 sentences stand unchanged', () => {
    expect(say(SEED.denied, '商机', 'update').lines.join('')).not.toContain('本组织');
    expect(say(SEED.position, '商机', 'update').lines.join('')).not.toContain('本组织');
  });

  it('no API name or English in the zh-CN sentences; every new key has English copy', () => {
    const labels = new RegExp(Object.values(LABELS).map((v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    for (const [d, object, op] of [[s15(), '客户', 'export'], [s12(), '客户', 'update'], [s10(), '任务', 'update'], [s3(), '商机', 'read']] as const) {
      const zh = say(d, object, op);
      expect([zh.headline, ...zh.lines].join('').replace(labels, '')).not.toMatch(/[A-Za-z_]/);
      const en = say(d, object, op, 'en');
      expect([en.headline, ...en.lines].join('').replace(labels, '').replace(/[客户任务商机王芳]/g, '')).not.toMatch(/[\u4e00-\u9fff]/);
    }
    const zhTable = accessOverviewCopy('zh-CN');
    const enTable = accessOverviewCopy('en');
    for (const key of Object.keys(zhTable).filter((k) => k.startsWith('explain.adj.') || k.startsWith('impact.'))) {
      expect(enTable[key as AccessOverviewCopyKey], key).toBeTruthy();
      expect(enTable[key as AccessOverviewCopyKey], key).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});
