/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44988 — each time and day the record page writes for a moment is
 * the workspace's, the one its own fields show, not the browser's. A calendar
 * day with no time stays the stored day.
 *
 * Every case runs in the suite's zone (UTC), which is neither workspace. The
 * browser-zone blocks run on the forks pool only, driven by
 * `scripts/__tests__/date-only-zone-pins-10183.test.ts`, which explains why a
 * `TZ` written in the normal run does not move the zone.
 */

import * as React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { formatDate, formatDateTime } from '@object-ui/core';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import type { ActivityEntry, CommentEntry, DetailViewSchema, FeedItem } from '@object-ui/types';
// @ts-expect-error — plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../../scripts/js-comment-mask.mjs';
import { ActivityTimeline } from '../ActivityTimeline';
import { CommentItem } from '../comments/CommentItem';
import { ConcurrentUpdateDialog } from '../ConcurrentUpdateDialog';
import { DetailView } from '../DetailView';
import { FieldHistoryCard } from '../FieldHistory';
import { HistoryTimeline } from '../HistoryTimeline';
import { RecordActivityTimeline } from '../RecordActivityTimeline';
import { RecordComments } from '../RecordComments';
import { RecordMetaFooter } from '../RecordMetaFooter';
import { RelatedList } from '../RelatedList';
import { RelatedListCompactContext } from '../relatedListCompact';
import { ThreadedReplies } from '../ThreadedReplies';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

const WEST = 'America/Los_Angeles';
const EAST = 'Asia/Shanghai';

/** 5:30 pm on March 3rd in the west, 9:30 am on the 4th in the east. */
const INSTANT = '2020-03-04T01:30:00.000Z';
const TIME: Record<string, string> = { [WEST]: 'Mar 3, 2020 5:30 pm', [EAST]: 'Mar 4, 2020 9:30 am' };
const DAY: Record<string, string> = { [WEST]: 'Mar 3, 2020', [EAST]: 'Mar 4, 2020' };
/** The summary chip's own face for the same moment. */
const CHIP: Record<string, string> = { [WEST]: 'Mar 3, 2020, 5:30 PM', [EAST]: 'Mar 4, 2020, 9:30 AM' };

const flat = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const bodyText = () => flat(document.body.textContent);

const feedItem = (id: string, createdAt: string, extra: Partial<FeedItem> = {}): FeedItem =>
  ({ id, type: 'comment', actor: 'Ada', body: 'hello', createdAt, ...extra }) as FeedItem;

const conflict = (racer: Record<string, unknown>) => (
  <ConcurrentUpdateDialog
    open
    conflict={{ field: 'stage', label: 'Stage', pendingValue: 'won', currentValue: 'lost', currentRecord: racer }}
    onReload={() => {}}
    onOverwrite={() => {}}
    onCancel={() => {}}
  />
);

const summaryChip = (type: 'date' | 'datetime', stored: string) => (
  <DetailView
    schema={
      {
        type: 'record:details',
        objectName: 'account',
        summaryFields: ['closed_on'],
        fields: [{ name: 'closed_on', label: 'Closed on', type }],
        data: { id: 'A9', name: 'Acme', closed_on: stored },
      } as unknown as DetailViewSchema
    }
  />
);

const relatedCard = (type: 'date' | 'datetime', stored: string) => {
  const rows = [{ id: 't1', name: 'Call Ada', due: stored }];
  const fields = { name: { type: 'text', label: 'Name' }, due: { type, label: 'Due' } };
  return (
    <RelatedListCompactContext.Provider value>
      <RelatedList
        title="Tasks"
        type="table"
        api="task"
        objectName="task"
        columns={[{ field: 'name', label: 'Name' }, { field: 'due', label: 'Due' }]}
        data={rows}
        dataSource={{ find: vi.fn(async () => rows), getObjectSchema: vi.fn(async () => ({ name: 'task', fields })) } as any}
      />
    </RelatedListCompactContext.Provider>
  );
};

/** The card of one field's changes, over the rows the server sends. */
const fieldHistory = (row: Record<string, unknown>) => (
  <FieldHistoryCard
    dataSource={{ find: vi.fn(async () => ({ data: [{ id: 'r1', actor_name: 'Ada', ...row }] })) } as any}
    objectName="account"
    recordId="A9"
    field="stage"
  />
);

/** The full time behind "years ago" in the footer: focus opens its tooltip. */
const readFooterTooltip = () => {
  const trigger = document.querySelector('[data-testid="record-meta-footer"] time');
  if (trigger && !document.querySelector('[role="tooltip"]')) fireEvent.focus(trigger);
  return flat(document.querySelector('[role="tooltip"]')?.textContent);
};

interface Place {
  place: string;
  node: () => React.ReactNode;
  /** What the place writes, read off the page. */
  read: () => string;
  /** Per workspace zone. */
  face: Record<string, string>;
}

const readChip = () => flat(document.querySelector('[data-summary-chip="closed_on"]')?.textContent);
const readRelated = () => flat(document.querySelector('[data-related-card-chip="date"]')?.textContent);
/** The one date in a line of text that also names the author. */
const readDay = () => bodyText().match(/Mar \d+, 2020|\d+\/\d+\/2020/)?.[0] ?? bodyText();

/** Every place that writes a MOMENT: one row per call site. */
const MOMENTS: Place[] = [
  {
    place: 'ConcurrentUpdateDialog: the other save',
    node: () => conflict({ updated_at: INSTANT, updated_by_name: 'Grace' }),
    read: () => bodyText().match(/Mar \d+, 2020 \d+:\d+ [ap]m|\d+\/\d+\/2020, [\d:]+ [AP]M/)?.[0] ?? bodyText(),
    face: TIME,
  },
  {
    place: 'ConcurrentUpdateDialog: a version with no zone mark is UTC',
    node: () => conflict({ updated_at: '2020-03-04 01:30:00.000', updated_by_name: 'Grace' }),
    read: () => bodyText().match(/Mar \d+, 2020 \d+:\d+ [ap]m|\d+\/\d+\/2020, [\d:]+ [AP]M/)?.[0] ?? bodyText(),
    face: TIME,
  },
  {
    place: 'HistoryTimeline: the full time behind "years ago"',
    node: () => <HistoryTimeline entries={[{ id: 'h1', created_at: INSTANT, action: 'update', user_name: 'Ada' }]} />,
    read: () => flat(document.querySelector('.cursor-help')?.getAttribute('aria-label')),
    face: TIME,
  },
  {
    place: 'ActivityTimeline',
    node: () => (
      <ActivityTimeline activities={[{ id: 'a1', type: 'comment', user: 'Ada', timestamp: INSTANT } as ActivityEntry]} />
    ),
    read: readDay,
    face: DAY,
  },
  {
    place: 'RecordActivityTimeline: an entry',
    node: () => <RecordActivityTimeline items={[feedItem('f1', INSTANT)]} />,
    read: readDay,
    face: DAY,
  },
  {
    place: 'RecordActivityTimeline: the day header',
    node: () => <RecordActivityTimeline items={[feedItem('f1', INSTANT)]} variant="stream" titleLabel="Timeline" />,
    read: () => flat(document.querySelector('[data-stream-day-label]')?.textContent),
    face: DAY,
  },
  {
    place: 'RecordComments',
    node: () => (
      <RecordComments comments={[{ id: 'c1', author: 'Ada', text: 'hello', createdAt: INSTANT } as CommentEntry]} />
    ),
    read: readDay,
    face: DAY,
  },
  {
    place: 'ThreadedReplies',
    node: () => (
      <ThreadedReplies parentItem={feedItem('f1', INSTANT)} replies={[feedItem('f2', INSTANT)]} showReplyInput={false} />
    ),
    read: () => {
      const toggle = document.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
      if (toggle) fireEvent.click(toggle);
      return readDay();
    },
    face: DAY,
  },
  {
    place: 'comments/commentTime: a comment thread',
    node: () => <CommentItem item={feedItem('f1', INSTANT)} />,
    read: readDay,
    face: DAY,
  },
  {
    place: 'RelatedList: the compact card\'s date chip',
    node: () => relatedCard('datetime', INSTANT),
    read: readRelated,
    face: DAY,
  },
  {
    place: 'RecordMetaFooter: the full time behind "years ago"',
    node: () => <RecordMetaFooter data={{ id: 'A9', created_at: INSTANT, created_by: 'Ada' }} />,
    read: readFooterTooltip,
    face: TIME,
  },
  {
    place: 'FieldHistory: a change',
    node: () =>
      fieldHistory({
        type: 'updated',
        timestamp: INSTANT,
        metadata: JSON.stringify({
          summary_message: {
            key: 'fieldChanges',
            object: 'account',
            changes: [{ field: 'stage', from: { text: 'lost' }, to: { text: 'won' } }],
          },
        }),
      }),
    read: () => flat(document.querySelector('[data-field-history-entry] time')?.textContent),
    face: TIME,
  },
  {
    place: 'FieldHistory: who created the record',
    node: () => fieldHistory({ type: 'created', timestamp: INSTANT }),
    read: () => flat(document.querySelector('[data-field-history-created] time')?.textContent),
    face: TIME,
  },
  { place: 'DetailView: the datetime chip', node: () => summaryChip('datetime', INSTANT), read: readChip, face: CHIP },
];

/** A stored day with no time: the same day in every zone. */
const STORED_DAY = '2020-03-04';
const CALENDAR_DAYS: Array<Omit<Place, 'face'>> = [
  { place: 'RelatedList: the compact card\'s date chip', node: () => relatedCard('date', STORED_DAY), read: readRelated },
  { place: 'DetailView: the date chip', node: () => summaryChip('date', STORED_DAY), read: readChip },
];

const inWorkspace = (timezone: string, node: React.ReactNode) => (
  <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
    <LocalizationProvider value={{ locale: 'en-US', timezone }}>{node}</LocalizationProvider>
  </I18nProvider>
);

/** The zone this worker came with, handed back: the next file may share it. */
const SUITE_TZ = process.env.TZ;

beforeEach(() => {
  // `useRecordEditable` falls back to the global fetch with no provider.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ record: { visible: true } }) })));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (DRIVEN) process.env.TZ = SUITE_TZ;
});

/** What must hold in a browser of any zone. `browser` is entered per case. */
function workspaceCases(browser?: string): void {
  describe.each([WEST, EAST])('workspace in %s', (workspace) => {
    beforeEach(() => {
      if (browser) process.env.TZ = browser;
    });

    it('rig: the faces below are the ones the page\'s own fields write', () => {
      render(inWorkspace(workspace, null));
      expect(flat(formatDateTime(INSTANT, { locale: 'en-US', style: 'compact' }))).toBe(TIME[workspace]);
      expect(formatDate(INSTANT, undefined, { locale: 'en-US' })).toBe(DAY[workspace]);
    });

    it.each(MOMENTS)('$place', async ({ node, read, face }) => {
      render(inWorkspace(workspace, node()));
      await waitFor(() => expect(read()).toBe(face[workspace]));
    });

    it.each(CALENDAR_DAYS)('$place keeps the stored day', async ({ node, read }) => {
      render(inWorkspace(workspace, node()));
      await waitFor(() => expect(read()).toBe('Mar 4, 2020'));
    });

    it('groups the timeline by the workspace\'s day, "Today" and "Yesterday" too', () => {
      // 11:45 pm on March 10th in the west; 2:45 pm on the 11th in the east.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2020-03-11T06:45:00.000Z'));
      const items = [
        // The same evening in the west, across UTC's midnight.
        feedItem('late', '2020-03-11T06:30:00.000Z'),
        feedItem('evening', '2020-03-10T23:30:00.000Z'),
        // 11:30 pm the evening before in the west.
        feedItem('before', '2020-03-10T06:30:00.000Z'),
      ];
      render(inWorkspace(workspace, <RecordActivityTimeline items={items} variant="stream" titleLabel="Timeline" />));
      const days = Array.from(document.querySelectorAll('[data-stream-day]')).map((day) => [
        day.getAttribute('data-stream-day'),
        flat(day.querySelector('[data-stream-day-label]')?.textContent),
        day.querySelectorAll('[data-stream-comment-row]').length,
      ]);
      // In both the first two share a day: March 10th, and the 11th from 7:30 am.
      expect(days).toEqual(
        workspace === WEST
          ? [['2020-3-10', 'Today', 2], ['2020-3-9', 'Yesterday', 1]]
          : [['2020-3-11', 'Today', 2], ['2020-3-10', 'Yesterday', 1]],
      );
    });

    it('folds one person\'s changes of one workspace day', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2020-03-11T06:45:00.000Z'));
      const change = (id: string, createdAt: string) =>
        feedItem(id, createdAt, {
          type: 'field_change',
          actorId: 'u1',
          activityType: 'updated',
        });
      // Two UTC days, one day in either workspace.
      const items = [change('c2', '2020-03-11T06:30:00.000Z'), change('c1', '2020-03-10T23:30:00.000Z')];
      render(inWorkspace(workspace, <RecordActivityTimeline items={items} variant="stream" titleLabel="Timeline" />));
      expect(document.querySelector('[data-testid="activity-fold"]')?.getAttribute('data-fold-count')).toBe('2');
    });
  });
}

describe('record page times in the workspace zone (objectstack#44988)', () => {
  workspaceCases();

  it('keeps "minutes ago" for a comment written just now', () => {
    const at = new Date(Date.now() - 3 * 60_000).toISOString();
    render(inWorkspace(EAST, <CommentItem item={feedItem('f1', at)} />));
    expect(bodyText()).toMatch(/3 ?m(in\w*)? ago/);
  });
});

describe.runIf(DRIVEN).each([WEST, EAST])('record page times, browser in %s (objectstack#44988)', (browser) => {
  it('rig: the zone really moved', () => {
    process.env.TZ = browser;
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser);
  });

  workspaceCases(browser);
});

/**
 * A date object printed with `toLocaleString(locale)` or
 * `Intl.DateTimeFormat(locale)` and no zone reads the browser's clock. A face `formatDate` / `formatDateTime` does not draw states
 * its `timeZone`.
 */
describe('no source of this package prints a date without a zone (objectstack#44988)', () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const SRC = resolve(HERE, '..');

  /** Each `toLocale*String(` and `Intl.DateTimeFormat(` call of `source`, by its arguments. */
  const zonelessCalls = (source: string): string[] => {
    const code = stripComments(source);
    const calls: string[] = [];
    for (const match of code.matchAll(/\.toLocale(?:Date|Time)?String\(|\bIntl\.DateTimeFormat\(/g)) {
      let depth = 1;
      let end = match.index + match[0].length;
      while (depth > 0 && end < code.length) {
        if (code[end] === '(') depth += 1;
        if (code[end] === ')') depth -= 1;
        end += 1;
      }
      const call = code.slice(match.index, end);
      if (!/\btimeZone\b/.test(call)) calls.push(call);
    }
    return calls;
  };

  it('sees a call with no zone, and passes one that states it', () => {
    expect(zonelessCalls("d.toLocaleString(tag); e.toLocaleDateString(tag, { month: 'short' });")).toHaveLength(2);
    expect(zonelessCalls("new Intl.DateTimeFormat(tag, { dateStyle: 'medium' }).format(d);")).toHaveLength(1);
    expect(zonelessCalls("d.toLocaleString(tag, { dateStyle: 'medium', timeZone });")).toEqual([]);
    expect(zonelessCalls("new Intl.DateTimeFormat(tag, { dateStyle: 'medium', timeZone }).format(d);")).toEqual([]);
  });

  it('reads code only: a call in a comment is no finding, one after it is', () => {
    expect(zonelessCalls('/* d.toLocaleString(tag) */\n// new Intl.DateTimeFormat(tag)\n')).toEqual([]);
    expect(zonelessCalls("const u = 'https://x.test'; /* note */ d.toLocaleString(tag);")).toHaveLength(1);
  });

  it('finds none in src', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
      (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.includes('__tests__'),
    );
    expect(files).toContain('DetailView.tsx');
    const found = files.flatMap((file) =>
      zonelessCalls(readFileSync(join(SRC, file), 'utf8')).map((call) => `${relative(SRC, join(SRC, file))}: ${call}`),
    );
    expect(found).toEqual([]);
  });
});
