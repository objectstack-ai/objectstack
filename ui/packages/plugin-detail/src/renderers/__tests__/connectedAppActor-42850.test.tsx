/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A change an assistant made for a person who connected it over OAuth names
 * the application beside that person (objectstack#42850).
 *
 * plugin-audit writes the row as the person's (`actor_id`, `actor_name`) and
 * records the application in `metadata`: the client id in `performed_by`, the
 * person in `on_behalf_of`, the application's name in
 * `performed_by_client_name`. The three surfaces of this package that draw the
 * actor line read it as the person alone, the same as a change they made
 * themselves. The console record page's own feed is pinned in
 * `RecordDetailView.activityActorId-12067.test.tsx`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { RecordActivityRenderer } from '../record-activity';
import { RecordHistoryRenderer } from '../record-history';
import { FieldHistoryCard } from '../../FieldHistory';
import { activityRowToFeedItem } from '../recordActivityFeed';

type Row = Record<string, unknown>;

const CLIENT_ID = 'cli_0b1c2d3e4f';
const OAUTH = { performed_by: CLIENT_ID, on_behalf_of: 'u-priya' };
const CLAUDE = { ...OAUTH, performed_by_client_name: 'Claude' };
const AGENT = {
  performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', on_behalf_of: 'u-priya', agent_run_id: 'run_7',
};
const IMPERSONATED = { impersonated_by: 'u-admin', impersonated_by_name: 'Dev Admin' };

/** An `updated` row of the person's, with the performer keys the writer put beside the change. */
const priyaRow = (meta: Row, extra: Row = {}): Row => ({
  id: 'a-1',
  type: 'updated',
  summary: 'Credit limit raised',
  timestamp: '2026-11-20T10:00:00.000Z',
  actor_id: 'u-priya',
  actor_name: 'Priya Shah',
  changed_fields: ['credit_limit'],
  metadata: JSON.stringify({
    summary_message: {
      key: 'fieldChanges',
      object: 'account',
      changes: [{ field: 'credit_limit', from: { text: '40000' }, to: { text: '60000' } }],
    },
    ...meta,
  }),
  ...extra,
});

/** Each surface, mounted in one language on one row, and how to read the actor it drew. */
const SURFACES: Record<string, (language: string, row: Row) => Promise<string>> = {
  'record:activity': async (language, row) => {
    mountIn(language, row, <RecordActivityRenderer schema={{} as any} />);
    return readActor('[data-stream-actor]');
  },
  'record:history': async (language, row) => {
    mountIn(language, row, <RecordHistoryRenderer schema={{}} />);
    const item = (await screen.findByText('Credit limit raised')).closest('li') as HTMLElement;
    return item.querySelector('.font-medium.text-foreground')?.textContent ?? '';
  },
  'field history': async (language, row) => {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <FieldHistoryCard
          dataSource={sourceOf(row)}
          objectName="account"
          recordId="rec-1"
          field="credit_limit"
          objectSchema={{ name: 'account', fields: { credit_limit: { type: 'text', label: 'Credit limit' } } } as any}
        />
      </I18nProvider>,
    );
    return readActor('[data-field-history-actor]');
  },
};

const sourceOf = (row: Row) => ({ find: vi.fn(async () => ({ data: [{ ...row }] })) }) as any;

function mountIn(language: string, row: Row, block: React.ReactElement): void {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <RecordContextProvider
        objectName="account"
        recordId="rec-1"
        data={{ id: 'rec-1', name: 'Northwind' }}
        dataSource={sourceOf(row)}
      >
        {block}
      </RecordContextProvider>
    </I18nProvider>,
  );
}

async function readActor(selector: string): Promise<string> {
  await waitFor(() => expect(document.querySelector(selector)).not.toBeNull());
  return document.querySelector(selector)?.textContent ?? '';
}

beforeEach(() => {
  cleanup();
});

describe.each(Object.entries(SURFACES))('%s — a connected application\'s write (objectstack#42850)', (_name, actorOn) => {
  it('names the application beside the person, in the reader\'s language', async () => {
    expect(await actorOn('en', priyaRow(CLAUDE))).toBe('Claude (as Priya Shah)');
    cleanup();
    expect(await actorOn('zh', priyaRow(CLAUDE))).toBe('Claude（以 Priya Shah 身份）');
  });

  it('a row written before the name was recorded reads as a connected app beside the person, never as the client id', async () => {
    expect(await actorOn('en', priyaRow(OAUTH))).toBe('Connected app (as Priya Shah)');
    cleanup();
    expect(await actorOn('zh', priyaRow(OAUTH))).toBe('已连接的应用（以 Priya Shah 身份）');
  });

  it('from an impersonation session keeps the administrator on the line, beside the application and the person', async () => {
    expect(await actorOn('en', priyaRow({ ...CLAUDE, ...IMPERSONATED })))
      .toBe('Claude (as Dev Admin on behalf of Priya Shah)');
  });

  it('an entry app code added (origin set) that spells the same keys keeps its plain actor', async () => {
    expect(await actorOn('en', priyaRow(CLAUDE, { origin: 'com.acme.crm/action:send_quote' }))).toBe('Priya Shah');
  });

  it('CONTROL: a person\'s own write, one made from an impersonation session, and an AI employee\'s read as before', async () => {
    expect(await actorOn('en', priyaRow({}))).toBe('Priya Shah');
    cleanup();
    expect(await actorOn('en', priyaRow(IMPERSONATED))).toBe('Dev Admin on behalf of Priya Shah');
    cleanup();
    expect(await actorOn('en', priyaRow({ ...AGENT, agent_run_id: undefined, conversation_id: 'conv_1' })))
      .toBe('AI employee 工单摘要员 (as Priya Shah)');
  });
});

describe('the row reading itself (objectstack#42850)', () => {
  const actor = (meta: Row, extra: Row = {}) =>
    activityRowToFeedItem(priyaRow(meta, extra) as any, 'System')?.actor;

  it('an AI employee\'s row never reads as a connected app, even one that names no run or conversation', () => {
    expect(actor(AGENT)).toBe('AI employee 工单摘要员 (as Priya Shah) · run run_7');
    expect(actor({ performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', on_behalf_of: 'u-priya' }))
      .toBe('Priya Shah');
    // The agent keys decide, should one row ever carry both.
    expect(actor({ ...AGENT, performed_by_client_name: 'Claude' })).toBe('AI employee 工单摘要员 (as Priya Shah) · run run_7');
  });

  it('a row that names no person the client acted for keeps its actor: a name is not shown without one', () => {
    expect(actor({ performed_by: CLIENT_ID, performed_by_client_name: 'Claude' })).toBe('Priya Shah');
    expect(actor({ performed_by: CLIENT_ID, on_behalf_of: null, performed_by_client_name: 'Claude' })).toBe('Priya Shah');
  });

  it('a blank name reads as no name, and a name that spells a template hole is shown as it is', () => {
    expect(actor({ ...OAUTH, performed_by_client_name: '  ' })).toBe('Connected app (as Priya Shah)');
    expect(actor({ ...OAUTH, performed_by_client_name: '{{user}}' })).toBe('{{user}} (as Priya Shah)');
  });

  it('a template that lost a hole is not used, so the person is never dropped from the line', () => {
    const line = (app: string) =>
      activityRowToFeedItem(priyaRow(CLAUDE) as any, 'System', undefined, undefined, { app })?.actor;
    expect(line('{{app}}')).toBe('Claude (as Priya Shah)');
    expect(line('{{user}}')).toBe('Claude (as Priya Shah)');
  });

  it('record:history draws the assistant mark, not the person\'s initials', async () => {
    await SURFACES['record:history']('en', priyaRow(CLAUDE));
    expect(screen.getByTestId('history-agent-actor-glyph')).toBeTruthy();
    cleanup();
    await SURFACES['record:history']('en', priyaRow({}));
    expect(screen.queryByTestId('history-agent-actor-glyph')).toBeNull();
  });
});
