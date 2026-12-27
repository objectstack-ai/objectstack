// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One post's companies in a line of plain words (objectstack#44093): their
 * names, or that it covers no company. `undefined` is "not told" and draws
 * nothing (`companyCoverage.ts`).
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import { joinNames, useSetupAccessWords } from '../positions/setupAccessWords.js';
import { useCompanyCoverage, useSeveralCompanies, type CoverageAsk, type CoverageTold, type PostCoverage } from './companyCoverage.js';

/** How many names a line holds before it offers the rest. */
const SHOWN = 3;

export function CompanyCoverageLine({
  coverage,
  companies,
  className,
}: {
  coverage: PostCoverage | undefined;
  companies: CoverageTold['companies'];
  className?: string;
}): React.ReactElement | null {
  const { say } = useSetupAccessWords('companies');
  const [all, setAll] = React.useState(false);
  if (!coverage) return null;
  const covered = new Set(coverage.companyIds);
  if (covered.size === 0) {
    return (
      <div className={cn('text-xs text-muted-foreground', className)} data-testid="company-coverage" data-covers="none">
        {say('none')}
      </div>
    );
  }
  // In the server's order. Companies whose names this caller is not told are one phrase at the end.
  const names = [...companies].flatMap(([id, name]) => (covered.has(id) && name !== null ? [name] : []));
  const parts = names.length < covered.size ? [...names, say('unnamed')] : names;
  const shown = all ? parts : parts.slice(0, SHOWN);
  const rest = parts.length - shown.length;
  return (
    <div className={cn('text-xs text-muted-foreground [overflow-wrap:anywhere]', className)} data-testid="company-coverage" data-covers="some">
      {say('covers', { companies: joinNames(shown, say('sep')) })}
      {rest > 0 && (
        <>
          {' '}
          <button
            type="button"
            className="rounded underline underline-offset-2 hover:text-foreground"
            aria-label={say('showAll')}
            title={say('showAll')}
            onClick={() => setAll(true)}
            data-testid="company-coverage-more"
          >
            <bdi>+{rest}</bdi>
          </button>
        </>
      )}
    </div>
  );
}

/**
 * What an assignment would cover, under a dialog's choice of department: the
 * department picked, else the person whose departments it follows. With several
 * people to add, each follows their own, which is said in words.
 */
export function CoverageOfChoice({ unitId, userId }: { unitId: string | null; userId?: string }): React.ReactElement | null {
  const { say } = useSetupAccessWords('companies');
  const shown = useSeveralCompanies();
  const ask: CoverageAsk = unitId !== null ? { unitIds: unitId ? [unitId] : [] } : { userIds: userId ? [userId] : [] };
  const read = useCompanyCoverage(ask);
  if (!shown) return null;
  if (unitId === null && !userId) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="company-coverage-follow-each">
        {say('followEach')}
      </p>
    );
  }
  if (read.state === 'failed') return <CoverageFailed />;
  if (read.state !== 'ready') return null;
  const coverage = unitId !== null ? read.units.get(unitId) : read.users.get(userId ?? '');
  // Keyed on the choice, so an opened list closes when another one is made.
  return <CompanyCoverageLine key={unitId ?? 'person'} coverage={coverage} companies={read.companies} />;
}

/** The one line that says the read failed. */
export function CoverageFailed(): React.ReactElement {
  const { say } = useSetupAccessWords('companies');
  return (
    <p className="text-xs text-warning" role="status" data-testid="company-coverage-failed">
      {say('failed')}
    </p>
  );
}

/** What the lines mean, once on a screen that shows them. */
export function CoverageHint(): React.ReactElement {
  const { say } = useSetupAccessWords('companies');
  return (
    <p className="text-xs text-muted-foreground" data-testid="company-coverage-hint">
      {say('hint')}
    </p>
  );
}
