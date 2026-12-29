/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Changes filter says who made a change the way the activity row of the
 * same change does, and a line that names a performer beside the person never
 * cuts the person off (objectstack#42850).
 *
 * The filter's rows come from `sys_audit_log`, whose `metadata` names the
 * connected application in the keys `sys_activity.metadata` carries. The test
 * DOM has no layout engine: the row cases pin the classes that keep the actor
 * whole, and the widths themselves were read in a browser.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import type { FeedItem } from '@object-ui/types';
import { AgentRunLinkContext } from '@object-ui/react';
import { RecordActivityTimeline, foldStreamChanges } from '../RecordActivityTimeline';
import { activityRowToFeedItem, composeImpersonatedActor } from '../renderers/recordActivityFeed';
import {
  auditEntriesToFeedItems,
  filterTimelineStream,
  mergeTimelineStream,
  type AuditEntryLike,
} from '../recordTimelineStream';

afterEach(cleanup);

type Meta = Record<string, unknown>;

const OAUTH = { performed_by: 'cli_0b1c2d3e4f', on_behalf_of: 'u-priya' };
const CLAUDE = { ...OAUTH, performed_by_client_name: 'Claude' };
const LONG_NAME = 'Northwind Quarterly Revenue Reconciliation Assistant for EU1';
const IMPERSONATED = { impersonated_by: 'u-admin' };
/** The ledger's row of an AI employee's write: the machine name, no label. */
const AGENT = { performed_by: 'ticket_summarizer', on_behalf_of: 'u-priya', agent_run_id: 'run_7' };
const ZH = { unknownUser: '未知', app: '{{app}}（以 {{user}} 身份）', unnamedApp: '已连接的应用' };
const EN = { unknownUser: 'Unknown' };

const at = (minute: number): string => new Date(Date.UTC(2026, 10, 20, 10, minute)).toISOString();

/** One `sys_audit_log` update of Priya's as the record page enriches it. */
const ledger = (id: number, meta: Meta | null, extra: Partial<AuditEntryLike> = {}): AuditEntryLike => ({
  id,
  action: 'update',
  created_at: at(id),
  user_id: 'u-priya',
  user_name: 'Priya Shah',
  changes: [{ field: 'credit_limit', label: 'Credit limit', from: '40000', to: '60000' }],
  metadata: meta ? JSON.stringify(meta) : null,
  ...extra,
});

/** The `sys_activity` row the same write left. */
const activity = (id: number, meta: Meta, extra: Meta = {}): FeedItem =>
  activityRowToFeedItem(
    {
      id: `a-${id}`,
      type: 'updated',
      summary: `Change ${id}`,
      timestamp: at(id),
      actor_id: 'u-priya',
      actor_name: 'Priya Shah',
      changed_fields: ['credit_limit'],
      metadata: JSON.stringify(meta),
      ...extra,
    },
    'System',
  ) as FeedItem;

const actorsOf = (entries: AuditEntryLike[], labels: Parameters<typeof auditEntriesToFeedItems>[1] = EN) =>
  auditEntriesToFeedItems(entries, labels).map((item) => item.actor);

describe('the Changes filter names a connected application (objectstack#42850)', () => {
  it('reads the application beside the person, in the reader\'s language, a long name in full', () => {
    expect(LONG_NAME).toHaveLength(60);
    expect(actorsOf([ledger(1, CLAUDE)])).toEqual(['Claude (as Priya Shah)']);
    expect(actorsOf([ledger(1, CLAUDE)], ZH)).toEqual(['Claude（以 Priya Shah 身份）']);
    expect(actorsOf([ledger(1, { ...OAUTH, performed_by_client_name: LONG_NAME })])).toEqual([`${LONG_NAME} (as Priya Shah)`]);
  });

  it('an entry written before the name was recorded reads as a connected app, never as the client id', () => {
    expect(actorsOf([ledger(1, OAUTH)])).toEqual(['Connected app (as Priya Shah)']);
    expect(actorsOf([ledger(1, OAUTH)], ZH)).toEqual(['已连接的应用（以 Priya Shah 身份）']);
  });

  it('keeps the administrator of an impersonation session, as the activity row does', () => {
    const user_name = composeImpersonatedActor(undefined, 'Dev Admin', 'Priya Shah');
    const [ledgerActor] = actorsOf([ledger(1, { ...CLAUDE, ...IMPERSONATED }, { user_name })]);
    expect(ledgerActor).toBe('Claude (as Dev Admin on behalf of Priya Shah)');
    expect(ledgerActor).toBe(activity(1, { ...CLAUDE, ...IMPERSONATED, impersonated_by_name: 'Dev Admin' }).actor);
  });

  it('a person this reader cannot name still stands beside the application', () => {
    expect(actorsOf([ledger(1, CLAUDE, { user_name: null })])).toEqual(['Claude (as Unknown)']);
  });

  it('CONTROL: a person\'s own entry, an impersonated one and an AI employee\'s read as before', () => {
    expect(actorsOf([ledger(1, null)])).toEqual(['Priya Shah']);
    expect(actorsOf([ledger(1, IMPERSONATED, { user_name: 'Dev Admin on behalf of Priya Shah' })]))
      .toEqual(['Dev Admin on behalf of Priya Shah']);
    // The ledger holds the agent's machine name alone, so the entry is not given a line.
    expect(actorsOf([ledger(1, AGENT)])).toEqual(['Priya Shah']);
  });
});

describe('the pairing and the fold read the new line (objectstack#42850)', () => {
  it('an application\'s activity row and its ledger entry are still one row, and the filter shows the same actor', () => {
    const stream = mergeTimelineStream([activity(1, CLAUDE)], auditEntriesToFeedItems([ledger(1, CLAUDE)], EN));
    expect(stream.map((item) => item.id)).toEqual(['a-1']);
    const changes = filterTimelineStream(stream, 'changes');
    expect(changes.map((item) => item.id)).toEqual(['audit:1']);
    expect(changes[0].actor).toBe(stream[0].actor);
  });

  it('an entry app code added keeps its plain actor and takes nothing from the ledger entry it pairs with', () => {
    const appWritten = activity(1, CLAUDE, { origin: 'com.acme.crm/action:send_quote' });
    const stream = mergeTimelineStream([appWritten], auditEntriesToFeedItems([ledger(1, CLAUDE)], EN));
    expect(stream.map((item) => [item.id, item.actor])).toEqual([['a-1', 'Priya Shah']]);
  });

  it('the person\'s own edits and those her assistant made never fold into one group, in either view', () => {
    const entries = [ledger(4, null), ledger(3, null), ledger(2, CLAUDE), ledger(1, CLAUDE)];
    const rows = [activity(4, {}), activity(3, {}), activity(2, CLAUDE), activity(1, CLAUDE)];
    const stream = mergeTimelineStream(rows, auditEntriesToFeedItems(entries, EN));
    for (const items of [stream, filterTimelineStream(stream, 'changes')]) {
      expect(foldStreamChanges(items).map((entry) => (entry.kind === 'fold' ? entry.items.map((i) => i.actor) : [entry.item.actor])))
        .toEqual([['Priya Shah', 'Priya Shah'], ['Claude (as Priya Shah)', 'Claude (as Priya Shah)']]);
    }
  });
});

describe('a line that names a performer never cuts the person off (objectstack#42850)', () => {
  const LONG = { ...OAUTH, performed_by_client_name: LONG_NAME };
  const AGENT_ROW = { ...AGENT, performed_by_name: 'Ticket summarizer' };
  const CHAT_AGENT_ROW = { ...AGENT_ROW, agent_run_id: undefined, conversation_id: 'conv_1' };
  const MARKER = { stream: 'data-stream-actor', panel: 'data-stream-actor', peek: 'data-record-timeline-peek-actor' };

  const tokens = (el: Element | null | undefined): string[] => (el?.getAttribute('class') ?? '').split(/\s+/);
  const draw = (variant: keyof typeof MARKER, item: FeedItem): Element => {
    const { container } = render(<RecordActivityTimeline items={[item]} variant={variant} />);
    return container.querySelector(`[${MARKER[variant]}]`) as Element;
  };

  const performers: Array<[string, () => FeedItem, string]> = [
    ['a connected application', () => activity(1, LONG), `${LONG_NAME} (as Priya Shah)`],
    ['its ledger entry', () => auditEntriesToFeedItems([ledger(1, LONG)], EN)[0], `${LONG_NAME} (as Priya Shah)`],
    ['an AI employee\'s run', () => activity(1, AGENT_ROW), 'AI employee Ticket summarizer (as Priya Shah)'],
    ['an AI employee in a chat', () => activity(1, CHAT_AGENT_ROW), 'AI employee Ticket summarizer (as Priya Shah)'],
  ];

  describe.each(['stream', 'panel', 'peek'] as const)('%s', (variant) => {
    it.each(performers)('%s: the actor wraps and is not truncated', (_name, item, text) => {
      const actor = draw(variant, item());
      expect(actor.textContent).toBe(text);
      expect(tokens(actor)).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full', 'break-words']));
      expect(tokens(actor)).not.toContain('truncate');
      expect(tokens(actor)).not.toContain('max-w-[40%]');
      expect(actor.closest('.flex-wrap')).not.toBeNull();
    });

    it('CONTROL: a person\'s own line keeps its one cut line', () => {
      const actor = draw(variant, activity(1, {}));
      expect(actor.textContent).toBe('Priya Shah');
      expect(tokens(actor)).toEqual(expect.arrayContaining(['max-w-[40%]', 'shrink-0', 'truncate']));
      expect(tokens(actor.parentElement)).toContain('flex');
      expect(actor.closest('.flex-wrap')).toBeNull();
    });
  });

  it('an AI employee\'s run stays its own piece beside the actor, still a link where the host offers one', () => {
    const { container } = render(
      <AgentRunLinkContext.Provider value={(run, text) => <a href={`/runs/${run.runId}`}>{text}</a>}>
        <RecordActivityTimeline items={[activity(1, AGENT_ROW)]} variant="stream" />
      </AgentRunLinkContext.Provider>,
    );
    const run = container.querySelector('[data-stream-agent-run]');
    expect(run?.textContent).toBe('· run run_7');
    expect(run?.querySelector('a')?.getAttribute('href')).toBe('/runs/run_7');
    expect(run?.closest('[data-stream-actor]')).toBeNull();
  });
});
