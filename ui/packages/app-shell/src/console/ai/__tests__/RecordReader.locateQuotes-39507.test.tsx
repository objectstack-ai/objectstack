// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39507 — the body reader finds an answer's quoted passages in the
 * records the answer links to (`RecordReaderApi.locateQuotes`).
 *
 * - A passage is found in the body the record's context pack declares, read
 *   by letters and digits only, and cited to the first record holding it.
 * - A passage no linked record holds gives nothing; a record that cannot be
 *   read holds nothing.
 * - A record is read once for every answer that links it.
 * - The rows the pack reads with the record (`related`, an attachment) are
 *   looked in after its body; a passage one holds is cited to that row.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { RecordReaderHost } from '../RecordReaderDrawer';
import { bodyReadingsOf, useRecordReader, type RecordReaderApi } from '../recordReader';

const records: Record<string, Record<string, unknown>> = {
  'policy_attachment:att_3': { title: 'Table 3', body_md: '11、禁止利用起重机吊具运送或起升人员。' },
  'policy:pol_7': { name: 'Site safety', content: '<p>第十条 不得提供鱼翅、燕窝等高档菜肴。</p>', note: 'unrelated' },
  'policy:pol_8': { name: 'Travel', content: '第二十条 对未经批准出差的费用不予报销。' },
  'policy:grp': { display_name: '集团：危险作业管理指导意见', content: '第二十九条 在吊笼内作业时，应事先检查吊笼和拉绳是否牢固。' },
  'policy:sub': { display_name: '景焦：危险作业管理制度', content: '第十五条 高处作业安全要求 在吊笼内作业时，应事先检查吊笼和拉绳是否牢固。' },
  'policy:twin_a': { display_name: '甲：资产管理制度', content: '第七条 行政类固定资产添置按预算执行。' },
  'policy:twin_b': { display_name: '乙：资产管理制度', content: '第七条 行政类固定资产添置按预算执行。' },
};
const adapter = {
  findOne: vi.fn(async (object: string, id: string) => {
    const r = records[`${object}:${id}`];
    if (!r) throw new Error('not found');
    return r;
  }),
  getObjectSchema: vi.fn(async () => ({ fields: { name: { type: 'text' }, content: { type: 'html' }, note: { type: 'textarea' } } })),
  find: vi.fn(async (object: string, params: { $filter?: Record<string, unknown> }) =>
    object === 'policy_attachment' && params.$filter?.policy === 'pol_7'
      ? {
          data: [
            { id: 'att_3', title: 'Table 3', body_md: '11、禁止利用起重机吊具运送或起升人员。' },
            { id: 'att_reward', label: '附件3', title: '职工奖励申请表', body_md: '| 申请奖励事由 |\n| 基层工会审核意见 |\n| 集团工会办公室审查意见 |' },
            { id: 'att_relief', label: '附件2', title: '职工慰问申请表', body_md: '| 慰问事由 |\n| 基层工会审核意见 |\n| 集团工会办公室审查意见 |' },
          ],
        }
      : object === 'policy_attachment' && params.$filter?.policy === 'pol_8'
      ? {
          data: [
            { id: 'att_10', label: '附件10', title: '薪酬表十', body_md: '| 岗位工资 | 绩效工资 |' },
            { id: 'att_1', label: '附件1', title: '薪酬表一', body_md: '| 岗位工资 | 绩效工资 |' },
          ],
        }
      : { data: [] },
  ),
  getClient: () => ({
    meta: {
      getItems: async () => ({
        items: [
          {
            name: 'policy_document',
            object: 'policy',
            body: { field: 'content' },
            related: [{ object: 'policy_attachment', field: 'policy', fields: ['title', 'body_md'], limit: 20 }],
          },
        ],
      }),
    },
  }),
};

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function readerApi(): RecordReaderApi {
  let api: RecordReaderApi | null = null;
  function Probe() {
    api = useRecordReader();
    return null;
  }
  render(
    <MemoryRouter>
      <I18nProvider>
        <RecordReaderHost>
          <Probe />
        </RecordReaderHost>
      </I18nProvider>
    </MemoryRouter>,
  );
  return api!;
}

describe('objectstack#39507 — RecordReaderApi.locateQuotes', () => {
  it('cites each passage to the linked record whose body holds it', async () => {
    const api = readerApi();
    const found = await api.locateQuotes(
      [{ object: 'policy', id: 'pol_8' }, { object: 'policy', id: 'pol_7' }],
      ['不得提供鱼翅、燕窝等高档菜肴', '对未经批准出差的费用不予报销。', '不在任何制度里的一句话'],
    );
    expect(found).toEqual([
      { object: 'policy', id: 'pol_7', quote: '不得提供鱼翅、燕窝等高档菜肴' },
      { object: 'policy', id: 'pol_8', quote: '对未经批准出差的费用不予报销。' },
    ]);
  });

  it('a record that cannot be read holds nothing; a record is read once', async () => {
    const api = readerApi();
    expect(await api.locateQuotes([{ object: 'policy', id: 'gone' }], ['不得提供鱼翅、燕窝等高档菜肴'])).toEqual([]);
    await api.locateQuotes([{ object: 'policy', id: 'pol_7' }], ['不得提供鱼翅、燕窝等高档菜肴']);
    await api.locateQuotes([{ object: 'policy', id: 'pol_7' }], ['等高档菜肴不得提供']);
    expect(adapter.findOne.mock.calls.filter(([, id]) => id === 'pol_7')).toHaveLength(1);
  });
});

describe('objectstack#39507 — RecordReaderApi.locateQuotes reads the rows the pack reads with the record', () => {
  it('a passage in an attachment is cited to the attachment; a passage in the body stays the record\'s', async () => {
    const api = readerApi();
    const found = await api.locateQuotes(
      [{ object: 'policy', id: 'pol_7' }],
      ['禁止利用起重机吊具运送或起升人员', '不得提供鱼翅、燕窝等高档菜肴'],
    );
    expect(found).toEqual([
      { object: 'policy_attachment', id: 'att_3', quote: '禁止利用起重机吊具运送或起升人员' },
      { object: 'policy', id: 'pol_7', quote: '不得提供鱼翅、燕窝等高档菜肴' },
    ]);
    expect(adapter.find).toHaveBeenCalledWith('policy_attachment', { $filter: { policy: 'pol_7' }, $top: 20 });
  });
});

describe('objectstack#39507 — two places hold the same words', () => {
  it('the place the answer line names is cited; CONTROL: with no line, the first that holds it', async () => {
    const api = readerApi();
    const line = '- 附件2《职工慰问申请表》设有“基层工会审核意见”“集团工会办公室审查意见”栏。';
    expect(
      await api.locateQuotes([{ object: 'policy', id: 'pol_7' }], ['基层工会审核意见', '集团工会办公室审查意见'], [line, line]),
    ).toEqual([
      { object: 'policy_attachment', id: 'att_relief', quote: '基层工会审核意见' },
      { object: 'policy_attachment', id: 'att_relief', quote: '集团工会办公室审查意见' },
    ]);
    expect(await api.locateQuotes([{ object: 'policy', id: 'pol_7' }], ['基层工会审核意见'])).toEqual([
      { object: 'policy_attachment', id: 'att_reward', quote: '基层工会审核意见' },
    ]);
  });

  it('with no name in the line, the place holding more of the line\'s quotes is cited', async () => {
    const api = readerApi();
    const line = '- 表内有“慰问事由”“基层工会审核意见”两栏。';
    expect(
      await api.locateQuotes([{ object: 'policy', id: 'pol_7' }], ['基层工会审核意见', '慰问事由'], [line, line]),
    ).toEqual([
      { object: 'policy_attachment', id: 'att_relief', quote: '基层工会审核意见' },
      { object: 'policy_attachment', id: 'att_relief', quote: '慰问事由' },
    ]);
  });
});

describe('objectstack#39507 — the same words in two linked records', () => {
  it('the clause number written before the quote picks the copy that has it there', async () => {
    const api = readerApi();
    const line = '- 第十五条 高处作业安全要求：「在吊笼内作业时，应事先检查吊笼和拉绳是否牢固。」';
    expect(
      await api.locateQuotes([{ object: 'policy', id: 'grp' }, { object: 'policy', id: 'sub' }], ['在吊笼内作业时，应事先检查吊笼和拉绳是否牢固'], [line]),
    ).toEqual([{ object: 'policy', id: 'sub', quote: '在吊笼内作业时，应事先检查吊笼和拉绳是否牢固' }]);
  });

  it('the heading above the line names the copy', async () => {
    const api = readerApi();
    const context = '景焦：危险作业管理制度\n- 「在吊笼内作业时，应事先检查吊笼和拉绳是否牢固。」';
    expect(
      await api.locateQuotes([{ object: 'policy', id: 'grp' }, { object: 'policy', id: 'sub' }], ['在吊笼内作业时，应事先检查吊笼和拉绳是否牢固'], [context]),
    ).toEqual([{ object: 'policy', id: 'sub', quote: '在吊笼内作业时，应事先检查吊笼和拉绳是否牢固' }]);
  });

  it('two copies nothing tells apart: the passage is not linked, whatever their order', async () => {
    const api = readerApi();
    const line = '- 「行政类固定资产添置按预算执行。」';
    expect(
      await api.locateQuotes([{ object: 'policy', id: 'twin_a' }, { object: 'policy', id: 'twin_b' }], ['行政类固定资产添置按预算执行'], [line]),
    ).toEqual([]);
  });

  it('「附件1」 names 附件1, not 附件10', async () => {
    const api = readerApi();
    const line = '- 附件1：「岗位工资｜绩效工资」';
    expect(await api.locateQuotes([{ object: 'policy', id: 'pol_8' }], ['岗位工资绩效工资'], [line])).toEqual([
      { object: 'policy_attachment', id: 'att_1', quote: '岗位工资绩效工资' },
    ]);
  });
});

describe('objectstack#39507 — a cited passage its record\'s body does not hold', () => {
  it('opens the attachment that holds it; CONTROL: a passage in the body opens the record', async () => {
    const api = readerApi();
    act(() => api.open({ objectName: 'policy', recordId: 'pol_7', quote: '11、禁止利用起重机吊具运送或起升人员。' }, () => {}));
    await waitFor(() => expect(adapter.findOne).toHaveBeenCalledWith('policy_attachment', 'att_3'));
    adapter.findOne.mockClear();
    act(() => api.open({ objectName: 'policy', recordId: 'pol_8', quote: '对未经批准出差的费用不予报销' }, () => {}));
    await waitFor(() => expect(adapter.findOne).toHaveBeenCalledWith('policy', 'pol_8'));
    expect(adapter.findOne).not.toHaveBeenCalledWith('policy_attachment', expect.anything());
  });
});

describe('objectstack#39507 — bodyReadingsOf', () => {
  it('reads the declared body first, then the long-text fields, tags dropped', () => {
    const schema = { fields: { content: { type: 'html' }, note: { type: 'textarea' }, name: { type: 'text' } } };
    expect(bodyReadingsOf(schema, records['policy:pol_7'], ['content'])).toEqual(['第十条不得提供鱼翅燕窝等高档菜肴', 'unrelated']);
  });
});
