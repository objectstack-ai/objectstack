// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentRunsPanel — the run history of a customer agent (card #40905, ADR-0164
 * D6; background runs, card #40917, ADR-0165), read from
 * `GET /api/v1/ai/agents/:agentName/runs`. Two forms:
 *
 *   - `full` — the "Runs" tab: filter chips, refresh, one row per run (status,
 *     start, what started it, whose identity it ran as, record, version, what it
 *     wrote, how many web searches it ran, what it cost in AI credits, duration); a failed or skipped row carries its reason on a line of
 *     its own, and a run a bound refused links to its chain's first run;
 *   - `recent` — the strip beside the test panel: the newest runs and a link to
 *     the full list.
 *
 * The chips are the route's own filters (`AiAgentRunsQuerySchema`): the host
 * owns the selection and reads the route again on each change, so a chip never
 * narrows only the rows already loaded.
 *
 * A run record carries no reply and no record content (ADR-0164 point 7), so
 * neither form shows any: a written reply is read in the record's own field.
 * The rows come from the host's one runs read (`useAgentRuns`), which also
 * serves as the test panel's probe.
 */

import * as React from 'react';
import { Link2, Loader2, RefreshCw, X } from 'lucide-react';
import { Button, EmptyDescription, cn } from '@object-ui/components';
import { formatDateTimeStamp } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import type { AiAgentRun, AiAgentRunFailureReason, AiAgentRunSkipReason } from '@objectstack/spec/api';
import { AGENT_CHAIN_MAX_RUNS } from '@objectstack/spec/contracts';
import { t as tr, tFormat } from '../i18n.js';
import {
  AGENT_RUNS_FILTERS,
  formatRunSeconds,
  type AgentRunsSelection,
  type AgentRunsState,
} from './agent-run-api.js';
import { NotConfiguredNotice } from './AgentTestPanel.js';
import { formatCredits } from '../../../layout/aiUsageReading.js';

export type { AgentRunsFilter } from './agent-run-api.js';

const STATUS_TONE: Record<AiAgentRun['status'], string> = {
  succeeded: 'text-success-subtle-foreground',
  failed: 'text-danger-subtle-foreground',
  running: 'text-sky-700 dark:text-sky-400',
  skipped: 'text-warning-subtle-foreground',
};

const STATUS_KEY: Record<AiAgentRun['status'], string> = {
  succeeded: 'engine.agentRun.runs.status.succeeded',
  failed: 'engine.agentRun.runs.status.failed',
  running: 'engine.agentRun.runs.status.running',
  skipped: 'engine.agentRun.runs.status.skipped',
};

const WRITE_KEY: Record<AiAgentRun['writeBack'], string> = {
  written: 'engine.agentRun.runs.write.written',
  preview: 'engine.agentRun.runs.write.preview',
  refused: 'engine.agentRun.runs.write.refused',
  none: 'engine.agentRun.runs.write.none',
};

const TRIGGER_KEY: Record<NonNullable<AiAgentRun['trigger']>, string> = {
  test_panel: 'engine.agentRun.runs.trigger.testPanel',
  record_create: 'engine.agentRun.runs.trigger.recordCreate',
  record_update: 'engine.agentRun.runs.trigger.recordUpdate',
  batch: 'engine.agentRun.runs.trigger.batch',
};

/** The skip reasons a bound of ADR-0165 D6 gives: their rows link to the chain's first run. */
const CHAIN_BOUNDS: ReadonlySet<AiAgentRunSkipReason> = new Set(['same_agent', 'chain_cap', 'rate']);

function StatusBadge({ run, locale }: { run: AiAgentRun; locale?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-medium', STATUS_TONE[run.status])}>
      <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-current" />
      {tr(STATUS_KEY[run.status], locale)}
    </span>
  );
}

/** What started a run: an absent `trigger` is a test-panel run (the contract's reading). */
function TriggerBadge({ run, locale }: { run: AiAgentRun; locale?: string }) {
  const trigger = run.trigger ?? 'test_panel';
  return (
    <span
      className={cn(
        'inline-flex whitespace-nowrap rounded-md px-2 py-0.5 text-xs',
        trigger === 'test_panel' ? 'border text-muted-foreground' : 'bg-muted text-foreground',
      )}
    >
      {tr(TRIGGER_KEY[trigger], locale)}
    </span>
  );
}

function versionText(run: AiAgentRun, locale?: string): string {
  if (run.version === 'draft') return tr('engine.agentRun.runs.version.draft', locale);
  return run.definitionVersion
    ? tFormat('engine.agentRun.runs.version.publishedN', locale, { version: run.definitionVersion })
    : tr('engine.agentRun.runs.version.published', locale);
}

/** A skipped run wrote nothing and took no time: both columns say so with a dash. */
function writeText(run: AiAgentRun, locale?: string): string {
  return run.status === 'skipped' ? '—' : tr(WRITE_KEY[run.writeBack], locale);
}

/** Whose identity the run ran as: a person in the test panel, the AI service account in the background. */
function subjectText(run: AiAgentRun): string {
  return run.startedBy ? run.startedBy.name || run.startedBy.id : '—';
}

/** A run's start in the display locale and the display zone, the face the flow Runs panel draws. */
export function formatRunStart(iso: string, displayLocale: string): string {
  return Number.isNaN(Date.parse(iso)) ? iso : formatDateTimeStamp(iso, { locale: displayLocale });
}

/**
 * How many web searches the model provider ran for a run (`webSearches`, the
 * agent's `webSearch`), in the display locale. A run recorded before the count,
 * or by a producer that does not stamp one, has none: an empty cell, not a 0.
 */
export function webSearchesText(run: AiAgentRun, displayLocale: string): string {
  return run.webSearches == null ? '' : run.webSearches.toLocaleString(displayLocale);
}

/**
 * objectstack#41633 step 4 — what a run cost in AI credits (`creditsUsed`,
 * cloud#6012), in the display locale, or `null` when the run carries none: a
 * run recorded before the cost, a producer that does not stamp one, or a
 * skipped run. Absent is "not measured", never 0. Credits only: the run's
 * token counts are never shown (ADR-0057 D5).
 */
export function creditsUsedText(run: AiAgentRun, displayLocale: string): string | null {
  return run.creditsUsed == null ? null : formatCredits(run.creditsUsed, displayLocale);
}

function CreditsCell({ run, displayLocale, locale }: { run: AiAgentRun; displayLocale: string; locale?: string }) {
  const credits = creditsUsedText(run, displayLocale);
  if (credits !== null) return <>{credits}</>;
  const notMeasured = tr('engine.agentRun.runs.creditsNotMeasured', locale);
  return (
    <span title={notMeasured} aria-label={notMeasured} data-not-measured="">
      —
    </span>
  );
}

function durationText(run: AiAgentRun, locale?: string): string {
  const seconds = run.status === 'skipped' ? null : formatRunSeconds(run.durationMs);
  return seconds ? tFormat('engine.agentRun.seconds', locale, { seconds }) : '—';
}

const SKIP_KEY: Record<AiAgentRunSkipReason, string> = {
  no_account: 'engine.agentRun.skip.noAccount',
  account_suspended: 'engine.agentRun.skip.accountSuspended',
  account_retired: 'engine.agentRun.skip.accountRetired',
  agent_disabled: 'engine.agentRun.skip.agentDisabled',
  agent_inactive: 'engine.agentRun.skip.agentInactive',
  agent_changed: 'engine.agentRun.skip.agentChanged',
  paused: 'engine.agentRun.skip.paused',
  record_not_readable: 'engine.agentRun.skip.recordNotReadable',
  condition_not_met: 'engine.agentRun.skip.conditionNotMet',
  field_locked: 'engine.agentRun.skip.fieldLocked',
  expired: 'engine.agentRun.skip.expired',
  same_agent: 'engine.agentRun.skip.sameAgent',
  chain_cap: 'engine.agentRun.skip.chainCap',
  rate: 'engine.agentRun.skip.rate',
  free_plan: 'engine.agentRun.skip.freePlan',
  no_seat: 'engine.agentRun.skip.noSeat',
  budget_exhausted: 'engine.agentRun.skip.budgetExhausted',
  agent_credit_limit: 'engine.agentRun.skip.agentCreditLimit',
  agent_run_cap: 'engine.agentRun.skip.agentRunCap',
  web_search_unavailable: 'engine.agentRun.skip.webSearchUnavailable',
  check_unavailable: 'engine.agentRun.skip.checkUnavailable',
  not_configured: 'engine.agentRun.skip.notConfigured',
};

/** Why a run was skipped, in words (the cap's number is the platform's constant). */
export function skipReasonText(reason: AiAgentRunSkipReason, locale?: string): string {
  return tFormat(SKIP_KEY[reason], locale, { count: String(AGENT_CHAIN_MAX_RUNS) });
}

const FAILURE_KEY: Record<AiAgentRunFailureReason, string> = {
  limit_exceeded: 'engine.agentRun.failure.limitExceeded',
  rounds_exhausted: 'engine.agentRun.failure.roundsExhausted',
  tool_repeat: 'engine.agentRun.failure.toolRepeat',
  no_progress: 'engine.agentRun.failure.noProgress',
  output_truncated: 'engine.agentRun.failure.outputTruncated',
  guardrail_refused: 'engine.agentRun.failure.guardrailRefused',
  credit_exhausted: 'engine.agentRun.failure.creditExhausted',
  stopped: 'engine.agentRun.failure.stopped',
  empty_reply: 'engine.agentRun.failure.emptyReply',
  write_back_answer_invalid: 'engine.agentRun.failure.writeBackAnswerInvalid',
  not_answered: 'engine.agentRun.failure.notAnswered',
  skill_unresolved: 'engine.agentRun.failure.skillUnresolved',
  allowance_uncounted: 'engine.agentRun.failure.allowanceUncounted',
  model_key_invalid: 'engine.agentRun.failure.modelKeyInvalid',
  model_rate_limited: 'engine.agentRun.failure.modelRateLimited',
  model_payment_required: 'engine.agentRun.failure.modelPaymentRequired',
  model_unavailable: 'engine.agentRun.failure.modelUnavailable',
  model_failed: 'engine.agentRun.failure.modelFailed',
  record_changed: 'engine.agentRun.failure.recordChanged',
  record_gone: 'engine.agentRun.failure.recordGone',
  field_read_only: 'engine.agentRun.failure.fieldReadOnly',
  no_edit_permission: 'engine.agentRun.failure.noEditPermission',
  account_no_edit_permission: 'engine.agentRun.failure.accountNoEditPermission',
  validation_refused: 'engine.agentRun.failure.validationRefused',
  write_refused: 'engine.agentRun.failure.writeRefused',
  account_lost: 'engine.agentRun.failure.accountLost',
  account_unreadable: 'engine.agentRun.failure.accountUnreadable',
  turned_off: 'engine.agentRun.failure.turnedOff',
  gate_unreadable: 'engine.agentRun.failure.gateUnreadable',
  run_unrecorded: 'engine.agentRun.failure.runUnrecorded',
  interrupted_twice: 'engine.agentRun.failure.interruptedTwice',
  not_resumed: 'engine.agentRun.failure.notResumed',
};

/**
 * Why a run failed, in words, from its closed failure word (`error.reason`,
 * objectstack#42135), the way {@link skipReasonText} says a skip word.
 */
export function failureReasonText(reason: AiAgentRunFailureReason, locale?: string): string {
  return tr(FAILURE_KEY[reason], locale);
}

/** The words that name the save a run started on; a batch's run started on none (#42990). */
const BATCH_SKIP_KEY: Partial<Record<AiAgentRunSkipReason, string>> = {
  agent_changed: 'engine.agentBatch.reason.agentChanged',
  expired: 'engine.agentBatch.reason.expired',
};

/** {@link skipReasonText} for a run a batch over existing records started. */
export function batchSkipReasonText(reason: AiAgentRunSkipReason, locale?: string): string {
  const key = BATCH_SKIP_KEY[reason];
  return key ? tr(key, locale) : skipReasonText(reason, locale);
}

/**
 * The reason line under a failed or skipped run, or null. A failed run reads
 * its failure word in the display language; with no word (a producer that
 * predates it, or a word newer than this bundle, dropped on read) it shows the
 * producer's own sentence, `error.message`.
 */
function reasonOf(run: AiAgentRun, locale?: string): string | null {
  if (run.status === 'skipped' && run.skipReason) {
    return (run.trigger === 'batch' ? batchSkipReasonText : skipReasonText)(run.skipReason, locale);
  }
  if (run.status === 'failed' && run.error?.reason) return failureReasonText(run.error.reason, locale);
  if (run.status === 'failed' && run.error?.message) return run.error.message;
  return null;
}

/** The chain's first run, when a bound refused this run and it is another run. */
function chainRootOf(run: AiAgentRun): string | null {
  return run.status === 'skipped' && run.skipReason && CHAIN_BOUNDS.has(run.skipReason) && run.chainRootRunId && run.chainRootRunId !== run.id
    ? run.chainRootRunId
    : null;
}

export interface AgentRunsPanelProps {
  state: AgentRunsState;
  variant: 'full' | 'recent';
  /** `full` only: what the list asks the route for. */
  selection?: AgentRunsSelection;
  /** `full` only: ask the route for another selection (a chip, or one agent chain). */
  onSelectionChange?: (selection: AgentRunsSelection) => void;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  /** `recent` only: open the full list. */
  onShowAll?: () => void;
  /**
   * `full` only: the run the page was opened at (objectstack#41776), picked
   * out among the rows and scrolled to once; a line says so when it is not
   * among the runs loaded.
   */
  focusRunId?: string | null;
  locale?: string;
}

/** How many runs the `recent` strip shows. */
export const RECENT_RUNS_COUNT = 5;

export function AgentRunsPanel({
  state,
  variant,
  selection = { filter: 'all' },
  onSelectionChange,
  onRefresh,
  onLoadMore,
  onShowAll,
  focusRunId = null,
  locale,
}: AgentRunsPanelProps) {
  const filtered = selection.filter !== 'all' || !!selection.chainRootRunId;
  const focus = variant === 'full' ? focusRunId : null;
  const focusShown = !!focus && state.status === 'ready' && state.runs.some((run) => run.id === focus);
  // Scrolled to once, when the run first shows: a later reload leaves the reader where they are.
  const listRef = React.useRef<HTMLDivElement>(null);
  const scrolled = React.useRef(false);
  React.useEffect(() => {
    if (!focusShown || scrolled.current) return;
    scrolled.current = true;
    const row = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-agent-run-focused]') ?? [])
      .find((el) => el.offsetParent !== null) ?? listRef.current?.querySelector<HTMLElement>('[data-agent-run-focused]');
    row?.scrollIntoView?.({ block: 'center' });
  }, [focusShown]);
  const openChain = onSelectionChange
    ? (chainRootRunId: string) => onSelectionChange({ filter: 'all', chainRootRunId })
    : undefined;

  const body = (() => {
    switch (state.status) {
      case 'idle':
      case 'loading':
        return (
          <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground" data-testid="agent-runs-loading">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {tr('engine.agentRun.runs.loading', locale)}
          </div>
        );
      case 'not_configured':
        return <NotConfiguredNotice locale={locale} />;
      case 'offline':
        return (
          <EmptyDescription className="text-xs" data-testid="agent-runs-offline">
            {tr('engine.agentRun.runs.offline', locale)}
          </EmptyDescription>
        );
      case 'refused':
        return (
          <EmptyDescription className="text-xs" data-testid="agent-runs-refused">
            {tFormat('engine.agentRun.runs.refused', locale, {
              message: state.message || String(state.httpStatus),
            })}
          </EmptyDescription>
        );
      default:
        break;
    }
    if (state.runs.length === 0) {
      return variant === 'full' && filtered ? (
        <EmptyDescription className="text-xs" data-testid="agent-runs-filtered-empty">
          {tr('engine.agentRun.runs.filteredEmpty', locale)}
        </EmptyDescription>
      ) : (
        <EmptyDescription className="text-xs" data-testid="agent-runs-empty">
          {tr('engine.agentRun.runs.empty', locale)}
        </EmptyDescription>
      );
    }
    if (variant === 'recent') {
      return <RecentRuns runs={state.runs.slice(0, RECENT_RUNS_COUNT)} locale={locale} />;
    }
    return (
      <div ref={listRef} className="contents">
        {focus && !focusShown && (
          <p className="text-xs text-muted-foreground" data-testid="agent-runs-focus-missing">
            {tFormat('engine.agentRun.runs.focusMissing', locale, { id: focus })}
          </p>
        )}
        {/* A nine-column table does not fit a phone: the same runs as stacked rows there. */}
        <div className="hidden sm:block">
          <RunsTable runs={state.runs} onOpenChain={openChain} focusRunId={focus} locale={locale} />
        </div>
        <div className="rounded-xl border bg-card px-4 sm:hidden">
          <RecentRuns runs={state.runs} onOpenChain={openChain} focusRunId={focus} locale={locale} detailed />
        </div>
        {state.nextCursor && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={onLoadMore} disabled={state.loadingMore}>
              {state.loadingMore && <Loader2 className="me-1 h-3 w-3 animate-spin" />}
              {tr('engine.agentRun.runs.loadMore', locale)}
            </Button>
          </div>
        )}
      </div>
    );
  })();

  if (variant === 'recent') {
    return (
      <section className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-4" data-testid="agent-runs-recent">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">{tr('engine.agentRun.runs.recent', locale)}</h3>
          {onShowAll && (
            <button type="button" onClick={onShowAll} className="text-xs text-primary hover:underline">
              {tr('engine.agentRun.runs.all', locale)}
            </button>
          )}
        </div>
        {body}
      </section>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-3.5" data-testid="agent-runs-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={tr('engine.agentRun.runs.filter.label', locale)} className="flex flex-wrap gap-2">
          {AGENT_RUNS_FILTERS.map((f) => {
            const pressed = selection.filter === f && !selection.chainRootRunId;
            return (
              <button
                key={f}
                type="button"
                aria-pressed={pressed}
                onClick={() => onSelectionChange?.({ filter: f })}
                className={cn(
                  'h-8 rounded-full border px-3 text-xs transition-colors',
                  pressed
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-input bg-background hover:bg-muted/60',
                )}
              >
                {tr(`engine.agentRun.runs.filter.${f}`, locale)}
              </button>
            );
          })}
          {selection.chainRootRunId && (
            <span
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-foreground bg-foreground ps-3 pe-1.5 text-xs text-background"
              data-testid="agent-runs-chain-filter"
            >
              <Link2 aria-hidden className="h-3 w-3" />
              {tFormat('engine.agentRun.runs.chainFilter', locale, { id: selection.chainRootRunId })}
              <button
                type="button"
                onClick={() => onSelectionChange?.({ filter: 'all' })}
                aria-label={tr('engine.agentRun.runs.chainFilterClear', locale)}
                className="rounded-full p-0.5 hover:bg-background/20"
              >
                <X aria-hidden className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
        <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={onRefresh}>
          <RefreshCw className={cn('h-3 w-3', state.status === 'loading' && 'animate-spin')} />
          {tr('engine.agentRun.runs.refresh', locale)}
        </Button>
      </div>
      {body}
      <p className="text-xs leading-relaxed text-muted-foreground">{tr('engine.agentRun.runs.note', locale)}</p>
    </div>
  );
}

function ChainLink({ rootRunId, onOpenChain, locale }: { rootRunId: string; onOpenChain?: (id: string) => void; locale?: string }) {
  const label = tFormat('engine.agentRun.runs.chainRootRun', locale, { id: rootRunId });
  return (
    <>
      {' · '}
      {tr('engine.agentRun.runs.chainRoot', locale)}{' '}
      {onOpenChain ? (
        <button
          type="button"
          onClick={() => onOpenChain(rootRunId)}
          className="text-primary hover:underline"
          data-testid="agent-runs-chain-root"
        >
          {label}
        </button>
      ) : (
        <span>{label}</span>
      )}
    </>
  );
}

/** The marker and tint of the run the page was opened at. */
function focusProps(run: AiAgentRun, focusRunId: string | null | undefined) {
  return run.id === focusRunId
    ? { 'data-agent-run-focused': '', 'aria-current': 'true' as const, className: 'bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]' }
    : { className: undefined };
}

function RunsTable({
  runs,
  onOpenChain,
  focusRunId,
  locale,
}: {
  runs: AiAgentRun[];
  onOpenChain?: (id: string) => void;
  focusRunId?: string | null;
  locale?: string;
}) {
  const displayLocale = useDisplayLocale();
  const th = 'px-3 py-2.5 text-start text-xs font-medium text-muted-foreground';
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[820px] border-separate border-spacing-0 text-[13px]" data-testid="agent-runs-table">
        <thead>
          <tr>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.status', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.startedAt', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.trigger', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.startedBy', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.record', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.version', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.write', locale)}</th>
            <th scope="col" className={cn(th, 'text-right')}>{tr('engine.agentRun.runs.col.webSearches', locale)}</th>
            <th scope="col" className={cn(th, 'text-right')}>{tr('engine.agentRun.runs.col.credits', locale)}</th>
            <th scope="col" className={cn(th, 'text-right')}>{tr('engine.agentRun.runs.col.duration', locale)}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const reason = reasonOf(run, locale);
            const chainRoot = chainRootOf(run);
            const td = 'border-t px-3 py-2.5 align-top';
            return (
              <React.Fragment key={run.id}>
                <tr data-testid="agent-runs-row" {...focusProps(run, focusRunId)}>
                  <td className={td}>
                    <StatusBadge run={run} locale={locale} />
                  </td>
                  <td className={cn(td, 'whitespace-nowrap text-muted-foreground')}>{formatRunStart(run.startedAt, displayLocale)}</td>
                  <td className={td}>
                    <TriggerBadge run={run} locale={locale} />
                  </td>
                  <td className={td}>{subjectText(run)}</td>
                  <td className={cn(td, 'font-mono text-xs')} title={`${run.object} · ${run.recordId}`}>
                    {run.recordId}
                  </td>
                  <td className={cn(td, run.version === 'draft' && 'text-violet-700 dark:text-violet-400')}>
                    {versionText(run, locale)}
                  </td>
                  <td className={td}>{writeText(run, locale)}</td>
                  <td className={cn(td, 'text-right tabular-nums text-muted-foreground')} data-testid="agent-runs-web-searches">
                    {webSearchesText(run, displayLocale)}
                  </td>
                  <td className={cn(td, 'text-right tabular-nums text-muted-foreground')} data-testid="agent-runs-credits">
                    <CreditsCell run={run} displayLocale={displayLocale} locale={locale} />
                  </td>
                  <td className={cn(td, 'whitespace-nowrap text-right text-muted-foreground')}>{durationText(run, locale)}</td>
                </tr>
                {reason && (
                  <tr data-testid="agent-runs-reason" className={focusProps(run, focusRunId).className}>
                    {/* Under the row, from the start column on: the reason belongs to that row. */}
                    <td className="px-3 pb-2.5" />
                    <td
                      colSpan={9}
                      className={cn(
                        'px-3 pb-2.5 text-xs',
                        run.status === 'skipped' ? 'text-warning-subtle-foreground' : 'text-danger-subtle-foreground',
                      )}
                    >
                      {tFormat('engine.agentRun.runs.reason', locale, { message: reason })}
                      {chainRoot && <ChainLink rootRunId={chainRoot} onOpenChain={onOpenChain} locale={locale} />}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RecentRuns({
  runs,
  onOpenChain,
  focusRunId,
  locale,
  detailed = false,
}: {
  runs: AiAgentRun[];
  onOpenChain?: (id: string) => void;
  focusRunId?: string | null;
  locale?: string;
  detailed?: boolean;
}) {
  const displayLocale = useDisplayLocale();
  return (
    <ul className="divide-y" data-testid={detailed ? 'agent-runs-stacked-list' : 'agent-runs-recent-list'}>
      {runs.map((run) => {
        const reason = reasonOf(run, locale);
        const chainRoot = chainRootOf(run);
        // The stacked list sits in a padded card: the focused row's tint reaches its edges.
        const { className: focusTint, ...focusMarks } = focusProps(run, focusRunId);
        return (
          <li key={run.id} className={cn('flex items-start justify-between gap-2 py-2.5 text-[13px]', focusTint && cn(focusTint, '-mx-4 px-4'))} {...focusMarks}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusBadge run={run} locale={locale} />
                <span className="truncate font-mono text-xs">{run.recordId}</span>
                {detailed && <TriggerBadge run={run} locale={locale} />}
              </div>
              <div
                className={cn(
                  'mt-0.5 text-xs',
                  run.version === 'draft' ? 'text-violet-700 dark:text-violet-400' : 'text-muted-foreground',
                )}
              >
                {versionText(run, locale)} · {writeText(run, locale)}
              </div>
              {detailed && (() => {
                // A skipped run that ran as nobody has neither half: no line of bare dashes.
                const searches = webSearchesText(run, displayLocale);
                const credits = creditsUsedText(run, displayLocale);
                const meta = [
                  subjectText(run),
                  durationText(run, locale),
                  searches ? tFormat('engine.agentRun.runs.webSearchesN', locale, { count: searches }) : '—',
                  // Not measured has no part here: the line carries only what was recorded.
                  credits !== null ? tFormat('engine.agentRun.runs.creditsN', locale, { credits }) : '—',
                ].filter((part) => part !== '—');
                return meta.length > 0 ? <div className="mt-0.5 text-xs text-muted-foreground">{meta.join(' · ')}</div> : null;
              })()}
              {detailed && reason && (
                <div
                  className={cn(
                    'mt-1 text-xs',
                    run.status === 'skipped' ? 'text-warning-subtle-foreground' : 'text-danger-subtle-foreground',
                  )}
                >
                  {tFormat('engine.agentRun.runs.reason', locale, { message: reason })}
                  {chainRoot && <ChainLink rootRunId={chainRoot} onOpenChain={onOpenChain} locale={locale} />}
                </div>
              )}
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">{formatRunStart(run.startedAt, displayLocale)}</span>
          </li>
        );
      })}
    </ul>
  );
}
