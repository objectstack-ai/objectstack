// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `ActivityFeed` panel (the published layout component a host mounts with
 * its own rows) draws a field change as the record page's 动态 tab, Home's
 * activity card and the bell's Activity tab draw it (objectstack#40137): an
 * empty side as the pack's word for empty, never the audit writer's empty
 * marker `∅`, and a `richtext` / `html` / `markdown` side as plain text with its
 * line breaks kept, never its tags or markdown syntax, each side cut to a
 * glance.
 *
 * Real `ActivityFeed`, real Radix sheet, real `I18nProvider`, the rows read by
 * the real `activityRowToActivityItem`; the metadata is a fixed `MetadataCtx`
 * value. One cell mounts the panel with no metadata provider at all, as a host
 * may: the line is then the server's sentence.
 *
 * Direction, written before the run: with the row put back on
 * `{item.description}`, every cell but the CONTROLs goes RED.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';

import { ActivityFeed } from '../ActivityFeed';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import type { ActivityItem } from '../activityItemType';
import { CREATED, HOSTILE, MARKDOWN, RICHTEXT, item, metadata, served, type Lang } from './activityRichTextChange.fixtures-40137';

function renderPanel(lang: Lang, value: ActivityItem[], opts: { withFields?: boolean; provider?: boolean } = {}) {
  const { withFields = true, provider = true } = opts;
  const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  expect(i18n.language).toBe(lang);
  const wrap = (node: ReactNode) =>
    provider ? <MetadataCtx.Provider value={metadata(lang, withFields) as never}>{node}</MetadataCtx.Provider> : node;
  const out = render(
    <I18nProvider instance={i18n} persistLanguage={false}>
      {wrap(<ActivityFeed activities={value} />)}
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('button'));
  return out;
}

const whats = () => screen.getAllByTestId('activity-feed-what').map((el) => el.textContent);

afterEach(() => {
  cleanup();
  delete (window as { __pwned40137?: unknown }).__pwned40137;
});

describe('The ActivityFeed panel draws a field change as the record tab does (objectstack#40137)', () => {
  it('zh-CN: a richtext change reads 空 → its words, never ∅ or tags', () => {
    renderPanel('zh-CN', [item(served('a1', 'sys_task', 'description', '说明', '∅', RICHTEXT))]);
    expect(whats()).toEqual(['说明： 空 → 回电要点：报价\n• 确认交期']);
  });

  it('en: the same change in the English pack', () => {
    renderPanel('en', [item(served('a1', 'sys_task', 'description', 'Description', '∅', RICHTEXT))]);
    expect(whats()).toEqual(['Description: Empty → 回电要点：报价\n• 确认交期']);
  });

  it('a markdown change drops its syntax and keeps its line breaks, a side cut to its first two lines', () => {
    renderPanel('zh-CN', [item(served('a2', 'biz_article', 'body', '正文', '∅', MARKDOWN))]);
    expect(whats()).toEqual(['正文： 空 → 欢迎\n这是加粗文字。…']);
    expect(screen.getByTestId('activity-feed-what')).toHaveClass('whitespace-pre-line');
  });

  it('an html side: a stored script is dropped and never runs, an event attribute goes with its tag', () => {
    renderPanel('en', [item(served('a3', 'sys_task', 'notes_html', 'Notes', '∅', HOSTILE))]);
    expect(whats()).toEqual(['Notes: Empty → hello']);
    expect(document.body.querySelector('[data-testid="activity-feed-what"] script, [data-testid="activity-feed-what"] img')).toBeNull();
    expect((window as { __pwned40137?: unknown }).__pwned40137).toBeUndefined();
  });

  it('CONTROL: a text field keeps its served text; a row with no change code keeps the server sentence', () => {
    renderPanel('en', [item(served('a4', 'sys_task', 'title', 'Title', 'Old', '<b>New</b>')), item(CREATED)]);
    expect(whats()).toEqual(['Title: Old → <b>New</b>', 'Created Task "Call back"']);
  });

  it('CONTROL: mounted with no metadata provider, the line is the server sentence and nothing throws', () => {
    const row = served('a5', 'sys_task', 'description', 'Description', '∅', 'plain');
    renderPanel('en', [item(row)], { provider: false });
    expect(whats()).toEqual([row.summary]);
  });
});

describe('the changes of one row are joined with the reading language\'s own separator', () => {
  // The measured line joined two changes with a half-width `; ` inside an
  // otherwise Chinese sentence: 「状态： 待办 → 完成; 完成时间： 空 → …」.
  const twoChanges = {
    ...served('j1', 'sys_task', 'title', 'Title', 'Old', 'New'),
    metadata: JSON.stringify({
      summary_message: {
        key: 'fieldChanges',
        object: 'sys_task',
        changes: [
          { field: 'title', from: { text: 'Old' }, to: { text: 'New' } },
          { field: 'notes_html', from: { text: '∅' }, to: { text: '<p>hello</p>' } },
        ],
      },
    }),
  };

  it('zh-CN joins them with the full-width semicolon', () => {
    renderPanel('zh-CN', [item(twoChanges)]);
    expect(whats()).toEqual(['标题： Old → New；备注： 空 → hello']);
  });

  it('en keeps the semicolon and a space', () => {
    renderPanel('en', [item(twoChanges)]);
    expect(whats()).toEqual(['Title: Old → New; Notes: Empty → hello']);
  });
});

describe('The ActivityFeed panel says "Details not shown for now" for a row served without its details', () => {
  const withheld: ActivityItem = {
    id: 'w1', type: 'create', objectName: 'sys_task', user: 'Li Si', description: '',
    timestamp: new Date().toISOString(), detailsWithheld: true,
  };

  it('en and zh-CN: the notice in the pack\'s words', () => {
    renderPanel('en', [withheld]);
    expect(whats()).toEqual(['Details not shown for now']);
    cleanup();
    renderPanel('zh-CN', [withheld]);
    expect(whats()).toEqual(['暂无法显示详情']);
  });

  it('CONTROL: a row with its sentence keeps it', () => {
    renderPanel('en', [item(CREATED)]);
    expect(whats()).toEqual(['Created Task "Call back"']);
  });
});
