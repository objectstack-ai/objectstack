// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared fixtures for the bell's Activity tab and the `ActivityFeed` panel
 * pins of objectstack#40137: `sys_activity` update rows as plugin-audit serves
 * them (the server's sentence in `summary`, the change code in `metadata`),
 * read by the real `activityRowToActivityItem`, and object definitions as the
 * server serves them in each language.
 */

import { expect } from 'vitest';
import { activityRowToActivityItem, type ActivityItem } from '../activityItemType';

export type Lang = 'en' | 'zh-CN';

export const AT = '2026-12-07T09:00:00.000Z';
export const RICHTEXT = '<p>回电要点：<strong>报价</strong></p><ul><li><p>确认交期</p></li></ul>';
export const MARKDOWN = '# 欢迎\n\n这是**加粗**文字。\n\n- 第一项';
export const HOSTILE = '<p>hello</p><script>window.__pwned40137 = 1</script><img src="x" onerror="window.__pwned40137 = 2">';

/** A served `sys_activity` update row: the server's sentence, and the code it was composed from. */
export function served(id: string, object: string, field: string, label: string, from: string, to: string) {
  return {
    id,
    type: 'updated',
    object_name: object,
    record_id: `${object}-1`,
    actor_name: 'Dev Admin',
    timestamp: AT,
    summary: `${label}: ${from} → ${to}`,
    metadata: JSON.stringify({
      summary_message: { key: 'fieldChanges', object, changes: [{ field, from: { text: from }, to: { text: to } }] },
    }),
  };
}

export const CREATED = {
  id: 'c1',
  type: 'created',
  object_name: 'sys_task',
  actor_name: 'Dev Admin',
  timestamp: AT,
  summary: 'Created Task "Call back"',
};

export function item(row: Record<string, unknown>): ActivityItem {
  const it = activityRowToActivityItem(row);
  expect(it).not.toBeNull();
  return it!;
}

/** The definitions as the server serves them in `lang`. */
export function metadata(lang: Lang, withFields = true) {
  const zh = lang === 'zh-CN';
  const objects = [
    {
      name: 'sys_task',
      label: zh ? '任务' : 'Task',
      ...(withFields
        ? {
            fields: {
              description: { type: 'richtext', label: zh ? '说明' : 'Description' },
              notes_html: { type: 'html', label: zh ? '备注' : 'Notes' },
              title: { type: 'text', label: zh ? '标题' : 'Title' },
            },
          }
        : {}),
    },
    { name: 'biz_article', label: zh ? '知识文章' : 'Article', fields: { body: { type: 'markdown', label: zh ? '正文' : 'Body' } } },
  ];
  return {
    apps: [],
    objects,
    dashboards: [],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: async () => null,
    getItemsByType: () => [],
    getTypeStatus: () => 'ready' as const,
  };
}
