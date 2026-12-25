// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40917 — the Background tab of a customer agent (ADR-0165 D3, D4, D6): the
 * status strip for each reason the host gives, the account and switch cards,
 * the read-only face, the bind flow and the `PUT` bodies it sends. Every fake
 * body is parsed by the contract's own schema first, so a fixture the route
 * could never answer fails here before it reaches the panel.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, renderHook, screen, fireEvent, cleanup, waitFor, within, act } from '@testing-library/react';
import {
  AiAgentBackgroundErrorSchema,
  AiAgentBackgroundSchema,
  AiAgentBackgroundUpdateRequestSchema,
  AiAgentRunQuerySchema,
  type AiAgentBackground,
} from '@objectstack/spec/api';
import {
  AgentBackgroundPanel,
  readAgentTrigger,
  triggerDraftChange,
  type AgentBackgroundPanelProps,
} from './AgentBackgroundPanel';
import {
  AgentBackgroundBindDialog,
  SETUP_USERS_PATH,
  listAgentAccountsFrom,
  type AgentAccountOption,
} from './AgentBackgroundBindDialog';
import { MemoryRouter } from 'react-router-dom';
import { NAV_RUN_ACTION_PARAM } from '../../../urlParams';
import {
  fetchAgentBackground,
  isBackgroundIdle,
  readBackgroundAnswer,
  updateAgentBackground,
  useAgentBackground,
  useReloadOnReturn,
  type AgentBackgroundState,
} from './agent-run-api';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import type * as WriteBackLabelsModule from './write-back-labels';
import type * as UseMetadataModule from '../useMetadata';
import { useAgentNameShared } from './useAgentNameShared';

// The label read is settled, and found no label, for every suite but #43142's: those suites pin the panel's
// states, each on its first render. #43142 turns the real read on.
const labelRead = vi.hoisted(() => ({ real: false }));
vi.mock('./write-back-labels.js', async (importOriginal) => {
  const actual = await importOriginal<typeof WriteBackLabelsModule>();
  return {
    ...actual,
    useWriteBackLabels: (writeBack: Parameters<typeof actual.useWriteBackLabels>[0]) =>
      labelRead.real
        ? actual.useWriteBackLabels(writeBack)
        : { loading: false, object: writeBack?.object ?? '', fields: (writeBack?.fields ?? [writeBack?.field ?? '']).filter(Boolean) },
  };
});

/** One package holds the agent: the list every suite but #43422's is served. */
const ONE_HOLDER = [{ name: 'ticket_summarizer', _packageId: 'app.support' }];
// The agent list the shared-name read asks for; `list: null` sends the real client's request.
const agentList = vi.hoisted(() => ({ list: null as null | (() => Promise<unknown[]>) }));
vi.mock('../useMetadata.js', async (importOriginal) => {
  const actual = await importOriginal<typeof UseMetadataModule>();
  return {
    ...actual,
    useMetadataClient: (...args: Parameters<typeof actual.useMetadataClient>) => {
      const client = actual.useMetadataClient(...args);
      const { list } = agentList;
      if (list) client.list = (() => list()) as typeof client.list;
      return client;
    },
  };
});
beforeEach(() => {
  agentList.list = async () => ONE_HOLDER;
});

// The zh catalogue loads lazily; a sentence asserted in zh-CN needs it in hand before the first render.
await loadStudioCatalogue('zh');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ACCOUNT = {
  id: 'usr_ai',
  name: 'Ticket AI',
  email: 'ticket-ai@acme.test',
  owner: { id: 'usr_1', name: 'Elon' },
  permissionSets: [{ name: 'support_agent', label: 'Support agent' }],
  state: 'ok' as const,
};

const background = (over: Partial<AiAgentBackground> = {}): AiAgentBackground =>
  AiAgentBackgroundSchema.parse({
    agentName: 'ticket_summarizer',
    account: ACCOUNT,
    switch: { enabled: true },
    canChange: true,
    ...over,
  }) as AiAgentBackground;

const ready = (data: AiAgentBackground): AgentBackgroundState => ({ status: 'ready', data });

const WRITE_BACK = { object: 'support_ticket', field: 'ai_summary' };
const TRIGGER = { on: 'update' as const, condition: 'record.status == "closed"' };

function renderPanel(state: AgentBackgroundState, over: Partial<AgentBackgroundPanelProps> = {}) {
  const onChanged = vi.fn();
  const onShowRuns = vi.fn();
  render(
    <AgentBackgroundPanel
      agentName="ticket_summarizer"
      agentLabel="Ticket Summarizer"
      writeBack={WRITE_BACK}
      publishedTrigger={TRIGGER}
      draftTrigger={TRIGGER}
      state={state}
      onChanged={onChanged}
      onShowRuns={onShowRuns}
      {...over}
    />,
  );
  return { onChanged, onShowRuns };
}

/** The `PUT` route, faked: answers `reply` and records each body it was sent. */
function stubPut(status: number, reply: unknown) {
  const bodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: RequestInit) => {
      expect(new URL(String(input), 'http://x').pathname).toMatch(/\/ai\/agents\/ticket_summarizer\/background$/);
      expect(init?.method).toBe('PUT');
      const body = JSON.parse(String(init?.body));
      // Whatever the panel sends must be a body the route accepts.
      expect(AiAgentBackgroundUpdateRequestSchema.safeParse(body).success).toBe(true);
      bodies.push(body);
      return new Response(JSON.stringify(reply), { status });
    }),
  );
  return bodies;
}

const ok = (data: AiAgentBackground) => ({ success: true, data });
const refusal = (error: unknown) => ({ success: false, error: AiAgentBackgroundErrorSchema.parse(error) });

const switchEl = () => screen.getByRole('switch', { name: 'Background runs' }) as HTMLButtonElement;

describe('#40917 AgentBackgroundPanel — why it is not running', () => {
  it('no account: says so, offers Bind as the one next step, and keeps the switch off with why', () => {
    renderPanel(ready(background({ account: null, switch: { enabled: false }, notRunningReason: 'no_account' })));
    const strip = screen.getByTestId('agent-background-reason-no_account');
    expect(strip.textContent).toContain('Not running in the background: no AI service account is bound');
    expect(within(strip).getByRole('button', { name: 'Bind account' })).toBeTruthy();
    expect(screen.getByTestId('agent-background-unbound').textContent).toContain('No account bound');
    expect(switchEl().disabled).toBe(true);
    expect(screen.getByText('Bind an account before turning it on.')).toBeTruthy();
  });

  it('no seat: names the account, and links to seats only when the host gives the link', () => {
    renderPanel(ready(background({ account: { ...ACCOUNT, state: 'no_seat' }, notRunningReason: 'no_seat' })));
    expect(screen.getByTestId('agent-background-reason-no_seat').textContent).toContain('“Ticket AI” holds no seat');
    expect(screen.getByTestId('agent-background-account-state').textContent).toBe('No seat');
    expect(screen.queryByTestId('agent-background-seats')).toBeNull();
    cleanup();
    renderPanel(
      ready(
        background({
          account: { ...ACCOUNT, state: 'no_seat' },
          notRunningReason: 'no_seat',
          links: { seats: 'https://cloud.test/billing/seats' },
        }),
      ),
    );
    expect(screen.getByTestId('agent-background-seats').getAttribute('href')).toBe('https://cloud.test/billing/seats');
  });

  it('free plan: says the plan runs nothing in the background, and the switch cannot be turned on', () => {
    renderPanel(
      ready(
        background({
          switch: { enabled: false },
          notRunningReason: 'free_plan',
          links: { plan: 'https://cloud.test/billing/plans' },
        }),
      ),
    );
    expect(screen.getByTestId('agent-background-reason-free_plan').textContent).toContain('the free plan has no background runs');
    expect(screen.getByTestId('agent-background-plan').getAttribute('href')).toBe('https://cloud.test/billing/plans');
    expect(switchEl().disabled).toBe(true);
    expect(screen.getByText(/The free plan cannot turn it on/)).toBeTruthy();
  });

  // #41824 — a host that answers `free_plan` may refuse saving the agent and the Test run too (the cloud
  // free plan does), so the strip promises neither: it says only that an upgrade turns background runs on.
  it.each([
    ['en', 'Background runs come with the paid plans. After upgrading, they can be turned on here.', /Test run|trigger/i],
    ['zh-CN', '后台运行只在付费套餐提供。升级后可在这里开启。', /试运行|触发/],
  ])('free plan, %s: the body promises no trigger edit and no Test run, only the upgrade', (locale, body, promise) => {
    renderPanel(
      ready(background({ switch: { enabled: false }, notRunningReason: 'free_plan', links: { plan: 'https://cloud.test/billing/plans' } })),
      { locale },
    );
    const strip = screen.getByTestId('agent-background-reason-free_plan');
    expect(within(strip).getByText(body)).toBeTruthy();
    expect(within(strip).queryByText(promise)).toBeNull();
  });

  it('paused: says who turned it off, and Resume sends enabled: true and installs the answer', async () => {
    const after = background({ switch: { enabled: true } });
    const bodies = stubPut(200, ok(after));
    const { onChanged } = renderPanel(
      ready(
        background({
          switch: { enabled: false, changedBy: { id: 'usr_9', name: 'Mia' }, changedAt: '2026-12-10T09:00:00.000Z' },
          notRunningReason: 'paused',
        }),
      ),
    );
    const strip = screen.getByTestId('agent-background-reason-paused');
    expect(strip.textContent).toContain('Paused: background runs are off');
    expect(strip.textContent).toContain('Mia turned background runs off');
    expect(screen.getByTestId('agent-background-switch-state').textContent).toBe('Off');
    fireEvent.click(screen.getByRole('button', { name: 'Resume background runs' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(after));
    expect(bodies).toEqual([{ enabled: true }]);
  });

  it('suspended and retired accounts: offer another account, never Resume', () => {
    renderPanel(ready(background({ account: { ...ACCOUNT, state: 'suspended' }, notRunningReason: 'account_suspended' })));
    expect(screen.getByTestId('agent-background-reason-account_suspended').textContent).toContain('“Ticket AI” is suspended');
    expect(screen.getByRole('button', { name: 'Bind another account' })).toBeTruthy();
    cleanup();
    renderPanel(ready(background({ account: { ...ACCOUNT, state: 'retired' }, notRunningReason: 'account_retired' })));
    expect(screen.getByTestId('agent-background-account-state').textContent).toBe('Retired');
    expect(screen.queryByRole('button', { name: 'Resume background runs' })).toBeNull();
  });

  it('no trigger: points at the form, and the trigger card says there is none', () => {
    renderPanel(ready(background({ notRunningReason: 'no_trigger', switch: { enabled: false } })), {
      publishedTrigger: undefined,
      draftTrigger: undefined,
    });
    expect(screen.getByTestId('agent-background-edit-form')).toBeTruthy();
    expect(screen.getByTestId('agent-background-no-trigger')).toBeTruthy();
    expect(screen.getByText('Set a background trigger before turning it on.')).toBeTruthy();
  });

  it('turning the switch off sends enabled: false', async () => {
    const bodies = stubPut(200, ok(background({ switch: { enabled: false }, notRunningReason: 'paused' })));
    renderPanel(ready(background()));
    expect(switchEl().disabled).toBe(false);
    fireEvent.click(switchEl());
    await waitFor(() => expect(bodies).toEqual([{ enabled: false }]));
  });
});

// #41839 — under `free_plan` the panel offers no step the free plan refuses or does not draw: the trigger card
// has no "Change in the form" (the cloud free plan refuses the agent save), and the unbound empty state does
// not point at a Bind button the strip does not draw. Every other reason keeps both as they were.
describe('#41839 AgentBackgroundPanel — free plan offers no step it cannot take', () => {
  const freePlan = (over: Partial<AiAgentBackground> = {}) =>
    ready(
      background({
        account: null,
        switch: { enabled: false },
        notRunningReason: 'free_plan',
        links: { plan: 'https://cloud.test/billing/plans' },
        ...over,
      }),
    );

  it.each([
    ['en', 'Background runs use an AI service account’s identity, never a person’s. Bind one after upgrading to a paid plan.', /Bind account|Change in the form/],
    ['zh-CN', '后台运行只用 AI 服务账号的身份，不会用任何人的身份。升级到付费套餐后再绑定账号。', /「绑定账号」|在表单里修改/],
  ])('%s: no trigger edit link, and the unbound hint names the upgrade, not a missing button', (locale, hint, dangling) => {
    renderPanel(freePlan(), { locale });
    expect(screen.queryByTestId('agent-background-edit-trigger')).toBeNull();
    expect(screen.queryByTestId('agent-background-bind')).toBeNull();
    expect(screen.getByTestId('agent-background-unbound-hint').textContent).toBe(hint);
    expect(screen.getByTestId('agent-background-panel').textContent).not.toMatch(dangling);
    // The strip's one next step is still the plans link.
    expect(screen.getByTestId('agent-background-plan').getAttribute('href')).toBe('https://cloud.test/billing/plans');
  });

  it('free plan with no published trigger: the card says there is none and offers no edit', () => {
    renderPanel(freePlan(), { publishedTrigger: undefined, draftTrigger: undefined });
    expect(screen.getByTestId('agent-background-no-trigger')).toBeTruthy();
    expect(screen.queryByTestId('agent-background-edit-trigger')).toBeNull();
  });

  it('free plan, read only: the identity sentence alone, with no upgrade step', () => {
    renderPanel(freePlan({ canChange: false }));
    expect(screen.getByTestId('agent-background-unbound-hint').textContent).toBe(
      'Background runs use an AI service account’s identity, never a person’s.',
    );
    expect(screen.queryByTestId('agent-background-edit-trigger')).toBeNull();
  });

  it('no account (the strip draws Bind): the trigger edit link and the hint that points at Bind stay', () => {
    renderPanel(ready(background({ account: null, switch: { enabled: false }, notRunningReason: 'no_account' })));
    expect(screen.getByTestId('agent-background-bind')).toBeTruthy();
    expect(screen.getByTestId('agent-background-edit-trigger').textContent).toBe('Change in the form');
    expect(screen.getByTestId('agent-background-unbound-hint').textContent).toContain('Use “Bind account” above');
  });

  it.each(['agent_disabled', 'agent_inactive', 'no_trigger'] as const)(
    '%s and unbound: the strip draws no Bind, so the hint does not point at one; the edit link stays',
    (notRunningReason) => {
      renderPanel(ready(background({ account: null, switch: { enabled: false }, notRunningReason })));
      expect(screen.queryByTestId('agent-background-bind')).toBeNull();
      expect(screen.getByTestId('agent-background-unbound-hint').textContent).not.toContain('Bind account');
      expect(screen.getByTestId('agent-background-edit-trigger')).toBeTruthy();
    },
  );

  it.each(['paused', 'no_seat', 'account_suspended'] as const)('%s: the trigger edit link stays', (notRunningReason) => {
    renderPanel(
      ready(
        background({
          account: { ...ACCOUNT, state: notRunningReason === 'no_seat' ? 'no_seat' : notRunningReason === 'account_suspended' ? 'suspended' : 'ok' },
          switch: { enabled: false },
          notRunningReason,
        }),
      ),
    );
    expect(screen.getByTestId('agent-background-edit-trigger')).toBeTruthy();
  });

  it('running: the trigger edit link stays', () => {
    renderPanel(ready(background()));
    expect(screen.getByTestId('agent-background-running')).toBeTruthy();
    expect(screen.getByTestId('agent-background-edit-trigger')).toBeTruthy();
  });
});

describe('#40917 AgentBackgroundPanel — running', () => {
  it('says it runs, on which save, as whom and into which field, with the latest run and the last day', () => {
    renderPanel(
      ready(
        background({
          lastRun: { id: 'r9', startedAt: '2026-12-12T10:41:00.000Z', status: 'succeeded' },
          runsLast24Hours: 37,
        }),
      ),
      { publishedTrigger: { on: 'update' }, draftTrigger: { on: 'update' } },
    );
    const strip = screen.getByTestId('agent-background-running');
    expect(strip.textContent).toContain('Running in the background');
    expect(strip.textContent).toContain(
      'When a support_ticket record is updated, it runs in the background as “Ticket AI” and writes its answer into “ai_summary”.',
    );
    expect(screen.getByTestId('agent-background-running-meta').textContent).toMatch(/^Latest: .+ Done · 37 in the last 24 hours$/);
    expect(screen.getByTestId('agent-background-permission-sets').textContent).toBe('1 permission sets: Support agent');
    expect(screen.queryByTestId('agent-background-refusal')).toBeNull();
    expect(isBackgroundIdle(ready(background()))).toBe(false);
  });

  it('shows the latest cap refusal under the strip, and opens that chain’s runs', () => {
    const { onShowRuns } = renderPanel(
      ready(
        background({
          lastRefusal: { bound: 'chain_cap', at: '2026-12-12T11:02:00.000Z', runId: 'r12', recordId: 'T-7', chainRootRunId: 'r8' },
        }),
      ),
    );
    const line = screen.getByTestId('agent-background-refusal');
    expect(line.textContent).toContain('the chain reached its limit of 5 runs (record T-7)');
    fireEvent.click(within(line).getByRole('button', { name: 'See the runs' }));
    expect(onShowRuns).toHaveBeenCalledWith({ filter: 'all', chainRootRunId: 'r8' });
  });

  it('a rate refusal with no chain opens the skipped runs', () => {
    const { onShowRuns } = renderPanel(
      ready(background({ lastRefusal: { bound: 'rate', at: '2026-12-12T11:02:00.000Z', runId: 'r12', recordId: 'T-7' } })),
    );
    expect(screen.getByTestId('agent-background-refusal').textContent).toContain('rate limit on record T-7');
    fireEvent.click(screen.getByRole('button', { name: 'See the runs' }));
    expect(onShowRuns).toHaveBeenCalledWith({ filter: 'skipped' });
  });

  it('shows the published trigger, and marks a draft that changed it', () => {
    renderPanel(ready(background()), { draftTrigger: { on: 'update', condition: 'record.priority == "high"' } });
    const trigger = screen.getByTestId('agent-background-trigger');
    expect(trigger.textContent).toContain('support_ticket updated');
    expect(trigger.textContent).toContain('record.status == "closed"');
    expect(trigger.textContent).toContain('a write past a chain of 5 runs');
    expect(screen.getByTestId('agent-background-draft-changed').textContent).toBe(
      'The draft changed the condition; it applies once published',
    );
  });
});

describe('#40917 AgentBackgroundPanel — who may change it', () => {
  it('read-only: a notice, and no write control anywhere', () => {
    renderPanel(ready(background({ canChange: false, switch: { enabled: false }, notRunningReason: 'paused' })));
    expect(screen.getByTestId('agent-background-read-only').textContent).toContain(
      'Only organization administrators can bind the account',
    );
    expect(screen.queryByTestId('agent-background-resume')).toBeNull();
    expect(screen.queryByTestId('agent-background-change')).toBeNull();
    expect(screen.queryByTestId('agent-background-assign')).toBeNull();
    expect(switchEl().disabled).toBe(true);
  });

  it('read-only and unbound: no Bind button, and the empty state does not point at one', () => {
    renderPanel(ready(background({ canChange: false, account: null, notRunningReason: 'no_account' })));
    expect(screen.queryByTestId('agent-background-bind')).toBeNull();
    expect(screen.getByTestId('agent-background-unbound').textContent).not.toContain('Bind account');
  });

  it('names a refused write in words: 403, and a named reason', async () => {
    stubPut(403, refusal({ code: 'PERMISSION_DENIED', message: 'Forbidden' }));
    renderPanel(ready(background()));
    fireEvent.click(switchEl());
    expect((await screen.findByRole('alert')).textContent).toBe('Only an organization administrator can change this.');
    cleanup();
    stubPut(409, refusal({ code: 'RESOURCE_CONFLICT', message: 'free plan', details: { reason: 'free_plan' } }));
    renderPanel(ready(background({ switch: { enabled: false }, notRunningReason: 'paused' })));
    fireEvent.click(screen.getByRole('button', { name: 'Resume background runs' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The free plan cannot turn background runs on.');
  });
});

describe('#40917 AgentBackgroundPanel — not configured', () => {
  it('shows the edition sentence and the trigger, with no account or switch', () => {
    renderPanel({ status: 'not_configured' });
    expect(screen.getByTestId('agent-background-reason-not_configured').textContent).toContain(
      'This environment does not run AI agents in the background',
    );
    expect(screen.queryByTestId('agent-background-account')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByTestId('agent-background-trigger')).toBeTruthy();
    expect(isBackgroundIdle({ status: 'not_configured' })).toBe(true);
  });

  it('reads 501 and a route the service lacks as not configured, and a refusal as refused', async () => {
    const answer = (status: number, body: unknown) =>
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
    answer(501, refusal({ code: 'NOT_IMPLEMENTED', message: 'no background runs' }));
    expect((await fetchAgentBackground('a')).kind).toBe('not_configured');
    answer(404, refusal({ code: 'ROUTE_NOT_FOUND', message: 'Route Not Found' }));
    expect((await fetchAgentBackground('a')).kind).toBe('not_configured');
    answer(403, refusal({ code: 'PERMISSION_DENIED', message: 'Forbidden' }));
    expect((await fetchAgentBackground('a')).kind).toBe('refused');
    answer(200, ok(background()));
    expect((await fetchAgentBackground('a')).kind).toBe('ok');
    // A 2xx the contract does not describe is not read as a state.
    answer(200, { success: true, data: { agentName: 'a' } });
    expect((await fetchAgentBackground('a')).kind).toBe('unknown');
  });
});

describe('#40917 AgentBackgroundPanel — binding an account', () => {
  const ACCOUNTS: AgentAccountOption[] = [
    { id: 'usr_ai', name: 'Ticket AI', email: 'ticket-ai@acme.test', permissionSetCount: 1, suspended: false },
    { id: 'usr_old', name: 'Old AI', permissionSetCount: 0, suspended: true },
  ];

  it('lists the organization’s AI service accounts, greys a suspended one, and binds the pick', async () => {
    const after = background();
    const bodies = stubPut(200, ok(after));
    const listAccounts = vi.fn(async () => ACCOUNTS);
    const { onChanged } = renderPanel(
      ready(background({ account: null, switch: { enabled: false }, notRunningReason: 'no_account' })),
      { listAccounts },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bind account' }));
    const dialog = await screen.findByTestId('agent-background-bind-dialog');
    expect(dialog.textContent).toContain('Binding grants the account no permission');
    const options = await within(dialog).findAllByRole('radio');
    expect(options.map((o) => o.textContent)).toEqual([
      'Ticket AIticket-ai@acme.test · 1 permission sets',
      'Old AI0 permission setsSuspended, cannot be bound',
    ]);
    expect((options[1] as HTMLButtonElement).disabled).toBe(true);
    const confirm = within(dialog).getByRole('button', { name: 'Bind' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(options[0]);
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(after));
    expect(bodies).toEqual([{ accountId: 'usr_ai' }]);
    await waitFor(() => expect(screen.queryByTestId('agent-background-bind-dialog')).toBeNull());
  });

  it('keeps the dialog open and says why when the route refuses the pick', async () => {
    stubPut(422, refusal({ code: 'VALIDATION_ERROR', message: 'not an agent', details: { reason: 'account_not_agent' } }));
    renderPanel(ready(background({ account: null, notRunningReason: 'no_account' })), {
      listAccounts: async () => ACCOUNTS,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bind account' }));
    const dialog = await screen.findByTestId('agent-background-bind-dialog');
    fireEvent.click((await within(dialog).findAllByRole('radio'))[0]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Bind' }));
    // In the dialog: the page behind it is hidden from the reader while it is open.
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'That is a person’s account. Only an AI service account can be bound.',
    );
    expect(screen.getByTestId('agent-background-bind-dialog')).toBeTruthy();
    expect(screen.queryByTestId('agent-background-write-error')).toBeNull();
  });

  /** Open the bind dialog, pick the first account, press Bind, and read the alert it answers. */
  async function bindRefused(reply: unknown, locale?: string): Promise<string | null> {
    stubPut(409, reply);
    renderPanel(ready(background({ account: null, notRunningReason: 'no_account' })), {
      listAccounts: async () => ACCOUNTS,
      locale,
    });
    fireEvent.click(screen.getByTestId('agent-background-bind'));
    const dialog = await screen.findByTestId('agent-background-bind-dialog');
    fireEvent.click((await within(dialog).findAllByRole('radio'))[0]);
    fireEvent.click(within(dialog).getByTestId('agent-background-bind-confirm'));
    const text = (await within(dialog).findByRole('alert')).textContent;
    expect(screen.getByTestId('agent-background-bind-dialog')).toBeTruthy();
    return text;
  }

  const boundElsewhere = (boundAgent?: { name: string; label?: string }) =>
    refusal({
      code: 'RESOURCE_CONFLICT',
      message: 'account serves another agent',
      details: { reason: 'account_bound_elsewhere', ...(boundAgent ? { boundAgent } : {}) },
    });

  it('an account that already serves another agent: names that agent when the host does, in en and zh-CN', async () => {
    expect(await bindRefused(boundElsewhere({ name: 'invoice_triage', label: 'Invoice triage' }))).toBe(
      'That account already runs “Invoice triage” in the background. Each AI service account serves one agent: choose another account or register a new one.',
    );
    cleanup();
    expect(await bindRefused(boundElsewhere({ name: 'invoice_triage' }), 'zh-CN')).toBe(
      '这个账号已在后台运行 AI 员工「invoice_triage」。一个 AI 服务账号只服务一个 AI 员工：换一个账号，或注册新的。',
    );
  });

  it('an account that already serves an agent the caller may not read: the reason alone, in en and zh-CN', async () => {
    expect(await bindRefused(boundElsewhere())).toBe(
      'That account already runs another agent in the background. Each AI service account serves one agent: choose another account or register a new one.',
    );
    cleanup();
    expect(await bindRefused(boundElsewhere(), 'zh-CN')).toBe(
      '这个账号已在后台运行另一个 AI 员工。一个 AI 服务账号只服务一个 AI 员工：换一个账号，或注册新的。',
    );
  });

  it('says so when the organization has no AI service account', async () => {
    renderPanel(ready(background({ account: null, notRunningReason: 'no_account' })), { listAccounts: async () => [] });
    fireEvent.click(screen.getByRole('button', { name: 'Bind account' }));
    expect(await screen.findByTestId('agent-background-bind-none')).toBeTruthy();
  });
});

describe('#41751 AgentBackgroundPanel — the host\'s check of the account\'s write-back grants', () => {
  const SENTENCES = {
    en: {
      cannot_edit_field: {
        canChange:
          '“Ticket AI” can read support_ticket but cannot edit “ai_summary”. Every background run would fail when it writes back. Assign it permissions first.',
        readOnly:
          '“Ticket AI” can read support_ticket but cannot edit “ai_summary”. Every background run would fail when it writes back, until an organization administrator assigns it permissions.',
      },
      cannot_read_object: {
        canChange:
          '“Ticket AI” cannot read support_ticket. A background run could not read the record it starts on or write “ai_summary”, so every run would fail. Assign it permissions first.',
        readOnly:
          '“Ticket AI” cannot read support_ticket. A background run could not read the record it starts on or write “ai_summary”, so every run would fail until an organization administrator assigns it permissions.',
      },
    },
    'zh-CN': {
      cannot_edit_field: {
        canChange: '「Ticket AI」能读「support_ticket」，但改不了「ai_summary」：每次后台运行写回时都会失败。先给它分配权限。',
        readOnly: '「Ticket AI」能读「support_ticket」，但改不了「ai_summary」：在组织管理员给它分配权限之前，每次后台运行写回时都会失败。',
      },
      cannot_read_object: {
        canChange: '「Ticket AI」读不了「support_ticket」：后台运行既读不到触发它的记录，也写不了「ai_summary」，每次都会失败。先给它分配权限。',
        readOnly: '「Ticket AI」读不了「support_ticket」：后台运行既读不到触发它的记录，也写不了「ai_summary」，在组织管理员给它分配权限之前每次都会失败。',
      },
    },
  } as const;

  it('warns under the account for each reading, in en and zh-CN, with a read-only sentence for a viewer who cannot change it', () => {
    for (const locale of ['en', 'zh-CN'] as const) {
      for (const reading of ['cannot_edit_field', 'cannot_read_object'] as const) {
        for (const canChange of [true, false]) {
          renderPanel(ready(background({ writeBackAccess: reading, canChange })), { locale });
          expect(screen.getByTestId(`agent-background-write-back-access-${reading}`).textContent, `${locale} ${reading} ${canChange}`).toBe(
            SENTENCES[locale][reading][canChange ? 'canChange' : 'readOnly'],
          );
          cleanup();
        }
      }
    }
  });

  it('draws nothing for ok, nor for an older host that answers no reading', () => {
    renderPanel(ready(background({ writeBackAccess: 'ok' })));
    expect(screen.queryByTestId(/agent-background-write-back-access-/)).toBeNull();
    cleanup();
    renderPanel(ready(background()));
    expect(screen.getByTestId('agent-background-account')).toBeTruthy();
    expect(screen.queryByTestId(/agent-background-write-back-access-/)).toBeNull();
  });

  // #43142: the strip points at this warning, so it is drawn for every such reading.
  it('names a target the page does not know by a noun, never an empty quote', () => {
    renderPanel(ready(background({ writeBackAccess: 'cannot_edit_field' })), { writeBack: undefined });
    expect(screen.getByTestId('agent-background-write-back-access-cannot_edit_field').textContent).toContain(
      '“Ticket AI” can read the target object but cannot edit the answer field.',
    );
    cleanup();
    renderPanel(ready(background({ writeBackAccess: 'cannot_read_object' })), { writeBack: undefined, locale: 'zh-CN' });
    expect(screen.getByTestId('agent-background-will-fail').textContent).toContain('见下方说明');
    expect(screen.getByTestId('agent-background-write-back-access-cannot_read_object').textContent).toContain('读不了目标对象');
    expect(screen.getByTestId('agent-background-panel').textContent).not.toContain('「」');
  });

  it('a reading this console does not know is dropped, and the rest of the answer still reads', async () => {
    const newer = { ...background(), writeBackAccess: 'cannot_see_record' };
    expect(AiAgentBackgroundSchema.safeParse(newer).success).toBe(false);
    expect(readBackgroundAnswer(newer)).toEqual(background());
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: newer }), { status: 200 })));
    const result = await fetchAgentBackground('ticket_summarizer');
    expect(result.kind).toBe('ok');
    expect(result.kind === 'ok' && 'writeBackAccess' in result.data).toBe(false);
    // A known reading, and every other member, pass through untouched; a broken answer still fails the parse.
    expect(readBackgroundAnswer(background({ writeBackAccess: 'ok' }))).toEqual(background({ writeBackAccess: 'ok' }));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data: { ...newer, canChange: 'yes' } }), { status: 200 })));
    expect((await fetchAgentBackground('ticket_summarizer')).kind).toBe('unknown');
    // The PUT answer is read the same way.
    stubPut(200, { success: true, data: newer });
    const put = await updateAgentBackground('ticket_summarizer', { enabled: true });
    expect(put.kind).toBe('ok');
    expect(put.kind === 'ok' && 'writeBackAccess' in put.data).toBe(false);
  });

  it('shows the reading the PUT answers once the bind lands', async () => {
    const after = background({ writeBackAccess: 'cannot_edit_field' });
    stubPut(200, ok(after));
    const { onChanged } = renderPanel(ready(background({ account: null, notRunningReason: 'no_account' })), {
      listAccounts: async () => [{ id: 'usr_ai', name: 'Ticket AI', suspended: false }],
    });
    fireEvent.click(screen.getByTestId('agent-background-bind'));
    const dialog = await screen.findByTestId('agent-background-bind-dialog');
    fireEvent.click((await within(dialog).findAllByRole('radio'))[0]);
    fireEvent.click(within(dialog).getByTestId('agent-background-bind-confirm'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(after));
    cleanup();
    // The host's page re-renders the panel with the answer it was handed.
    renderPanel(ready(onChanged.mock.calls[0][0]));
    expect(screen.getByTestId('agent-background-write-back-access-cannot_edit_field')).toBeTruthy();
  });
});

describe('#41751 the background state hook', () => {
  it('drops a read that started before a PUT answer was installed', async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    const seen: { state?: AgentBackgroundState; replace?: (d: AiAgentBackground) => void } = {};
    function Probe() {
      const { state, replace } = useAgentBackground('ticket_summarizer', true, 0);
      seen.state = state;
      seen.replace = replace;
      return null;
    }
    render(<Probe />);
    await waitFor(() => expect(seen.replace).toBeDefined());
    const written = background({ writeBackAccess: 'ok' });
    act(() => seen.replace!(written));
    // The older read lands after the write: it would put back the pre-write state.
    await act(async () => {
      answer(new Response(JSON.stringify(ok(background({ account: null, notRunningReason: 'no_account' }))), { status: 200 }));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(seen.state).toEqual({ status: 'ready', data: written });
  });
});

describe('#41751 the Background tab reads again when the person comes back to the page', () => {
  function Probe({ active, reload }: { active: boolean; reload: () => void }) {
    useReloadOnReturn(active, reload);
    return null;
  }

  it('reloads on focus and on becoming visible while shown, once for a back-to-back pair, and never while hidden or inactive', () => {
    const now = vi.spyOn(Date, 'now');
    let t = 10_000;
    now.mockImplementation(() => t);
    const reload = vi.fn();
    const { rerender, unmount } = render(<Probe active reload={reload} />);
    fireEvent.focus(window);
    expect(reload).toHaveBeenCalledTimes(1);
    // The visibility event that arrives with the focus is the same return.
    fireEvent(document, new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
    t += 5_000;
    fireEvent(document, new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(2);
    // Leaving the page is not a return.
    t += 5_000;
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
    // Another tab shown: nothing is read.
    rerender(<Probe active={false} reload={reload} />);
    t += 5_000;
    fireEvent.focus(window);
    expect(reload).toHaveBeenCalledTimes(2);
    unmount();
    now.mockRestore();
  });
});

describe('#40917 the trigger as the definition holds it', () => {
  it('reads both spellings of the condition, and ignores an unknown `on`', () => {
    expect(readAgentTrigger({ on: 'create', condition: 'record.a > 1' })).toEqual({ on: 'create', condition: 'record.a > 1' });
    expect(readAgentTrigger({ on: 'write', condition: { dialect: 'cel', source: 'record.b' } })).toEqual({
      on: 'write',
      condition: 'record.b',
    });
    expect(readAgentTrigger({ on: 'delete' })).toBeUndefined();
    expect(readAgentTrigger(undefined)).toBeUndefined();
  });

  it('names what the draft changed against the published trigger', () => {
    expect(triggerDraftChange(undefined, undefined)).toBeNull();
    expect(triggerDraftChange(undefined, { on: 'create' })).toBe('added');
    expect(triggerDraftChange({ on: 'create' }, undefined)).toBe('removed');
    expect(triggerDraftChange({ on: 'create' }, { on: 'update' })).toBe('on');
    expect(triggerDraftChange({ on: 'create' }, { on: 'create', condition: 'x' })).toBe('condition');
    expect(triggerDraftChange({ on: 'create' }, { on: 'update', condition: 'x' })).toBe('both');
    expect(triggerDraftChange({ on: 'create', condition: 'x' }, { on: 'create', condition: 'x' })).toBeNull();
  });
});

describe('the bind dialog account list counts grants in the database', () => {
  const ACCOUNTS = [
    { id: 'usr_a', name: 'Alpha AI', email: 'a@acme.test', banned: false },
    { id: 'usr_b', name: 'Beta AI', banned: true },
    { id: 'usr_c', name: 'Gamma AI' },
  ];

  function source(answer: unknown) {
    const find = vi.fn(async () => ({ data: ACCOUNTS }));
    const queryGroupHeaders = vi.fn(async () => answer);
    return { find, queryGroupHeaders };
  }

  it('asks one grouped count by user_id, never the assignment rows', async () => {
    const ds = source([{ user_id: 'usr_a', count: 2 }, { user_id: 'usr_b', count: '1' }]);
    const list = await listAgentAccountsFrom(ds)();
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(ds.find).toHaveBeenCalledWith('sys_user', expect.objectContaining({ $filter: { principal_kind: 'agent' } }));
    expect(ds.queryGroupHeaders).toHaveBeenCalledWith('sys_user_permission_set', {
      where: { user_id: { $in: ['usr_a', 'usr_b', 'usr_c'] } },
      groupBy: ['user_id'],
      aggregations: [{ function: 'count', alias: 'count' }],
    });
    expect(list.map((a) => [a.id, a.permissionSetCount, a.suspended])).toEqual([
      ['usr_a', 2, false],
      ['usr_b', 1, true],
      ['usr_c', 0, false],
    ]);
  });

  it('a cut answer gives no count, never zero, to an account it does not name', async () => {
    const cut = Object.assign([{ user_id: 'usr_a', count: 3 }], { hasMore: true });
    const list = await listAgentAccountsFrom(source(cut))();
    expect(list.map((a) => a.permissionSetCount)).toEqual([3, undefined, undefined]);
  });

  it('a refused count read still offers the accounts, with no count', async () => {
    const ds = { find: vi.fn(async () => ({ data: ACCOUNTS })), queryGroupHeaders: vi.fn(async () => { throw new Error('403'); }) };
    const list = await listAgentAccountsFrom(ds)();
    expect(list).toHaveLength(3);
    expect(list.every((a) => a.permissionSetCount === undefined)).toBe(true);
  });

  it('a source with no grouped door shows no count', async () => {
    const list = await listAgentAccountsFrom({ find: vi.fn(async () => ({ data: ACCOUNTS })) })();
    expect(list.every((a) => a.permissionSetCount === undefined)).toBe(true);
  });
});

describe('#41777 AgentBackgroundBindDialog — registering a new AI service account from the dialog', () => {
  const FIRST: AgentAccountOption[] = [{ id: 'usr_ai', name: 'Ticket AI', suspended: false }];
  const AFTER: AgentAccountOption[] = [...FIRST, { id: 'usr_new', name: 'Invoice AI', suspended: false }];

  function renderDialog(listAccounts: () => Promise<AgentAccountOption[]>) {
    render(
      <MemoryRouter>
        <AgentBackgroundBindDialog
          open
          onOpenChange={() => undefined}
          agentLabel="Ticket Summarizer"
          names={{ object: 'Ticket', fields: '“AI Summary”', several: false }}
          onBind={async () => undefined}
          listAccounts={listAccounts}
        />
      </MemoryRouter>,
    );
  }

  it('the link opens the users list with the register action requested through the list deep link, in a new tab', async () => {
    renderDialog(async () => FIRST);
    const link = (await screen.findByRole('link', { name: 'Register a new AI service account' })) as HTMLAnchorElement;
    const href = new URL(link.getAttribute('href') ?? '', 'http://x');
    expect(href.pathname).toBe(SETUP_USERS_PATH);
    expect(href.searchParams.get(NAV_RUN_ACTION_PARAM)).toBe('register_service_account');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('coming back to the tab reads the accounts again, keeping the pick, so the new account can be bound', async () => {
    const listAccounts = vi.fn(async () => FIRST);
    renderDialog(listAccounts);
    const dialog = await screen.findByTestId('agent-background-bind-dialog');
    fireEvent.click((await within(dialog).findAllByRole('radio'))[0]);
    expect(listAccounts).toHaveBeenCalledTimes(1);

    listAccounts.mockImplementation(async () => AFTER);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(within(dialog).getAllByRole('radio')).toHaveLength(2));
    expect(listAccounts).toHaveBeenCalledTimes(2);
    const options = within(dialog).getAllByRole('radio');
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(options[1].textContent).toContain('Invoice AI');
  });

  it('a failed read on return leaves the accounts already shown', async () => {
    const listAccounts = vi.fn(async () => FIRST);
    renderDialog(listAccounts);
    const dialog = await screen.findByTestId('agent-background-bind-dialog');
    await within(dialog).findAllByRole('radio');
    listAccounts.mockImplementation(async () => {
      throw new Error('offline');
    });
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(listAccounts).toHaveBeenCalledTimes(2);
    expect(within(dialog).getAllByRole('radio')).toHaveLength(1);
    expect(screen.queryByTestId('agent-background-bind-failed')).toBeNull();
  });
});

describe('#42606 AgentBackgroundPanel — a disabled agent: the strip names the switch that is off', () => {
  function strip(over: Partial<AgentBackgroundPanelProps>) {
    renderPanel(ready(background({ switch: { enabled: true }, notRunningReason: 'agent_disabled' })), over);
    return screen.getByTestId('agent-background-reason-agent_disabled').textContent ?? '';
  }

  it("this page's switch off: that switch first, and the AI employees page if it is not enough", () => {
    const words = strip({ agentSwitch: 'off' });
    expect(words).toMatch(/“Agent switch”, at the top of the Details tab on this page/);
    expect(words).toMatch(/If this tab still says it is disabled.*AI employees page/);
  });

  it("this page's switch on: the AI employees page, and never this page's switch as the fix", () => {
    const words = strip({ agentSwitch: 'on' });
    expect(words).toMatch(/“Agent switch” on this page is on/);
    expect(words).toMatch(/on the AI employees page: switch it back on there/);
    expect(words).not.toMatch(/Details tab/);
  });

  it('the switch not read: both places, and neither said to be off', () => {
    const words = strip({});
    expect(words).toMatch(/two places/);
    expect(words).toMatch(/Details tab on this page/);
    expect(words).toMatch(/AI employees page/);
    expect(words).not.toMatch(/This one is switched off|was switched off/);
  });

  it.each([
    ['off', ['本页「详情」顶部的「启用开关」', '还要到「AI 员工」页重新启用']],
    ['on', ['本页的「启用开关」是打开的', '到「AI 员工」页重新启用']],
    [undefined, ['有两处可以停用它', '本页「详情」顶部的「启用开关」', '「AI 员工」页']],
  ] as const)('zh-CN, this page’s switch %s', (agentSwitch, parts) => {
    const words = strip({ agentSwitch, locale: 'zh-CN' });
    for (const part of parts) expect(words).toContain(part);
    expect(words).not.toContain('清单');
  });

  it('another reason keeps its own words whatever the switch reads', () => {
    renderPanel(ready(background({ switch: { enabled: true }, notRunningReason: 'agent_inactive' })), { agentSwitch: 'off' });
    expect(screen.getByTestId('agent-background-reason-agent_inactive').textContent).not.toMatch(/Agent switch|AI employees/);
  });
});

describe('#43142 AgentBackgroundPanel — the strip when every run will fail', () => {
  const READINGS = ['cannot_read_object', 'cannot_edit_field'] as const;
  const inApp = (state: AgentBackgroundState, over: Partial<AgentBackgroundPanelProps> = {}) =>
    render(
      <MemoryRouter>
        <AgentBackgroundPanel
          agentName="ticket_summarizer"
          agentLabel="Ticket Summarizer"
          writeBack={WRITE_BACK}
          publishedTrigger={TRIGGER}
          draftTrigger={TRIGGER}
          state={state}
          onChanged={vi.fn()}
          onShowRuns={vi.fn()}
          {...over}
        />
      </MemoryRouter>,
    );

  it.each(READINGS)('%s: an amber strip that says so and offers the assign link, with the run lines under it', (reading) => {
    inApp(
      ready(
        background({
          writeBackAccess: reading,
          lastRun: { id: 'r9', startedAt: '2026-12-12T10:41:00.000Z', status: 'failed' },
          runsLast24Hours: 37,
          lastRefusal: { bound: 'rate', at: '2026-12-12T11:02:00.000Z', runId: 'r12', recordId: 'T-7' },
        }),
      ),
      { locale: 'zh-CN' },
    );
    const strip = screen.getByTestId('agent-background-will-fail');
    expect(strip.className).toContain('bg-warning-subtle');
    expect(strip.textContent).toContain('后台运行已开启，但运行会失败');
    expect(strip.textContent).toContain('AI 服务账号「Ticket AI」的权限不够，见下方说明。');
    expect(within(strip).getByRole('link', { name: '去分配权限' }).getAttribute('href')).toBe('/apps/setup/sys_user/record/usr_ai');
    expect(within(strip).getByTestId('agent-background-running-meta').textContent).toMatch(/· 最近 24 小时 37 次$/);
    expect(within(strip).getByTestId('agent-background-refusal')).toBeTruthy();
    // The warning it points at is on the page, and the running strip is not.
    expect(screen.getByTestId(`agent-background-write-back-access-${reading}`)).toBeTruthy();
    expect(screen.queryByTestId('agent-background-running')).toBeNull();
  });

  it.each(READINGS)('%s, read only: the same strip with no next step', (reading) => {
    inApp(ready(background({ writeBackAccess: reading, canChange: false })));
    const strip = screen.getByTestId('agent-background-will-fail');
    expect(strip.textContent).toContain('Background runs are on, but they will fail');
    expect(within(strip).queryByRole('link')).toBeNull();
    expect(within(strip).queryByRole('button')).toBeNull();
  });

  it('ok, no reading, and a reading this console does not know: green, as before', () => {
    const newer = { ...background(), writeBackAccess: 'cannot_see_record' } as unknown as AiAgentBackground;
    for (const data of [background({ writeBackAccess: 'ok' }), background(), newer]) {
      inApp(ready(data));
      expect(screen.getByTestId('agent-background-running').className).toContain('bg-success-subtle');
      expect(screen.queryByTestId('agent-background-will-fail')).toBeNull();
      expect(screen.queryByTestId('agent-background-assign-next')).toBeNull();
      cleanup();
    }
  });

  it('a reason the agent is not running wins over the reading', () => {
    inApp(ready(background({ switch: { enabled: false }, notRunningReason: 'paused', writeBackAccess: 'cannot_read_object' })));
    expect(within(screen.getByTestId('agent-background-reason-paused')).getByTestId('agent-background-resume')).toBeTruthy();
    expect(screen.queryByTestId('agent-background-will-fail')).toBeNull();
    expect(screen.queryByTestId('agent-background-assign-next')).toBeNull();
    // Still true, still said where it was said before.
    expect(screen.getByTestId('agent-background-write-back-access-cannot_read_object')).toBeTruthy();
  });
});

describe('#43142 AgentBackgroundPanel — the object and fields are named by their labels', () => {
  const OBJECT = 'gong_dan_fuwu_gong_dan';
  const TARGET = { object: OBJECT, field: 'ai_zhai_yao' };
  const SERVED = {
    name: OBJECT,
    label: 'Ticket',
    fields: { ai_zhai_yao: { type: 'textarea', label: 'AI Summary' }, ai_fen_lei: { type: 'text', label: 'AI Category' } },
  };
  const ZH = {
    svc: { objects: { [OBJECT]: { label: '工单' } }, fields: { [OBJECT]: { ai_zhai_yao: 'AI 摘要', ai_fen_lei: 'AI 分类' } } },
  };
  const CONDITION = { on: 'update' as const, condition: 'record.ai_zhai_yao == ""' };

  beforeEach(() => {
    labelRead.real = true;
  });
  afterEach(() => {
    labelRead.real = false;
  });

  /** The object read, faked: `answer` is what the metadata door answers for it. */
  function stubObject(answer: () => Promise<Response> | Response) {
    const reads: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = new URL(input instanceof Request ? input.url : String(input), 'http://x');
        expect(url.pathname).toMatch(new RegExp(`/meta/object/${OBJECT}$`));
        reads.push(url);
        return answer();
      }),
    );
    return reads;
  }
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  /** Render the panel for a reader whose bundle is `resources`, once the labels are read. */
  async function labelled(
    data: AiAgentBackground,
    { language = 'zh-CN', resources = ZH, ...over }: { language?: string; resources?: Record<string, unknown> } & Partial<AgentBackgroundPanelProps> = {},
  ) {
    render(
      <I18nProvider
        instance={createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: resources } })}
      >
        <AgentBackgroundPanel
          agentName="ticket_summarizer"
          agentLabel="工单摘要员"
          writeBack={TARGET}
          publishedTrigger={CONDITION}
          draftTrigger={CONDITION}
          state={ready(data)}
          onChanged={vi.fn()}
          listAccounts={async () => []}
          locale={language}
          {...over}
        />
      </I18nProvider>,
    );
    return (await screen.findByTestId('agent-background-panel')).textContent ?? '';
  }

  /** The page's words with the trigger's condition, which stays as written, taken out. */
  const outsideCondition = (text: string) => {
    expect(text).toContain(CONDITION.condition);
    return text.replace(CONDITION.condition, '');
  };

  it('zh-CN: the translation wins over the source label in every text, and no API name shows outside the condition', async () => {
    const reads = stubObject(() => json(SERVED));
    const running = await labelled(background());
    expect(running).toContain('满足条件的「工单」记录修改时，以「Ticket AI」的身份在后台运行，把回答写进「AI 摘要」。');
    expect(running).toContain('写不了「AI 摘要」就记一次失败');
    expect(running).toContain('「工单」修改时');
    expect(running).toContain('「工单」 › 「AI 摘要」');
    expect(running).toContain('只改了「AI 摘要」字段的保存');
    expect(outsideCondition(running)).not.toMatch(/gong_dan|ai_zhai_yao|Ticket(?! AI)|AI Summary/);
    expect(reads.map((u) => u.searchParams.get('preview'))).toEqual(['draft']);

    fireEvent.click(screen.getByTestId('agent-background-change'));
    const dialog = (await screen.findByTestId('agent-background-bind-dialog')).textContent ?? '';
    expect(dialog).toContain('工单摘要员以这个账号的身份读记录、写回「AI 摘要」。');
    expect(dialog).toContain('给它读「工单」、写「AI 摘要」的权限');
    expect(dialog).not.toMatch(/gong_dan|ai_zhai_yao/);
    cleanup();

    const failing = await labelled(background({ writeBackAccess: 'cannot_read_object' }));
    expect(failing).toContain('「Ticket AI」读不了「工单」：后台运行既读不到触发它的记录，也写不了「AI 摘要」');
    expect(outsideCondition(failing)).not.toMatch(/gong_dan|ai_zhai_yao/);
  });

  it('several fields: each is named by its label', async () => {
    stubObject(() => json(SERVED));
    const writeBack = { ...TARGET, fields: ['ai_zhai_yao', 'ai_fen_lei'] };
    const text = await labelled(background({ writeBackAccess: 'cannot_edit_field' }), { writeBack });
    // The reading does not say which field, so the sentence does not blame both.
    expect(text).toContain('能读「工单」，但「AI 摘要」「AI 分类」里至少有一个字段改不了');
    expect(text).toContain('写不了「AI 摘要」「AI 分类」就记一次失败');
    expect(text).toContain('「工单」 › 「AI 摘要」「AI 分类」');
    expect(text).toContain('只改了「AI 摘要」「AI 分类」这些字段的保存');
    expect(outsideCondition(text)).not.toMatch(/gong_dan|ai_zhai_yao|ai_fen_lei/);
    cleanup();
    expect(await labelled(background(), { writeBack, language: 'en', resources: {} })).toContain(
      'When a Ticket record is updated and the condition holds, it runs in the background as “Ticket AI” and writes its answer into “AI Summary”, “AI Category”.',
    );
  });

  it('no translation: the definition’s label; no label, or no answer: the API name, never an empty quote', async () => {
    stubObject(() => json(SERVED));
    expect(await labelled(background(), { resources: {} })).toContain('满足条件的「Ticket」记录修改时');
    cleanup();
    const bare = '满足条件的「gong_dan_fuwu_gong_dan」记录修改时，以「Ticket AI」的身份在后台运行，把回答写进「ai_zhai_yao」。';
    for (const answer of [
      () => json({ name: OBJECT, label: ' ', fields: { ai_zhai_yao: { type: 'text', label: '' } } }),
      () => json({ error: { code: 'NOT_FOUND', message: 'not found' } }, 404),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      stubObject(answer);
      const text = await labelled(background(), { resources: {} });
      expect(text).toContain(bare);
      expect(text).not.toContain('「」');
      cleanup();
    }
  });

  it('while the labels are read, the tab is still loading; an unreadable status does not wait for them', async () => {
    let answer: (res: Response) => void = () => undefined;
    stubObject(() => new Promise<Response>((resolve) => (answer = resolve)));
    const panel = (state: AgentBackgroundState) => (
      <AgentBackgroundPanel agentName="ticket_summarizer" agentLabel="T" writeBack={TARGET} state={state} onChanged={vi.fn()} />
    );
    const { rerender } = render(panel(ready(background())));
    expect(screen.getByTestId('agent-background-loading')).toBeTruthy();
    rerender(panel({ status: 'offline' }));
    expect(screen.getByTestId('agent-background-unreadable')).toBeTruthy();
    rerender(panel(ready(background())));
    await act(async () => answer(json(SERVED)));
    expect((await screen.findByTestId('agent-background-running')).textContent).toContain('When a Ticket record');
  });
});

// #43422 — the host keeps one account and one switch for the agent's NAME (cloud's answer on the card), so with
// two packages holding it, a change on one agent's tab changes the other. The tab says so.
describe('#43422 AgentBackgroundPanel — a name two packages hold', () => {
  const TWO_HOLDERS = [...ONE_HOLDER, { name: 'ticket_summarizer', _packageId: 'app.sales' }];
  const NOTICE = {
    en: 'Another package also has an agent named “ticket_summarizer”. Both use the account and the switch on this tab, so a change here applies to both.',
    'zh-CN': '另一个应用包里也有叫「ticket_summarizer」的 AI 员工。两边共用「后台运行」里的账号和开关，在这里改动，两边都会变。',
  } as const;
  const notice = () => screen.queryByTestId('agent-background-name-shared');
  /** Let the agent list answer, and the panel draw what it says. */
  const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  const STATES: Array<[string, Partial<AiAgentBackground>]> = [
    ['bound, switch on', {}],
    ['bound, switch off', { switch: { enabled: false }, notRunningReason: 'paused' }],
    ['not bound', { account: null, switch: { enabled: false }, notRunningReason: 'no_account' }],
    ['read-only viewer', { canChange: false }],
    ['read-only viewer, not bound', { canChange: false, account: null, switch: { enabled: false }, notRunningReason: 'no_account' }],
  ];

  it.each(STATES.flatMap(([what, over]) => (['en', 'zh-CN'] as const).map((locale) => [what, locale, over] as const)))(
    '%s, %s: says the account and the switch are shared, above both and above the strip that changes them',
    async (_what, locale, over) => {
      agentList.list = async () => TWO_HOLDERS;
      renderPanel(ready(background(over)), { locale });
      const shown = await screen.findByTestId('agent-background-name-shared');
      expect(shown.textContent).toBe(NOTICE[locale]);
      expect(before(shown, screen.getAllByRole('status')[0]!)).toBe(true);
      expect(before(shown, screen.getByTestId(over.account === null ? 'agent-background-unbound' : 'agent-background-account'))).toBe(true);
      expect(before(shown, screen.getByTestId('agent-background-switch'))).toBe(true);
    },
  );

  it('stays when the write lands: the panel re-rendered with the answer still says it', async () => {
    agentList.list = async () => TWO_HOLDERS;
    stubPut(200, ok(background({ switch: { enabled: false }, notRunningReason: 'paused' })));
    const { onChanged } = renderPanel(ready(background()));
    await screen.findByTestId('agent-background-name-shared');
    fireEvent.click(switchEl());
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(notice()).not.toBeNull();
  });

  it.each([
    ['one package holds the name', async () => ONE_HOLDER],
    ['the list has not answered', () => new Promise<never>(() => undefined)],
    ['the list cannot be read', () => Promise.reject(new Error('503'))],
  ] as Array<[string, () => Promise<unknown[]>]>)('says nothing when %s', async (_what, list) => {
    agentList.list = list;
    renderPanel(ready(background()));
    await settled();
    expect(screen.getByTestId('agent-background-account')).toBeTruthy();
    expect(notice()).toBeNull();
  });

  it.each([
    ['not configured', { status: 'not_configured' }],
    ['unreachable', { status: 'offline' }],
    ['refused', { status: 'refused', httpStatus: 403, message: 'Forbidden' }],
  ] as Array<[string, AgentBackgroundState]>)('says nothing where the tab shows no account and no switch: %s', async (_what, state) => {
    agentList.list = async () => TWO_HOLDERS;
    renderPanel(state);
    await settled();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(notice()).toBeNull();
  });

  // #43845 — the bind dialog covers the tab's notice and hides it from a screen reader, so it says it itself.
  describe('the bind dialog', () => {
    const ACCOUNTS: AgentAccountOption[] = [{ id: 'usr_ai', name: 'Ticket AI', permissionSetCount: 1, suspended: false }];
    const inDialog = () => screen.queryByTestId('agent-background-bind-name-shared');

    /** Open the dialog from the unbound tab, and wait for its account list. */
    async function openDialog(locale?: string) {
      renderPanel(ready(background({ account: null, switch: { enabled: false }, notRunningReason: 'no_account' })), {
        listAccounts: async () => ACCOUNTS,
        locale,
      });
      await settled();
      fireEvent.click(screen.getByTestId('agent-background-bind'));
      const dialog = await screen.findByTestId('agent-background-bind-dialog');
      await within(dialog).findAllByRole('radio');
      return dialog;
    }

    /** What a screen reader reads as the dialog's description: each id must name an element. */
    const descriptionOf = (dialog: Element) =>
      (dialog.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)!.textContent);

    const DESCRIPTION = {
      en: /^In the background, Ticket Summarizer reads/,
      'zh-CN': /^后台运行时，Ticket Summarizer/,
    } as const;

    it.each(['en', 'zh-CN'] as const)('%s: says it above the Bind button, and in the dialog’s description', async (locale) => {
      agentList.list = async () => TWO_HOLDERS;
      const dialog = await openDialog(locale);
      const shown = within(dialog).getByTestId('agent-background-bind-name-shared');
      expect(shown.textContent).toBe(NOTICE[locale]);
      expect(before(shown, within(dialog).getByTestId('agent-background-bind-confirm'))).toBe(true);
      expect(descriptionOf(dialog)).toEqual([expect.stringMatching(DESCRIPTION[locale]), NOTICE[locale]]);
    });

    it.each([
      ['one package holds the name', async () => ONE_HOLDER],
      ['the list has not answered', () => new Promise<never>(() => undefined)],
      ['the list cannot be read', () => Promise.reject(new Error('503'))],
    ] as Array<[string, () => Promise<unknown[]>]>)('says nothing when %s, and keeps its own description', async (_what, list) => {
      agentList.list = list;
      const dialog = await openDialog();
      expect(inDialog()).toBeNull();
      expect(descriptionOf(dialog)).toEqual([expect.stringMatching(DESCRIPTION.en)]);
    });

    it('stays, above the refusal, when the bind is refused', async () => {
      agentList.list = async () => TWO_HOLDERS;
      stubPut(422, refusal({ code: 'VALIDATION_ERROR', message: 'suspended', details: { reason: 'account_suspended' } }));
      const dialog = await openDialog();
      fireEvent.click(within(dialog).getAllByRole('radio')[0]!);
      fireEvent.click(within(dialog).getByTestId('agent-background-bind-confirm'));
      const alert = await within(dialog).findByRole('alert');
      expect(inDialog()?.textContent).toBe(NOTICE.en);
      expect(before(inDialog()!, alert)).toBe(true);
      expect(descriptionOf(dialog)).toContain(NOTICE.en);
    });
  });
});

// #44632 — the host refuses a name two packages hold unless the call names one of them.
describe('#44632 the background calls name the package holding the agent', () => {
  const SHARED =
    'The agent "ticket_summarizer" is held by 2 packages in this environment and the caller names no package: package "app.support"; package "app.sales". Nothing picks one of them: address it by its package.';
  /** The two routes, faked as the host answers a name `app.support` and `app.sales` both hold. */
  function stubHost() {
    const calls: Array<{ method: string; package?: string }> = [];
    const runs: Record<string, number> = { 'app.support': 5, 'app.sales': 0 };
    let enabled = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const query = AiAgentRunQuerySchema.parse(Object.fromEntries(new URL(String(input), 'http://x').searchParams));
        calls.push({ method, ...query });
        if (!query.package) {
          return new Response(JSON.stringify(refusal({ code: 'RESOURCE_CONFLICT', httpStatus: 409, message: SHARED })), { status: 409 });
        }
        if (method === 'PUT') enabled = AiAgentBackgroundUpdateRequestSchema.parse(JSON.parse(String(init?.body))).enabled ?? enabled;
        const data = background({
          switch: { enabled },
          runsLast24Hours: runs[query.package],
          ...(enabled ? {} : { notRunningReason: 'paused' as const }),
        });
        return new Response(JSON.stringify(ok(data)), { status: 200 });
      }),
    );
    return calls;
  }

  /** The hook and the panel wired as the agent's page wires them. */
  function Tab({ packageId }: { packageId?: string }) {
    const { state, replace } = useAgentBackground('ticket_summarizer', true, 0, packageId);
    return (
      <AgentBackgroundPanel agentName="ticket_summarizer" agentLabel="T" packageId={packageId} writeBack={WRITE_BACK} state={state} onChanged={replace} />
    );
  }

  it('reads and switches the agent of the package the page shows', async () => {
    const calls = stubHost();
    render(<Tab packageId="app.sales" />);
    await waitFor(() => expect(screen.getByTestId('agent-background-running-meta').textContent).toContain('0 in the last 24 hours'));
    fireEvent.click(switchEl());
    expect(await screen.findByTestId('agent-background-reason-paused')).toBeTruthy();
    expect(calls).toEqual([
      { method: 'GET', package: 'app.sales' },
      { method: 'PUT', package: 'app.sales' },
    ]);
  });

  it('names no package for an agent that none holds, and says why when the host refuses the shared name', async () => {
    const calls = stubHost();
    render(<Tab />);
    await waitFor(() =>
      expect(screen.getByTestId('agent-background-unreadable').textContent).toBe(`The background status could not be read: ${SHARED}`),
    );
    expect(calls).toEqual([{ method: 'GET' }]);
  });

  it('a refused write says so in the host’s words', async () => {
    stubHost();
    renderPanel(ready(background()));
    fireEvent.click(switchEl());
    await waitFor(() => expect(screen.getByTestId('agent-background-write-error').textContent).toBe(SHARED));
  });

  it('never shows one package’s state for the other: the state is dropped, and a late write answer is not installed', async () => {
    stubHost();
    const { result, rerender } = renderHook(({ pkg }) => useAgentBackground('ticket_summarizer', true, 0, pkg), {
      initialProps: { pkg: 'app.support' },
    });
    await waitFor(() => expect(result.current.state).toMatchObject({ status: 'ready', data: { runsLast24Hours: 5 } }));
    const replaceSupport = result.current.replace;
    rerender({ pkg: 'app.sales' });
    expect(result.current.state).toEqual({ status: 'loading' });
    act(() => replaceSupport(background({ runsLast24Hours: 5 })));
    await waitFor(() => expect(result.current.state).toMatchObject({ status: 'ready', data: { runsLast24Hours: 0 } }));
  });
});

describe('#43422 useAgentNameShared', () => {
  const read = async (list: () => Promise<unknown[]>) => {
    agentList.list = list;
    const { result } = renderHook(() => useAgentNameShared('ticket_summarizer'));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBeDefined());
    return result.current;
  };

  it('counts packages: a customization row that no package holds is not a second holder', async () => {
    expect(await read(async () => [...ONE_HOLDER, { name: 'ticket_summarizer', _packageId: 'app.sales' }])).toBe(true);
    expect(await read(async () => [...ONE_HOLDER, { name: 'ticket_summarizer' }])).toBe(false);
    expect(await read(async () => [...ONE_HOLDER, { name: 'ticket_summarizer', _packageId: 'sys_metadata' }])).toBe(false);
    expect(await read(async () => [...ONE_HOLDER, { name: 'other', _packageId: 'app.sales' }])).toBe(false);
    expect(await read(() => Promise.reject(new Error('503')))).toBe(false);
  });

  it('asked by the two panels of one tab, sends one request', async () => {
    agentList.list = null;
    const fetched = vi.fn(async (_input: unknown) =>
      new Response(JSON.stringify([...ONE_HOLDER, { name: 'ticket_summarizer', _packageId: 'app.sales' }]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetched);
    const seen: Array<boolean | undefined> = [];
    function Reader({ at }: { at: number }) {
      seen[at] = useAgentNameShared('ticket_summarizer');
      return null;
    }
    render(<><Reader at={0} /><Reader at={1} /></>);
    await waitFor(() => expect(seen).toEqual([true, true]));
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
