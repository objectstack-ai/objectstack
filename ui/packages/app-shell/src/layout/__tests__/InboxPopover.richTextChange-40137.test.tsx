// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The bell's Activity tab draws a field change as the record page's 动态 tab
 * and Home's activity card draw it (objectstack#40137, the remaining surface of
 * objectstack#40112): an empty side as the pack's word for empty, never the
 * audit writer's empty marker `∅`, and a `richtext` / `html` / `markdown` side
 * as plain text, never its tags or markdown syntax. The row is at most two lines, cut
 * with an ellipsis; each side is cut to a glance so a long old side cannot push
 * the new one out of it, and the whole line is the row's title.
 *
 * Real `InboxPopover`, real Radix popover and tabs, real `I18nProvider`, the
 * rows read by the real `activityRowToActivityItem`; the metadata is a fixed
 * `MetadataCtx` value.
 *
 * Direction, written before the run: with the row put back on
 * `{a.description}`, every cell but the CONTROLs goes RED (the `∅`, the tags and
 * the asterisks show).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
// Loaded up front: the source under test reaches it through a dynamic import.
import '@objectstack/formula/eval-permissions';
import { MemoryRouter } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';

import { InboxPopover } from '../InboxPopover';
import type { ActivityItem } from '../activityItemType';
import { CREATED, HOSTILE, MARKDOWN, RICHTEXT, item, metadata, served, type Lang } from './activityRichTextChange.fixtures-40137';

function renderBell(lang: Lang, value: ActivityItem[], withFields = true) {
  const i18n = createI18n({ defaultLanguage: lang, detectBrowserLanguage: false });
  expect(i18n.language).toBe(lang);
  const out = render(
    <MemoryRouter>
      <I18nProvider instance={i18n} persistLanguage={false}>
        <MetadataCtx.Provider value={metadata(lang, withFields) as never}>
          <InboxPopover
            notifications={[]}
            unreadCount={0}
            pendingApprovalsCount={0}
            activity={{ value, status: 'ready', readable: true }}
            onMarkAllRead={() => {}}
            onMarkRead={() => {}}
          />
        </MetadataCtx.Provider>
      </I18nProvider>
    </MemoryRouter>,
  );
  // Open the bell and select the Activity tab, the last trigger.
  fireEvent.click(screen.getAllByRole('button')[0]);
  const tabs = screen.getAllByRole('tab');
  act(() => {
    fireEvent.mouseDown(tabs[tabs.length - 1], { button: 0, ctrlKey: false });
  });
  return out;
}

/** What each row says happened, as drawn. */
const whats = () => screen.getAllByTestId('inbox-activity-what').map((el) => el.textContent);

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  cleanup();
  delete (window as { __pwned40137?: unknown }).__pwned40137;
});

describe("The bell's Activity tab draws a field change as the record tab does (objectstack#40137)", () => {
  it('zh-CN: a richtext change reads 空 → its words, never ∅ or tags', () => {
    renderBell('zh-CN', [item(served('a1', 'sys_task', 'description', '说明', '∅', RICHTEXT))]);
    expect(whats()).toEqual(['说明： 空 → 回电要点：报价\n• 确认交期']);
  });

  it('en: the same change in the English pack', () => {
    renderBell('en', [item(served('a1', 'sys_task', 'description', 'Description', '∅', RICHTEXT))]);
    expect(whats()).toEqual(['Description: Empty → 回电要点：报价\n• 确认交期']);
  });

  it('a markdown change drops its syntax; the row stays clamped to two lines, titled with the whole line', () => {
    renderBell('zh-CN', [item(served('a2', 'biz_article', 'body', '正文', '∅', MARKDOWN))]);
    expect(whats()).toEqual(['正文： 空 → 欢迎\n这是加粗文字。…']);
    const line = screen.getByTestId('inbox-activity-line');
    expect(line).toHaveClass('line-clamp-2');
    expect(line).toHaveAttribute('title', 'Dev Admin 正文： 空 → 欢迎\n这是加粗文字。…');
  });

  it('a long old side is cut to a glance, so the new side still shows', () => {
    const longOld = `# Set up\n\n${'word '.repeat(60)}\n\n## More`;
    renderBell('en', [item(served('a6', 'biz_article', 'body', 'Body', longOld, 'new **text**'))]);
    const [what] = whats();
    expect(what).toMatch(/^Body: Set up\nword word .*… → new text$/);
    expect(what!.length).toBeLessThan(160);
  });

  it('an html side: a stored script is dropped and never runs, an event attribute goes with its tag', () => {
    renderBell('en', [item(served('a3', 'sys_task', 'notes_html', 'Notes', '∅', HOSTILE))]);
    expect(whats()).toEqual(['Notes: Empty → hello']);
    expect(document.body.querySelector('[data-testid="inbox-activity-line"] script, [data-testid="inbox-activity-line"] img')).toBeNull();
    expect((window as { __pwned40137?: unknown }).__pwned40137).toBeUndefined();
  });

  it('CONTROL: a text field keeps its served text; a row with no change code keeps the server sentence', () => {
    renderBell('en', [item(served('a4', 'sys_task', 'title', 'Title', 'Old', '<b>New</b>')), item(CREATED)]);
    expect(whats()).toEqual(['Title: Old → <b>New</b>', 'Created Task "Call back"']);
  });

  it("CONTROL: until the row object's fields are known, the line is the server's sentence", () => {
    const summary = 'Description: ∅ → plain';
    renderBell('en', [item({ ...served('a5', 'sys_task', 'description', 'Description', '∅', 'plain'), summary })], false);
    expect(whats()).toEqual([summary]);
  });
});
