// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AgentRunsPanel — the run history of a customer agent (card #40905, ADR-0164
 * D6), read from `GET /api/v1/ai/agents/:agentName/runs`. Two forms:
 *
 *   - `full` — the "Runs" tab: filter chips, refresh, one row per run (status,
 *     start, who ran it, record, version, what it wrote, duration); a failed
 *     row expands to the run record's failure sentence;
 *   - `recent` — the strip beside the test panel: the newest runs and a link to
 *     the full list.
 *
 * A run record carries no reply and no record content (ADR-0164 point 7), so
 * neither form shows any: a written reply is read in the record's own field.
 * The rows come from the host's one runs read (`useAgentRuns`), which also
 * serves as the test panel's probe.
 */

import * as React from 'react';
import { ChevronDown, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { Button, EmptyDescription, cn } from '@object-ui/components';
import { useDisplayLocale } from '@object-ui/i18n';
import type { AiAgentRun } from '@objectstack/spec/api';
import { t as tr, tFormat } from '../i18n.js';
import { formatRunSeconds, type AgentRunsState } from './agent-run-api.js';
import { NotConfiguredNotice } from './AgentTestPanel.js';

export type AgentRunsFilter = 'all' | 'written' | 'preview' | 'failed';

/** Which runs a filter chip keeps. */
export function filterAgentRuns(runs: readonly AiAgentRun[], filter: AgentRunsFilter): AiAgentRun[] {
  switch (filter) {
    case 'written':
      return runs.filter((r) => r.writeBack === 'written');
    case 'preview':
      return runs.filter((r) => r.writeBack === 'preview');
    case 'failed':
      return runs.filter((r) => r.status === 'failed');
    default:
      return [...runs];
  }
}

const STATUS_TONE: Record<AiAgentRun['status'], string> = {
  succeeded: 'text-emerald-700 dark:text-emerald-400',
  failed: 'text-rose-700 dark:text-rose-400',
  running: 'text-sky-700 dark:text-sky-400',
};

const STATUS_KEY: Record<AiAgentRun['status'], string> = {
  succeeded: 'engine.agentRun.runs.status.succeeded',
  failed: 'engine.agentRun.runs.status.failed',
  running: 'engine.agentRun.runs.status.running',
};

const WRITE_KEY: Record<AiAgentRun['writeBack'], string> = {
  written: 'engine.agentRun.runs.write.written',
  preview: 'engine.agentRun.runs.write.preview',
  refused: 'engine.agentRun.runs.write.refused',
  none: 'engine.agentRun.runs.write.none',
};

function StatusBadge({ run, locale }: { run: AiAgentRun; locale?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 font-medium', STATUS_TONE[run.status])}>
      <span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full bg-current" />
      {tr(STATUS_KEY[run.status], locale)}
    </span>
  );
}

function versionText(run: AiAgentRun, locale?: string): string {
  if (run.version === 'draft') return tr('engine.agentRun.runs.version.draft', locale);
  return run.definitionVersion
    ? tFormat('engine.agentRun.runs.version.publishedN', locale, { version: run.definitionVersion })
    : tr('engine.agentRun.runs.version.published', locale);
}

function writeText(run: AiAgentRun, locale?: string): string {
  return tr(WRITE_KEY[run.writeBack], locale);
}

function fmtStart(iso: string, displayLocale: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(displayLocale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function durationText(run: AiAgentRun, locale?: string): string {
  const seconds = formatRunSeconds(run.durationMs);
  return seconds ? tFormat('engine.agentRun.seconds', locale, { seconds }) : '—';
}

export interface AgentRunsPanelProps {
  state: AgentRunsState;
  variant: 'full' | 'recent';
  onRefresh?: () => void;
  onLoadMore?: () => void;
  /** `recent` only: open the full list. */
  onShowAll?: () => void;
  locale?: string;
}

/** How many runs the `recent` strip shows. */
export const RECENT_RUNS_COUNT = 5;

export function AgentRunsPanel({ state, variant, onRefresh, onLoadMore, onShowAll, locale }: AgentRunsPanelProps) {
  const [filter, setFilter] = React.useState<AgentRunsFilter>('all');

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
              message: state.error?.message || String(state.httpStatus),
            })}
          </EmptyDescription>
        );
      default:
        break;
    }
    if (state.runs.length === 0) {
      return (
        <EmptyDescription className="text-xs" data-testid="agent-runs-empty">
          {tr('engine.agentRun.runs.empty', locale)}
        </EmptyDescription>
      );
    }
    if (variant === 'recent') {
      return <RecentRuns runs={state.runs.slice(0, RECENT_RUNS_COUNT)} locale={locale} />;
    }
    const shown = filterAgentRuns(state.runs, filter);
    return (
      <>
        {shown.length === 0 ? (
          <EmptyDescription className="text-xs" data-testid="agent-runs-filtered-empty">
            {tr('engine.agentRun.runs.filteredEmpty', locale)}
          </EmptyDescription>
        ) : (
          <>
            {/* A seven-column table does not fit a phone: the same runs as stacked rows there. */}
            <div className="hidden sm:block">
              <RunsTable runs={shown} locale={locale} />
            </div>
            <div className="rounded-xl border bg-card px-4 sm:hidden">
              <RecentRuns runs={shown} locale={locale} detailed />
            </div>
          </>
        )}
        {state.nextCursor && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={onLoadMore} disabled={state.loadingMore}>
              {state.loadingMore && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              {tr('engine.agentRun.runs.loadMore', locale)}
            </Button>
          </div>
        )}
      </>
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

  const filters: AgentRunsFilter[] = ['all', 'written', 'preview', 'failed'];
  return (
    <div className="flex min-w-0 flex-col gap-3.5" data-testid="agent-runs-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={tr('engine.agentRun.runs.filter.label', locale)} className="flex flex-wrap gap-2">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'h-8 rounded-full border px-3 text-xs transition-colors',
                filter === f
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-input bg-background hover:bg-muted/60',
              )}
            >
              {tr(`engine.agentRun.runs.filter.${f}`, locale)}
            </button>
          ))}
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

function RunsTable({ runs, locale }: { runs: AiAgentRun[]; locale?: string }) {
  const displayLocale = useDisplayLocale();
  const [open, setOpen] = React.useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const th = 'px-3 py-2.5 text-left text-xs font-medium text-muted-foreground';
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[720px] border-separate border-spacing-0 text-[13px]" data-testid="agent-runs-table">
        <thead>
          <tr>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.status', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.startedAt', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.startedBy', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.record', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.version', locale)}</th>
            <th scope="col" className={th}>{tr('engine.agentRun.runs.col.write', locale)}</th>
            <th scope="col" className={cn(th, 'text-right')}>{tr('engine.agentRun.runs.col.duration', locale)}</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const expandable = run.status === 'failed' && !!run.error?.message;
            const isOpen = open.has(run.id);
            const td = 'border-t px-3 py-2.5 align-top';
            return (
              <React.Fragment key={run.id}>
                <tr data-testid="agent-runs-row">
                  <td className={td}>
                    {expandable ? (
                      <button
                        type="button"
                        onClick={() => toggle(run.id)}
                        aria-expanded={isOpen}
                        aria-label={tr('engine.agentRun.runs.showReason', locale)}
                        className="inline-flex items-center gap-1"
                      >
                        {isOpen ? (
                          <ChevronDown aria-hidden className="h-3 w-3 text-muted-foreground" />
                        ) : (
                          <ChevronRight aria-hidden className="h-3 w-3 text-muted-foreground" />
                        )}
                        <StatusBadge run={run} locale={locale} />
                      </button>
                    ) : (
                      <StatusBadge run={run} locale={locale} />
                    )}
                  </td>
                  <td className={cn(td, 'whitespace-nowrap text-muted-foreground')}>{fmtStart(run.startedAt, displayLocale)}</td>
                  <td className={td}>{run.startedBy.name || run.startedBy.id}</td>
                  <td className={cn(td, 'font-mono text-xs')} title={`${run.object} · ${run.recordId}`}>
                    {run.recordId}
                  </td>
                  <td className={cn(td, run.version === 'draft' && 'text-violet-700 dark:text-violet-400')}>
                    {versionText(run, locale)}
                  </td>
                  <td className={td}>{writeText(run, locale)}</td>
                  <td className={cn(td, 'whitespace-nowrap text-right text-muted-foreground')}>{durationText(run, locale)}</td>
                </tr>
                {expandable && isOpen && (
                  <tr data-testid="agent-runs-reason">
                    <td colSpan={7} className="border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                      {tFormat('engine.agentRun.runs.reason', locale, { message: run.error?.message ?? '' })}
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

function RecentRuns({ runs, locale, detailed = false }: { runs: AiAgentRun[]; locale?: string; detailed?: boolean }) {
  const displayLocale = useDisplayLocale();
  return (
    <ul className="divide-y" data-testid={detailed ? 'agent-runs-stacked-list' : 'agent-runs-recent-list'}>
      {runs.map((run) => (
        <li key={run.id} className="flex items-start justify-between gap-2 py-2.5 text-[13px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2">
              <StatusBadge run={run} locale={locale} />
              <span className="truncate font-mono text-xs">{run.recordId}</span>
            </div>
            <div
              className={cn(
                'mt-0.5 text-xs',
                run.version === 'draft' ? 'text-violet-700 dark:text-violet-400' : 'text-muted-foreground',
              )}
            >
              {versionText(run, locale)} · {writeText(run, locale)}
            </div>
            {detailed && (
              <div className="mt-0.5 text-xs text-muted-foreground">
                {run.startedBy.name || run.startedBy.id} · {durationText(run, locale)}
              </div>
            )}
            {detailed && run.status === 'failed' && run.error?.message && (
              <div className="mt-1 text-xs text-rose-700 dark:text-rose-400">
                {tFormat('engine.agentRun.runs.reason', locale, { message: run.error.message })}
              </div>
            )}
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">{fmtStart(run.startedAt, displayLocale)}</span>
        </li>
      ))}
    </ul>
  );
}
