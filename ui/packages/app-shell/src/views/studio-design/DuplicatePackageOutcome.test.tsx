// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Duplicate dialog after the server answered (objectstack#43598): every
 * answer leads to the copy, a form that lost its public link is named by its
 * title in the reader's language, so is a webhook (objectstack#43631) or a flow
 * (objectstack#43947) that arrived switched off, and what was not copied keeps
 * its reason.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { DuplicatePackageOutcome } from './DuplicatePackageOutcome';

await loadStudioCatalogue('zh');
afterEach(cleanup);

const WHOLE: DuplicatePackageResponse = {
  success: true,
  copiedCount: 3,
  failedCount: 0,
  targetPackageId: 'com.acme.desk-copy',
  copied: [],
  failed: [],
};
const note = (name: string, label?: string | Record<string, string>) => ({
  type: 'form', name, ...(label ? { label } : {}), code: 'form_public_link_removed' as const, publicLink: '/forms/x',
});
const webhook = (name: string, label?: string) => ({
  type: 'webhook', name, ...(label ? { label } : {}), code: 'webhook_switched_off' as const,
});
const flow = (name: string, label?: string | Record<string, string>) => ({
  type: 'flow', name, ...(label ? { label } : {}), code: 'flow_switched_off' as const,
});
const job = (name: string, label?: string | Record<string, string>) => ({
  type: 'job', name, ...(label ? { label } : {}), code: 'job_switched_off' as const,
});

function draw(answer: DuplicatePackageResponse, locale = 'zh-CN') {
  const onOpen = vi.fn();
  render(<DuplicatePackageOutcome answer={answer} name="服务台 副本" onOpen={onOpen} onClose={() => {}} locale={locale} />);
  fireEvent.click(screen.getByTestId('studio-package-menu-duplicate-open'));
  expect(onOpen, 'every answer leads to the copy').toHaveBeenCalledTimes(1);
  return screen.getByTestId('studio-package-menu-duplicate-headline').textContent;
}

describe('DuplicatePackageOutcome', () => {
  it('a whole duplicate names the copy and has nothing more to say', () => {
    expect(draw(WHOLE)).toContain('服务台 副本');
    expect(screen.queryByTestId('studio-package-menu-duplicate-links')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu-duplicate-webhooks')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu-duplicate-flows')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu-duplicate-jobs')).toBeNull();
    expect(screen.queryByTestId('studio-package-menu-duplicate-failed')).toBeNull();
  });

  it('names each form that lost its link by its title in the reader\'s language, else by its name', () => {
    draw({ ...WHOLE, notes: [note('desk_t.contact', '联系我们'), note('desk_t.survey', { en: 'Survey', 'zh-CN': '意见反馈' }), note('desk_t.plain')] });
    expect(screen.getByTestId('studio-package-menu-duplicate-links')).toHaveTextContent('联系我们、意见反馈、desk_t.plain');
    expect(screen.queryByTestId('studio-package-menu-duplicate-failed')).toBeNull();
  });

  it.each([
    ['zh-CN', '以下 Webhook 在副本中保存为关闭状态：通知服务台。如需从副本发送，请在副本的「高级 › 全部类型」中打开该 Webhook 并启用。'],
    ['en', 'These webhooks were saved switched off in the copy: 通知服务台. To send from the copy as well, open the webhook in the copy, under Advanced › All types, and switch it on.'],
  ])('names a webhook that arrived switched off, and the step that switches it on (%s)', (locale, sentence) => {
    draw({ ...WHOLE, notes: [webhook('desk_notify', '通知服务台')] }, locale);
    expect(screen.getByTestId('studio-package-menu-duplicate-webhooks').textContent).toBe(sentence);
    expect(screen.queryByTestId('studio-package-menu-duplicate-links')).toBeNull();
  });

  it.each([
    ['zh-CN', '以下流程会自动运行，因此在副本中保存为关闭状态：通知负责人、desk_nightly。如需运行，请在副本的「自动化 › 流程」中打开该流程并启用。'],
    ['en', 'These flows start by themselves, so they were saved switched off in the copy: Tell the owner, desk_nightly. To run one as well, open it in the copy, under Automation › Flow, and switch it on.'],
  ])('names every flow that arrived switched off, and the step that switches one on (%s)', (locale, sentence) => {
    draw({ ...WHOLE, notes: [flow('desk_notify', { en: 'Tell the owner', 'zh-CN': '通知负责人' }), webhook('desk_hook'), flow('desk_nightly')] }, locale);
    expect(screen.getByTestId('studio-package-menu-duplicate-flows').textContent).toBe(sentence);
    expect(screen.getByTestId('studio-package-menu-duplicate-webhooks')).not.toHaveTextContent('desk_nightly');
  });

  it.each([
    ['zh-CN', '以下后台任务会自动运行，因此在副本中保存为关闭状态：同步订单、desk_stock。如需运行，请在副本的「高级 › 自动化 › 后台任务」中打开该任务并启用。'],
    ['en', 'These background jobs run by themselves, so they were saved switched off in the copy: Sync orders, desk_stock. To run one as well, open it in the copy, under Advanced › Automation › Background Job, and switch it on.'],
  ])('names every job that arrived switched off, and the step that switches one on (%s)', (locale, sentence) => {
    draw({ ...WHOLE, notes: [job('desk_orders', { en: 'Sync orders', 'zh-CN': '同步订单' }), flow('desk_nightly'), job('desk_stock')] }, locale);
    expect(screen.getByTestId('studio-package-menu-duplicate-jobs').textContent).toBe(sentence);
    expect(screen.getByTestId('studio-package-menu-duplicate-flows')).not.toHaveTextContent('desk_stock');
  });

  it.each([
    ['zh-CN', '以下任务仍会写入原包使用的对象：同步订单（写入订单）、desk_stock（写入erp_stock）。启用后，它会和原包的任务写入同一批记录。如需让副本的数据独立，请先把该任务的字段映射改为写入单独的对象。'],
    ['en', 'These jobs still write to objects the original uses: Sync orders (into Order), desk_stock (into erp_stock). Once switched on, each writes the same records as the original’s job. To keep the copy’s data apart, first point the job’s field mapping at an object of its own.'],
  ])('names the jobs that still write to the original\'s objects, and no other job (%s)', (locale, sentence) => {
    const orders = { ...job('desk_orders', { en: 'Sync orders', 'zh-CN': '同步订单' }), sharedObject: { name: 'erp_order', label: { en: 'Order', 'zh-CN': '订单' } } };
    draw({ ...WHOLE, notes: [orders, job('desk_own'), { ...job('desk_stock'), sharedObject: { name: 'erp_stock' } }] }, locale);
    expect(screen.getByTestId('studio-package-menu-duplicate-jobs-shared').textContent).toBe(sentence);
    expect(screen.getByTestId('studio-package-menu-duplicate-jobs')).toHaveTextContent('desk_own');
    cleanup();
    draw({ ...WHOLE, notes: [job('desk_own')] }, locale);
    expect(screen.queryByTestId('studio-package-menu-duplicate-jobs-shared')).toBeNull();
  });

  it.each([
    ['zh-CN', '访客 › 电话、desk_order、desk_item › code'],
    ['en', 'Visitor › Phone, desk_order, desk_item › code'],
  ])('names each unique rule that is not in force by its object and field, and no other item (%s)', (locale, rules) => {
    const unique = (name: string, more: object, uniqueRule: object) => ({
      type: 'object', name, ...more, code: 'unique_rule_not_in_force' as const, uniqueRule: { message: 'server sentence', ...uniqueRule },
    });
    draw({ ...WHOLE, notes: [
      job('desk_own'),
      unique('desk_visitor', { label: { en: 'Visitor', 'zh-CN': '访客' } }, { field: 'phone', label: { en: 'Phone', 'zh-CN': '电话' } }),
      unique('desk_order', {}, {}),
      unique('desk_item', {}, { field: 'code' }),
    ] }, locale);
    expect(screen.getByTestId('studio-package-menu-duplicate-unique')).toHaveTextContent(rules);
    expect(screen.getByTestId('studio-package-menu-duplicate-unique')).not.toHaveTextContent('desk_own');
    expect(screen.getByTestId('studio-package-menu-duplicate-jobs')).not.toHaveTextContent('desk_order');
    cleanup();
    draw({ ...WHOLE, notes: [job('desk_own')] }, locale);
    expect(screen.queryByTestId('studio-package-menu-duplicate-unique')).toBeNull();
  });

  it.each([['zh-CN', '、'], ['en', ', ']])('names forms and webhooks apart when the copy has both, several of each (%s)', (locale, separator) => {
    draw({ ...WHOLE, notes: [webhook('desk_notify', 'Notify'), note('desk_t.contact', 'Contact'), webhook('desk_audit'), note('desk_t.survey', 'Survey')] }, locale);
    const links = screen.getByTestId('studio-package-menu-duplicate-links');
    const webhooks = screen.getByTestId('studio-package-menu-duplicate-webhooks');
    expect(webhooks).toHaveTextContent(`Notify${separator}desk_audit`);
    expect(webhooks).not.toHaveTextContent('Contact');
    expect(links).toHaveTextContent(`Contact${separator}Survey`);
    expect(links).not.toHaveTextContent('Notify');
  });

  it('a partial duplicate lists every item that was not copied with its reason, beside the forms that lost their link', () => {
    const failed = Array.from({ length: 7 }, (_, i) => ({ type: 'flow', name: `flow_${i}`, error: `reason ${i}` }));
    const headline = draw({ ...WHOLE, success: false, failedCount: 7, failed, notes: [note('desk_t.contact', '联系我们')] });
    expect(headline).toContain('7');
    for (const f of failed) expect(screen.getByTestId('studio-package-menu-duplicate-failed')).toHaveTextContent(`flow/${f.name}${f.error}`);
    expect(screen.getByTestId('studio-package-menu-duplicate-links')).toHaveTextContent('联系我们');
  });

  it('an empty duplicate says so, in words a whole one never uses', () => {
    const empty = draw({ ...WHOLE, success: false, copiedCount: 0 });
    cleanup();
    expect(empty).not.toBe(draw(WHOLE));
  });
});
