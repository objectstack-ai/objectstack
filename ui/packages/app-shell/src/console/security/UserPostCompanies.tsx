// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The companies each of a person's positions covers, on their record page
 * (objectstack#44093): one row per position held now, with its department, and
 * one for what the person holds without a position's department. Drawn by the
 * effective-access card, from the organization's second company on.
 *
 * The rows are the person's `sys_user_position` rows as this caller may read
 * them; what each covers is the server's answer (`companyCoverage.ts`).
 */

import * as React from 'react';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useAdapter, useDataInvalidation, useMetadata } from '@object-ui/react';
import { CompanyCoverageLine, CoverageFailed, CoverageHint } from '../../views/setup/companies/CompanyCoverageLine.js';
import { useCompanyCoverage } from '../../views/setup/companies/companyCoverage.js';
import { catalogEntries } from '../../views/setup/peopleAssignments.js';
import {
  MEMBER_OBJECT,
  MEMBER_PAGE_SIZE,
  memberRowsOf,
  statusOf,
  type MemberRow,
} from '../../views/setup/positions/members/membersModel.js';
import { readUnitNames, type MembersReadSource } from '../../views/setup/positions/members/membersReads.js';
import { SetupAccessFrame, useSetupAccessWords } from '../../views/setup/positions/setupAccessWords.js';
import type { EffectiveAccessAnswer } from './effectiveAccess.js';

export interface UserPostCompaniesProps {
  userId: string;
  /** The effective-access answer the card draws: its organization, and what is held without a position. */
  access: EffectiveAccessAnswer;
}

export default function UserPostCompanies(props: UserPostCompaniesProps): React.ReactElement {
  return (
    <SetupAccessFrame>
      <PostCompanies {...props} />
    </SetupAccessFrame>
  );
}

type Posts = { rows: MemberRow[]; units: ReadonlyMap<string, string> } | 'failed' | null;

function PostCompanies({ userId, access }: UserPostCompaniesProps): React.ReactElement | null {
  const { say } = useSetupAccessWords('companies');
  const { say: member } = useSetupAccessWords('members');
  const adapter = useAdapter() as (ObjectStackAdapter & MembersReadSource) | null;
  const metadata = useMetadata();
  const positionsNonce = useDataInvalidation(MEMBER_OBJECT);
  const departmentsNonce = useDataInvalidation('sys_business_unit_member');
  const [posts, setPosts] = React.useState<Posts>(null);
  const [labels, setLabels] = React.useState<ReadonlyMap<string, string>>(() => new Map());
  const { organizationId } = access;

  React.useEffect(() => {
    if (!adapter) return;
    let live = true;
    const read = async (): Promise<Posts> => {
      const now = Date.now();
      const rows = memberRowsOf(await adapter.find(MEMBER_OBJECT, { $filter: { user_id: userId }, $top: MEMBER_PAGE_SIZE })).filter(
        (r) => r.position !== null && statusOf(r, now) === 'current' && (r.organizationId === null || r.organizationId === organizationId),
      );
      return { rows, units: await readUnitNames(adapter, rows.flatMap((r) => (r.businessUnitId ? [r.businessUnitId] : []))) };
    };
    read().then(
      (answer) => live && setPosts(answer),
      () => live && setPosts('failed'),
    );
    return () => {
      live = false;
    };
  }, [adapter, userId, organizationId, positionsNonce]);

  // Labels only: a position the catalogue does not list is shown by its name.
  const metadataRef = React.useRef(metadata);
  React.useEffect(() => {
    metadataRef.current = metadata;
  });
  React.useEffect(() => {
    let live = true;
    void metadataRef.current.ensureType('position').then(
      (items) => {
        if (live) setLabels(new Map(catalogEntries(items).map((e) => [e.name, e.label] as const)));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  const rows = posts !== null && posts !== 'failed' ? posts.rows : [];
  const assigned = new Set(rows.map((r) => r.position));
  // Direct grants, the default binding and the standing of a member name no department: they count where the person belongs.
  const withoutPosition = access.permissionSets.some((set) =>
    set.origins.some((o) => o.kind === 'direct' || o.kind === 'default' || (o.kind === 'position' && !assigned.has(o.position))),
  );
  const read = useCompanyCoverage(
    { unitIds: rows.flatMap((r) => (r.businessUnitId ? [r.businessUnitId] : [])), userIds: posts === null ? [] : [userId] },
    `${positionsNonce}:${departmentsNonce}`,
  );

  if (posts === 'failed' || read.state === 'failed') return (
    <Section>
      <CoverageFailed />
    </Section>
  );
  if (posts === null || read.state !== 'ready') return null;
  const lines = [
    ...rows.map((r) => ({
      id: r.id,
      label: labels.get(r.position ?? '') ?? r.position ?? '',
      department: r.businessUnitId ? posts.units.get(r.businessUnitId) ?? r.businessUnitId : member('department.followUnknown'),
      coverage: r.businessUnitId ? read.units.get(r.businessUnitId) : read.users.get(userId),
    })),
    ...(withoutPosition
      ? [{ id: 'without-position', label: say('withoutPosition'), department: null, coverage: read.users.get(userId) }]
      : []),
  ].filter((line) => line.coverage !== undefined);
  if (lines.length === 0) return null;
  return (
    <Section>
      <ul className="divide-y rounded-md border" data-testid="user-post-companies-list">
        {lines.map((line) => (
          <li key={line.id} className="space-y-0.5 px-3 py-2" data-testid={`user-post-companies-${line.id}`}>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm font-medium">{line.label}</span>
              {line.department !== null && <span className="text-xs text-muted-foreground">{line.department}</span>}
            </div>
            <CompanyCoverageLine coverage={line.coverage} companies={read.companies} />
          </li>
        ))}
      </ul>
      <CoverageHint />
    </Section>
  );
}

function Section({ children }: { children: React.ReactNode }): React.ReactElement {
  const { say } = useSetupAccessWords('companies');
  return (
    <section className="mt-4 space-y-2" data-testid="user-post-companies">
      <h4 className="text-sm font-medium">{say('title')}</h4>
      {children}
    </section>
  );
}
