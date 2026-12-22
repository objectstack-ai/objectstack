// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the agent pages say where the environment's plan has no customer agents
 * (objectstack#43141): the "Paid feature" chip and the way to the upgrade, in
 * place of New on the list and above the form on the create address. The
 * create address says the sentence a refused save shows
 * (`agentSaveRefusal.ts`); the empty list has its own, which names no agent
 * and no plan.
 */

import * as React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Badge, Button } from '@object-ui/components';
import { getUpgradeUrl, isCustomerAgentsWithheld } from '../../runtime-config.js';
import { t } from './i18n.js';

/** Does this environment's plan withhold creating an item of `type`? Only ever an agent. */
export function isTypeWithheldByPlan(type: string): boolean {
  return type === 'agent' && isCustomerAgentsWithheld();
}

/** Why the empty list has no New, in the reader's language. */
export function agentPlanListSentence(locale: string): string {
  return t('engine.agentPlan.listHint', locale);
}

/** Why a new agent cannot be saved, in the reader's language. */
export function agentPlanSentence(locale: string): string {
  return t('engine.agentSave.refused.freePlan', locale);
}

export function PaidFeatureChip({ locale }: { locale: string }) {
  return (
    <Badge tone="info" data-testid="paid-feature-chip">
      {t('engine.agentPlan.paidFeature', locale)}
    </Badge>
  );
}

/** The upgrade entry the host serves, in a new tab; nothing where it serves none. */
export function UpgradePlanButton({ locale, className }: { locale: string; className?: string }) {
  const url = getUpgradeUrl();
  if (!url) return null;
  return (
    <Button asChild size="sm" className={className} data-testid="agent-plan-upgrade">
      <a href={url} target="_blank" rel="noopener noreferrer">
        {t('engine.agentPlan.upgrade', locale)}
        <ArrowUpRight className="ml-1 h-4 w-4" aria-hidden="true" />
      </a>
    </Button>
  );
}

/** The create address opened directly: the chip, the sentence and the upgrade above the form. */
export function AgentPlanNotice({ locale }: { locale: string }) {
  return (
    <div
      data-testid="agent-plan-notice"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border bg-muted/30 px-3 py-2.5 text-sm"
    >
      <PaidFeatureChip locale={locale} />
      <p className="min-w-[12rem] flex-1">{agentPlanSentence(locale)}</p>
      <UpgradePlanButton locale={locale} />
    </div>
  );
}
