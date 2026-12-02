// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The schema changes a hosted upgrade asks the installer to confirm, drawn in
 * the marketplace install dialog from the verdict `schemaUpgradePlan.ts`
 * reads: one sentence per finding, in the reader's language, never the raw
 * answer.
 *
 * A finding kind the console knows is said from its facts (object, field,
 * types); any other kind is said in the control plane's own `describe`
 * sentence. `idle` and `none` draw nothing; `unreadable` says the changes
 * could not be read, never that there are none. After a refusal the line that
 * says so names only what the dialog shows: the list, the read in flight, or
 * that the changes could not be read. That line names who asked: the control
 * plane (a hosted install, relayed or not), or this runtime (`door: 'runtime'`,
 * the install-local door, which refuses on its own).
 */

import { AlertTriangle } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { schemaUpgradeFindingText, type SchemaUpgradePlanView } from './schemaUpgradePlan.js';

export function SchemaUpgradeFindings({ plan, refused = false, door = 'controlPlane' }: {
  plan: SchemaUpgradePlanView;
  /** The install was refused for want of this confirmation: say so, in words true of what the dialog can show. */
  refused?: boolean;
  /** Who refused: the control plane (default), or this runtime's install-local door. */
  door?: 'controlPlane' | 'runtime';
}) {
  const { t } = useObjectTranslation();

  const local = door === 'runtime';
  const refusal = refused ? (
    <p role="alert" className="text-sm text-destructive" data-testid="schema-upgrade-refused">
      {t(plan.status === 'confirm'
        ? (local ? 'marketplace.install.schemaUpgrade.refusedListedLocal' : 'marketplace.install.schemaUpgrade.refusedListed')
        : plan.status === 'loading'
          ? 'marketplace.install.schemaUpgrade.refusedReading'
          : (local ? 'marketplace.install.schemaUpgrade.refusedUnreadableLocal' : 'marketplace.install.schemaUpgrade.refusedUnreadable'))}
    </p>
  ) : null;

  if (plan.status === 'loading') {
    return refusal ?? (
      <p className="text-xs text-muted-foreground" data-testid="schema-upgrade-reading">
        {t('marketplace.install.schemaUpgrade.reading')}
      </p>
    );
  }
  if (plan.status !== 'confirm') {
    if (refusal) return refusal;
    return plan.status === 'unreadable' ? (
      <p className="text-xs text-muted-foreground" data-testid="schema-upgrade-unreadable">
        {t('marketplace.install.schemaUpgrade.unreadable')}
      </p>
    ) : null;
  }
  return (
    <div
      className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm"
      data-testid="schema-upgrade-findings"
    >
      {refusal}
      <div className="flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium">{t('marketplace.install.schemaUpgrade.heading')}</p>
          <p className="text-muted-foreground">{t('marketplace.install.schemaUpgrade.intro')}</p>
        </div>
      </div>
      <ul className="list-disc space-y-1 pl-6">
        {plan.findings.map((f, i) => (
          <li key={i} data-testid="schema-upgrade-finding" className="break-words">
            {schemaUpgradeFindingText(f, t)}
            {typeof f.rows === 'number' && (
              <span className="text-muted-foreground"> {t('marketplace.install.schemaUpgrade.rows', { rows: f.rows })}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
