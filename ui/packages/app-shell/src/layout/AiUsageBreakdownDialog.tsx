/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#41633 step 3 — the AI usage panel: this environment's credits this
 * month by source (chat, agent runs, background, batch, tests, web search,
 * other), the month's web searches, and by member, as the server splits them on
 * `GET /api/v1/ai/usage` (cloud#6014). The figures are the server's: nothing
 * here adds, scales or guesses a part, so the rows add up to the total exactly
 * when the server's do.
 *
 * Who sees members is the server's call (the cloud#5128 ruling): an
 * administrator gets the five largest members by name and the rest as one
 * 「其他」 line; anyone else gets their own line only. The total is this
 * environment's own; when the organization's month is larger (other
 * environments), the description says so, so the two figures never read as a
 * contradiction.
 *
 * Credits only: never a token count (ADR-0057 D5), never a model id. The bars
 * reuse the console's usage-bar look (`Progress`, as in the product blocks'
 * usage bars).
 */
import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Progress } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { AI_CREDIT_SOURCES, type AiCreditSource } from '../hooks/aiCreditSources.js';
import type { AiUsageCredits, AiUsageCreditSplit } from '../hooks/useAiUsage.js';
import { formatCredits } from './aiUsageReading.js';

export interface AiUsageBreakdownDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  credits: AiUsageCredits & { split: AiUsageCreditSplit };
}

const SOURCE_DEFAULTS: Record<AiCreditSource, string> = {
  chat: 'Chat',
  agent_run: 'Agent runs',
  agent_background: 'Background',
  agent_batch: 'Batch',
  agent_test: 'Tests',
  web_search: 'Web search',
  other: 'Other',
};

interface RowProps {
  label: string;
  detail?: string;
  credits: number;
  total: number;
  language: string;
  testId: string;
}

function ShareRow({ label, detail, credits, total, language, testId }: RowProps) {
  const percent = total > 0 ? Math.min(100, (credits / total) * 100) : 0;
  return (
    <li className="space-y-1" data-testid={testId}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">
          {label}
          {detail ? <span className="ml-1.5 text-xs text-muted-foreground">{detail}</span> : null}
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground" data-testid={`${testId}-credits`}>
          {formatCredits(credits, language)}
        </span>
      </div>
      <Progress value={percent} aria-label={label} className="h-1.5" />
    </li>
  );
}

export function AiUsageBreakdownDialog({ open, onOpenChange, credits }: AiUsageBreakdownDialogProps) {
  const { t, language } = useObjectTranslation();
  const { split } = credits;
  const total = split.total;
  const sources = AI_CREDIT_SOURCES.filter((s) => (split.bySource[s] ?? 0) > 0);
  const members = split.members;
  // The ledger counts the whole organization; this panel, this environment.
  const orgLarger = credits.usedThisMonth > total;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="ai-usage-breakdown">
        <DialogHeader>
          <DialogTitle>{t('console.ai.usage.detailsTitle', { defaultValue: 'AI credits this month' })}</DialogTitle>
          <DialogDescription>
            {t('console.ai.usage.detailsDescription', {
              defaultValue: 'What this environment used since the monthly grant, in credits.',
            })}
            {orgLarger ? (
              <>
                {/* Its own line: no space to join two sentences in every script. */}
                <span className="mt-1 block" data-testid="ai-usage-breakdown-org-total">
                  {t('console.ai.usage.detailsOrgTotal', {
                    credits: formatCredits(credits.usedThisMonth, language),
                    defaultValue: 'Your organization used {{credits}} in all, across its environments.',
                  })}
                </span>
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-baseline justify-between gap-3 border-b pb-3">
          <span className="text-sm text-muted-foreground">
            {t('console.ai.usage.detailsTotal', { defaultValue: 'Used in this environment' })}
          </span>
          <span className="text-2xl font-semibold tabular-nums" data-testid="ai-usage-breakdown-total">
            {formatCredits(total, language)}
          </span>
        </div>

        {sources.length > 0 ? (
          <section className="space-y-2" aria-labelledby="ai-usage-by-source">
            <h3 id="ai-usage-by-source" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t('console.ai.usage.detailsBySource', { defaultValue: 'By source' })}
            </h3>
            <ul className="space-y-2.5" data-testid="ai-usage-breakdown-sources">
              {sources.map((source) => (
                <ShareRow
                  key={source}
                  label={t(`console.ai.usage.source.${source}`, { defaultValue: SOURCE_DEFAULTS[source] })}
                  detail={
                    source === 'web_search' && split.webSearches
                      ? t('console.ai.usage.detailsSearchCount', {
                          count: split.webSearches.count,
                          defaultValue: 'Searches: {{count}}',
                        })
                      : undefined
                  }
                  credits={split.bySource[source] ?? 0}
                  total={total}
                  language={language}
                  testId={`ai-usage-source-${source}`}
                />
              ))}
            </ul>
          </section>
        ) : null}

        {members && members.lines.length > 0 ? (
          <section className="space-y-2" aria-labelledby="ai-usage-by-member">
            <h3 id="ai-usage-by-member" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {members.scope === 'organization'
                ? t('console.ai.usage.detailsByMember', { defaultValue: 'By member' })
                : t('console.ai.usage.detailsYourUse', { defaultValue: 'Your use' })}
            </h3>
            <ul className="space-y-2.5" data-testid="ai-usage-breakdown-members">
              {members.lines.map((line, i) => (
                <ShareRow
                  key={line.userId}
                  label={
                    members.scope === 'self'
                      ? t('console.ai.usage.detailsYou', { defaultValue: 'You' })
                      : (line.name ?? t('console.ai.usage.detailsUnnamedMember', { defaultValue: 'Unnamed member' }))
                  }
                  credits={line.credits}
                  total={total}
                  language={language}
                  testId={`ai-usage-member-${i}`}
                />
              ))}
              {members.other !== undefined && members.other > 0 ? (
                <ShareRow
                  label={t('console.ai.usage.detailsOtherMembers', { defaultValue: 'Everyone else' })}
                  credits={members.other}
                  total={total}
                  language={language}
                  testId="ai-usage-member-other"
                />
              ) : null}
            </ul>
          </section>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
