// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What an install refusal asks the installer to confirm, drawn in the confirm
 * in front of the install (objectstack#39183): the line that says the install
 * was stopped, then the refusal's findings.
 *
 * The schema family is drawn by `SchemaUpgradeFindings` (objectstack#39149),
 * which says each finding in the reader's language. The unique-scope and
 * access families are drawn one finding per line in the door's own sentence
 * (`describe`), the sentence the CLI prints for the same refusal.
 *
 * Beside an upgrade's findings: the permission sets it would leave granting
 * nothing (`ClosedSetsNote`), which nothing here confirms.
 */

import { AlertTriangle } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { ClosedSetsNote } from './ClosedSetsNote.js';
import { SchemaUpgradeFindings } from './SchemaUpgradeFindings.js';
import type { InstallConfirmDoor, InstallConfirmRefusal } from './installConfirmations.js';

export function InstallConfirmFindings({ refusal, door = 'runtime' }: {
  refusal: InstallConfirmRefusal;
  /** Who refused: this runtime's install-local door (default), or the control plane. */
  door?: InstallConfirmDoor;
}) {
  const { t } = useObjectTranslation();
  if (refusal.family === 'schemaUpgrade') {
    return (
      <>
        <SchemaUpgradeFindings plan={refusal.plan} refused door={door} />
        <ClosedSetsNote sets={refusal.closedSets} pending />
      </>
    );
  }
  const prefix = refusal.family === 'uniqueScope' ? 'marketplace.install.uniqueScope' : 'marketplace.install.accessUpgrade';
  const testId = refusal.family === 'uniqueScope' ? 'unique-scope' : 'access-upgrade';
  const refusedKey = refusal.family === 'accessUpgrade' && door === 'controlPlane' ? `${prefix}.refusedControlPlane` : `${prefix}.refused`;
  return (
    <div
      className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm"
      data-testid={`${testId}-findings`}
    >
      <p role="alert" className="text-sm text-destructive" data-testid={`${testId}-refused`}>
        {t(refusedKey)}
      </p>
      <div className="flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium">{t(`${prefix}.heading`)}</p>
          <p className="text-muted-foreground">{t(`${prefix}.intro`)}</p>
        </div>
      </div>
      <ul className="list-disc space-y-1 ps-6">
        {refusal.findings.map((f, i) => (
          <li key={f.id ?? i} data-testid={`${testId}-finding`} className="break-words">
            {f.describe}
          </li>
        ))}
      </ul>
      {refusal.family === 'accessUpgrade' ? <ClosedSetsNote sets={refusal.closedSets} pending /> : null}
    </div>
  );
}
