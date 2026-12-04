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
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { RecordReaderHost } from '../RecordReaderDrawer';
import { bodyReadingsOf, useRecordReader, type RecordReaderApi } from '../recordReader';

const records: Record<string, Record<string, unknown>> = {
  'policy:pol_7': { name: 'Site safety', content: '<p>第十条 不得提供鱼翅、燕窝等高档菜肴。</p>', note: 'unrelated' },
  'policy:pol_8': { name: 'Travel', content: '第二十条 对未经批准出差的费用不予报销。' },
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

describe('objectstack#39507 — bodyReadingsOf', () => {
  it('reads the declared body first, then the long-text fields, tags dropped', () => {
    const schema = { fields: { content: { type: 'html' }, note: { type: 'textarea' }, name: { type: 'text' } } };
    expect(bodyReadingsOf(schema, records['policy:pol_7'], ['content'])).toEqual(['第十条不得提供鱼翅燕窝等高档菜肴', 'unrelated']);
  });
});
