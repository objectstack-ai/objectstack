/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Home's activity card draws a field change as the record page's 动态 tab draws
 * it (objectstack#40112): an empty side as the pack's word for empty, never the
 * audit writer's empty marker, and a `richtext` / `html` / `markdown` side as
 * plain text with its line breaks kept, never its tags or markdown syntax.
 * Each side is cut to its first two lines (and 120 characters) so a long old
 * side cannot push the new one out of the row; the record tab draws it whole.
 *
 * The rows are `sys_activity` rows as plugin-audit serves them, read by the
 * real `activityRowToActivityItem`: the served summary is the server's sentence
 * (`说明: ∅ → <p>…`), and the field-change code rides in `metadata`. The record
 * tab's side of the same agreement is pinned in plugin-detail's
 * `RecordActivityTimeline.richTextChange-40112.test.tsx`; here the two are read
 * through the one wording hook, `useFieldChangeWording`.
 *
 * Direction, written before the run: with the row put back on
 * `{a.description}`, every cell but the CONTROLs goes RED (the `∅`, the tags and
 * the asterisks show).
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';

import { HomeActivity } from '../HomeRail';
import { activityRowToActivityItem, type ActivityItem } from '../../../layout/activityItemType';

type Lang = 'en' | 'zh-CN';

const AT = '2026-12-07T09:00:00.000Z';
const RICHTEXT = '<p>回电要点：<strong>报价</strong></p><ul><li><p>确认交期</p></li></ul>';
const MARKDOWN = '# 欢迎\n\n这是**加粗**文字。\n\n- 第一项';
const HOSTILE = '<p>hello</p><script>window.__pwned40112 = 1</script><img src="x" onerror="window.__pwned40112 = 2">';

const t = (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key);

/** A served `sys_activity` update row: the server's sentence, and the code it was composed from. */
function served(id: string, object: string, field: string, label: string, from: string, to: string) {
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

function item(row: Record<string, unknown>): ActivityItem {
  const it = activityRowToActivityItem(row);
  expect(it).not.toBeNull();
  return it!;
}

/** The definitions as the server serves them in `lang`. */
function metadata(lang: Lang, withFields = true) {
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

function renderCard(lang: Lang, value: ActivityItem[], withFields = true) {
  const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  expect(i18n.language).toBe(lang);
  return render(
    <I18nProvider instance={i18n} persistLanguage={false}>
      <MetadataCtx.Provider value={metadata(lang, withFields) as never}>
        <HomeActivity activity={{ value, status: 'ready', readable: true }} onViewAll={vi.fn()} t={t} />
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

/** What each row says happened, as drawn (line breaks included). */
const whats = () => screen.getAllByTestId('home-activity-what').map((el) => el.textContent);

afterEach(() => {
  cleanup();
  delete (window as { __pwned40112?: unknown }).__pwned40112;
});

describe("Home's activity card draws a field change as the record tab does (objectstack#40112)", () => {
  it('zh-CN: a richtext change reads 空 → its words, never ∅ or tags', () => {
    renderCard('zh-CN', [item(served('a1', 'sys_task', 'description', '说明', '∅', RICHTEXT))]);
    expect(whats()).toEqual(['说明： 空 → 回电要点：报价\n• 确认交期']);
  });

  it('en: the same change in the English pack', () => {
    renderCard('en', [item(served('a1', 'sys_task', 'description', 'Description', '∅', RICHTEXT))]);
    expect(whats()).toEqual(['Description: Empty → 回电要点：报价\n• 确认交期']);
  });

  it('a markdown change drops its syntax and keeps its line breaks, a side cut to its first two lines', () => {
    renderCard('zh-CN', [item(served('a2', 'biz_article', 'body', '正文', '∅', MARKDOWN))]);
    expect(whats()).toEqual(['正文： 空 → 欢迎\n这是加粗文字。\u2026']);
    const line = screen.getByTestId('home-activity-line');
    expect(line).toHaveClass('whitespace-pre-line');
    expect(line).toHaveClass('line-clamp-3');
  });

  it('a long old side is cut to a glance, so the new side still shows in the row', () => {
    const longOld = `# Set up\n\n${'word '.repeat(60)}\n\n## More`;
    renderCard('en', [item(served('a6', 'biz_article', 'body', 'Body', longOld, 'new **text**'))]);
    const [what] = whats();
    expect(what).toMatch(/^Body: Set up\nword word .*\u2026 → new text$/);
    expect(what!.length).toBeLessThan(160);
  });

  it('an html side: a stored script is dropped and never runs, an event attribute goes with its tag', () => {
    const { container } = renderCard('en', [item(served('a3', 'sys_task', 'notes_html', 'Notes', '∅', HOSTILE))]);
    expect(whats()).toEqual(['Notes: Empty → hello']);
    expect(container.querySelector('script, img')).toBeNull();
    expect((window as { __pwned40112?: unknown }).__pwned40112).toBeUndefined();
  });

  it('CONTROL: a text field keeps its served text; a row with no change code keeps the server sentence', () => {
    const created = { id: 'c1', type: 'created', object_name: 'sys_task', actor_name: 'Dev Admin', timestamp: AT, summary: 'Created Task "Call back"' };
    renderCard('en', [item(served('a4', 'sys_task', 'title', 'Title', 'Old', '<b>New</b>')), item(created)]);
    expect(whats()).toEqual(['Title: Old → <b>New</b>', 'Created Task "Call back"']);
  });

  it("CONTROL: until the row object's fields are known, the line is the server's sentence", () => {
    const summary = 'Description: ∅ → plain';
    renderCard('en', [item({ ...served('a5', 'sys_task', 'description', 'Description', '∅', 'plain'), summary })], false);
    expect(whats()).toEqual([summary]);
  });
});
