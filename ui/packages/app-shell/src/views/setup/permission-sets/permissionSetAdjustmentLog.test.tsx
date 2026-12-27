// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's 调整记录 for a permission set (`AdjustmentLogTab`), fed the history
 * the Setup door leaves. The door saves the row active in one write, so a save
 * is a `create` / `update` event carrying the note; a 全部恢复 is a `delete`.
 * Rows written before the one write are a draft followed by the `publish` that
 * promoted it, and still read as one save each.
 *
 * The one-write events below are the `GET /meta/permission_extension/NAME/history`
 * answer of a real server after a save with a note, a save without one and a
 * restore-all without one (the door's own sentences), names and ids changed;
 * the older pair is the shape the repository wrote for a draft save
 * (`protocol.saveMetaItem`, no note) and its publish (`protocol.publishMetaItem`,
 * the note, the same body's version token).
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { setDisplayTimeZone } from '@object-ui/core';

vi.mock('../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'zh-CN',
}));
vi.mock('../../../providers/MetadataProvider.js', () => ({
  useMetadataType: (type: string) => ({
    items: type === 'object' ? [{ name: 'crm_account', label: '客户' }, { name: 'crm_lead', label: '线索' }] : [],
  }),
}));
const client = vi.hoisted(() => ({ history: vi.fn(), diff: vi.fn() }));
vi.mock('../../metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));
vi.mock('../../item-tools/historyActors.js', () => ({
  useHistoryActorNames: () => new Map([['usr_li', { kind: 'resolved', name: '张伟' }], ['usr_wang', { kind: 'resolved', name: '李娜' }]]),
}));

import { AdjustmentLogTab } from './permissionSetAdjustmentUi';
import { installServedBundle, loadServedVocabulary, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';

// The cell words are the served catalog's (objectstack#42617), installed before
// each test: an instance installed once is not what later tests render with.
let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
});
beforeEach(() => {
  installServedBundle(tables, 'zh-CN');
});

const SET = 'crm_sales_user';
const ref = { org: 'env', type: 'permission_extension', name: SET };
const H1 = 'hmac-sha256:c2339490cade966e7da50e0a66f3b26b9271956064ca2e7340916abd0a2bd449';
const H2 = 'hmac-sha256:4d49f079f00bab134c265415d27fe261a4469de3073f87abb25f63dd41626bb4';
const H3 = 'hmac-sha256:9b1f0c3e5d7a2b4c6e8f0a1b3c5d7e9f1a2b4c6d8e0f1a3b5c7d9e1f2a4b6c8d';

/** The one-write door's events: a save with a note, a save without one, a restore-all without one. */
const ONE_WRITE = [
  { seq: 1, op: 'create', ref, hash: H1, parentHash: null, version: 1, actor: 'usr_li', message: '合规要求', ts: '2026-12-20T11:12:00', source: 'protocol.saveMetaItem' },
  { seq: 2, op: 'update', ref, hash: H2, parentHash: H1, version: 2, actor: 'usr_wang', message: `Permission set '${SET}' adjusted: crm_lead.allowCreate.`, ts: '2026-12-20T15:40:00', source: 'protocol.saveMetaItem' },
  { seq: 3, op: 'delete', ref, hash: null, parentHash: H2, version: 3, actor: 'usr_li', message: `Permission set '${SET}' restored to the app's own.`, ts: '2026-12-21T09:00:00', source: 'protocol.deleteMetaItem' },
];

/** What the server's comparison answers for each version (`to`) against the one before it. */
const DIFFS: Record<number, unknown> = {
  1: { added: [{ path: 'objects', value: { crm_account: { allowExport: false } } }], removed: [], changed: [] },
  2: { added: [], removed: [], changed: [{ path: 'objects', from: { crm_account: { allowExport: false } }, to: { crm_account: { allowExport: false }, crm_lead: { allowCreate: false } } }] },
  3: { added: [], removed: [], changed: [{ path: 'objects', from: { crm_account: { allowExport: false } }, to: { crm_account: { allowExport: true } } }] },
  4: { added: [], removed: [], changed: [{ path: 'objects', from: { crm_account: { allowExport: true } }, to: { crm_account: { allowExport: true }, crm_lead: { allowCreate: false } } }] },
};

function mount() {
  return render(<AdjustmentLogTab setName={SET} pair="com.example.crm.custom" />);
}

beforeEach(() => {
  client.history.mockReset();
  client.diff.mockReset();
  client.diff.mockImplementation(async (_t: string, _n: string, _f: unknown, to: number) => DIFFS[to]);
});
afterEach(cleanup);

describe('the change log lists the one-write door\'s saves', () => {
  it('each save (create / update) and the restore-all are listed, newest first, with who, when and what changed', async () => {
    client.history.mockResolvedValue({ events: ONE_WRITE });
    mount();
    const entries = await screen.findAllByTestId('permission-set-log-entry');
    expect(entries.map((e) => e.getAttribute('data-op'))).toEqual(['delete', 'update', 'create']);
    expect(entries[0]).toHaveTextContent('张伟：全部恢复为应用默认。');
    expect(entries[1]).toHaveTextContent('2026-12-20 15:40李娜：「线索 × 创建」允许 → 不允许。');
    expect(entries[2]).toHaveTextContent('2026-12-20 11:12张伟：「客户 × 导出」允许 → 不允许。');
    // Each save's own version is compared; the deletion has none to compare.
    expect(client.diff.mock.calls.map((call) => call[3])).toEqual([2, 1]);
  });

  it('a person\'s note is shown; the door\'s own sentences (a save\'s 「adjusted:」, a restore-all\'s) are not', async () => {
    client.history.mockResolvedValue({ events: ONE_WRITE });
    mount();
    const entries = await screen.findAllByTestId('permission-set-log-entry');
    expect(entries[2]).toHaveTextContent('说明：合规要求');
    expect(entries[1]).not.toHaveTextContent('说明');
    expect(entries[0]).not.toHaveTextContent('说明');
    expect(entries[0]).not.toHaveTextContent('restored');
  });

  it('a restore-all with a person\'s note shows it', async () => {
    const noted = ONE_WRITE.map((e) => (e.op === 'delete' ? { ...e, message: '按应用默认执行' } : e));
    client.history.mockResolvedValue({ events: noted });
    mount();
    const entries = await screen.findAllByTestId('permission-set-log-entry');
    expect(entries[0]).toHaveTextContent('张伟：全部恢复为应用默认。说明：按应用默认执行');
  });
});

describe('an entry says only what the stored rows say, so an app upgrade never rewrites it (objectstack#44016)', () => {
  const event = (seq: number, op: string) => ({ ...ONE_WRITE[1], seq, version: seq, op, message: undefined });
  const only = async (op: string, diff: unknown) => {
    client.history.mockResolvedValue({ events: [event(1, op)] });
    client.diff.mockResolvedValue(diff);
    mount();
    return screen.findByTestId('permission-set-log-entry');
  };

  it('a cell put back to the app\'s reads 「→ 应用默认」, with no 「放宽」', async () => {
    const entry = await only('update', {
      added: [], removed: [], changed: [{ path: 'objects', from: { crm_account: { allowExport: false }, crm_lead: { allowCreate: false } }, to: { crm_lead: { allowCreate: false } } }],
    });
    expect(entry).toHaveTextContent('李娜：「客户 × 导出」不允许 → 应用默认。');
    expect(entry).not.toHaveTextContent('放宽');
  });

  it('a value whose earlier one is not stored reads 「设为」', async () => {
    const entry = await only('create', { added: [{ path: 'tabPermissions', value: { crm: 'hidden' } }], removed: [], changed: [] });
    expect(entry).toHaveTextContent(/李娜：「[^」]*」设为[^→]+。$/);
  });

  it('a restored version claims no earlier value for a cell the version before did not carry', async () => {
    const entry = await only('revert', DIFFS[1]);
    expect(entry).toHaveTextContent('李娜：「客户 × 导出」设为不允许。');
  });
});

describe('the change log prints a time on the page\'s clock (objectstack#43017)', () => {
  afterEach(() => setDisplayTimeZone(undefined));

  it.each([
    ['Asia/Shanghai', '2026-12-21 00:30'],
    ['America/Los_Angeles', '2026-12-20 08:30'],
  ])('in %s, a save at 16:30Z reads %s', async (zone, read) => {
    setDisplayTimeZone(zone);
    client.history.mockResolvedValue({ events: [{ ...ONE_WRITE[0], ts: '2026-12-20T16:30:00.000Z' }] });
    mount();
    expect(await screen.findByTestId('permission-set-log-entry')).toHaveTextContent(`${read}张伟：`);
  });
});

describe('the change log still reads the rows written before the one write', () => {
  /** A draft save and the publish that promoted it, then a restore-all. */
  const DRAFT_THEN_PUBLISH = [
    { seq: 1, op: 'create', ref, hash: H1, parentHash: null, version: 1, actor: 'usr_li', ts: '2026-12-20T11:12:00', source: 'protocol.saveMetaItem' },
    { seq: 2, op: 'publish', ref, hash: H1, parentHash: null, version: 2, actor: 'usr_li', message: '合规要求', ts: '2026-12-20T11:12:00', source: 'protocol.publishMetaItem' },
    { seq: 3, op: 'delete', ref, hash: null, parentHash: H1, version: 3, actor: 'usr_wang', ts: '2026-12-21T09:00:00', source: 'protocol.deleteMetaItem' },
  ];

  it('the publish is the save and its draft is not listed beside it', async () => {
    client.history.mockResolvedValue({
      events: [
        { ...DRAFT_THEN_PUBLISH[0] },
        { ...DRAFT_THEN_PUBLISH[1] },
      ],
    });
    client.diff.mockImplementation(async (_t: string, _n: string, _f: unknown, to: number) => (to === 2 ? DIFFS[1] : DIFFS[2]));
    mount();
    const entries = await screen.findAllByTestId('permission-set-log-entry');
    expect(entries.map((e) => e.getAttribute('data-op'))).toEqual(['publish']);
    expect(entries[0]).toHaveTextContent('2026-12-20 11:12张伟：「客户 × 导出」允许 → 不允许。说明：合规要求');
    expect(client.diff.mock.calls.map((call) => call[3])).toEqual([2]);
  });

  it('older rows and one-write saves after them: each change listed once', async () => {
    client.history.mockResolvedValue({
      events: [
        ...DRAFT_THEN_PUBLISH,
        // The set adjusted again after the restore, by the one-write door.
        { seq: 4, op: 'create', ref, hash: H3, parentHash: null, version: 4, actor: 'usr_wang', message: '只收线索新建', ts: '2026-12-22T10:05:00', source: 'protocol.saveMetaItem' },
      ],
    });
    mount();
    const entries = await screen.findAllByTestId('permission-set-log-entry');
    expect(entries.map((e) => e.getAttribute('data-op'))).toEqual(['create', 'delete', 'publish']);
    expect(entries[0]).toHaveTextContent('2026-12-22 10:05李娜：「线索 × 创建」允许 → 不允许。说明：只收线索新建');
    expect(entries[1]).toHaveTextContent('李娜：全部恢复为应用默认。');
    expect(client.diff.mock.calls.map((call) => call[3])).toEqual([4, 2]);
  });
});
