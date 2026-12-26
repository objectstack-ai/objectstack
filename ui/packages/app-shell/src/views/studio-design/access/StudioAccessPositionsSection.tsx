// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio → a package's Access group → 岗位 (objectstack#41283, epic
 * objectstack#41276 phase 1, row U7; mockup `pos` and `pos:<name>:<tab>`):
 * the open package's positions, and one position's page.
 *
 *  - Only the open package's positions: each with its default permission
 *    sets and whether it may be delegated. Who holds a position is each
 *    company's own data, managed in Setup; Studio has no members tab and no
 *    link there.
 *  - A change is a draft of the package's position, published with the
 *    package by the top bar's Publish, as on the permission-set pages.
 *  - Read-only arms, the customized line and the draft chip are the set
 *    section's (`StudioAccessSetsSection.tsx`).
 *
 * The position page is `StudioAccessPositionPage.tsx`.
 */

import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Badge,
  Button,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import type { StudioBaseCustomization } from '../StudioPillarKit.js';
import { STUDIO_ACCESS_POSITION_PARAM, studioAccessPositionPath, studioAccessSetPath } from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import { accessDescriptionOf, accessLabelOf, isDelegatable, orderAccessItems, positionSetNames } from './studioAccessModel.js';
import {
  DraftChip,
  NewAccessItemDialog,
  StudioAccessReadOnlyLine,
  useAccessCreateDialog,
  useCustomizedIn,
  useStudioAccessReadOnly,
  type StudioAccessReadOnly,
} from './StudioAccessSetsSection.js';
import { StudioAccessPositionPage } from './StudioAccessPositionPage.js';
import { useStudioAccessSets, type StudioAccessSetsData } from './useStudioAccessSets.js';

export interface StudioAccessPositionsSectionProps {
  packageId: string;
  packageName: string;
  namespace: string | null;
  readOnly: boolean;
  publishNonce?: number;
  onDraftSaved?: () => void;
  customization?: StudioBaseCustomization | null;
}

export function StudioAccessPositionsSection({
  packageId,
  packageName,
  namespace,
  readOnly,
  publishNonce = 0,
  onDraftSaved,
  customization = null,
}: StudioAccessPositionsSectionProps): React.ReactElement {
  const data = useStudioAccessSets(packageId, publishNonce);
  const reason = useStudioAccessReadOnly(packageId, readOnly);
  const [searchParams] = useSearchParams();
  const open = searchParams.get(STUDIO_ACCESS_POSITION_PARAM);
  const customizedIn = useCustomizedIn('position', packageId, customization);
  if (open) {
    return (
      <StudioAccessPositionPage
        key={`${packageId}:${open}`}
        packageId={packageId}
        name={open}
        data={data}
        readOnlyReason={reason}
        customized={customizedIn(open)}
        publishNonce={publishNonce}
        onDraftSaved={onDraftSaved}
      />
    );
  }
  return (
    <StudioAccessPositionsList
      packageId={packageId}
      packageName={packageName}
      namespace={namespace}
      data={data}
      readOnlyReason={reason}
      customizedIn={customizedIn}
      onDraftSaved={onDraftSaved}
    />
  );
}

function StudioAccessPositionsList({
  packageId,
  packageName,
  namespace,
  data,
  readOnlyReason,
  customizedIn,
  onDraftSaved,
}: {
  packageId: string;
  packageName: string;
  namespace: string | null;
  data: StudioAccessSetsData;
  readOnlyReason: StudioAccessReadOnly;
  customizedIn: (name: string) => boolean;
  onDraftSaved?: () => void;
}): React.ReactElement {
  const { c } = useStudioAccessCopy();
  const navigate = useNavigate();
  const [creating, setCreating] = useAccessCreateDialog(readOnlyReason === null);
  const positions = React.useMemo(() => orderAccessItems(data.positions), [data.positions]);
  const setsByName = React.useMemo(() => new Map(data.sets.map((s) => [s.name, s])), [data.sets]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto" data-testid="studio-access-positions">
      <div className="flex flex-wrap items-start gap-2 px-4 pt-4 sm:px-6">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{c('pos.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{c('pos.subtitle')}</p>
        </div>
        {readOnlyReason === null && (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)} data-testid="studio-access-position-new">
            {c('pos.new')}
          </Button>
        )}
      </div>
      <div className="space-y-3 p-4 sm:px-6">
        <StudioAccessReadOnlyLine reason={readOnlyReason} />
        {data.loading ? (
          <div className="space-y-2" role="status" aria-label={c('loading')} data-testid="studio-access-positions-loading">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : data.positionsError !== null ? (
          <div className="space-y-2" role="alert" data-testid="studio-access-positions-error">
            <p className="text-sm text-destructive">{c('pos.loadFailed', { reason: data.positionsError })}</p>
            <Button size="sm" variant="outline" onClick={() => void data.refresh()}>
              {c('retry')}
            </Button>
          </div>
        ) : positions.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground" data-testid="studio-access-positions-empty">
            {c('pos.empty')}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table className="text-sm">
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-[12rem]">{c('pos.colPosition')}</TableHead>
                  <TableHead>{c('pos.colSets')}</TableHead>
                  <TableHead className="whitespace-nowrap">{c('pos.colDelegatable')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {positions.map((position) => {
                  const description = accessDescriptionOf(position);
                  const to = studioAccessPositionPath(packageId, position.name);
                  return (
                    <TableRow
                      key={position.name}
                      data-position={position.name}
                      data-testid="studio-access-position-row"
                      className="cursor-pointer"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a')) return;
                        navigate(to);
                      }}
                    >
                      <TableCell className="align-top">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link to={to} className="font-medium hover:underline" data-testid="studio-access-position-link">
                            {accessLabelOf(position)}
                          </Link>
                          {position.draft && <DraftChip />}
                        </div>
                        {description && <div className="text-xs text-muted-foreground">{description}</div>}
                        {customizedIn(position.name) && (
                          <div className="text-xs text-muted-foreground" data-testid="studio-access-position-customized">
                            {c('sets.customized')}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex flex-wrap gap-1">
                          {positionSetNames(position).map((set) => {
                            const own = setsByName.get(set);
                            const chip = (
                              <Badge variant="outline" className="font-normal" data-set={set}>
                                {own ? accessLabelOf(own) : set}
                              </Badge>
                            );
                            return own ? (
                              <Link key={set} to={studioAccessSetPath(packageId, set)}>
                                {chip}
                              </Link>
                            ) : (
                              <React.Fragment key={set}>{chip}</React.Fragment>
                            );
                          })}
                        </div>
                      </TableCell>
                      <TableCell className="align-top" data-testid="studio-access-position-delegatable">
                        {isDelegatable(position.body) ? c('pos.yes') : c('pos.no')}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {creating && (
        <NewAccessItemDialog
          type="position"
          packageId={packageId}
          packageName={packageName}
          namespace={namespace}
          taken={new Set(data.positions.map((p) => p.name))}
          onClose={() => setCreating(false)}
          onCreated={async (name) => {
            setCreating(false);
            onDraftSaved?.();
            await data.refresh();
            navigate(studioAccessPositionPath(packageId, name));
          }}
        />
      )}
    </div>
  );
}
