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
 * could not be read, never that there are none.
 */

import { AlertTriangle } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { schemaUpgradeFindingText, type SchemaUpgradePlanView } from './schemaUpgradePlan.js';

export function SchemaUpgradeFindings({ plan }: { plan: SchemaUpgradePlanView }) {
  const { t } = useObjectTranslation();

  if (plan.status === 'loading') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="schema-upgrade-reading">
        {t('marketplace.install.schemaUpgrade.reading')}
      </p>
    );
  }
  if (plan.status === 'unreadable') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="schema-upgrade-unreadable">
        {t('marketplace.install.schemaUpgrade.unreadable')}
      </p>
    );
  }
  if (plan.status !== 'confirm') return null;
  return (
    <div
      className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm"
      data-testid="schema-upgrade-findings"
    >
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
