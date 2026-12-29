/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The activity feed names the user behind a row that carries `actor_id` and no
 * `actor_name` (objectui#12067), instead of calling that user "System".
 *
 * Measured on this tree before the fix: `activityRowToFeedItem` mapped
 * `actor: row.actor_name ?? systemActorLabel`, so the 17.7.0 row (`actor_id`
 * set, no `actor_name`, objectstack#22510) read "System", the label for a
 * change no person made. The `record:activity` block's self-fetch and the
 * console record page's merged feed both build their items with it.
 *
 * The rule is `activityActorName`, the one `record:history` uses: the
 * `actor_name` snapshot, else the expanded `actor_id`'s `name`, else the
 * existing fallback.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { RecordContextProvider } from '@object-ui/react';
import { activityRowToFeedItem } from '../recordActivityFeed';
import { RecordActivityRenderer } from '../record-activity';
import { AgentRunLinkContext, type AgentRunLinkRenderer } from '@object-ui/react';

const ADA = { id: 'u-ada', name: 'Ada Lovelace' };

const base = { id: 'a-1', type: 'updated', summary: 'Stage changed' };

beforeEach(() => {
  cleanup();
});

describe('activityRowToFeedItem — who acted (objectui#12067)', () => {
  it("a row with only an expanded `actor_id` names that user", () => {
    expect(activityRowToFeedItem({ ...base, actor_id: ADA }, 'System')?.actor).toBe('Ada Lovelace');
  });

  it('a row with both keeps `actor_name`, the snapshot taken at the time of the action', () => {
    expect(
      activityRowToFeedItem({ ...base, actor_name: 'Ada (at the time)', actor_id: ADA }, 'System')?.actor,
    ).toBe('Ada (at the time)');
  });

  it('a row with neither, or with an id the engine could not expand, keeps the existing fallback', () => {
    expect(activityRowToFeedItem({ ...base }, 'System')?.actor).toBe('System');
    expect(activityRowToFeedItem({ ...base, actor_name: '  ' }, 'System')?.actor).toBe('System');
    // A bare id is what the engine leaves when the viewer may not read the user.
    expect(activityRowToFeedItem({ ...base, actor_id: 'u-hidden' }, 'System')?.actor).toBe('System');
  });
});

describe('record:activity self-fetch expands `actor_id` (objectui#12067)', () => {
  it('names the actor of id-only rows from the page read, with no read per row', async () => {
    const rows = [
      { ...base, id: 'a-1', timestamp: '2026-01-02T00:00:00.000Z', actor_id: 'u-ada' },
      { ...base, id: 'a-2', timestamp: '2026-01-03T00:00:00.000Z', actor_id: 'u-ada' },
    ];
    const dataSource = {
      find: vi.fn(async (_object: string, params: { $expand?: string[] } = {}) => ({
        data: rows.map((r) =>
          params.$expand?.includes('actor_id') ? { ...r, actor_id: ADA } : { ...r },
        ),
      })),
    } as any;

    render(
      <RecordContextProvider
        objectName="crm_lead"
        recordId="rec-1"
        data={{ id: 'rec-1', name: 'Lead 1' }}
        dataSource={dataSource}
      >
        <RecordActivityRenderer schema={{} as any} />
      </RecordContextProvider>,
    );

    expect(await screen.findAllByText('Ada Lovelace')).toHaveLength(2);
    expect(screen.queryByText('System')).toBeNull();
    await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
    expect(dataSource.find.mock.calls.map((c: unknown[]) => c[0])).toEqual(['sys_activity']);
    expect(dataSource.find.mock.calls[0][1].$expand).toEqual(['actor_id']);
  });
});

describe('activityRowToFeedItem — a write made from an impersonation session names the administrator', () => {
  const impersonated = (meta: Record<string, unknown>) => ({
    ...base,
    actor_name: '王工',
    metadata: JSON.stringify({ old: null, new: {}, ...meta }),
  });
  const ZH = '{{admin}} 代{{user}}操作';

  it('reads 「Dev Admin 代王工操作」 with the translated template', () => {
    const row = impersonated({ impersonated_by: 'u-admin', impersonated_by_name: 'Dev Admin' });
    expect(activityRowToFeedItem(row, '系统', ZH)?.actor).toBe('Dev Admin 代王工操作');
  });

  it('falls back to the English template, and to the unknown-user text for an administrator the writer could not name', () => {
    expect(activityRowToFeedItem(impersonated({ impersonated_by: 'u-admin', impersonated_by_name: 'Dev Admin' }), 'System')?.actor)
      .toBe('Dev Admin on behalf of 王工');
    expect(activityRowToFeedItem(impersonated({ impersonated_by: 'u-admin' }), 'System', ZH, '未知')?.actor)
      .toBe('未知 代王工操作');
  });

  it("CONTROL: the user's own write reads as the user alone", () => {
    expect(activityRowToFeedItem(impersonated({}), 'System', ZH)?.actor).toBe('王工');
    expect(activityRowToFeedItem({ ...base, actor_name: '王工' }, 'System', ZH)?.actor).toBe('王工');
  });
});

describe('activityRowToFeedItem — an AI employee\'s write names the agent and the run (objectstack#41776)', () => {
  // The two row shapes plugin-audit writes for an agent run's write-back: the
  // try-run runs as the signed-in person, the background run as the agent's
  // AI service account. Both carry the ledger's performer keys and the
  // agent's label as the writer read it (`performed_by_name`).
  const agentRow = (actorName: string, meta: Record<string, unknown>) => ({
    ...base,
    actor_name: actorName,
    metadata: JSON.stringify({ old: null, new: {}, ...meta }),
  });
  const TRY_RUN = agentRow('Dev Admin', {
    performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', on_behalf_of: 'u-admin', agent_run_id: 'run_try_7',
  });
  const BACKGROUND_RUN = agentRow('工单摘要服务账号', {
    performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', on_behalf_of: 'u-bot', agent_run_id: 'run_bg_8',
  });
  const ZH = { actor: 'AI 员工 {{agent}}（以 {{user}} 身份）', run: '运行 {{run}}' };

  it('the try-run row reads 「AI 员工 工单摘要员（以 Dev Admin 身份）· 运行 run_try_7」', () => {
    expect(activityRowToFeedItem(TRY_RUN, '系统', undefined, undefined, ZH)?.actor)
      .toBe('AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_try_7');
  });

  it('the background run row names the agent, the service account it ran as, and its run', () => {
    expect(activityRowToFeedItem(BACKGROUND_RUN, '系统', undefined, undefined, ZH)?.actor)
      .toBe('AI 员工 工单摘要员（以 工单摘要服务账号 身份） · 运行 run_bg_8');
  });

  it('falls back to the English templates, and to the agent\'s name on a row written before the label snapshot', () => {
    expect(activityRowToFeedItem(TRY_RUN, 'System')?.actor).toBe('AI employee 工单摘要员 (as Dev Admin) · run run_try_7');
    const unlabelled = agentRow('Dev Admin', { performed_by: 'ticket_summarizer', agent_run_id: 'run_try_7' });
    expect(activityRowToFeedItem(unlabelled, 'System')?.actor).toBe('AI employee ticket_summarizer (as Dev Admin) · run run_try_7');
  });

  it('a chat write names the agent with no run', () => {
    const chat = agentRow('Dev Admin', { performed_by: 'ticket_summarizer', performed_by_name: '工单摘要员', conversation_id: 'conv_1' });
    expect(activityRowToFeedItem(chat, '系统', undefined, undefined, ZH)?.actor).toBe('AI 员工 工单摘要员（以 Dev Admin 身份）');
  });

  it('CONTROL: an MCP OAuth client\'s write (performed_by with no agent mark) is no AI employee\'s, and the person\'s own write reads as before', () => {
    // The connected application's own line is `connectedAppActor-42850.test.tsx`'s.
    const client = agentRow('Dev Admin', { performed_by: 'oauth_client_1', on_behalf_of: 'u-admin' });
    expect(activityRowToFeedItem(client, '系统', undefined, undefined, ZH)?.actor).not.toContain('AI 员工');
    expect(activityRowToFeedItem(agentRow('Dev Admin', {}), '系统', undefined, undefined, ZH)?.actor).toBe('Dev Admin');
  });

  it('an entry app code appended (origin set) carrying the performer keys reads as its plain actor, never as an AI employee', () => {
    // `ctx.activity.append` takes any metadata key the platform's own entries
    // do not reserve, so a body can write `performed_by` / `performed_by_name` /
    // `agent_run_id`; the door stamps the row's `origin` with the body that
    // wrote it, and the platform's own record-write mirror leaves it empty.
    const appended = { ...TRY_RUN, origin: 'com.acme.crm/action:send_quote' };
    expect(activityRowToFeedItem(appended, '系统', undefined, undefined, ZH)?.actor).toBe('Dev Admin');
    expect(activityRowToFeedItem(appended, 'System')?.actor).toBe('Dev Admin');
    // CONTROL: the same row with the empty origin the platform writes keeps the agent line.
    expect(activityRowToFeedItem({ ...TRY_RUN, origin: null }, '系统', undefined, undefined, ZH)?.actor)
      .toBe('AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_try_7');
    expect(activityRowToFeedItem({ ...TRY_RUN, origin: '' }, '系统', undefined, undefined, ZH)?.actor)
      .toBe('AI 员工 工单摘要员（以 Dev Admin 身份） · 运行 run_try_7');
  });

  it('the record:activity block\'s self-fetch draws both run kinds with the agent and the run', async () => {
    const dataSource = {
      find: vi.fn(async () => ({
        data: [
          { ...TRY_RUN, id: 'a-1', timestamp: '2026-01-02T00:00:00.000Z' },
          { ...BACKGROUND_RUN, id: 'a-2', timestamp: '2026-01-03T00:00:00.000Z' },
        ],
      })),
    } as any;
    render(
      <RecordContextProvider objectName="ticket" recordId="rec-1" data={{ id: 'rec-1', name: 'T 1' }} dataSource={dataSource}>
        <RecordActivityRenderer schema={{} as any} />
      </RecordContextProvider>,
    );
    // The actor and the run are two pieces of the line: the run never sits
    // inside the actor, so it stays readable at any width.
    expect(await screen.findByText('AI employee 工单摘要员 (as Dev Admin)')).toBeTruthy();
    expect(screen.getByText('AI employee 工单摘要员 (as 工单摘要服务账号)')).toBeTruthy();
    const runs = Array.from(document.querySelectorAll('[data-stream-agent-run]')).map((el) => el.textContent);
    expect(runs.sort()).toEqual(['· run run_bg_8', '· run run_try_7']);
    for (const el of document.querySelectorAll('[data-stream-agent-run]')) {
      // The run does not give way to the actor, and the actor is not cut to make
      // room for it (objectstack#42850): it wraps, and the run comes after it.
      expect(el.className).toContain('shrink-0');
      const actor = el.closest('[data-stream-row]')?.querySelector('[data-stream-actor]');
      expect(actor?.className).toMatch(/(^|\s)break-words(\s|$)/);
      expect(actor?.className).not.toMatch(/(^|\s)truncate(\s|$)/);
      expect(actor!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(el.closest('[data-stream-actor]')).toBeNull();
    }
    // No host link: the run is text.
    expect(document.querySelector('[data-stream-agent-run] a')).toBeNull();
  });

  it('the item carries the run as its own facts: agent name, run, the actor without the run, and the run part', () => {
    expect(activityRowToFeedItem(TRY_RUN, '系统', undefined, undefined, ZH)?.agentRun).toEqual({
      agentName: 'ticket_summarizer',
      runId: 'run_try_7',
      actorLead: 'AI 员工 工单摘要员（以 Dev Admin 身份）',
      runText: '运行 run_try_7',
    });
    // CONTROL: no run (a chat write), an OAuth client, an app entry and a person's write carry none.
    const chat = agentRow('Dev Admin', { performed_by: 'ticket_summarizer', conversation_id: 'conv_1' });
    expect(activityRowToFeedItem(chat, 'System')?.agentRun).toBeUndefined();
    expect(activityRowToFeedItem(agentRow('Dev Admin', { performed_by: 'oauth_client_1' }), 'System')?.agentRun).toBeUndefined();
    expect(activityRowToFeedItem({ ...TRY_RUN, origin: 'com.acme/action:x' }, 'System')?.agentRun).toBeUndefined();
    expect(activityRowToFeedItem(agentRow('Dev Admin', {}), 'System')?.agentRun).toBeUndefined();
  });

  it('a host that links the run wraps the run part, with the agent and run it names', async () => {
    const dataSource = {
      find: vi.fn(async () => ({ data: [{ ...TRY_RUN, id: 'a-1', timestamp: '2026-01-02T00:00:00.000Z' }] })),
    } as any;
    const seen: Array<{ agentName: string; runId: string }> = [];
    const link: AgentRunLinkRenderer = (run, text) => {
      seen.push({ agentName: run.agentName, runId: run.runId });
      return <a href={`/runs/${run.agentName}/${run.runId}`}>{text}</a>;
    };
    render(
      <AgentRunLinkContext.Provider value={link}>
        <RecordContextProvider objectName="ticket" recordId="rec-1" data={{ id: 'rec-1', name: 'T 1' }} dataSource={dataSource}>
          <RecordActivityRenderer schema={{} as any} />
        </RecordContextProvider>
      </AgentRunLinkContext.Provider>,
    );
    const anchor = await screen.findByRole('link', { name: 'run run_try_7' });
    expect(anchor.getAttribute('href')).toBe('/runs/ticket_summarizer/run_try_7');
    expect(anchor.closest('[data-stream-agent-run]')).not.toBeNull();
    expect(seen[seen.length - 1]).toEqual({ agentName: 'ticket_summarizer', runId: 'run_try_7' });
  });
});
