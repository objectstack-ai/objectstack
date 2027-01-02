/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42609 — Studio's flow runs, agent runs, a job's next runs and the
 * time a spent AI allowance frees up name a moment by the clock a `datetime`
 * cell names it by: the display zone's, or the viewer's own when the host
 * declares none.
 *
 * A job's fire times are also moments first. A cron expression is read in the
 * job's own `timezone` (`UTC` when it declares none, as the scheduler reads
 * it) and only then shown in the display zone; read in the browser's zone, the
 * list named moments the job does not run at.
 *
 * The browser-zone blocks run on the forks pool only, driven by
 * `scripts/__tests__/date-only-zone-pins-10183.test.ts`, which explains why a
 * `TZ` written in the normal run does not move the zone.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAiAgentRunErrorSchema, type AiAgentRun } from '@objectstack/spec/api';
import { ORGANIZATION_TIME_ZONE } from '@objectstack/spec/system';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { formatDateTimeCompactParts } from '@object-ui/core';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { t } from '../i18n';
import { AgentRunsPanel } from './AgentRunsPanel';
import { AgentTestPanel, formatAllowanceResetsAt } from './AgentTestPanel';
import { FlowRunsPanel } from './FlowRunsPanel';
import { JobPreview } from './JobPreview';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

const WEST = 'America/Los_Angeles';
const EAST = 'Asia/Shanghai';

/** Monday 13:04 in the west, Tuesday 05:04 in the east. */
const INSTANT = '2026-12-21T21:04:05.000Z';

/** The zone this worker came with, handed back: the next file may share it. */
const SUITE_TZ = process.env.TZ;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (DRIVEN) process.env.TZ = SUITE_TZ;
});

function session(timezone: string | undefined, node: React.ReactNode) {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US', timezone }}>{node}</LocalizationProvider>
    </I18nProvider>
  );
}

function stubRuns(startedAt: string): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs: [{ id: 'run_1', status: 'completed', startedAt, steps: [] }] } }), { status: 200 })),
  );
}

const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');

/** The clock a `datetime` cell shows for {@link INSTANT} right now: `1:04 pm`. */
const cellClock = () => formatDateTimeCompactParts(INSTANT, { locale: 'en-US' })!.time.replace(/\s+/g, ' ');

/** `1:04:05 PM` and `01:04 PM` both read `1:04 pm`. */
const asCellClock = (clock: string) => clock.replace(/^0/, '').replace(/^(\d+:\d+):\d+/, '$1').toLowerCase();

const AGENT_RUN: AiAgentRun = {
  id: 'run_1',
  agentName: 'ticket_summarizer',
  version: 'published',
  definitionVersion: '3',
  object: 'support_ticket',
  recordId: 'T-1',
  field: 'ai_summary',
  startedAt: INSTANT,
  status: 'succeeded',
  dryRun: false,
  writeBack: 'written',
};

const agentRuns = (startedAt = INSTANT) => (
  <AgentRunsPanel variant="full" state={{ status: 'ready', runs: [{ ...AGENT_RUN, startedAt }], loadingMore: false }} />
);

/** A run refused because the week's AI allowance is spent until {@link INSTANT}. */
const SPENT = makeAiAgentRunErrorSchema(['ACME_ALLOWANCE_EXHAUSTED'] as const).parse({
  code: 'ACME_ALLOWANCE_EXHAUSTED',
  message: '本周的 AI 额度已用完。',
  details: { messageEn: 'Spent.', window: 'week', resetsAt: INSTANT },
});

const agentTest = () => (
  <AgentTestPanel
    agentName="ticket_summarizer"
    writeBack={{ object: 'support_ticket', field: 'ai_summary' }}
    runsState={{ status: 'ready', runs: [], loadingMore: false }}
    onRunEnded={() => {}}
  />
);

/** The five fire times of `schedule` at {@link NOW}, as the list shows them. */
const NOW = '2026-12-21T21:30:00.000Z';
function fires(schedule: Record<string, unknown>, timezone: string | undefined): string[] {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(NOW) });
  render(session(timezone, <JobPreview type="job" name="nightly" draft={{ name: 'nightly', handler: 'run', schedule }} />));
  return screen.queryAllByRole('listitem').map((li) => li.querySelector('.font-mono')!.textContent!.replace(/\s+/g, ' '));
}

function displayZoneCases(browser?: string): void {
  const at = (title: string, body: () => void | Promise<void>) =>
    it(title, async () => {
      if (browser) process.env.TZ = browser;
      await body();
    });

  at('a flow run starts at the display zone clock, as the datetime cell reads it', async () => {
    stubRuns(INSTANT);
    render(session(EAST, <FlowRunsPanel flowName="sync" />));
    const face = (await screen.findByText(/2026/)).textContent!.replace(/\s+/g, ' ');
    expect(face).toBe('12/22/2026, 5:04:05 AM');
    expect(asCellClock(face.split(', ')[1])).toBe(cellClock());
  });

  at('a flow run already on screen moves when the served zone arrives', async () => {
    stubRuns(INSTANT);
    const view = render(session(undefined, <FlowRunsPanel flowName="sync" />));
    await screen.findByText(/2026/);
    await act(async () => view.rerender(session('Asia/Kolkata', <FlowRunsPanel flowName="sync" />)));
    expect(text()).toContain('12/22/2026, 2:34:05 AM');
  });

  at('a run time that is not a time is shown as it came', async () => {
    stubRuns('2026, some day');
    render(session(EAST, <FlowRunsPanel flowName="sync" />));
    expect(await screen.findByText('2026, some day')).toBeInTheDocument();
  });

  at('an agent run starts at the same clock, and moves when the served zone arrives', async () => {
    const view = render(session('Asia/Kolkata', agentRuns()));
    expect(text()).toContain('12/22/2026, 2:34:05 AM');
    await act(async () => view.rerender(session(EAST, agentRuns())));
    expect(text()).toContain('12/22/2026, 5:04:05 AM');
    view.rerender(session(EAST, agentRuns('2026, some day')));
    expect(text()).toContain('2026, some day');
  });

  at('a spent allowance frees up at the same clock, and moves when the served zone arrives', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: false, error: SPENT }), { status: 429 })));
    const view = render(session('Asia/Kolkata', agentTest()));
    fireEvent.change(await screen.findByLabelText(/support_ticket/i), { target: { value: 'T-1' } });
    fireEvent.click(screen.getByRole('button', { name: /preview/i }));
    const line = await screen.findByTestId('agent-run-allowance-resets');
    expect(line.textContent!.replace(/\s+/g, ' ')).toContain('12/22/2026, 2:34:05 AM');
    await act(async () => view.rerender(session(EAST, agentTest())));
    expect(line.textContent!.replace(/\s+/g, ' ')).toContain('12/22/2026, 5:04:05 AM');
    // A panel locale tag nothing can read: the display locale answers, in the same zone.
    expect(formatAllowanceResetsAt(INSTANT, 'not a locale', 'en-US').replace(/\s+/g, ' ')).toBe('12/22/2026, 5:04:05 AM');
  });

  at('a one-off job runs at the display zone clock, as the datetime cell reads it', () => {
    const [fire] = fires({ type: 'once', at: INSTANT }, EAST);
    expect(fire).toBe('Tue, Dec 22, 05:04 AM');
    expect(asCellClock(fire.split(', ')[2])).toBe(cellClock());
  });

  at('a cron with no zone is read in UTC, the scheduler default, then shown in the display zone', () => {
    // 09:00 UTC on weekdays; the next is Tuesday the 22nd.
    const [first, , , fourth] = fires({ type: 'cron', expression: '0 9 * * 1-5' }, EAST);
    expect(first).toBe('Tue, Dec 22, 05:00 PM');
    expect(fourth).toBe('Fri, Dec 25, 05:00 PM');
  });

  at('a cron with a zone is read in it, across that zone\'s DST change', () => {
    // 09:00 in Los Angeles is 17:00 UTC in winter and 16:00 UTC from March 14th.
    expect(fires({ type: 'cron', expression: '0 9 13,14 3 *', timezone: WEST }, 'UTC')).toEqual([
      'Sat, Mar 13, 05:00 PM',
      'Sun, Mar 14, 04:00 PM',
    ]);
  });

  at('a cron that follows its organization is read in the display zone, which is the organization\'s, or in UTC with none (objectstack#48097)', () => {
    const schedule = { type: 'cron', expression: '0 9 * * 1-5', timezone: ORGANIZATION_TIME_ZONE };
    expect(fires(schedule, EAST)[0]).toBe('Tue, Dec 22, 09:00 AM');
    cleanup();
    expect(fires(schedule, 'UTC')[0]).toBe('Tue, Dec 22, 09:00 AM');
  });

  at('a cron in a zone that does not exist has no fire time, as the scheduler refuses it', () => {
    expect(fires({ type: 'cron', expression: '0 9 * * *', timezone: 'Middle/Earth' }, EAST)).toEqual([]);
    expect(screen.getByText(t('engine.jobPreview.noFireTime', 'en-US'))).toBeInTheDocument();
  });
}

describe('Studio run times in the display zone (objectstack#42609)', () => {
  displayZoneCases();
});

describe.runIf(DRIVEN).each([
  { browser: WEST, hour: 13, run: '12/21/2026, 1:04:05 PM', job: 'Mon, Dec 21, 01:04 PM' },
  { browser: EAST, hour: 5, run: '12/22/2026, 5:04:05 AM', job: 'Tue, Dec 22, 05:04 AM' },
])('Studio run times in the display zone, browser in $browser (objectstack#42609)', ({ browser, hour, run, job }) => {
  it('rig: the zone really moved', () => {
    process.env.TZ = browser;
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser);
    expect(new Date(INSTANT).getHours()).toBe(hour);
  });

  displayZoneCases(browser);

  it('with no zone declared, both name the moment by the browser clock, as the cell does', async () => {
    process.env.TZ = browser;
    stubRuns(INSTANT);
    render(session(undefined, <FlowRunsPanel flowName="sync" />));
    expect(await screen.findByText(/2026/)).toHaveTextContent(run);
    cleanup();
    const [fire] = fires({ type: 'once', at: INSTANT }, undefined);
    expect(fire).toBe(job);
    expect(asCellClock(fire.split(', ')[2])).toBe(cellClock());
  });
});
