/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `record:history` names the AI employee and the run behind an agent's write,
 * in the reader's language (objectstack#42232).
 *
 * plugin-audit copies an agent run's performer keys onto the row's `metadata`
 * (objectstack#41776). The record's activity feed and the field history fill
 * the translated `detail.agentActor` / `detail.agentRun` templates from them;
 * the history list showed only the subject the agent ran as. It now reads the
 * same line, by the same helper and the same templates. A person's write and
 * an MCP client's write (`performed_by` with no agent mark) read as before.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { RecordHistoryRenderer } from '../record-history';

type Row = Record<string, unknown>;

const row = (id: string, extra: Row): Row => ({
  id,
  type: 'updated',
  summary: `summary of ${id}`,
  timestamp: '2026-11-20T10:00:00.000Z',
  ...extra,
});

/** The row plugin-audit writes for an agent run's write-back. */
const RUN = { performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', agent_run_id: 'run_try_7' };
const agentRow = (id: string, meta: Row = RUN, extra: Row = {}) =>
  row(id, { actor_id: 'u-admin', actor_name: 'Dev Admin', metadata: JSON.stringify(meta), ...extra });

function mountIn(language: string, rows: Row[]) {
  const dataSource = { find: vi.fn(async () => ({ data: rows.map((r) => ({ ...r })) })) } as any;
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <RecordContextProvider
        objectName="crm_ticket"
        recordId="rec-1"
        data={{ id: 'rec-1', name: 'Ticket 1' }}
        dataSource={dataSource}
      >
        <RecordHistoryRenderer schema={{}} />
      </RecordContextProvider>
    </I18nProvider>,
  );
  return dataSource;
}

beforeEach(() => {
  cleanup();
});

describe('record:history — an AI employee\'s write names the agent and the run (objectstack#42232)', () => {
  it('a zh reader reads 「AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_try_7」', async () => {
    mountIn('zh', [agentRow('h-1')]);
    expect(await screen.findByText('AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_try_7')).toBeTruthy();
    expect(screen.queryByText('Dev Admin')).toBeNull();
  });

  it('an en reader reads the English line from the en pack', async () => {
    mountIn('en', [agentRow('h-1')]);
    expect(await screen.findByText('AI employee 工单摘要员 (as Dev Admin) · run run_try_7')).toBeTruthy();
  });

  it('a chat write that names no run still names the agent, with no run part', async () => {
    mountIn('zh', [agentRow('h-1', { performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', conversation_id: 'conv_1' })]);
    expect(await screen.findByText('AI 员工 工单摘要员（以 Dev Admin 身份）')).toBeTruthy();
  });

  it('CONTROL: a person\'s own write and an MCP client\'s write read as the person', async () => {
    mountIn('zh', [
      agentRow('h-1', {}),
      agentRow('h-2', { performed_by: 'oauth_client_1' }),
    ]);
    await screen.findByText('summary of h-2');
    expect(screen.getAllByText('Dev Admin')).toHaveLength(2);
    expect(screen.queryByText(/AI 员工/)).toBeNull();
  });

  it('CONTROL: an app\'s own entry (origin set) that spells the performer keys keeps its plain actor', async () => {
    mountIn('en', [agentRow('h-1', RUN, { origin: 'app:crm' })]);
    expect(await screen.findByText('Dev Admin')).toBeTruthy();
    expect(screen.queryByText(/AI employee/)).toBeNull();
  });
});
