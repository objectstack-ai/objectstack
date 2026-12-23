// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40905 — the test-run panel against a fake run endpoint. Every fake body is
 * parsed by the contract's own schema first (`@objectstack/spec/api`
 * `ai-agent-run.zod.ts`), so a fixture the producer could never send fails
 * here rather than passing a panel that reads a made-up shape.
 *
 * States pinned: a write that lands (frame 1), a draft run forced to preview
 * (frame 2), a write refused after the model ran and a run refused before it
 * (frame 3), no AI service (frame 4), no write-back field (ruling F6), and the
 * labels the write-back object and fields are named by (#43295), and the
 * record picker's columns (#43429).
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import {
  ApiErrorSchema,
  AiAgentRunErrorSchema,
  AiAgentRunRefusalReasonSchema,
  AiAgentRunRequestSchema,
  AiAgentRunResponseSchema,
  AiAgentWebSearchAvailabilitySchema,
  AiAgentWebSearchUnavailableCauseSchema,
  makeAiAgentRunErrorSchema,
  type AiAgentRun,
} from '@objectstack/spec/api';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { AdapterCtx } from '@object-ui/react';
import {
  AgentTestPanel,
  allowanceSpentUntil,
  buildRunRequest,
  formatAllowanceResetsAt,
  refusalReasonText,
  webSearchCauseText,
} from './AgentTestPanel';
import type { AgentRunsState } from './agent-run-api';
import type * as WriteBackLabelsModule from './write-back-labels';

// The label read is settled, and found no label, for every suite but #43295's: those suites pin the panel's
// states, each on its first render. #43295 turns the real read on.
const labelRead = vi.hoisted(() => ({ real: false }));
vi.mock('./write-back-labels.js', async (importOriginal) => {
  const actual = await importOriginal<typeof WriteBackLabelsModule>();
  return {
    ...actual,
    useWriteBackLabels: (writeBack: Parameters<typeof actual.useWriteBackLabels>[0]): WriteBackLabelsModule.WriteBackLabels =>
      labelRead.real
        ? actual.useWriteBackLabels(writeBack)
        : {
            loading: false,
            object: writeBack?.object ?? '',
            fields: (writeBack?.fields ?? [writeBack?.field ?? '']).filter(Boolean),
            fieldLabel: (_object, field) => field,
          },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WRITE_BACK = { object: 'support_ticket', field: 'ai_summary' };
const READY: AgentRunsState = { status: 'ready', runs: [], loadingMore: false };

const baseRun = (over: Partial<AiAgentRun> = {}): AiAgentRun => ({
  id: 'run_8f2a',
  agentName: 'ticket_summarizer',
  version: 'published',
  definitionVersion: '3',
  object: 'support_ticket',
  recordId: 'T-1024',
  field: 'ai_summary',
  startedBy: { id: 'usr_1', name: 'Elon' },
  startedAt: '2026-12-12T10:41:00.000Z',
  endedAt: '2026-12-12T10:41:04.200Z',
  durationMs: 4200,
  status: 'succeeded',
  dryRun: false,
  writeBack: 'written',
  ...over,
});

/** The open edition's answer to the web-search read: the `/ai/**` door serves no such route. */
const WEB_SEARCH_NOT_SERVED = { status: 404, body: { success: false, error: { code: 'ROUTE_NOT_FOUND', message: 'Route Not Found' } } };

/**
 * A fake `POST .../run`: answers `status` with `body`, and records each request.
 * The panel's `GET .../web-search` read is answered by `webSearch` instead and
 * is not recorded in the returned list.
 */
function fakeRunEndpoint(status: number, body: unknown, webSearch: { status: number; body: unknown } = WEB_SEARCH_NOT_SERVED) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (/\/web-search$/.test(String(input))) {
        return new Response(JSON.stringify(webSearch.body), { status: webSearch.status, headers: { 'Content-Type': 'application/json' } });
      }
      calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }),
  );
  return calls;
}

function ok(data: unknown) {
  return { success: true, data: AiAgentRunResponseSchema.parse(data) };
}

function fail(error: unknown) {
  return { success: false, error: AiAgentRunErrorSchema.parse(error) };
}

function renderPanel(props: Partial<React.ComponentProps<typeof AgentTestPanel>> = {}) {
  const onRunEnded = vi.fn();
  render(
    <AgentTestPanel
      agentName="ticket_summarizer"
      writeBack={WRITE_BACK}
      runsState={READY}
      onRunEnded={onRunEnded}
      {...props}
    />,
  );
  return { onRunEnded };
}

// The panel reads web-search availability when it opens: a test that fakes no route meets the open edition's answer.
beforeEach(() => {
  fakeRunEndpoint(WEB_SEARCH_NOT_SERVED.status, WEB_SEARCH_NOT_SERVED.body);
});

const runButton = () => screen.getByTestId('agent-test-run') as HTMLButtonElement;
const typeRecord = (id: string) => fireEvent.change(screen.getByLabelText(/record of support_ticket/i), { target: { value: id } });

describe('#40905 AgentTestPanel — the request it sends', () => {
  it('sends dryRun always, and the draft arm only as a preview, each a body the contract accepts', () => {
    const bodies = [
      buildRunRequest('published', 'T-1', true),
      buildRunRequest('published', 'T-1', false),
      buildRunRequest('draft', 'T-1', false),
    ];
    expect(bodies).toEqual([
      { recordId: 'T-1', dryRun: true, version: 'published' },
      { recordId: 'T-1', dryRun: false, version: 'published' },
      { recordId: 'T-1', dryRun: true, version: 'draft' },
    ]);
    for (const b of bodies) expect(AiAgentRunRequestSchema.safeParse(b).success).toBe(true);
  });

  it('opens on preview only, and names a write before the button says so', () => {
    renderPanel();
    expect(runButton().textContent).toMatch(/preview run/i);
    expect(screen.queryByTestId('agent-test-write-warning')).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByTestId('agent-test-write-warning').textContent).toContain('ai_summary');
    expect(runButton().textContent).toMatch(/run and write/i);
  });

  it('keeps the run button off until a record is given', () => {
    renderPanel();
    expect(runButton().disabled).toBe(true);
    typeRecord('T-1024');
    expect(runButton().disabled).toBe(false);
  });
});

describe("#42611 AgentTestPanel — the run names the agent's package", () => {
  const SUCCEEDED = ok({ run: baseRun(), reply: 'Done.' });

  it('sends `?package=` when the page names the package holding the agent', async () => {
    const calls = fakeRunEndpoint(200, SUCCEEDED);
    renderPanel({ packageId: 'com.acme.alpha' });
    typeRecord('T-1');
    fireEvent.click(runButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    const url = new URL(calls[0].url, 'http://x');
    expect(url.pathname).toMatch(/\/ai\/agents\/ticket_summarizer\/run$/);
    expect(Object.fromEntries(url.searchParams)).toEqual({ package: 'com.acme.alpha' });
  });

  it('sends no query for an agent no package holds (CONTROL)', async () => {
    const calls = fakeRunEndpoint(200, SUCCEEDED);
    renderPanel();
    typeRecord('T-1');
    fireEvent.click(runButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(new URL(calls[0].url, 'http://x').search).toBe('');
  });
});

describe('#40905 AgentTestPanel — success (frame 1)', () => {
  it('runs the published version with the write on, and shows where the reply went and the reply', async () => {
    const reply = 'The printer cannot join the new Wi-Fi.\nCategory: hardware / network.';
    const calls = fakeRunEndpoint(200, ok({ run: baseRun(), reply }));
    const { onRunEnded } = renderPanel();
    typeRecord('T-1024');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());

    const box = await screen.findByTestId('agent-run-written');
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].url).toMatch(/\/api\/v1\/ai\/agents\/ticket_summarizer\/run$/);
    expect(calls[0].body).toEqual({ recordId: 'T-1024', dryRun: false, version: 'published' });
    expect(box.textContent).toContain('Run complete');
    expect(box.textContent).toContain('T-1024');
    expect(box.textContent).toContain('ai_summary');
    expect(box.textContent).toContain('Published v3');
    expect(box.textContent).toContain('run_8f2a');
    expect(screen.getByTestId('agent-run-reply').textContent).toBe(reply);
    expect(onRunEnded).toHaveBeenCalledTimes(1);
  });
});

describe('#41535 AgentTestPanel — several write-back fields', () => {
  const SEVERAL = { object: 'support_ticket', field: 'ai_summary', fields: ['ai_summary', 'priority', 'score', 'urgent'] };
  const FIELDS = ['ai_summary', 'priority', 'score', 'urgent'];
  const VALUES = { ai_summary: 'Printer offline.', priority: 'high', score: 7, urgent: true };

  it('names every field in the write warning', () => {
    renderPanel({ writeBack: SEVERAL });
    fireEvent.click(screen.getByRole('switch'));
    const warning = screen.getByTestId('agent-test-write-warning').textContent ?? '';
    for (const f of FIELDS) expect(warning).toContain(`“${f}”`);
    expect(warning).toMatch(/fields of this record/);
  });

  it('a run that wrote: every field it wrote, and each value in place of the reply', async () => {
    fakeRunEndpoint(200, ok({ run: baseRun({ fields: FIELDS }), reply: 'Prose the model also said.', values: VALUES }));
    renderPanel({ writeBack: SEVERAL });
    typeRecord('T-1024');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-written');
    expect(box.textContent).toContain('Written to record T-1024 › “ai_summary”, “priority”, “score”, “urgent”');
    expect(screen.getByTestId('agent-run-values').textContent).toMatch(/^Values written/);
    expect(screen.getByTestId('agent-run-value-ai_summary').textContent).toBe('Printer offline.');
    expect(screen.getByTestId('agent-run-value-priority').textContent).toBe('high');
    expect(screen.getByTestId('agent-run-value-score').textContent).toBe('7');
    expect(screen.getByTestId('agent-run-value-urgent').textContent).toBe('Yes');
    expect(screen.queryByTestId('agent-run-reply')).toBeNull();
  });

  it('a preview: the values it would write, in the definition\'s order', async () => {
    fakeRunEndpoint(200, ok({ run: baseRun({ fields: FIELDS, dryRun: true, writeBack: 'preview' }), values: { urgent: false, ai_summary: 'x' } }));
    renderPanel({ writeBack: SEVERAL });
    typeRecord('T-1024');
    fireEvent.click(runButton());
    const values = await screen.findByTestId('agent-run-values');
    expect(values.textContent).toMatch(/^Values it would write/);
    expect([...values.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['ai_summary', 'urgent']);
    expect(screen.getByTestId('agent-run-value-urgent').textContent).toBe('No');
  });

  it('a write refused: none of the fields was written', async () => {
    fakeRunEndpoint(200, ok({ run: baseRun({ fields: FIELDS, status: 'failed', writeBack: 'refused', error: { code: 'VALIDATION_ERROR', message: 'A value was refused.' } }), values: VALUES }));
    renderPanel({ writeBack: SEVERAL });
    typeRecord('T-1024');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-failed');
    expect(box.textContent).toContain('the “ai_summary”, “priority”, “score”, “urgent” fields of this record were not written');
  });

  it('a run record from a producer that does not stamp fields reads the panel\'s own', async () => {
    fakeRunEndpoint(200, ok({ run: baseRun(), values: VALUES }));
    renderPanel({ writeBack: SEVERAL });
    typeRecord('T-1024');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());
    expect((await screen.findByTestId('agent-run-written')).textContent).toContain('“urgent”');
  });
});

describe('#40905 AgentTestPanel — a draft is preview only (frame 2)', () => {
  it('locks the switch on, says the saved draft runs, and sends the draft arm', async () => {
    const calls = fakeRunEndpoint(
      200,
      ok({
        run: baseRun({ id: 'run_77c1', version: 'draft', definitionVersion: undefined, dryRun: true, writeBack: 'preview' }),
        reply: 'Invoice header shows the old company name.',
      }),
    );
    renderPanel({ draftPending: true });
    fireEvent.click(screen.getByRole('switch')); // write on for the published version…
    fireEvent.click(screen.getByRole('button', { name: /draft/i })); // …then the draft forces preview

    const sw = screen.getByRole('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect((sw as HTMLButtonElement).disabled).toBe(true);
    // #41985: a pending draft is the AI assistant's (a person's Save publishes at once), and no Save-draft button is named.
    const hint = screen.getByTestId('agent-test-draft-hint').textContent ?? '';
    expect(hint).toMatch(/AI assistant saved/i);
    expect(hint).toMatch(/preview only/i);
    expect(hint).not.toMatch(/save the draft/i);
    expect(screen.queryByTestId('agent-test-write-warning')).toBeNull();

    typeRecord('T-1019');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-preview');
    expect(calls[0].body).toEqual({ recordId: 'T-1019', dryRun: true, version: 'draft' });
    expect(box.textContent).toContain('Draft · nothing was written');
    expect(box.textContent).toMatch(/run history too/i);
  });
});

describe('#41985 AgentTestPanel — the draft is offered only while one is pending', () => {
  const previewOk = () =>
    ok({ run: baseRun({ dryRun: true, writeBack: 'preview' }), reply: 'Summary.' });

  it('no draft pending: no version choice, and the run asks for the published version', async () => {
    const calls = fakeRunEndpoint(200, previewOk());
    renderPanel();
    expect(screen.queryByTestId('agent-test-version')).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('button', { name: /draft/i })).toBeNull();
    expect(screen.queryByText('Which version to run')).toBeNull();
    typeRecord('T-1024');
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-preview');
    expect(calls[0].body).toEqual({ recordId: 'T-1024', dryRun: true, version: 'published' });
  });

  it('control: a draft pending shows the choice, opening on the published version', () => {
    renderPanel({ draftPending: true });
    const group = screen.getByRole('group');
    expect(group.textContent).toContain('Published version');
    expect(group.textContent).toContain('Draft (unpublished changes)');
    expect(screen.getByRole('button', { name: /published version/i }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('agent-test-draft-hint')).toBeNull();
  });

  it('a draft picked, then published or discarded elsewhere: the choice goes and the run asks for the published version', async () => {
    const calls = fakeRunEndpoint(200, previewOk());
    const onRunEnded = vi.fn();
    const props = { agentName: 'ticket_summarizer', writeBack: WRITE_BACK, runsState: READY, onRunEnded };
    const { rerender } = render(<AgentTestPanel {...props} draftPending />);
    fireEvent.click(screen.getByRole('button', { name: /draft/i }));
    expect(screen.getByTestId('agent-test-draft-hint')).toBeTruthy();
    rerender(<AgentTestPanel {...props} draftPending={false} />);
    expect(screen.queryByTestId('agent-test-version')).toBeNull();
    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(false);
    typeRecord('T-1024');
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-preview');
    expect(calls[0].body).toEqual({ recordId: 'T-1024', dryRun: true, version: 'published' });
  });

  it('in Chinese: the hint names the AI assistant\'s draft and no 保存草稿 button', async () => {
    // The studio namespace fetches its zh catalogue on demand; a Chinese Studio session has it loaded.
    await loadStudioCatalogue('zh');
    renderPanel({ draftPending: true, locale: 'zh-CN' });
    fireEvent.click(screen.getByRole('button', { name: /草稿/ }));
    const hint = screen.getByTestId('agent-test-draft-hint').textContent ?? '';
    expect(hint).toContain('AI 助手');
    expect(hint).toContain('只预览');
    expect(hint).not.toContain('保存草稿');
  });
});

describe('#40905 AgentTestPanel — refused (frame 3)', () => {
  it('a write refused after the model ran: the run failed, the record is unchanged, the model was billed', async () => {
    fakeRunEndpoint(
      200,
      ok({
        run: baseRun({
          id: 'run_5d0e',
          status: 'failed',
          writeBack: 'refused',
          error: { code: 'PERMISSION_DENIED', message: 'You may not edit the field ai_summary of this record.' },
        }),
        reply: 'Refund lands in 3 to 5 days.',
      }),
    );
    renderPanel();
    typeRecord('T-0998');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-failed');
    expect(box.textContent).toContain('Run failed: write refused');
    expect(box.textContent).toMatch(/record is unchanged/i);
    expect(screen.getByTestId('agent-run-error-message').textContent).toMatch(/may not edit/);
    expect(box.textContent).toMatch(/counts toward usage/);
  });

  it('a run refused before the model call: named reason in words, no cost', async () => {
    fakeRunEndpoint(
      409,
      fail({ code: 'RESOURCE_CONFLICT', message: 'Agent is disabled', details: { reason: 'agent_disabled' } }),
    );
    const { onRunEnded } = renderPanel();
    typeRecord('T-0990');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-refused');
    expect(box.textContent).toContain('Not run: this agent is switched off');
    expect(box.textContent).toMatch(/model was not called/i);
    expect(onRunEnded).toHaveBeenCalledTimes(1);
  });

  it('lists the skills a draft names that do not resolve', async () => {
    fakeRunEndpoint(
      422,
      fail({
        code: 'VALIDATION_ERROR',
        message: 'Draft names unresolved skills',
        details: { reason: 'draft_skill_unresolved', skills: ['ticket_reader_v2'] },
      }),
    );
    renderPanel({ draftPending: true });
    fireEvent.click(screen.getByRole('button', { name: /draft/i }));
    typeRecord('T-1');
    fireEvent.click(runButton());
    expect((await screen.findByTestId('agent-run-refused')).textContent).toMatch(/skills that cannot be found/);
    expect(screen.getByTestId('agent-run-refused-list').textContent).toContain('ticket_reader_v2');
  });

  it('a refusal the contract does not name shows the producer sentence', async () => {
    fakeRunEndpoint(400, fail({ code: 'VALIDATION_ERROR', message: 'recordId must not be blank' }));
    renderPanel();
    typeRecord('T-1');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-refused');
    expect(box.textContent).toContain('the request was refused');
    expect(box.textContent).toContain('recordId must not be blank');
  });

  it('an agent whose run version has no write-back field: the panel names it in its own words (F6, 409)', async () => {
    fakeRunEndpoint(
      409,
      fail({
        code: 'RESOURCE_CONFLICT',
        message: 'This agent declares no writeBack, so it cannot run.',
        details: { reason: 'agent_has_no_write_back' },
      }),
    );
    renderPanel();
    typeRecord('T-1');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-refused');
    expect(box.textContent).toContain('Not run: the version being run has no write-back field');
    expect(box.textContent).toMatch(/Save the write-back field/);
    // A named reason: the producer's sentence is not shown in its place.
    expect(box.textContent).not.toContain('This agent declares no writeBack');
  });

  it('#41499 an agent set to search the web where this environment cannot give the run a search: named in words, with the way out', async () => {
    fakeRunEndpoint(
      409,
      fail({
        code: 'RESOURCE_CONFLICT',
        message: 'This agent is set to search the web, and web search is off in this environment (Setup › AI agents), so the run was refused.',
        details: { reason: 'web_search_unavailable' },
      }),
    );
    const { onRunEnded } = renderPanel();
    typeRecord('T-1');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-refused');
    expect(box.textContent).toContain('Not run: this agent is set to search the web, and this environment cannot give the run a web search');
    expect(box.textContent).not.toContain('the request was refused');
    expect(box.textContent).toMatch(/Setup › AI agents/);
    expect(box.textContent).toMatch(/model was not called/i);
    expect(onRunEnded).toHaveBeenCalledTimes(1);
  });

  it('a reason the spec enum does not list is not called "Not run": outcome unknown, with the producer sentence', async () => {
    // A newer producer can send a reason before the enum names it. The
    // run-route schema refuses that body, so it is parsed as the generic
    // ApiError envelope, and the panel cannot say the model was not called.
    const error = {
      code: 'RESOURCE_CONFLICT',
      message: 'This agent is busy with another run.',
      details: { reason: 'agent_busy_invented' },
    };
    expect(AiAgentRunErrorSchema.safeParse(error).success).toBe(false);
    fakeRunEndpoint(409, { success: false, error: ApiErrorSchema.parse(error) });
    renderPanel();
    typeRecord('T-1');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-unknown');
    expect(box.textContent).toContain('Outcome unknown');
    expect(box.textContent).not.toMatch(/model was not called/i);
    expect(screen.getByTestId('agent-run-unknown-message').textContent).toBe('This agent is busy with another run.');
    expect(screen.queryByTestId('agent-run-refused')).toBeNull();
  });
});

describe('every refusal reason the run contract names has words of its own', () => {
  // A reason the contract names is a named refusal (`isNamedRefusal`), so the
  // producer's sentence is not shown in its place: a reason with no case of its
  // own would read only "the request was refused", with no why at all.
  for (const locale of ['en', 'zh-CN']) {
    it(`in ${locale}`, async () => {
      await loadStudioCatalogue('zh');
      const other = refusalReasonText(409, null, WRITE_BACK.object, locale);
      for (const reason of AiAgentRunRefusalReasonSchema.options) {
        const error = AiAgentRunErrorSchema.parse({ code: 'RESOURCE_CONFLICT', message: 'refused', details: { reason } });
        const text = refusalReasonText(409, error, WRITE_BACK.object, locale);
        expect(text, reason).not.toBe(other);
        expect(text, reason).not.toMatch(/^engine\.agentRun\./);
      }
    });
  }
});

describe('#40905 AgentTestPanel — outcome unknown (an answer the contract does not describe)', () => {
  /** A fake endpoint that answers a raw body (or none): what a gateway in front of the service sends. */
  function rawEndpoint(status: number, body: string) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
  }

  const runWrite = async (props: Partial<React.ComponentProps<typeof AgentTestPanel>> = {}) => {
    const rendered = renderPanel(props);
    typeRecord('T-1');
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());
    return { ...rendered, box: await screen.findByTestId('agent-run-unknown') };
  };

  it('a 504 with no body on a write run: never "Not run" nor "no usage"; sends the administrator to Runs', async () => {
    rawEndpoint(504, '');
    const onShowRuns = vi.fn();
    const { box, onRunEnded } = await runWrite({ onShowRuns });
    expect(box.textContent).toContain('Outcome unknown: check Runs before running again');
    expect(box.textContent).toContain('504');
    expect(box.textContent).not.toMatch(/Not run/);
    expect(box.textContent).not.toMatch(/model was not called/i);
    expect(screen.queryByTestId('agent-run-refused')).toBeNull();
    // The request reached a server, so the run lists refresh.
    expect(onRunEnded).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /open runs/i }));
    expect(onShowRuns).toHaveBeenCalledTimes(1);
  });

  it('a TIMEOUT code (outside the contract set) is outcome unknown, with the gateway sentence', async () => {
    const error = { code: 'TIMEOUT', message: 'Upstream request timed out' };
    // The gateway's code is outside the run routes' set: the contract refuses the body.
    expect(AiAgentRunErrorSchema.safeParse(error).success).toBe(false);
    rawEndpoint(504, JSON.stringify({ success: false, error: ApiErrorSchema.parse(error) }));
    const { box } = await runWrite();
    expect(box.textContent).toContain('Outcome unknown');
    expect(box.textContent).not.toMatch(/model was not called/i);
    expect(screen.getByTestId('agent-run-unknown-message').textContent).toBe('Upstream request timed out');
  });

  it('a contract code that is not a refusal (INTERNAL_ERROR) is outcome unknown too', async () => {
    fakeRunEndpoint(500, fail({ code: 'INTERNAL_ERROR', message: 'Run crashed' }));
    const { box } = await runWrite();
    expect(box.textContent).toContain('Outcome unknown');
    expect(box.textContent).not.toMatch(/model was not called/i);
  });

  it('a 200 whose run the contract does not describe (no field) is outcome unknown, never "undefined"', async () => {
    const { field: _field, ...noField } = baseRun();
    expect(AiAgentRunResponseSchema.safeParse({ run: noField }).success).toBe(false);
    rawEndpoint(200, JSON.stringify({ success: true, data: { run: noField } }));
    const { box } = await runWrite();
    expect(box.textContent).toContain('Outcome unknown');
    expect(screen.queryByTestId('agent-run-written')).toBeNull();
    expect(document.body.textContent).not.toContain('undefined');
  });

  it('offers no Runs button when the page gives no way to switch', async () => {
    rawEndpoint(504, '');
    await runWrite();
    expect(screen.queryByRole('button', { name: /open runs/i })).toBeNull();
  });
});

describe('#40905 AgentTestPanel — no AI service (frame 4)', () => {
  it('greys the button and explains, from the probe, before anyone presses it', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderPanel({ runsState: { status: 'not_configured' } });
    typeRecord('T-1024');
    expect(runButton().disabled).toBe(true);
    expect(screen.getByTestId('agent-run-not-configured').textContent).toMatch(/no AI service/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    [501, fail({ code: 'NOT_IMPLEMENTED', message: 'AI service is not configured' })],
    [404, fail({ code: 'ROUTE_NOT_FOUND', message: 'Route Not Found' })],
  ])('reads a %i from the run itself the same way', async (status, body) => {
    fakeRunEndpoint(status, body);
    renderPanel();
    typeRecord('T-1024');
    fireEvent.click(runButton());
    expect(await screen.findByTestId('agent-run-not-configured')).toBeTruthy();
    expect(screen.queryByTestId('agent-run-refused')).toBeNull();
  });
});

describe('#40905 AgentTestPanel — no write-back field (ruling F6)', () => {
  it('asks for a write-back field and offers no run, preview included', () => {
    renderPanel({ writeBack: undefined });
    expect(screen.getByTestId('agent-test-no-write-back').textContent).toMatch(/set a write-back field first/i);
    expect(screen.queryByTestId('agent-test-run')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });
});

describe('#41765 AgentTestPanel — the week\'s AI allowance is spent (a host\'s allowance refusal)', () => {
  // A host's own ledger code: the panel cannot list it, it reads the details.
  const HostRunError = makeAiAgentRunErrorSchema(['ACME_ALLOWANCE_EXHAUSTED'] as const);
  // A paid plan's refusal (topUp: true) unless the flags are overridden.
  const spentWeek = (resetsAt: string, flags: { upgrade?: boolean; topUp?: boolean } = { upgrade: false, topUp: true }) => HostRunError.parse({
    code: 'ACME_ALLOWANCE_EXHAUSTED',
    message: '本周的 AI 额度已用完，将于 2026-12-21 重置；如需立即继续可购买额度包。',
    category: 'rate_limit',
    details: {
      messageEn: 'Your AI allowance for this week is used up. It resets on 2026-12-21, or buy a credit pack to continue now.',
      ...flags,
      resetsTonight: false,
      resetsAt,
    },
  });
  // Developer Edition's refusal: neither a credit pack nor an upgrade, waiting is the only exit.
  const waitOnly = (resetsAt: string) => spentWeek(resetsAt, {});
  const inTwoDays = () => new Date(Date.now() + 2 * 24 * 3600 * 1000).toISOString();

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is "Not run" with the host\'s English sentence and the reset date, at no cost; with topUp, Run stays available', async () => {
    const resetsAt = inTwoDays();
    fakeRunEndpoint(429, { success: false, error: spentWeek(resetsAt) });
    const { onRunEnded } = renderPanel();
    typeRecord('T-0990');
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-allowance-refused');
    expect(box.textContent).toContain('Not run: Your AI allowance for this week is used up.');
    expect(box.textContent).not.toContain('本周');
    expect(screen.getByTestId('agent-run-allowance-resets').textContent).toBe(
      `Your AI allowance frees up by itself from ${formatAllowanceResetsAt(resetsAt, undefined, 'en')}.`,
    );
    expect(box.textContent).toMatch(/model was not called/i);
    expect(screen.queryByTestId('agent-run-unknown')).toBeNull();
    expect(onRunEnded).toHaveBeenCalledTimes(1);
    // A credit pack can free the week now: a retry is refused before the model at no cost, so it is offered.
    await waitFor(() => expect(screen.queryByText(/running/i)).toBeNull());
    expect(runButton().disabled).toBe(false);
  });

  it('with upgrade only (no topUp), Run stays available too', async () => {
    fakeRunEndpoint(429, { success: false, error: spentWeek(inTwoDays(), { upgrade: true }) });
    renderPanel();
    typeRecord('T-0990');
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-allowance-refused');
    await waitFor(() => expect(screen.queryByText(/running/i)).toBeNull());
    expect(runButton().disabled).toBe(false);
  });

  it('with neither topUp nor upgrade, Run stays off until resetsAt, and the timer turns it back on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const resetsAt = new Date(Date.now() + 60_000).toISOString();
    fakeRunEndpoint(429, { success: false, error: waitOnly(resetsAt) });
    renderPanel();
    typeRecord('T-0990');
    fireEvent.click(runButton());
    expect((await screen.findByTestId('agent-run-allowance-resets')).textContent).toBe(
      `Your AI allowance frees up by itself from ${formatAllowanceResetsAt(resetsAt, undefined, 'en')}.`,
    );
    await waitFor(() => expect(screen.queryByText(/running/i)).toBeNull());
    expect(runButton().disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(runButton().disabled).toBe(true);
    await act(async () => { vi.advanceTimersByTime(31_000); });
    expect(runButton().disabled).toBe(false);
  });

  it('shows the host\'s own sentence (message) and the reset line in Chinese in a Chinese UI', async () => {
    // The studio namespace fetches its zh catalogue on demand; a Chinese Studio session has it loaded.
    await loadStudioCatalogue('zh');
    const resetsAt = inTwoDays();
    fakeRunEndpoint(429, { success: false, error: spentWeek(resetsAt) });
    renderPanel({ locale: 'zh-CN' });
    fireEvent.change(screen.getByLabelText(/support_ticket/i), { target: { value: 'T-0990' } });
    fireEvent.click(runButton());
    const box = await screen.findByTestId('agent-run-allowance-refused');
    expect(box.textContent).toContain('没有运行：本周的 AI 额度已用完');
    expect(box.textContent).not.toContain('Your AI allowance');
    expect(screen.getByTestId('agent-run-allowance-resets').textContent).toBe(
      `AI 额度将于 ${formatAllowanceResetsAt(resetsAt, 'zh-CN', 'en')} 起自动恢复。`,
    );
  });

  it('offers a run again once resetsAt has passed', async () => {
    fakeRunEndpoint(429, { success: false, error: waitOnly(new Date(Date.now() - 1000).toISOString()) });
    renderPanel();
    typeRecord('T-0990');
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-allowance-refused');
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it('keeps the button off until resetsAt only when waiting is the only exit', () => {
    const now = Date.parse('2026-12-18T10:00:00.000Z');
    const at = '2026-12-21T09:30:00.000Z';
    expect(allowanceSpentUntil(waitOnly(at), now)).toBe(Date.parse(at));
    expect(allowanceSpentUntil(waitOnly(at), Date.parse('2026-12-22T00:00:00.000Z'))).toBeNull();
    expect(allowanceSpentUntil(spentWeek(at), now)).toBeNull();
    expect(allowanceSpentUntil(spentWeek(at, { upgrade: true }), now)).toBeNull();
    expect(allowanceSpentUntil(fail({ code: 'RESOURCE_CONFLICT', message: 'x', details: { reason: 'agent_disabled' } }).error, now)).toBeNull();
  });

  it('a 429 that is not the allowance refusal is outcome unknown: a standard code, or a host code without the details', async () => {
    const details = spentWeek(inTwoDays()).details;
    for (const error of [
      { code: 'RATE_LIMIT_EXCEEDED', message: 'Slow down', details },
      { code: 'ACME_ALLOWANCE_EXHAUSTED', message: 'Spent', details: { note: 'spent' } },
    ]) {
      cleanup();
      fakeRunEndpoint(429, { success: false, error });
      renderPanel();
      typeRecord('T-0990');
      fireEvent.click(runButton());
      expect((await screen.findByTestId('agent-run-unknown')).textContent, error.code).toContain('Outcome unknown');
      expect(screen.queryByTestId('agent-run-allowance-refused')).toBeNull();
    }
  });
});

describe('#40905 AgentTestPanel — offline', () => {
  it('says the server could not be reached, and does not refresh the lists', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    const { onRunEnded } = renderPanel();
    typeRecord('T-1');
    fireEvent.click(runButton());
    expect(await screen.findByTestId('agent-run-offline')).toBeTruthy();
    await waitFor(() => expect(runButton().disabled).toBe(false));
    expect(onRunEnded).not.toHaveBeenCalled();
  });
});

describe('#42089 AgentTestPanel — web search, said before the run (ruling A)', () => {
  /** A web-search answer the contract describes, parsed by its own schema first. */
  const availability = (data: unknown) => ({ status: 200, body: { success: true, data: AiAgentWebSearchAvailabilitySchema.parse(data) } });
  const unavailable = (cause: string, asks = true) =>
    availability({ asks, available: false, cause, message: 'Web search is off in this environment, so the run was refused.' });
  const runOk = ok({ run: baseRun({ dryRun: true, writeBack: 'preview' }) });

  const EN: Record<string, RegExp> = {
    setting_off: /Turn on the Allow web search switch in Setup › AI agents/,
    setting_unreadable: /could not be read just now\. Try again/,
    provider_unsupported: /Choose a model whose provider offers web search/,
  };
  const ZH: Record<string, RegExp> = {
    setting_off: /请在「设置 › AI 智能体」中打开「允许联网搜索」/,
    setting_unreadable: /暂时读不到当前环境是否允许联网搜索，请重试/,
    provider_unsupported: /请换用供应商支持联网搜索的模型/,
  };

  it('has words of its own for every cause the contract names, in English and Chinese', async () => {
    await loadStudioCatalogue('zh');
    for (const cause of AiAgentWebSearchUnavailableCauseSchema.options) {
      expect(webSearchCauseText(cause, 'en'), cause).toMatch(EN[cause]);
      expect(webSearchCauseText(cause, 'zh-CN'), cause).toMatch(ZH[cause]);
    }
  });

  for (const cause of AiAgentWebSearchUnavailableCauseSchema.options) {
    it(`asks + unavailable (${cause}): says which fix applies and how to run without it, and keeps Run off`, async () => {
      const calls = fakeRunEndpoint(200, runOk, unavailable(cause));
      renderPanel();
      typeRecord('T-1024');
      const box = await screen.findByTestId('agent-test-web-search-unavailable');
      expect(box.textContent).toMatch(/Web search is not available to this agent here/);
      expect(box.textContent).toMatch(EN[cause]);
      expect(box.textContent).toMatch(/turn web search off in the Capabilities section of the form/);
      // The host's sentence is worded for a refused run: the panel never shows it here.
      expect(box.textContent).not.toMatch(/so the run was refused/);
      expect(runButton().disabled).toBe(true);
      fireEvent.click(runButton());
      expect(calls).toHaveLength(0);
    });
  }

  it('words the line in Chinese in a Chinese UI', async () => {
    await loadStudioCatalogue('zh');
    fakeRunEndpoint(200, runOk, unavailable('provider_unsupported'));
    renderPanel({ locale: 'zh-CN' });
    const box = await screen.findByTestId('agent-test-web-search-unavailable');
    expect(box.textContent).toMatch(/当前环境无法为这个 AI 员工提供联网搜索/);
    expect(box.textContent).toMatch(ZH.provider_unsupported);
    expect(box.textContent).toMatch(/在表单的能力区关闭它后发布/);
  });

  it('asks: false shows nothing and keeps Run on, even when web search is unavailable here', async () => {
    const calls = fakeRunEndpoint(200, runOk, unavailable('setting_off', false));
    renderPanel();
    typeRecord('T-1024');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull();
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-preview');
    expect(calls).toHaveLength(1);
  });

  it('available: nothing is said and Run stays on', async () => {
    fakeRunEndpoint(200, runOk, availability({ asks: true, available: true }));
    renderPanel();
    typeRecord('T-1024');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull();
    expect(runButton().disabled).toBe(false);
  });

  // The run route still refuses a run that cannot search (`web_search_unavailable`), so a read that fails holds nothing.
  it.each([
    ['a body the contract does not describe (a fourth cause)', { status: 200, body: { success: true, data: { asks: true, available: false, cause: 'quota_exhausted', message: 'No.' } } }],
    ['a 500 with no envelope', { status: 500, body: null }],
    ['a refusal', { status: 403, body: { success: false, error: { code: 'PERMISSION_DENIED', message: 'Not allowed' } } }],
    ['the open edition (404 ROUTE_NOT_FOUND)', WEB_SEARCH_NOT_SERVED],
  ])('a read that fails or does not parse keeps Run on: %s', async (_label, answer) => {
    const calls = fakeRunEndpoint(200, runOk, answer);
    renderPanel();
    typeRecord('T-1024');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull();
    expect(runButton().disabled).toBe(false);
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-preview');
    expect(calls).toHaveLength(1);
  });

  it('a read that throws (no answer at all) keeps Run on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    renderPanel();
    typeRecord('T-1024');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull();
    expect(runButton().disabled).toBe(false);
  });

  it('a draft run is not held: the answer is about the published definition', async () => {
    fakeRunEndpoint(200, runOk, unavailable('setting_off'));
    renderPanel({ draftPending: true });
    typeRecord('T-1024');
    await screen.findByTestId('agent-test-web-search-unavailable');
    fireEvent.click(screen.getByRole('button', { name: /draft/i }));
    expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull();
    expect(runButton().disabled).toBe(false);
  });

  it('"Check again" re-reads, and Run comes back once web search is available', async () => {
    let answer = unavailable('setting_unreadable');
    const reads: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        reads.push(String(input));
        return new Response(JSON.stringify(answer.body), { status: answer.status });
      }),
    );
    renderPanel();
    typeRecord('T-1024');
    await screen.findByTestId('agent-test-web-search-unavailable');
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatch(/\/api\/v1\/ai\/agents\/ticket_summarizer\/web-search$/);
    answer = availability({ asks: true, available: true });
    fireEvent.click(screen.getByRole('button', { name: /check again/i }));
    await waitFor(() => expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull());
    expect(reads).toHaveLength(2);
    expect(runButton().disabled).toBe(false);
  });

  it('does not read web search when the deployment serves no AI', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderPanel({ runsState: { status: 'not_configured' } });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('agent-test-web-search-unavailable')).toBeNull();
  });
});

describe('#42606 AgentTestPanel — a disabled agent: the hint names the switch that is off', () => {
  /** Both definitions on, unless a case says otherwise. */
  const ON = { published: 'on', draft: 'on' } as const;

  async function refusedHint(props: Partial<React.ComponentProps<typeof AgentTestPanel>>, version: 'published' | 'draft' = 'published') {
    const calls = fakeRunEndpoint(409, fail({ code: 'RESOURCE_CONFLICT', message: 'Agent is disabled', details: { reason: 'agent_disabled' } }));
    renderPanel({ definitionActive: ON, draftPending: version === 'draft', ...props });
    if (version === 'draft') fireEvent.click(screen.getByRole('button', { name: /draft|草稿/i }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'T-0990' } });
    fireEvent.click(runButton());
    const hint = (await screen.findByTestId('agent-run-disabled-hint')).textContent ?? '';
    expect(calls.map((c) => (c.body as { version?: string }).version)).toEqual([version]);
    return hint;
  }

  it("this page's switch off: that switch first, and the AI employees page if it is not enough", async () => {
    const hint = await refusedHint({ agentSwitch: 'off' });
    expect(hint).toMatch(/“Agent switch”, at the top of the Details tab on this page/);
    expect(hint).toMatch(/If it is still refused as switched off.*AI employees page/);
  });

  it("this page's switch on: the AI employees page, and never this page's switch as the fix", async () => {
    const hint = await refusedHint({ agentSwitch: 'on' });
    expect(hint).toMatch(/“Agent switch” on this page is on/);
    expect(hint).toMatch(/on the AI employees page\. Switch it back on there/);
    expect(hint).not.toMatch(/Details tab/);
  });

  it('the switch not read: both places, and neither said to be off', async () => {
    const hint = await refusedHint({});
    expect(hint).toMatch(/two places/);
    expect(hint).toMatch(/Details tab on this page/);
    expect(hint).toMatch(/AI employees page/);
    expect(hint).not.toMatch(/It is switched off|it was switched off/);
  });

  it.each([
    ['off', ['本页「详情」顶部的「启用开关」', '还要到「AI 员工」页重新启用']],
    ['on', ['本页的「启用开关」是打开的', '到「AI 员工」页重新启用后再试']],
    [undefined, ['有两处可以停用它', '本页「详情」顶部的「启用开关」', '「AI 员工」页']],
  ] as const)('zh-CN, this page’s switch %s', async (agentSwitch, parts) => {
    await loadStudioCatalogue('zh');
    const hint = await refusedHint({ agentSwitch, locale: 'zh-CN' });
    for (const part of parts) expect(hint).toContain(part);
    expect(hint).not.toContain('清单');
  });

  // The definition's own `active: false` is refused with the same reason.
  describe.each([
    ['published', 'the published version', '已发布版本里'],
    ['draft', 'the draft', '草稿里'],
  ] as const)('a %s run of a definition that is itself inactive', (version, words, zhWords) => {
    const definitionActive = { ...ON, [version]: 'off' } as const;

    it.each(['on', undefined] as const)("this page's switch %s: Active in the form, and no other switch said to be off", async (agentSwitch) => {
      const hint = await refusedHint({ agentSwitch, definitionActive }, version);
      expect(hint).toContain(`“Active” is off in ${words}. Turn it on in the form`);
      expect(hint).toContain('save and publish');
      expect(hint).not.toMatch(/AI employees|Agent switch/);
    });

    it("this page's switch off as well: both are named", async () => {
      const hint = await refusedHint({ agentSwitch: 'off', definitionActive }, version);
      expect(hint).toContain(`“Active” is off in ${words}, and “Agent switch”`);
      expect(hint).toMatch(/If it is still refused as switched off.*AI employees page/);
    });

    it('zh-CN: both states', async () => {
      await loadStudioCatalogue('zh');
      const alone = await refusedHint({ agentSwitch: 'on', definitionActive, locale: 'zh-CN' }, version);
      expect(alone).toContain(`${zhWords}「启用」是关的。`);
      expect(alone).toContain('打开「启用」，保存并发布');
      expect(alone).not.toMatch(/AI 员工|启用开关/);
      cleanup();
      const both = await refusedHint({ agentSwitch: 'off', definitionActive, locale: 'zh-CN' }, version);
      expect(both).toContain(`${zhWords}的「启用」，和本页「详情」顶部的「启用开关」`);
    });

    it('the other version being inactive says nothing about this run', async () => {
      const other = version === 'draft' ? 'published' : 'draft';
      const hint = await refusedHint({ agentSwitch: 'on', definitionActive: { ...ON, [other]: 'off' } }, version);
      expect(hint).toMatch(/on the AI employees page\. Switch it back on there/);
      expect(hint).not.toContain('“Active”');
    });

    it.each(['on', 'off', undefined] as const)("the definition not known, this page's switch %s: all three places, none said to be off", async (agentSwitch) => {
      const hint = await refusedHint({ agentSwitch, definitionActive: { ...ON, [version]: undefined } }, version);
      expect(hint).toMatch(/can be switched off in three places: “Active” in the form.*“Agent switch”.*AI employees page/);
      expect(hint).not.toMatch(/It is switched off|it was switched off|is off/);
    });
  });

  it('the hint keeps to the definition that was refused when the page then reads another', async () => {
    fakeRunEndpoint(409, fail({ code: 'RESOURCE_CONFLICT', message: 'Agent is disabled', details: { reason: 'agent_disabled' } }));
    const props = { agentName: 'ticket_summarizer', writeBack: WRITE_BACK, runsState: READY, agentSwitch: 'on' } as const;
    const view = render(<AgentTestPanel {...props} definitionActive={{ published: 'off' }} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'T-0990' } });
    fireEvent.click(runButton());
    await screen.findByTestId('agent-run-disabled-hint');
    view.rerender(<AgentTestPanel {...props} definitionActive={{ published: 'on' }} />);
    expect(screen.getByTestId('agent-run-disabled-hint').textContent).toContain('“Active” is off in the published version');
  });
});

describe('#43295 AgentTestPanel — the object and fields are named by their labels', () => {
  const OBJECT = 'gong_dan';
  const ONE = { object: OBJECT, field: 'ai_zhai_yao' };
  const TWO = { ...ONE, fields: ['ai_zhai_yao', 'ai_fen_lei'] };
  const SERVED = {
    name: OBJECT,
    label: 'Ticket',
    fields: { ai_zhai_yao: { type: 'textarea', label: 'AI Summary' }, ai_fen_lei: { type: 'text', label: 'AI Category' } },
  };
  const ZH = {
    svc: { objects: { [OBJECT]: { label: '工单' } }, fields: { [OBJECT]: { ai_zhai_yao: 'AI 摘要', ai_fen_lei: 'AI 分类' } } },
  };
  const API_NAMES = /gong_dan|ai_zhai_yao|ai_fen_lei/;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const run = (over: Partial<AiAgentRun> = {}) => baseRun({ object: OBJECT, field: 'ai_zhai_yao', ...over });

  beforeEach(async () => {
    labelRead.real = true;
    await loadStudioCatalogue('zh');
  });
  afterEach(() => {
    labelRead.real = false;
  });

  /** The object read answered by `object`, the run by `answer`; the run requests and object reads are recorded. */
  function stub(object: () => Promise<Response> | Response, answer?: { status?: number; body: unknown }) {
    const runs: unknown[] = [];
    const reads: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input), 'http://x');
        if (pathname.includes('/meta/object/')) {
          reads.push(pathname);
          return object();
        }
        if (pathname.endsWith('/web-search')) return json(WEB_SEARCH_NOT_SERVED.body, 404);
        runs.push(JSON.parse(String(init?.body)));
        return json(answer?.body, answer?.status);
      }),
    );
    return { runs, reads };
  }

  function show(
    writeBack: React.ComponentProps<typeof AgentTestPanel>['writeBack'] = ONE,
    { locale = 'zh-CN', resources = ZH }: { locale?: string; resources?: Record<string, unknown> } = {},
  ) {
    render(
      <I18nProvider
        instance={createI18n({ defaultLanguage: locale, detectBrowserLanguage: false, resources: { [locale]: resources } })}
      >
        <AgentTestPanel agentName="ticket_summarizer" writeBack={writeBack} runsState={READY} locale={locale} />
      </I18nProvider>,
    );
  }

  /** Every word on the page, with the tooltips. */
  const page = () =>
    [document.body.textContent, ...[...document.body.querySelectorAll('[title],[aria-label]')].flatMap((el) => [el.getAttribute('title'), el.getAttribute('aria-label')])].join('\n');

  /** Turn the write on, run on T-1024, and wait for the box `testId`. */
  async function runAndWrite(testId: string) {
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'T-1024' } });
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(runButton());
    return (await screen.findByTestId(testId)).textContent ?? '';
  }

  it('one field: every text before a run and after a write names the labels, and the API names go to the host', async () => {
    const { runs, reads } = stub(() => json(SERVED), { body: ok({ run: run(), reply: '打印机离线。' }) });
    show();
    expect(await screen.findByLabelText('选一条记录（工单）')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch'));
    expect(screen.getByTestId('agent-test-write-warning').textContent).toContain('将覆盖这条记录的「AI 摘要」字段');
    expect(page()).not.toMatch(API_NAMES);
    fireEvent.click(screen.getByRole('switch'));

    expect(await runAndWrite('agent-run-written')).toContain('已写入 记录 T-1024 ›「AI 摘要」');
    expect(page()).not.toMatch(API_NAMES);
    expect(reads).toEqual([expect.stringMatching(/\/meta\/object\/gong_dan$/)]);
    expect(runs).toEqual([{ recordId: 'T-1024', dryRun: false, version: 'published' }]);
  });

  it('one field: a refused write, and a record of another object', async () => {
    const error = { code: 'PERMISSION_DENIED' as const, message: '没有权限。' };
    stub(() => json(SERVED), { body: ok({ run: run({ status: 'failed', writeBack: 'refused', error }) }) });
    show();
    expect(await runAndWrite('agent-run-failed')).toContain('这条记录的「AI 摘要」字段没写进去');
    expect(page()).not.toMatch(API_NAMES);
    cleanup();

    stub(() => json(SERVED), {
      status: 409,
      body: fail({ code: 'RESOURCE_CONFLICT', message: 'x', details: { reason: 'record_not_of_write_back_object' } }),
    });
    show();
    expect(await runAndWrite('agent-run-refused')).toContain('这条记录不是 「工单」 的记录');
    expect(page()).not.toMatch(API_NAMES);
  });

  it('several fields: each is named by its label, in the sentences and beside its value', async () => {
    const fields = TWO.fields;
    const values = { ai_zhai_yao: '打印机离线。', ai_fen_lei: '硬件' };
    stub(() => json(SERVED), { body: ok({ run: run({ fields }), values }) });
    show(TWO);
    expect(await runAndWrite('agent-run-written')).toContain('已写入 记录 T-1024 › 「AI 摘要」「AI 分类」');
    expect(screen.getByTestId('agent-test-write-warning').textContent).toContain('这条记录的「AI 摘要」「AI 分类」这些字段');
    const heads = [...screen.getByTestId('agent-run-values').querySelectorAll('dt')];
    expect(heads.map((d) => [d.textContent, d.title])).toEqual([['AI 摘要', 'AI 摘要'], ['AI 分类', 'AI 分类']]);
    expect(screen.getByTestId('agent-run-value-ai_fen_lei').textContent).toBe('硬件');
    expect(page()).not.toMatch(API_NAMES);
    cleanup();

    stub(() => json(SERVED), {
      body: ok({ run: run({ fields, status: 'failed', writeBack: 'refused', error: { code: 'VALIDATION_ERROR', message: '值不合规。' } }) }),
    });
    show(TWO);
    expect(await runAndWrite('agent-run-failed')).toContain('这条记录的「AI 摘要」「AI 分类」这些字段都没写进去');
    expect(page()).not.toMatch(API_NAMES);
  });

  it('a run that names a field the object no longer has: that one by its API name, the others by their labels', async () => {
    const fields = ['ai_zhai_yao', 'jiu_zi_duan'];
    stub(() => json(SERVED), { body: ok({ run: run({ fields }), values: { ai_zhai_yao: 'a', jiu_zi_duan: 'b' } }) });
    show();
    expect(await runAndWrite('agent-run-written')).toContain('› 「AI 摘要」「jiu_zi_duan」');
    expect(screen.getByTestId('agent-run-values').textContent).toContain('AI 摘要ajiu_zi_duanb');
  });

  it('a run of another object than the form now names: its field never takes this object’s label', async () => {
    stub(() => json(SERVED), { body: ok({ run: run({ object: 'ke_hu' }) }) });
    show(ONE, { resources: {} });
    expect(await runAndWrite('agent-run-written')).toContain('›「ai_zhai_yao」');
  });

  it('no translation: the definition’s labels, in English too', async () => {
    stub(() => json(SERVED), { body: ok({ run: run() }) });
    show(ONE, { locale: 'en', resources: {} });
    expect(await screen.findByLabelText('Record of Ticket')).toBeTruthy();
    expect(await runAndWrite('agent-run-written')).toContain('Written to record T-1024 › “AI Summary”');
    expect(screen.getByTestId('agent-test-write-warning').textContent).toContain('overwrites the “AI Summary” field');
    expect(page()).not.toMatch(API_NAMES);
  });

  it.each([
    ['no label', () => json({ name: OBJECT, fields: { ai_zhai_yao: { type: 'text' } } })],
    ['a blank label', () => json({ name: OBJECT, label: ' ', fields: { ai_zhai_yao: { type: 'text', label: '' } } })],
    ['a refused read', () => json({ error: { code: 'PERMISSION_DENIED', message: 'no' } }, 403)],
    ['a failed read', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('%s: the API name, never an empty quote, and the run goes ahead', async (_why, object) => {
    const { runs } = stub(object, { body: ok({ run: run() }) });
    show(ONE, { resources: {} });
    expect(await screen.findByLabelText('选一条记录（gong_dan）')).toBeTruthy();
    expect(await runAndWrite('agent-run-written')).toContain('›「ai_zhai_yao」');
    expect(screen.getByTestId('agent-test-write-warning').textContent).toContain('「ai_zhai_yao」');
    expect(page()).not.toMatch(/「」|“”|（）/);
    expect(runs).toHaveLength(1);
  });

  it('while the labels are read the tab is loading, with no API name; the answer brings the panel', async () => {
    let answer: (res: Response) => void = () => undefined;
    stub(() => new Promise<Response>((resolve) => (answer = resolve)));
    show();
    expect(screen.getByTestId('agent-test-loading').textContent).toContain('加载中');
    expect(page()).not.toMatch(API_NAMES);
    await act(async () => answer(json(SERVED)));
    expect(await screen.findByLabelText('选一条记录（工单）')).toBeTruthy();
    expect(screen.queryByTestId('agent-test-loading')).toBeNull();
  });
});

describe('#43429 AgentTestPanel — the record picker names its rows by the object’s own title field', () => {
  const OBJECT = 'support_ticket';
  /** Titled by `subject`; nothing on it is called `name`. */
  const TICKET = {
    name: OBJECT,
    fields: {
      subject: { type: 'text', label: 'Subject' },
      status: { type: 'select', label: 'Status', options: [{ value: 'new', label: 'New' }, { value: 'done', label: 'Done' }] },
      ai_summary: { type: 'textarea', label: 'AI Summary' },
    },
  };
  const TICKETS = [
    { id: 't1', subject: 'Printer offline', status: 'new' },
    { id: 't2', subject: 'Cannot log in', status: 'done' },
  ];
  const ZH = { svc: { fields: { [OBJECT]: { subject: '主题', status: '状态' } } } };

  beforeEach(() => loadStudioCatalogue('zh'));

  function open(
    schema: () => Promise<unknown>,
    records: () => Promise<Array<Record<string, unknown>>>,
    { locale = 'en', resources = {} }: { locale?: string; resources?: Record<string, unknown> } = {},
  ) {
    const adapter = {
      getObjectSchema: vi.fn(schema),
      find: vi.fn(async () => {
        const data = await records();
        return { data, total: data.length };
      }),
    };
    render(
      <I18nProvider
        instance={createI18n({ defaultLanguage: locale, detectBrowserLanguage: false, resources: { [locale]: resources } })}
      >
        <AdapterCtx.Provider value={adapter as unknown as React.ContextType<typeof AdapterCtx>}>
          <AgentTestPanel agentName="ticket_summarizer" writeBack={WRITE_BACK} runsState={READY} locale={locale} />
        </AdapterCtx.Provider>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /choose|选择/i }));
    return adapter;
  }

  const heads = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
  const cells = (id: string) => within(screen.getByTestId(`record-row-${id}`)).getAllByRole('cell').map((c) => c.textContent);

  it('a title field that is not `name`: its label heads the column, every row shows its title, and the pick sends the record id', async () => {
    const calls = fakeRunEndpoint(200, ok({ run: baseRun({ dryRun: true, writeBack: 'preview' }), reply: 'x' }));
    open(async () => TICKET, async () => TICKETS, { locale: 'zh-CN', resources: ZH });
    await screen.findByTestId('record-row-t1');
    expect(heads()).toEqual(['主题', '状态']);
    expect(cells('t1')).toEqual(['Printer offline', 'New']);
    expect(cells('t2')).toEqual(['Cannot log in', 'Done']);

    fireEvent.click(screen.getByTestId('record-row-t2'));
    await waitFor(() => expect(screen.queryByTestId('record-picker-dialog')).toBeNull());
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('t2');
    fireEvent.click(runButton());
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ recordId: 't2', dryRun: true, version: 'published' });
  });

  it('no translation: the definition’s labels head the columns', async () => {
    open(async () => TICKET, async () => TICKETS);
    await screen.findByTestId('record-row-t1');
    expect(heads()).toEqual(['Subject', 'Status']);
  });

  it('the declared name field wins over a likelier-looking one', async () => {
    const schema = { ...TICKET, nameField: 'code', fields: { ...TICKET.fields, code: { type: 'text', label: 'Code' } } };
    open(async () => schema, async () => [{ id: 't1', subject: 'Printer offline', code: 'T-001', status: 'new' }]);
    await screen.findByTestId('record-row-t1');
    expect(heads()[0]).toBe('Code');
    expect(cells('t1')[0]).toBe('T-001');
  });

  it('an object titled by `name`: the one Name column, as before', async () => {
    const schema = { name: OBJECT, fields: { name: { type: 'text', label: 'Full title' }, status: TICKET.fields.status } };
    open(async () => schema, async () => [{ id: 'a1', name: 'Alpha', status: 'new' }]);
    await screen.findByTestId('record-row-a1');
    expect(heads()).toEqual(['Name']);
    expect(cells('a1')).toEqual(['Alpha']);
  });

  it.each([
    ['no field can be a title', { status: TICKET.fields.status, amount: { type: 'number', label: 'Amount' } }],
    ['only a system field could be', { created_by: { type: 'text', label: 'Created By', system: true }, status: TICKET.fields.status, amount: { type: 'number', label: 'Amount' } }],
  ])('no title field (%s): the record ID leads, so two like rows can be told apart', async (_why, fields) => {
    open(async () => ({ name: OBJECT, fields }), async () => [{ id: 'r1', status: 'new', amount: 5 }, { id: 'r2', status: 'new', amount: 5 }], { locale: 'zh-CN' });
    await screen.findByTestId('record-row-r1');
    expect(heads()).toEqual(['记录 ID', 'Status', 'Amount']);
    expect(cells('r1')).toEqual(['r1', 'New', '5']);
    expect(cells('r2')).toEqual(['r2', 'New', '5']);
  });

  it('titled by a field the agent writes: the ID stands beside it, so rows no run has written yet can be told apart', async () => {
    const schema = { name: OBJECT, nameField: 'ai_summary', fields: { day: { type: 'text', label: 'Day' }, ai_summary: TICKET.fields.ai_summary } };
    open(async () => schema, async () => [{ id: 'r1', day: 'Mon', ai_summary: null }, { id: 'r2', day: 'Mon', ai_summary: 'All fine' }]);
    await screen.findByTestId('record-row-r1');
    expect(heads()).toEqual(['AI Summary', 'Record id', 'Day']);
    expect(cells('r1').slice(1)).toEqual(['r1', 'Mon']);
    expect(cells('r2')).toEqual(['All fine', 'r2', 'Mon']);
  });

  it.each([
    ['refused', () => Promise.reject(new Error('no'))],
    ['empty', () => Promise.resolve(null)],
  ])('the definition is %s: the picker lists each record by its own title, with its ID', async (_why, schema) => {
    open(schema, async () => [...TICKETS, { id: 't3' }]);
    await screen.findByTestId('record-row-t1');
    expect(heads()).toEqual(['Name', 'Record id']);
    expect(cells('t1')).toEqual(['Printer offline', 't1']);
    expect(cells('t3')).toEqual(['', 't3']);
  });

  it('while the definition is read: the picker is open and waits, with no column it would take back', async () => {
    let answer: (schema: unknown) => void = () => undefined;
    const { find } = open(() => new Promise((resolve) => (answer = resolve)), async () => TICKETS);
    expect(await screen.findByTestId('agent-test-picker-loading')).toBeTruthy();
    await waitFor(() => expect(find).toHaveBeenCalled());
    expect(screen.queryAllByRole('columnheader')).toEqual([]);
    expect(screen.queryByTestId('record-row-t1')).toBeNull();
    await act(async () => answer(TICKET));
    await screen.findByTestId('record-row-t1');
    expect(heads()).toEqual(['Subject', 'Status']);
    expect(screen.queryByTestId('agent-test-picker-loading')).toBeNull();
  });

  it('an object never published (neither its definition nor its records are served): the picker opens and says the read failed', async () => {
    open(() => Promise.reject(new Error('404')), () => Promise.reject(new Error('Object not found')));
    const dialog = await screen.findByTestId('record-picker-dialog');
    await waitFor(() => expect(dialog.textContent).toContain('Object not found'));
  });
});
