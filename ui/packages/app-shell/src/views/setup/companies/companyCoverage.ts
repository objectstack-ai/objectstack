// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which companies a post covers, for the screens that assign one and that show
 * a person's access (objectstack#44093, ADR-0117 D6).
 *
 * The answer is the server's (`security.describeCompanyCoverage`), by business
 * unit for a post held at one and by person for what is held without one. No
 * screen computes it. It is shown from the organization's second company on
 * (`hasSeveralCompanies`): before that, and for a caller who may not read
 * business units, nothing is asked and nothing is drawn.
 *
 * Three answers stay apart: the companies, "covers none", and "not told". An id
 * the server does not tell, and a server without this read, draw nothing; a
 * read that failed is said once. ⛔ Neither may be drawn as "covers no company".
 */

import * as React from 'react';
import { COMPANY_COVERAGE_MAX_IDS } from '@objectstack/spec/browser-safe';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { usePermissions } from '@object-ui/permissions';
import { useAdapter } from '@object-ui/react';

type Describe = ReturnType<ObjectStackAdapter['getClient']>['security']['describeCompanyCoverage'];
type Request = Parameters<Describe>[0];
type Answer = Awaited<ReturnType<Describe>>;

/** What one post covers, as the server answers it. */
export type PostCoverage = NonNullable<Answer['units'][number]['coverage']>;

/** The places and people a screen asks about. */
export interface CoverageAsk {
  unitIds?: readonly string[];
  userIds?: readonly string[];
}

/** What the server told: an id that is missing here was not told. */
export interface CoverageTold {
  units: ReadonlyMap<string, PostCoverage>;
  users: ReadonlyMap<string, PostCoverage>;
  /** Every company named, in the server's order. `null`: its name is not told. */
  companies: ReadonlyMap<string, string | null>;
}

export type CoverageRead =
  | { state: 'off' }
  | { state: 'loading' }
  | { state: 'failed' }
  | ({ state: 'ready' } & CoverageTold);

const OFF: CoverageRead = { state: 'off' };
const LOADING: CoverageRead = { state: 'loading' };

/** The requests one ask takes: each names at most as many ids as the door takes. */
export function coverageRequests(ask: CoverageAsk): Request[] {
  const units = [...new Set(ask.unitIds ?? [])].sort();
  const users = [...new Set(ask.userIds ?? [])].sort();
  const out: Request[] = [];
  for (let at = 0; at < Math.max(units.length, users.length); at += COMPANY_COVERAGE_MAX_IDS) {
    const unitIds = units.slice(at, at + COMPANY_COVERAGE_MAX_IDS);
    const userIds = users.slice(at, at + COMPANY_COVERAGE_MAX_IDS);
    out.push({ ...(unitIds.length > 0 ? { unitIds } : {}), ...(userIds.length > 0 ? { userIds } : {}) });
  }
  return out;
}

function told(answers: readonly Answer[]): CoverageTold {
  const units = new Map<string, PostCoverage>();
  const users = new Map<string, PostCoverage>();
  const companies = new Map<string, string | null>();
  for (const answer of answers) {
    for (const { unitId, coverage } of answer.units) if (coverage) units.set(unitId, coverage);
    for (const { userId, coverage } of answer.users) if (coverage) users.set(userId, coverage);
    for (const { id, name } of answer.companies) companies.set(id, name);
  }
  return { units, users, companies };
}

/** A server older than the read, or one without the security service. */
const isUnserved = (err: unknown): boolean => {
  const status = (err as { httpStatus?: unknown } | null | undefined)?.httpStatus;
  return status === 404 || status === 501;
};

/**
 * What the server tells about `ask`, read again when the ids or `again` change.
 * While a new answer is on its way the last one stands, so a line that is
 * already right does not blink.
 */
export function useCompanyCoverage(ask: CoverageAsk, again?: unknown): CoverageRead {
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const shown = usePermissions().hasSeveralCompanies === true && adapter !== null;
  const requests = coverageRequests(ask);
  // Keyed on what is asked, never on the arrays a render built.
  const key = shown && requests.length > 0 ? JSON.stringify(requests) : null;
  const [read, setRead] = React.useState<CoverageRead>(LOADING);

  React.useEffect(() => {
    if (key === null || !adapter) return;
    let live = true;
    const { security } = adapter.getClient();
    Promise.all((JSON.parse(key) as Request[]).map((request) => security.describeCompanyCoverage(request))).then(
      (answers) => live && setRead({ state: 'ready', ...told(answers) }),
      (err: unknown) => live && setRead(isUnserved(err) ? OFF : { state: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [adapter, key, again]);

  return key === null ? OFF : read;
}

/** Whether the screens speak of companies at all: from the organization's second one on. */
export function useSeveralCompanies(): boolean {
  return usePermissions().hasSeveralCompanies === true;
}
