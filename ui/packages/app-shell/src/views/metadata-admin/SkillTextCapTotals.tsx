// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [cloud ADR-0118 D5] Studio → AI → Skills: each app's (package's) skill text
 * on the `ask` surface against the cap, for example `8,520 / 8,000`, in red
 * when over.
 *
 * The cap and the measure are `@objectstack/spec`'s (`PACKAGE_SKILL_TEXT_CAP`,
 * `packageSkillTextTotal`) — the ones `os validate` / `os build` and the save
 * door refuse with, and the measure the hosted `ask` runtime counts — so the
 * number here is the number those doors judge. It is computed from the rows
 * the list already read; a skill bound to no package belongs to no app and is
 * not summed.
 */

import * as React from 'react';
import {
  PACKAGE_SKILL_TEXT_CAP,
  formatPackageSkillTextCount,
  packageSkillTextTotal,
  type PackageSkillTextSource,
} from '@objectstack/spec/ai';
import { t, tFormat } from './i18n.js';

/** Each app's total, in the order its first skill is listed. */
export function appSkillTextTotals(items: readonly Record<string, unknown>[]): Array<{ packageId: string; total: number }> {
  const byApp = new Map<string, PackageSkillTextSource[]>();
  for (const item of items) {
    const packageId = item._packageId;
    if (typeof packageId !== 'string' || packageId === '') continue;
    const held = byApp.get(packageId) ?? [];
    held.push(item as PackageSkillTextSource);
    byApp.set(packageId, held);
  }
  return Array.from(byApp, ([packageId, skills]) => ({ packageId, total: packageSkillTextTotal(skills) }));
}

export function SkillTextCapTotals({ items, locale }: { items: readonly Record<string, unknown>[]; locale: string }) {
  const totals = React.useMemo(() => appSkillTextTotals(items), [items]);
  if (totals.length === 0) return null;
  const cap = formatPackageSkillTextCount(PACKAGE_SKILL_TEXT_CAP);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="skill-text-cap-totals">
      {totals.map(({ packageId, total }) => {
        const over = total > PACKAGE_SKILL_TEXT_CAP;
        return (
          <li
            key={packageId}
            data-testid="skill-text-cap-total"
            data-package-id={packageId}
            data-over={over ? 'true' : 'false'}
            className={over ? 'font-medium text-destructive' : undefined}
            title={over ? t('engine.skillTextCap.over', locale) : undefined}
          >
            {tFormat('engine.skillTextCap.total', locale, {
              app: packageId,
              total: formatPackageSkillTextCount(total),
              cap,
            })}
          </li>
        );
      })}
    </ul>
  );
}
