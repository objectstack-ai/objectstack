// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] The question about what an author and somebody else both
 * changed, and the line on what a Save took in.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@object-ui/components';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';

const toast = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import { sayWhatCameIn, useLiveClash } from './LiveClashDialog';
import type { LiveClashQuestion } from './liveMerge';

const ZH = 'zh-CN';
beforeAll(() => loadStudioCatalogue(ZH));
beforeEach(() => toast.info.mockClear());
afterEach(cleanup);

let ask: ReturnType<typeof useLiveClash>['ask'];
function Host() {
  const clash = useLiveClash(ZH);
  React.useEffect(() => {
    ask = clash.ask;
  });
  return clash.dialog;
}
const QUESTION: LiveClashQuestion = {
  type: 'object',
  name: 'leave',
  ours: { label: '假单', fields: { days: { label: '天数' } } },
  theirs: { label: '请假单', fields: { days: { label: '天数' }, more: { type: 'text', label: '更多' } } },
};
const asked = (question: Partial<LiveClashQuestion> = {}) => {
  let answer!: Promise<string>;
  act(() => { answer = ask({ ...QUESTION, ...question }); });
  return answer;
};
const shown = () => screen.queryByTestId('live-clash-dialog');

describe('useLiveClash', () => {
  it('says what both changed and how each side has it, and answers with the side that is clicked', async () => {
    render(<Host />);
    expect(shown()).toBeNull();
    for (const [button, side] of [['ours', 'ours'], ['theirs', 'theirs'], ['cancel', 'cancel']] as const) {
      const answer = asked();
      expect(shown()).toHaveTextContent('同一个地方，两边都改了');
      expect(shown()).toHaveTextContent('leave');
      expect([...screen.getByTestId('live-clash-places').querySelectorAll('li')].map((li) => li.textContent)).toEqual([
        '显示名称你的：假单对方的：请假单',
        '字段 · 更多你的：（没有）对方的：{"type":"text","label":"更多"}',
      ]);
      await userEvent.click(screen.getByTestId(`live-clash-${button}`));
      expect(await answer).toBe(side);
      expect(shown()).toBeNull();
    }
  });

  it('goes on editing when it is closed, when the page is left, and when another question takes its place', async () => {
    const { unmount } = render(<Host />);
    const closed = asked();
    await userEvent.keyboard('{Escape}');
    expect(await closed).toBe('cancel');
    const replaced = asked();
    const left = asked({ name: 'other' });
    expect(await replaced).toBe('cancel');
    expect(shown()).toHaveTextContent('other');
    unmount();
    expect(await left).toBe('cancel');
  });

  it('shows eight places and counts the rest, and cuts a long value', () => {
    render(<Host />);
    const many = (by: string) => ({ source: by.repeat(200), ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, by])) });
    void asked({ type: 'page', ours: many('a'), theirs: many('b') });
    const rows = [...screen.getByTestId('live-clash-places').querySelectorAll('li')].map((li) => li.textContent);
    expect(rows).toHaveLength(9);
    expect(rows[0]).toContain(`你的：${'a'.repeat(80)}…`);
    expect(rows[8]).toBe('还有 3 处');
  });
});

describe('sayWhatCameIn', () => {
  it('names each place that came in, and says of an added and a removed one that it is', () => {
    sayWhatCameIn('object', { label: '假单', fields: { days: { label: '天数' }, old: { label: '旧' } } }, { label: '假单', description: 'x', fields: { days: { label: '天数', min: 1 }, more: { label: '更多' } } }, ZH);
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('已和别处的修改合在一起保存', {
      description: '字段 · 天数 · 最小值（新增）、字段 · 旧（删除）、字段 · 更多（新增）、描述（新增）',
    });
  });

  it('says of a refused Save that it also held what came in', () => {
    sayWhatCameIn('object', { fields: { days: { label: '天数' } } }, { fields: {} }, ZH, true);
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('被拒绝的内容里还有别处的修改', { description: '字段 · 天数（删除）' });
  });

  it('counts what is past eight places, and says nothing when nothing came in', () => {
    sayWhatCameIn('page', {}, Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, i])), ZH);
    expect(toast.info.mock.calls[0][1].description).toMatch(/^k0（新增）、.*、k7（新增）、还有 2 处$/);
    toast.info.mockClear();
    sayWhatCameIn('page', { a: 1, b: { c: 1, d: 2 } }, { b: { d: 2, c: 1 }, a: 1 }, ZH);
    expect(toast.info).not.toHaveBeenCalled();
  });
});
